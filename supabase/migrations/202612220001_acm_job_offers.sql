-- ACM job offers table. Existing candidate tables and data are untouched.
create table if not exists public.acm_job_offers (
 id uuid primary key default gen_random_uuid(), title text not null, company text not null, location text not null,
 contract_type text, deadline date, mandatory_diploma boolean not null default true,
 required_diploma_text text not null default '', required_diploma_keywords text[] not null default '{}',
 desired_experience_years integer, desired_skills text, description text,
 is_fictional boolean not null default true, is_active boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.acm_job_offers enable row level security;
-- No anonymous policies: public reads use the read-only server endpoint.
