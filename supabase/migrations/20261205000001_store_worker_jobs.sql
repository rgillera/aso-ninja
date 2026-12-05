-- Store worker queue (worker/ on the DigitalOcean droplets). Daily keyword
-- rank refresh moves off the Vercel cron, which could only manage a weekly
-- rank check inside its 300s window and one shared Apple rate limit per
-- serverless instance. Each droplet has its own IP, so each runs its own
-- Apple queue; jobs are shared through this table and claimed with
-- FOR UPDATE SKIP LOCKED so two workers never take the same job.
--
-- The Vercel refresh-keywords cron keeps running as a fallback: once a term
-- has today's rankings row from the worker, stale_keywords_for_refresh no
-- longer returns it, so the two don't double up.

create table public.store_jobs (
  id          bigint generated always as identity primary key,
  kind        text not null default 'rank_refresh' check (kind in ('rank_refresh')),
  term        text not null,
  store       text not null check (store in ('ios', 'android')),
  country     text not null,
  run_date    date not null default current_date,
  -- Higher runs first: 1 for daily (Pro and above) terms, 0 for weekly
  -- (Free/Basic) ones. If a day runs short, weekly terms slip.
  priority    integer not null default 0,
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'skipped')),
  attempts    integer not null default 0,
  locked_by   text,
  locked_at   timestamptz,
  finished_at timestamptz,
  error       text,
  created_at  timestamptz not null default now(),
  unique (kind, term, store, country, run_date)
);

create index store_jobs_claim_idx on public.store_jobs (store, priority desc, id) where status = 'queued';
create index store_jobs_run_date_idx on public.store_jobs (run_date, store, status);

-- Internal bookkeeping: no policies, so anon/authenticated get nothing; only
-- the worker and the admin page (service role) read or write it.
alter table public.store_jobs enable row level security;

-- One row per worker process, upserted every ~30s. The admin Workers page
-- reads last_seen_at to show a worker as down; state holds lane status
-- (paused until, last 403) and counters since the process started.
create table public.worker_heartbeats (
  worker_id    text primary key,
  ip           text,
  version      text,
  started_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  state        jsonb not null default '{}'::jsonb
);

alter table public.worker_heartbeats enable row level security;

-- Queues today's rank_refresh jobs. Cadence follows the plan:
--   * daily when any workspace tracking the term is on Pro or above
--     (pro, pro_plus, enterprise; the signup Pro trial counts, since
--     get_workspace_plan returns pro for it). One Pro tracker makes the
--     shared term daily for every app tracking it, since it's one search.
--   * weekly otherwise (free, basic): queued only once the term's last rank
--     check is 7+ days old, or one of its tracked metrics rows is (same
--     rule as stale_keywords_for_refresh, so a live search that refreshed
--     one app doesn't leave another app's row stale).
-- Idempotent (unique per run_date), so every worker calls it on start and
-- every 15 minutes; terms added during the day are picked up on the next
-- call. Same "tracked" rules as refreshKeywordMetrics: active keyword,
-- active app, link not frozen. Terms in failure backoff
-- (keyword_refresh_failures, same window as stale_keywords_for_refresh) are
-- left out and get queued on a later call once the backoff passes.
-- Earlier days' leftovers are marked skipped (a weekly term that was never
-- reached is still due, so it's queued again today) and jobs older than 14
-- days are deleted.
create or replace function public.enqueue_daily_rank_jobs()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  inserted integer;
begin
  update public.store_jobs
     set status = 'skipped', finished_at = now()
   where kind = 'rank_refresh' and run_date < current_date and status in ('queued', 'running');

  delete from public.store_jobs where run_date < current_date - 14;

  with tracked as (
    select k.term, a.store::text as store, lower(a.country) as country,
           bool_or(pl.slug in ('pro', 'pro_plus', 'enterprise')) as daily,
           min(km.updated_at)::date as oldest_row
    from public.keywords k
    join public.app_keywords ak on ak.keyword_id = k.id
    join public.apps a on a.id = ak.app_id
    left join public.keyword_metrics km on km.app_id = ak.app_id and km.keyword_id = ak.keyword_id
    cross join lateral public.get_workspace_plan(a.workspace_id) as pl
    where k.status = 'active'
      and a.status = 'active'
      and ak.status is distinct from 'frozen'
      and a.country is not null
    group by k.term, a.store, lower(a.country)
  )
  insert into public.store_jobs (kind, term, store, country, run_date, priority)
  select 'rank_refresh', t.term, t.store, t.country, current_date, case when t.daily then 1 else 0 end
  from tracked t
  left join public.keyword_refresh_failures kf
    on kf.term = t.term and kf.store = t.store and kf.country = t.country
  where (kf.last_failed_on is null
         or kf.last_failed_on < now() - (least(kf.attempts, 6) * interval '2 hours'))
    and (
      t.daily
      or t.oldest_row is null
      or t.oldest_row <= current_date - 7
      or not exists (
        select 1 from public.keyword_rankings_history r
        where r.keyword = t.term and r.store = t.store and r.country = t.country
          and r.recorded_on > current_date - 7
      )
    )
  on conflict (kind, term, store, country, run_date) do nothing;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

revoke execute on function public.enqueue_daily_rank_jobs() from public, anon, authenticated;
grant execute on function public.enqueue_daily_rank_jobs() to service_role;

-- Hands p_limit queued jobs for one store to a worker. A job left running
-- for over 15 minutes (worker crashed or was killed mid-batch) goes back to
-- queued first, so nothing is stranded.
create or replace function public.claim_store_jobs(p_worker text, p_store text, p_limit integer default 10)
returns setof public.store_jobs
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.store_jobs
     set status = 'queued', locked_by = null, locked_at = null
   where status = 'running' and locked_at < now() - interval '15 minutes';

  return query
  update public.store_jobs j
     set status = 'running', locked_by = p_worker, locked_at = now(), attempts = j.attempts + 1
   where j.id in (
     select id from public.store_jobs
      where status = 'queued' and store = p_store and run_date = current_date
      order by priority desc, id
      limit p_limit
      for update skip locked
   )
  returning j.*;
end;
$$;

revoke execute on function public.claim_store_jobs(text, text, integer) from public, anon, authenticated;
grant execute on function public.claim_store_jobs(text, text, integer) to service_role;

-- Hands claimed jobs back without counting the attempt: used when a worker
-- hits Apple's 403 (not the term's fault) or shuts down mid-batch.
create or replace function public.release_store_jobs(p_ids bigint[])
returns void
language sql security definer
set search_path = ''
as $$
  update public.store_jobs
     set status = 'queued', locked_by = null, locked_at = null, attempts = greatest(attempts - 1, 0)
   where id = any(p_ids) and status = 'running';
$$;

revoke execute on function public.release_store_jobs(bigint[]) from public, anon, authenticated;
grant execute on function public.release_store_jobs(bigint[]) to service_role;

-- Per-day, per-store job counts for the admin Workers page.
create or replace function public.store_jobs_summary(p_days integer default 7)
returns table(run_date date, store text, status text, jobs bigint)
language sql stable security definer
set search_path = ''
as $$
  select j.run_date, j.store, j.status, count(*)
  from public.store_jobs j
  where j.run_date > current_date - p_days
  group by j.run_date, j.store, j.status
  order by j.run_date desc, j.store, j.status;
$$;

revoke execute on function public.store_jobs_summary(integer) from public, anon, authenticated;
grant execute on function public.store_jobs_summary(integer) to service_role;

-- Keyword demand for the admin Workers page's capacity check: how many
-- term/store/country groups refresh daily (any Pro-or-above tracker) and how
-- many weekly (Free/Basic only), using the same tracked rules as
-- enqueue_daily_rank_jobs. Daily refreshes needed = daily + weekly / 7.
create or replace function public.rank_refresh_demand()
returns table(store text, daily_terms bigint, weekly_terms bigint)
language sql stable security definer
set search_path = ''
as $$
  with tracked as (
    select k.term, a.store::text as store, lower(a.country) as country,
           bool_or(pl.slug in ('pro', 'pro_plus', 'enterprise')) as daily
    from public.keywords k
    join public.app_keywords ak on ak.keyword_id = k.id
    join public.apps a on a.id = ak.app_id
    cross join lateral public.get_workspace_plan(a.workspace_id) as pl
    where k.status = 'active'
      and a.status = 'active'
      and ak.status is distinct from 'frozen'
      and a.country is not null
    group by k.term, a.store, lower(a.country)
  )
  select t.store, count(*) filter (where t.daily), count(*) filter (where not t.daily)
  from tracked t
  group by t.store;
$$;

revoke execute on function public.rank_refresh_demand() from public, anon, authenticated;
grant execute on function public.rank_refresh_demand() to service_role;
