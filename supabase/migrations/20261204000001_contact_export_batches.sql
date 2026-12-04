-- Download log for the admin Developer Contacts page's 5k-row batch exports
-- (/admin/contacts/export?batch=N). Batch N is rows (N-1)*5000+1 .. N*5000 of
-- market_app_contacts with an email, ordered by fetched_at, so earlier batches
-- keep the same rows as the backfill adds more.
--
-- row_count is how many rows the batch had when it was last downloaded, so the
-- page can flag a partial last batch that has since grown.
-- Service role only, like market_app_contacts: RLS on, no policies.

create table contact_export_batches (
  batch          int primary key check (batch >= 1),
  row_count      int not null,
  exported_at    timestamptz not null default now()
);

alter table contact_export_batches enable row level security;
