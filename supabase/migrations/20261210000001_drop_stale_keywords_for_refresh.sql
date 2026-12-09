-- The Vercel refresh-keywords cron was its only caller. Rank and volume
-- refreshes now run on the store workers (enqueue_daily_rank_jobs), and this
-- function scanned every tracked keyword on each call, hitting the statement
-- timeout every 30 minutes.
drop function if exists public.stale_keywords_for_refresh(int);
