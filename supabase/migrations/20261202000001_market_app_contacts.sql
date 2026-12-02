-- Developer contact info for Android market_apps, backfilled by the
-- /api/cron/backfill-market-contacts cron from Play's app() detail call.
--
-- Kept out of market_apps on purpose: that table has public-read RLS, and a
-- harvested list of developer emails shouldn't be readable with the anon key.
-- RLS is enabled here with no policies, so only the service role can touch it.

create table market_app_contacts (
  market_app_id   uuid primary key references market_apps(id) on delete cascade,
  email           text,
  website         text,
  privacy_policy  text,
  fetched_at      timestamptz not null default now()
);

create index on market_app_contacts (email) where email is not null;

alter table market_app_contacts enable row level security;

-- Marks which apps the backfill has already attempted (whether or not it
-- found an email), so the cron doesn't keep retrying the same rows.
alter table market_apps add column contact_fetched_at timestamptz;

create index market_apps_contact_pending_idx
  on market_apps (last_seen_at desc)
  where store = 'android' and contact_fetched_at is null;
