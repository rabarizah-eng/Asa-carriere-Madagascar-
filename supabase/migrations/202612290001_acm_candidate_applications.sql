-- Candidate applications linked to a published job offer and its owning recruiter.
-- Existing admin-created candidates remain valid; new columns are nullable for compatibility.
alter table public.acm_candidates
  add column if not exists auth_user_id uuid references auth.users(id) on delete set null,
  add column if not exists offer_id uuid references public.acm_job_offers(id) on delete set null,
  add column if not exists recruiter_id uuid references public.acm_recruiters(id) on delete set null;

create index if not exists acm_candidates_auth_user_id_idx on public.acm_candidates(auth_user_id);
create index if not exists acm_candidates_offer_id_idx on public.acm_candidates(offer_id);
create index if not exists acm_candidates_recruiter_id_idx on public.acm_candidates(recruiter_id);

-- Server-side service role is the only writer/reader; candidate CVs stay in private storage.
grant select, insert, update, delete on public.acm_candidates to service_role;
grant select, insert, update, delete on public.acm_candidate_documents to service_role;
