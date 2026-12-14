-- Tracks the free-audit emails sent by hand from Super Admin → Audit Outreach
-- (features/admin/AdminOutreachPage.tsx). One row per user once the first
-- email is marked as sent; each step keeps its time, null = not done.
create table free_audit_outreach (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  emailed_at     timestamptz,
  followed_up_at timestamptz,
  replied_at     timestamptz,
  updated_at     timestamptz not null default now()
);

-- No policies: only the service-role client behind the super admin check
-- reads or writes it.
alter table free_audit_outreach enable row level security;
