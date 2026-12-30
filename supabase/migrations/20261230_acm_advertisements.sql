create table if not exists public.acm_advertisements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  advertiser text not null,
  description text not null default '',
  image_url text not null default '',
  target_url text not null default '',
  placement text not null default 'partenaires' check (placement in ('partenaires','accueil')),
  start_date date not null,
  end_date date not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  constraint acm_advertisements_dates_check check (end_date >= start_date)
);
alter table public.acm_advertisements enable row level security;
revoke all on public.acm_advertisements from anon, authenticated;
grant select, insert, update, delete on public.acm_advertisements to service_role;
