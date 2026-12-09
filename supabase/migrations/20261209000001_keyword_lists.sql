-- Keyword lists: user-named groups of an app's tracked keywords
-- (Keyword Research's list selector). A keyword can sit in any number of
-- lists; lists never track or untrack anything themselves.

create table keyword_lists (
  id         uuid primary key default gen_random_uuid(),
  app_id     uuid not null references apps(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  color      text not null default 'indigo',
  created_at timestamptz not null default now()
);

create index on keyword_lists (app_id);

create table keyword_list_items (
  list_id    uuid not null references keyword_lists(id) on delete cascade,
  keyword_id uuid not null references keywords(id) on delete cascade,
  added_at   timestamptz not null default now(),
  primary key (list_id, keyword_id)
);

create index on keyword_list_items (keyword_id);

alter table keyword_lists enable row level security;
alter table keyword_list_items enable row level security;

-- Any workspace member, same as app_keywords and app_competitors.
create policy "workspace members can manage keyword lists"
  on keyword_lists for all
  using (app_id in (select id from apps where workspace_id = any(get_my_workspace_ids())))
  with check (app_id in (select id from apps where workspace_id = any(get_my_workspace_ids())));

create policy "workspace members can manage keyword list items"
  on keyword_list_items for all
  using (list_id in (
    select l.id from keyword_lists l
    join apps a on a.id = l.app_id
    where a.workspace_id = any(get_my_workspace_ids())
  ))
  with check (list_id in (
    select l.id from keyword_lists l
    join apps a on a.id = l.app_id
    where a.workspace_id = any(get_my_workspace_ids())
  ));

-- Untracking a keyword from an app takes it out of that app's lists too.
-- The keywords row is workspace-wide and can outlive the unlink (another app
-- still tracks it), so the FK cascade alone would leave it behind here.
create or replace function remove_untracked_from_keyword_lists()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from keyword_list_items i
  using keyword_lists l
  where i.list_id = l.id
    and l.app_id = old.app_id
    and i.keyword_id = old.keyword_id;
  return old;
end;
$$;

create trigger trg_remove_untracked_from_keyword_lists
  after delete on app_keywords
  for each row execute function remove_untracked_from_keyword_lists();
