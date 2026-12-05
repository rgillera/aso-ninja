-- Android catalog discovery jobs (market_discover, libs/jobs/market-discover.ts)
-- on the store worker queue.
alter table public.store_jobs drop constraint store_jobs_kind_check;
alter table public.store_jobs add constraint store_jobs_kind_check
  check (kind in ('rank_refresh', 'market_chart', 'market_contact', 'metadata_refresh', 'market_discover'));
