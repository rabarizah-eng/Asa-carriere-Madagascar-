alter table public.candidates
  add column if not exists cover_letter_path text;
