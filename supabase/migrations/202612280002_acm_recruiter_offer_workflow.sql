-- Recruiter-owned job offers with explicit ACM admin approval.
-- Existing offers remain approved to preserve their current publication workflow.
alter table public.acm_recruiters
  add column if not exists auth_user_id uuid unique references auth.users(id) on delete set null;

alter table public.acm_job_offers
  add column if not exists recruiter_id uuid references public.acm_recruiters(id) on delete set null,
  add column if not exists approval_status text not null default 'approved'
    check (approval_status in ('pending', 'approved', 'rejected'));

create index if not exists acm_job_offers_recruiter_id_idx
  on public.acm_job_offers (recruiter_id);

create index if not exists acm_job_offers_approval_status_idx
  on public.acm_job_offers (approval_status);

-- Recruiter submissions are never public until an administrator approves them.
-- Existing records keep the default 'approved' status.
