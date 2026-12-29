import { createSupabaseServerClient, getSupabaseServerKey } from "./_lib/supabase-server.js";
import { createHash } from "node:crypto";

function getClient() {
  return createSupabaseServerClient();
}

export default async function handler(req, res) {
  const route = req.query?.route || new URL(req.url, `https://${req.headers.host || "localhost"}`).searchParams.get("route");

  // Keep the public Supabase configuration endpoint without a separate
  // Serverless Function. Vercel rewrites /api/config to this handler.
  if (route === "config") {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ error: "Méthode non autorisée" });
    }
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return res.status(503).json({ error: "Configuration Supabase publique indisponible." });
    return res.status(200).json({ url, key });
  }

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
      const secret = process.env.ACM_VISITOR_HASH_SECRET || getSupabaseServerKey();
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
