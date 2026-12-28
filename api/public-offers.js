import { createClient } from "@supabase/supabase-js";

// Public, read-only endpoint. Never exposes the service-role key or draft offers.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(503).json({ error: "Service temporairement indisponible" });
  try {
    const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await supabase.from("acm_job_offers")
      .select("id,title,company,location,contract_type,deadline,description,required_diploma_text,desired_skills,created_at")
      .eq("is_active", true).eq("is_fictional", false)
      .or("deadline.is.null,deadline.gte." + today)
      .order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return res.status(200).json({ success: true, offers: data || [] });
  } catch (error) {
    console.error("ACM public offers:", error);
    return res.status(503).json({ error: "Offres temporairement indisponibles" });
  }
}
