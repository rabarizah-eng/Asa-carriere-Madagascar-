import { createSupabaseServerClient } from "./_lib/supabase-server.js";
import { recruiterAccessState } from "./_lib/recruiter-access.js";
import { randomUUID } from "node:crypto";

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

function normalize(body = {}) {
  const title = String(body.title || "").trim();
  const company = String(body.company || "").trim();
  const location = String(body.location || "").trim();
  if (!title || !company || !location) throw new Error("Intitulé, entreprise et lieu sont obligatoires.");
  const deadline = body.deadline ? String(body.deadline).slice(0, 10) : null;
  if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw new Error("Date limite invalide.");
  if (deadline && deadline < getMadagascarToday()) throw new Error("La date limite doit être aujourd’hui ou une date future.");
  return {
    title: title.slice(0, 180),
    company: company.slice(0, 180),
    location: location.slice(0, 180),
    contract_type: String(body.contract_type || "").trim().slice(0, 100) || null,
    deadline,
    mandatory_diploma: body.mandatory_diploma !== false,
    required_diploma_text: String(body.required_diploma_text || "").trim().slice(0, 3000),
    desired_skills: String(body.desired_skills || "").trim().slice(0, 3000) || null,
    description: String(body.description || "").trim().slice(0, 10000) || null
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, PATCH, DELETE");
    return res.status(405).json({ error: "Méthode non autorisée." });
  }

  try {
    const supabase = createSupabaseServerClient();
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Connexion requise." });

    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authData.user) return res.status(401).json({ error: "Session invalide. Reconnectez-vous." });

    const { data: recruiter, error: recruiterError } = await supabase
      .from("acm_recruiters")
      .select("id,company_name,status")
      .eq("auth_user_id", authData.user.id)
      .maybeSingle();
    if (recruiterError) throw recruiterError;
    if (!recruiter || recruiter.status !== "approved") {
      return res.status(403).json({ error: "Votre espace recruteur n’est pas encore activé." });
    }
    const access = await recruiterAccessState(supabase, recruiter.id);
    if (!access.active) return res.status(403).json({ error: "Votre clé recruteur est désactivée : toutes vos offres sont terminées ou expirées. Contactez ACM pour demander sa réactivation." });

    if (req.method === "GET") {
      const { data, error } = await supabase.from("acm_job_offers")
        .select("id,title,company,location,contract_type,deadline,required_diploma_text,description,desired_skills,approval_status,is_active,created_at")
        .eq("recruiter_id", recruiter.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return res.status(200).json({ success: true, offers: data || [] });
    }

    if (req.method === "POST") {
      const offer = normalize(req.body);
      const { data, error } = await supabase.from("acm_job_offers").insert({
        id: randomUUID(),
        ...offer,
        recruiter_id: recruiter.id,
        is_fictional: false,
        is_active: false,
        approval_status: "pending"
      }).select("id,title,company,location,contract_type,deadline,description,desired_skills,approval_status,is_active,created_at").single();
      if (error) throw error;
      return res.status(201).json({ success: true, offer: data, message: "Offre transmise à ACM pour validation. Elle n’est pas encore publiée." });
    }

    const id = String(req.body?.id || req.query?.id || "");
    if (!id) return res.status(400).json({ error: "Identifiant d’offre manquant." });
    const { data: owned, error: ownedError } = await supabase.from("acm_job_offers")
      .select("id,approval_status")
      .eq("id", id)
      .eq("recruiter_id", recruiter.id)
      .maybeSingle();
    if (ownedError) throw ownedError;
    if (!owned) return res.status(404).json({ error: "Offre introuvable." });
    if (owned.approval_status !== "pending") {
      return res.status(409).json({ error: "Seules les offres en attente peuvent être modifiées ou supprimées. Contactez ACM pour toute correction après validation." });
    }

    if (req.method === "DELETE") {
      const { error } = await supabase.from("acm_job_offers").delete().eq("id", id).eq("recruiter_id", recruiter.id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    const offer = normalize(req.body);
    const { data, error } = await supabase.from("acm_job_offers")
      .update({ ...offer, is_active: false, approval_status: "pending" })
      .eq("id", id)
      .eq("recruiter_id", recruiter.id)
      .select("id,title,company,location,contract_type,deadline,description,desired_skills,approval_status,is_active,created_at")
      .single();
    if (error) throw error;
    return res.status(200).json({ success: true, offer: data, message: "Modifications enregistrées. L’offre reste en attente de validation." });
  } catch (error) {
    console.error("ACM recruiter offers API:", error);
    const message = error?.message || "";
    if (message.includes("obligatoires") || message.includes("invalide") || message.includes("future") || message.includes("aujourd’hui")) {
      return res.status(400).json({ error: message });
    }
    return res.status(500).json({ error: "Impossible de traiter cette offre pour le moment." });
  }
}
