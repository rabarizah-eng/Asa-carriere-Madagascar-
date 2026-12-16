-- Paramètres internes de l'application. Accès uniquement via le serveur (service role).
create table if not exists public.app_settings (
  setting_key text primary key,
  setting_value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
