-- Asa & Carrière Madagascar : tables isolées pour la nouvelle version.
-- Ce script ne supprime ni ne modifie les anciennes tables.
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

-- Les accès passent uniquement par l'API serveur authentifiée.
-- Ne créez pas de politique publique pour ces deux tables.
