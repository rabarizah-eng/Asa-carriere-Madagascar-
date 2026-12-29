export function getMadagascarToday() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Indian/Antananarivo", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// A newly approved recruiter can enter before submitting the first offer.
// Once offers exist, keep access while an approved active offer remains,
// or while a non-expired offer is still awaiting ACM review.
export async function recruiterAccessState(supabase, recruiterId) {
  const { data: offers, error } = await supabase.from("acm_job_offers")
    .select("approval_status,is_active,deadline")
    .eq("recruiter_id", recruiterId);
  if (error) throw error;
  if (!offers || offers.length === 0) return { active: true, reason: "first_offer" };
  const today = getMadagascarToday();
  const active = offers.some(o =>
    (!o.deadline || o.deadline >= today) &&
    ((o.approval_status === "approved" && o.is_active === true) || o.approval_status === "pending")
  );
  return { active, reason: active ? "offer_available" : "all_offers_ended" };
}
