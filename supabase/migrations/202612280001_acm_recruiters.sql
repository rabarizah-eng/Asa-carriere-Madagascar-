create extension if not exists pgcrypto;

create table if not exists public.acm_recruiters (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  contact_name text not null,
  email text not null,
  phone text not null,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);

create unique index if not exists acm_recruiters_email_unique
  on public.acm_recruiters (lower(email));

create table if not exists public.acm_recruiter_offer_access (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.acm_recruiters(id) on delete cascade,
  offer_id uuid not null references public.acm_job_offers(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (recruiter_id, offer_id)
);

create table if not exists public.acm_recruiter_activation_keys (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.acm_recruiters(id) on delete cascade,
  offer_id uuid not null references public.acm_job_offers(id) on delete cascade,
  key_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.acm_cv_download_approvals (
  id uuid primary key default gen_random_uuid(),
  recruiter_id uuid not null references public.acm_recruiters(id) on delete cascade,
  offer_id uuid not null references public.acm_job_offers(id) on delete cascade,
  candidate_id uuid not null references public.acm_candidates(id) on delete cascade,
  document_id uuid not null references public.acm_candidate_documents(id) on delete cascade,
  approved_by uuid not null,
  approved_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

alter table public.acm_recruiters enable row level security;
alter table public.acm_recruiter_offer_access enable row level security;
alter table public.acm_recruiter_activation_keys enable row level security;
alter table public.acm_cv_download_approvals enable row level security;

revoke all on public.acm_recruiters from anon, authenticated;
revoke all on public.acm_recruiter_offer_access from anon, authenticated;
revoke all on public.acm_recruiter_activation_keys from anon, authenticated;
revoke all on public.acm_cv_download_approvals from anon, authenticated;

grant all on public.acm_recruiters to service_role;
grant all on public.acm_recruiter_offer_access to service_role;
grant all on public.acm_recruiter_activation_keys to service_role;
grant all on public.acm_cv_download_approvals to service_role;
