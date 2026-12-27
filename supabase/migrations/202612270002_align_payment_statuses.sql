-- Align CV request statuses with the admin-reviewed payment workflow.
-- Safe to re-run: replace the generated status check constraint by name.
alter table public.acm_cv_requests
  drop constraint if exists acm_cv_requests_status_check;

alter table public.acm_cv_requests
  add constraint acm_cv_requests_status_check
  check (
    status in (
      'pending_admin',
      'awaiting_payment',
      'payment_submitted',
      'payment_received',
      'paid',
      'in_progress',
      'completed',
      'rejected'
    )
  );
