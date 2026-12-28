import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

function getClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuration statistique Preview manquante");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export default async function handler(req, res) {
  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  try {
    const supabase = getClient();
    if (req.method === "POST") {
      const visitorId = String(req.body?.visitorId || "");
      const pagePath = String(req.body?.pagePath || "/").slice(0, 160);
      if (!/^[0-9a-f-]{36}$/i.test(visitorId)) {
        return res.status(400).json({ error: "Identifiant visiteur invalide" });
      }
      const secret = process.env.ACM_VISITOR_HASH_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
      const visitorHash = createHash("sha256").update(secret + ":" + visitorId).digest("hex");
      const { error } = await supabase.from("acm_site_visits").insert({
        visitor_hash: visitorHash,
        page_path: pagePath.startsWith("/") ? pagePath : "/"
      });
      if (error) throw error;
    }
    const { data, error } = await supabase.rpc("acm_public_visit_stats");
    if (error) throw error;
    const stats = Array.isArray(data) ? data[0] : data;
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      totalViews: Number(stats?.total_views || 0),
      uniqueVisitors: Number(stats?.unique_visitors || 0)
    });
  } catch (error) {
    console.error("ACM site analytics:", error);
    return res.status(503).json({ error: "Statistiques momentanément indisponibles" });
  }
}
