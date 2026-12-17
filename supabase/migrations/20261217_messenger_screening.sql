-- Asa & Carrière Madagascar — Messenger screening prototype
-- Run once in Supabase SQL Editor before configuring the Meta webhook.

create table if not exists public.acm_job_offers (
  id uuid primary key,
  title text not null,
  company text not null,
  location text not null,
  contract_type text,
  deadline date,
  mandatory_diploma boolean not null default true,
  required_diploma_text text not null,
  required_diploma_keywords text[] not null default '{}',
  desired_experience_years numeric,
  desired_skills text,
  description text,
  is_fictional boolean not null default true,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.acm_messenger_sessions (
  psid text primary key,
  offer_id uuid references public.acm_job_offers(id) on delete set null,
  current_step text not null default 'diploma',
  answers jsonb not null default '{}'::jsonb,
  screening_status text not null default 'in_progress'
    check (screening_status in ('in_progress','prequalified','blocked','human_review')),
  updated_at timestamptz not null default now()
);

create table if not exists public.acm_messenger_events (
  message_id text primary key,
  received_at timestamptz not null default now()
);

alter table public.acm_job_offers enable row level security;
alter table public.acm_messenger_sessions enable row level security;
alter table public.acm_messenger_events enable row level security;

-- Demo offer: intentionally fictional and inactive for public recruitment.
insert into public.acm_job_offers (
  id, title, company, location, contract_type, deadline,
  mandatory_diploma, required_diploma_text, required_diploma_keywords,
  desired_experience_years, desired_skills, description, is_fictional, is_active
) values (
  '7a1c6e50-3e1a-4e90-9d2a-202612170001',
  'Technicien de Maintenance – Test',
  'Société Démo Madagascar',
  'Toamasina',
  'CDI (simulation)',
  '2026-12-31',
  true,
  'DTS ou BTS en Génie mécanique / Maintenance industrielle',
  array['DTS','BTS'],
  2,
  'Diagnostic, entretien préventif et sécurité',
  'OFFRE FICTIVE – TEST. Aucune candidature réelle attendue.',
  true,
  false
)
on conflict (id) do update set
  title = excluded.title,
  company = excluded.company,
  location = excluded.location,
  contract_type = excluded.contract_type,
  deadline = excluded.deadline,
  mandatory_diploma = excluded.mandatory_diploma,
  required_diploma_text = excluded.required_diploma_text,
  required_diploma_keywords = excluded.required_diploma_keywords,
  desired_experience_years = excluded.desired_experience_years,
  desired_skills = excluded.desired_skills,
  description = excluded.description,
  is_fictional = true,
  is_active = false;
