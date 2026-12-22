-- Emails collected by the homepage playbook section
-- (features/portal/PortalPlaybook.tsx). One row per address; the playbook
-- email is sent only when the row is first created.
create table playbook_downloads (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

-- No policies: only the service-role client in requestPlaybookAction writes it.
alter table playbook_downloads enable row level security;
