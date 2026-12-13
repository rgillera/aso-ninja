-- Install counts for Android market_apps, so the admin Developer Contacts page
-- can export only small apps (under 1M installs). Play returns installs
-- in the same app() call as the developer email; existing apps get theirs from
-- the store worker's market_contact jobs, which now run for every app with no
-- installs_checked_at.
--
-- Apply before deploying the worker: it selects and writes these columns.

alter table public.market_apps
  add column installs bigint,
  add column installs_checked_at timestamptz;

create index market_apps_installs_pending_idx
  on public.market_apps (rating_count, id)
  where store = 'android' and installs_checked_at is null;

-- Export order of the small-app list. Each app is checked once, so new ones
-- always land at the end and a downloaded batch keeps its apps.
create index market_apps_installs_checked_idx
  on public.market_apps (installs_checked_at, id)
  where store = 'android' and installs is not null;

-- One page of the small-app export. big_developer: the same email also has an
-- app with 1M+ installs, i.e. a large publisher's minor app. It's returned as
-- a flag, not filtered here, so batch offsets don't move when a big app is
-- found later. Until an app's installs are known, 50k+ ratings counts as big.
create or replace function public.small_app_contacts(p_max_installs bigint, p_offset integer, p_limit integer)
returns table(name text, email text, installs bigint, big_developer boolean)
language sql stable security definer
set search_path = ''
as $$
  with page as (
    select a.id, a.name, c.email, a.installs, a.installs_checked_at
    from public.market_apps a
    join public.market_app_contacts c on c.market_app_id = a.id
    where a.store = 'android' and a.installs <= p_max_installs and c.email is not null
    order by a.installs_checked_at, a.id
    offset p_offset limit p_limit
  )
  select p.name, p.email, p.installs,
         exists (
           select 1
           from public.market_app_contacts c2
           join public.market_apps a2 on a2.id = c2.market_app_id
           where c2.email = p.email
             and case when a2.installs is not null then a2.installs >= 1000000
                      else coalesce(a2.rating_count, 0) >= 50000 end
         )
  from page p
  order by p.installs_checked_at, p.id;
$$;

-- Returns harvested emails: service role only, like market_app_contacts.
revoke execute on function public.small_app_contacts(bigint, integer, integer) from public, anon, authenticated;
grant execute on function public.small_app_contacts(bigint, integer, integer) to service_role;

-- The small-app list has its own batches and download log.
alter table public.contact_export_batches
  add column segment text not null default 'all' check (segment in ('all', 'small'));
alter table public.contact_export_batches drop constraint contact_export_batches_pkey;
alter table public.contact_export_batches add primary key (segment, batch);
