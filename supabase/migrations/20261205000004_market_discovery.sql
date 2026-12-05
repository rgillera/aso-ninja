-- Android catalog discovery from Play's "similar apps" lists (store worker
-- market_discover jobs, libs/jobs/market-discover.ts). Each catalog app is
-- used as a seed once; this marks it so it isn't asked again.
alter table public.market_apps add column if not exists similar_checked_at timestamptz;

create index if not exists market_apps_discover_seed_idx
  on public.market_apps (last_seen_at desc)
  where store = 'android' and similar_checked_at is null;
