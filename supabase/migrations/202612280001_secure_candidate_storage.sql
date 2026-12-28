-- ACM secure candidate storage. Idempotent so existing tables are preserved.
create extension if not exists pgcrypto;

create table if not exists public.acm_candidates (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text,
  phone text,
  desired_position text not null,
  notes text,
  extracted_text text not null default '',
  status text not null default 'À vérifier',
  created_at timestamptz not null default now()
);

create table if not exists public.acm_candidate_documents (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.acm_candidates(id) on delete cascade,
  original_filename text not null,
  storage_path text not null unique,
  mime_type text,
  file_size bigint not null default 0,
  document_type text not null default 'CV',
  created_at timestamptz not null default now()
);

alter table public.acm_candidates enable row level security;
alter table public.acm_candidate_documents enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'candidate-documents',
  'candidate-documents',
  false,
  2097152,
  array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update
set public = false, file_size_limit = 2097152,
    allowed_mime_types = excluded.allowed_mime_types;
