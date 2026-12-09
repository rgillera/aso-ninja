-- "Ranked Over Time" for a keyword list (All Ranked Keywords page with a list
-- open): per date, how many distinct keywords from p_terms the app ranked
-- for. Same counting as the history part of keyword_ranked_summary
-- (20261007000003_keyword_ranked_summary_rpc.sql), limited to p_terms.
-- Returns one jsonb array, so PostgREST's row cap doesn't apply.
-- security invoker, so the caller's RLS still applies.
create or replace function public.keyword_ranked_history_for_terms(
  p_app_id text, p_store text, p_country text, p_terms text[]
)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'count', c) order by d), '[]'::jsonb)
  from (
    select k.recorded_on as d, count(distinct k.keyword)::int as c
    from public.keyword_rankings_history k
    where k.app_id = p_app_id and k.store = p_store and k.country = p_country
      and k.position is not null
      and k.keyword = any(p_terms)
    group by 1
  ) h;
$$;

grant execute on function public.keyword_ranked_history_for_terms(text, text, text, text[]) to authenticated, service_role;
