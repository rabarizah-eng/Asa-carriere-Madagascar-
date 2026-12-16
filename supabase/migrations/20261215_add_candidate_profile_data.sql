-- Asa & Carrière Madagascar: store structured CV extraction for authorized HR workflows.
-- This does not expose candidate data publicly; keep existing RLS policies in place.
alter table public.candidates
  add column if not exists profile_data jsonb;
