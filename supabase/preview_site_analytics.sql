-- ACM site analytics: apply manually to a dedicated PREVIEW Supabase project only.
-- No candidate or candidate-document tables are modified.
create table if not exists public.acm_site_visits (
  id bigint generated always as identity primary key,
  visitor_hash text not null,
  page_path text not null default '/',
  viewed_at timestamptz not null default now()
);
create index if not exists acm_site_visits_viewed_at_idx on public.acm_site_visits (viewed_at);
create index if not exists acm_site_visits_visitor_hash_idx on public.acm_site_visits (visitor_hash);
alter table public.acm_site_visits enable row level security;

create or replace function public.acm_public_visit_stats()
returns table(total_views bigint, unique_visitors bigint)
language sql
security definer
set search_path = public
as $$
  select count(*)::bigint, count(distinct visitor_hash)::bigint
  from public.acm_site_visits;
$$;
revoke all on function public.acm_public_visit_stats() from public, anon, authenticated;
grant execute on function public.acm_public_visit_stats() to service_role;
