-- ACM Messenger CV + Lettre request workflow (Preview rollout)
create table if not exists public.acm_messenger_sessions (
  psid text primary key,
  stage text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.acm_cv_requests (
  id uuid primary key default gen_random_uuid(),
  psid text not null,
  full_name text not null,
  email text,
  phone text not null,
  desired_position text not null,
  notes text,
  status text not null default 'pending_admin'
    check (status in ('pending_admin','awaiting_payment','payment_received','in_progress','completed','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  payment_verified_at timestamptz
);
alter table public.acm_messenger_sessions enable row level security;
alter table public.acm_cv_requests enable row level security;
-- Access is server-side only through the Supabase service role key.
-- Do not add public policies to these tables.
