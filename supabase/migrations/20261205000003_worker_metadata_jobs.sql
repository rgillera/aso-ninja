-- Store worker, part 3: the daily metadata snapshot (Pro timeline) moves from
-- the hourly Vercel refresh-metadata cron (60 listings a run) into the
-- store_jobs queue. The worker queues every listing stale_metadata_apps
-- returns, once a day, at priority -1: after keyword refresh, before the
-- market crawl (now -2) and contact backfill (now -3).
--
-- term is "store_id|bundle_id" (one job per listing and country); payload is
-- the stale_metadata_apps row.

alter table public.store_jobs drop constraint store_jobs_kind_check;
alter table public.store_jobs add constraint store_jobs_kind_check
  check (kind in ('rank_refresh', 'market_chart', 'market_contact', 'metadata_refresh'));
