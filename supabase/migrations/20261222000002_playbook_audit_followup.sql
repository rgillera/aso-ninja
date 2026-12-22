-- Free-audit follow-up, sent once a few days after the playbook email
-- (app/api/cron/send-playbook-followups). Null = not sent yet.
alter table playbook_downloads add column if not exists audit_email_sent_at timestamptz;

create index if not exists playbook_downloads_followup_pending
  on playbook_downloads (created_at)
  where audit_email_sent_at is null;
