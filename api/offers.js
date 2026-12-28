import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

function getClient() {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const legacyNameKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key = secretKey || legacyNameKey;
  const keyKind = !key ? "missing" : key.startsWith("sb_secret_") ? "sb_secret" : key.startsWith("sb_publishable_") ? "sb_publishable" : key.startsWith("eyJ") ? "legacy_jwt" : "other";
  console.info("ACM offers Supabase key diagnostic:", {
    selectedVariable: secretKey ? "SUPABASE_SECRET_KEY" : legacyNameKey ? "SUPABASE_SERVICE_ROLE_KEY" : "none",
    keyKind
  });
  if (!url || !key) throw new Error("Configuration Supabase serveur manquante");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function authorize(req, supabase) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { status: 401, error: "Connexion requise" };
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { status: 401, error: "Session invalide. Reconnectez-vous." };
  const adminEmail = (process.env.ACM_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!adminEmail || (data.user.email || "").trim().toLowerCase() !== adminEmail) {
    return { status: 403, error: "Accès administrateur non autorisé" };
  }
  return { user: data.user };
}

function normalize(body = {}) {
  const title = String(body.title || "").trim();
  const company = String(body.company || "").trim();
  const location = String(body.location || "").trim();
  if (!title || !company || !location) throw new Error("Intitulé, entreprise et lieu sont obligatoires.");
  const fictional = body.is_fictional !== false;
  const active = body.is_active === true && !fictional;
  const deadline = body.deadline ? String(body.deadline).slice(0, 10) : null;
  if (deadline && !/^\\d{4}-\\d{2}-\\d{2}$/.test(deadline)) throw new Error("Date limite invalide.");
  return {
    title: title.slice(0, 180),
    company: company.slice(0, 180),
    location: location.slice(0, 180),
    contract_type: String(body.contract_type || "").trim().slice(0, 100) || null,
    deadline,
    mandatory_diploma: body.mandatory_diploma !== false,
    required_diploma_text: String(body.required_diploma_text || "").trim().slice(0, 3000),
    required_diploma_keywords: Array.isArray(body.required_diploma_keywords) ? body.required_diploma_keywords.map(x => String(x).trim()).filter(Boolean).slice(0, 30) : [],
    desired_experience_years: body.desired_experience_years == null || body.desired_experience_years === "" ? null : Math.max(0, Math.min(60, Number(body.desired_experience_years) || 0)),
    desired_skills: String(body.desired_skills || "").trim().slice(0, 3000) || null,
    description: String(body.description || "").trim().slice(0, 10000) || null,
    is_fictional: fictional,
    is_active: active
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, PATCH, DELETE");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  try {
    const supabase = getClient();
    const auth = await authorize(req, supabase);
    if (auth.error) return res.status(auth.status).json({ error: auth.error });

    if (req.method === "GET") {
      const { data, error } = await supabase.from("acm_job_offers").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return res.status(200).json({ success: true, offers: data || [] });
    }

    if (req.method === "POST") {
      const offer = normalize(req.body);
      const { data, error } = await supabase.from("acm_job_offers").insert({ id: randomUUID(), ...offer }).select("*").single();
      if (error) throw error;
      return res.status(201).json({ success: true, offer: data });
    }

    const id = String(req.body?.id || req.query?.id || "");
    if (!id) return res.status(400).json({ error: "Identifiant d’offre manquant" });
    if (req.method === "DELETE") {
      const { error } = await supabase.from("acm_job_offers").delete().eq("id", id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }
    const offer = normalize(req.body);
    const { data, error } = await supabase.from("acm_job_offers").update(offer).eq("id", id).select("*").single();
    if (error) throw error;
    return res.status(200).json({ success: true, offer: data });
  } catch (error) {
    console.error("ACM offers API:", error);
    const message = error?.message || "";
    if (message.includes("obligatoires") || message.includes("invalide")) return res.status(400).json({ error: message });
    if (error?.code === "PGRST116") return res.status(404).json({ error: "Offre introuvable" });
    return res.status(500).json({ error: "Impossible d’enregistrer les offres. Vérifiez que la migration acm_job_offers est installée." });
  }
}