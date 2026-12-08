-- Beatable spots for Keyword Research and the Keyword Inspector
-- (libs/keyword-signals.ts): how many of the top 10 results are thin enough
-- for an ordinary app to displace (few ratings, low stars, no update in a
-- year, or off-target once the Inspector has scored relevancy), the same
-- rules the Inspector's "Beatable spots" card uses, plus how many apps
-- entered the top 10 in the last ~30 days.
--
-- One row per (term, store, country), shared across workspaces like
-- keyword_volume_history: written on every check (refresh cron, store
-- workers, metrics route, Inspector) so the table read is a plain lookup.
create table public.keyword_signals (
  term              text not null,
  store             text not null check (store in ('ios', 'android')),
  country           text not null,
  beatable_count    smallint not null default 0,
  -- How many top results were judged (fewer than 10 for a thin result set).
  beatable_checked  smallint not null default 0,
  -- [{ position, id, name, icon, reasons: string[] }]
  beatable_apps     jsonb not null default '[]'::jsonb,
  -- Apps in today's top 10 that weren't in it ~30 days ago; null without a
  -- baseline day to compare against.
  new_entrants      smallint,
  -- Today's top 10 as scored (SignalApp[]), so Beatable can be recounted
  -- when relevancy arrives without another store search.
  top_apps          jsonb not null default '[]'::jsonb,
  -- How well each top app fits this keyword (store id -> 0-100), from the
  -- Inspector's relevancy scoring. Keyword-level, not per tracking app, so
  -- it's shared like the rest of the row and reused by every later check:
  -- an app under 40 counts as an "off-target" beatable spot.
  app_relevancy     jsonb not null default '{}'::jsonb,
  updated_at        timestamptz not null default now(),
  primary key (term, store, country)
);

alter table public.keyword_signals enable row level security;

create policy "public read keyword signals" on public.keyword_signals
  for select using (true);
-- Written from the user's own session by the metrics and inspect routes
-- (same as keyword_volume_history); the cron and workers use the service role.
create policy "authenticated insert keyword signals" on public.keyword_signals
  for insert to authenticated with check (true);
create policy "authenticated update keyword signals" on public.keyword_signals
  for update to authenticated using (true) with check (true);
