import { createSupabaseServerClient } from "./_lib/supabase-server.js";

function getMadagascarToday() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Indian/Antananarivo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// Public, read-only endpoint. Never exposes the service-role key or draft offers.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  try {
    const supabase = createSupabaseServerClient();
    // Deadlines follow Madagascar local calendar dates, not UTC dates.
    const today = getMadagascarToday();
    const { data, error } = await supabase.from("acm_job_offers")
      .select("id,title,company,location,contract_type,deadline,description,required_diploma_text,desired_skills,created_at")
      .eq("is_active", true).eq("is_fictional", false).eq("approval_status", "approved")
      .or("deadline.is.null,deadline.gte." + today)
      .order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return res.status(200).json({ success: true, offers: data || [] });
  } catch (error) {
    console.error("ACM public offers:", error);
    return res.status(503).json({ error: "Offres temporairement indisponibles" });
  }
}
