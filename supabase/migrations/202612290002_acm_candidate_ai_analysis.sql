-- Store the AI screening report with the application; existing rows remain compatible.
alter table public.acm_candidates
  add column if not exists ai_analysis jsonb;
