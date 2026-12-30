import { createSupabaseServerClient, getSupabaseServerKey } from "./_lib/supabase-server.js";
import { createHash } from "node:crypto";

function getClient() {
  return createSupabaseServerClient();
}

function todayMG() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Indian/Antananarivo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

async function requireAdmin(req, supabase) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return "Connexion requise";
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return "Session invalide";
  const adminEmail = (process.env.ACM_ADMIN_EMAIL || "").trim().toLowerCase();
  return adminEmail && (data.user.email || "").toLowerCase() === adminEmail
    ? null
    : "Accès administrateur non autorisé";
}

function cleanAd(body = {}) {
  const title = String(body.title || "").trim();
  const advertiser = String(body.advertiser || "").trim();
  const description = String(body.description || "").trim();
  const image_url = String(body.image_url || "").trim();
  const target_url = String(body.target_url || "").trim();
  const start_date = String(body.start_date || "").slice(0, 10);
  const end_date = String(body.end_date || "").slice(0, 10);
  const placement = String(body.placement || "partenaires");
  if (!title || !advertiser) throw new Error("Le titre et l’annonceur sont obligatoires.");
  for (const url of [image_url, target_url]) {
    if (url && !/^https:\/\//i.test(url)) throw new Error("Les liens doivent commencer par https://");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start_date) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(end_date) ||
      end_date < start_date) {
    throw new Error("Vérifiez les dates de début et de fin.");
  }
  if (!["partenaires", "accueil"].includes(placement)) throw new Error("Emplacement invalide.");
  return {
    title: title.slice(0, 160),
    advertiser: advertiser.slice(0, 160),
    description: description.slice(0, 2000),
    image_url,
    target_url,
    start_date,
    end_date,
    placement,
    is_active: body.is_active === true
  };
}

async function handleAdvertisements(req, res, supabase, mode) {
  if (mode === "public") {
    if (req.method !== "GET") return res.status(405).json({ error: "Méthode non autorisée" });
    const today = todayMG();
    const { data, error } = await supabase
      .from("acm_advertisements")
      .select("id,title,advertiser,description,image_url,target_url,placement,start_date,end_date")
      .eq("is_active", true)
      .lte("start_date", today)
      .gte("end_date", today)
      .order("created_at", { ascending: false });
    if (error) throw error;
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json({ success: true, advertisements: data || [] });
  }

  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, PATCH, DELETE");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  const denied = await requireAdmin(req, supabase);
  if (denied) {
    return res.status(denied === "Connexion requise" || denied === "Session invalide" ? 401 : 403)
      .json({ error: denied });
  }

  if (req.method === "GET") {
    const { data, error } = await supabase
      .from("acm_advertisements")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return res.status(200).json({ success: true, advertisements: data || [] });
  }

  if (req.method === "POST") {
    const row = cleanAd(req.body);
    const { data, error } = await supabase.from("acm_advertisements").insert(row).select("*").single();
    if (error) throw error;
    return res.status(201).json({ success: true, advertisement: data });
  }

  const id = String(req.body?.id || req.query?.id || "");
  if (!id) return res.status(400).json({ error: "Identifiant manquant" });

  if (req.method === "DELETE") {
    const { error } = await supabase.from("acm_advertisements").delete().eq("id", id);
    if (error) throw error;
    return res.status(200).json({ success: true });
  }

  const row = cleanAd(req.body);
  const { data, error } = await supabase
    .from("acm_advertisements")
    .update(row)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return res.status(200).json({ success: true, advertisement: data });
}

export default async function handler(req, res) {
  const url = new URL(req.url, `https://${req.headers.host || "localhost"}`);
  const route = req.query?.route || url.searchParams.get("route");
  const mode = req.query?.mode || url.searchParams.get("mode");

  // The /api/config and /api/advertisements paths share this function
  // so the project stays within the Vercel Hobby Serverless Function limit.
  if (route === "config") {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ error: "Méthode non autorisée" });
    }
    const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !key) {
      return res.status(503).json({ error: "Configuration Supabase publique indisponible." });
    }
    return res.status(200).json({ url: supabaseUrl, key });
  }

  if (route === "ads" || mode === "public") {
    try {
      return await handleAdvertisements(req, res, getClient(), mode);
    } catch (error) {
      console.error("ACM advertisements:", error);
      return res.status(500).json({
        error: "Gestion des publicités indisponible. Vérifiez la migration acm_advertisements."
      });
    }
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
