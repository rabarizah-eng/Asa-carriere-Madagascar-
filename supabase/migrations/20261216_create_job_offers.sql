create table if not exists public.job_offers (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  company text,
  location text,
  contract_type text,
  description text,
  application_url text,
  contact_email text,
  deadline date not null,
  status text not null default 'active' check (status in ('active', 'draft')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists job_offers_deadline_idx on public.job_offers (deadline);
create index if not exists job_offers_created_at_idx on public.job_offers (created_at desc);
alter table public.job_offers enable row level security;
-- All reads and writes go through the server API using the service-role key.
-- No anon/authenticated policies are created, so the table is not directly exposed.
