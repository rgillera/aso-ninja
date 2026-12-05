-- Store worker, part 2: market chart crawl and Android developer-contact
-- backfill move from the Vercel crons (crawl-market-apps every 3h,
-- backfill-market-contacts) into the store_jobs queue, plus state for the
-- worker alert emails (app/api/cron/worker-alerts).
--
-- Market jobs run on the same per-store lanes as rank_refresh but at lower
-- priority (-1 charts, -2 contacts), so they only use time the daily rank
-- refresh leaves free. The worker queues them itself (worker/index.ts):
-- chart combos are built from libs/categories.ts, which SQL can't see.

alter table public.store_jobs drop constraint store_jobs_kind_check;
alter table public.store_jobs add constraint store_jobs_kind_check
  check (kind in ('rank_refresh', 'market_chart', 'market_contact'));

-- Job details that don't fit term/store/country: the chart and category of a
-- market_chart combo, the market_apps id of a market_contact job.
alter table public.store_jobs add column payload jsonb;

-- Same as before, except earlier days' leftovers of every kind are skipped,
-- not just rank_refresh (claim_store_jobs only hands out today's jobs).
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
   where run_date < current_date and status in ('queued', 'running');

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


-- Rank jobs only, so the Workers page's progress and capacity numbers keep
-- meaning "keyword refresh" now that market jobs share the table.
create or replace function public.store_jobs_summary(p_days integer default 7)
returns table(run_date date, store text, status text, jobs bigint)
language sql stable security definer
set search_path = ''
as $$
  select j.run_date, j.store, j.status, count(*)
  from public.store_jobs j
  where j.run_date > current_date - p_days and j.kind = 'rank_refresh'
  group by j.run_date, j.store, j.status
  order by j.run_date desc, j.store, j.status;
$$;

-- Today's counts per kind, for the Workers page's market section.
create or replace function public.store_jobs_kind_summary()
returns table(kind text, store text, status text, jobs bigint)
language sql stable security definer
set search_path = ''
as $$
  select j.kind, j.store, j.status, count(*)
  from public.store_jobs j
  where j.run_date = current_date
  group by j.kind, j.store, j.status
  order by j.kind, j.store, j.status;
$$;

revoke execute on function public.store_jobs_kind_summary() from public, anon, authenticated;
grant execute on function public.store_jobs_kind_summary() to service_role;

-- One row per alert condition the worker-alerts cron is tracking (e.g.
-- "offline:aso-worker-1", "capacity:ios"), so an ongoing problem emails once
-- and then every few hours, not every 10 minutes, and its end emails once.
create table public.worker_alerts (
  key           text primary key,
  detail        text not null,
  first_seen_at timestamptz not null default now(),
  last_sent_at  timestamptz
);

alter table public.worker_alerts enable row level security;
