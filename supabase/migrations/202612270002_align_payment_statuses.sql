-- Align CV request statuses with the admin-reviewed Messenger payment workflow.
-- Keep legacy values for existing records while accepting the exact values used by api/webhook.js.
-- Safe to re-run: replace the generated status check constraint by name.
alter table public.acm_cv_requests
  drop constraint if exists acm_cv_requests_status_check;

alter table public.acm_cv_requests
  add constraint acm_cv_requests_status_check
  check (
    status in (
      'pending_admin',
      'awaiting_payment',
      'payment_submitted_ok',
      'paid_ok',
      'payment_submitted',
      'payment_received',
      'paid',
      'in_progress',
      'completed',
      'rejected'
    )
  );
