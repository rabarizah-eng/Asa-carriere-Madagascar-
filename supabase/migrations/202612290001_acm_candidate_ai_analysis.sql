-- Ajoute le rapport d'analyse IA sans modifier les candidatures existantes.
alter table public.acm_candidates
  add column if not exists ai_analysis jsonb;
