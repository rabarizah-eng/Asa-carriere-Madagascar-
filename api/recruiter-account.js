import { createSupabaseServerClient } from "./_lib/supabase-server.js";
import { recruiterAccessState } from "./_lib/recruiter-access.js";
import { randomUUID } from "node:crypto";


async function registerRecruiter(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Méthode non autorisée" }); }
  const companyName = String(req.body?.companyName || "").trim().slice(0, 180);
  const contactName = String(req.body?.contactName || "").trim().slice(0, 160);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 254);
  const phone = String(req.body?.phone || "").trim().slice(0, 50);
  if (!companyName || !contactName || !/^\\S+@\\S+\\.\\S+$/.test(email) || !phone) {
    return res.status(400).json({ error: "Société, responsable, email valide et téléphone sont obligatoires." });
  }
  try {
    const supabase = createSupabaseServerClient();
    const { data: existing, error: lookupError } = await supabase.from("acm_recruiters").select("id,status").ilike("email", email).maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) return res.status(409).json({ error: "Une inscription existe déjà avec cette adresse email. Contactez ACM si vous avez besoin d'aide." });
    const { error } = await supabase.from("acm_recruiters").insert({
      id: randomUUID(), company_name: companyName, contact_name: contactName, email, phone, status: "pending"
    });
    if (error) throw error;
    return res.status(201).json({ success: true, status: "pending", notifications: "deferred", message: "Inscription enregistrée. Votre demande est en attente de validation par l’équipe ACM." });
  } catch (error) {
    console.error("ACM recruiter registration:", error);
    return res.status(500).json({ error: error.message || "Impossible d'enregistrer l'inscription." });
  }
}

export default async function handler(req, res) {
  const mode = req.query?.mode || new URL(req.url, `https://${req.headers.host || "localhost"}`).searchParams.get("mode");
  if (mode === "registration") return registerRecruiter(req, res);
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Méthode non autorisée." });
  }
  try {
    const supabase = createSupabaseServerClient();
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Connexion requise." });
    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authData.user || !authData.user.email) return res.status(401).json({ error: "Session invalide." });

    const email = authData.user.email.trim().toLowerCase();
    const { data: recruiter, error } = await supabase.from("acm_recruiters")
      .select("id,company_name,status,auth_user_id")
      .ilike("email", email)
      .maybeSingle();
    if (error) throw error;
    if (!recruiter) return res.status(403).json({ error: "Aucune inscription recruteur ne correspond à cette adresse email." });
    if (recruiter.status !== "approved") return res.status(403).json({ error: "Votre inscription est encore en attente de validation par ACM." });
    if (recruiter.auth_user_id && recruiter.auth_user_id !== authData.user.id) {
      return res.status(409).json({ error: "Un compte est déjà associé à cette société. Contactez ACM." });
    }
    if (!recruiter.auth_user_id) {
      const { error: updateError } = await supabase.from("acm_recruiters")
        .update({ auth_user_id: authData.user.id, updated_at: new Date().toISOString() })
        .eq("id", recruiter.id).eq("status", "approved").is("auth_user_id", null);
      if (updateError) throw updateError;
    }

    const access = await recruiterAccessState(supabase, recruiter.id);
    if (!access.active) {
      return res.status(403).json({ error: "Votre clé recruteur est désactivée : toutes vos offres sont terminées ou expirées. Contactez ACM pour demander sa réactivation." });
    }
    return res.status(200).json({ success: true, recruiter: { id: recruiter.id, company_name: recruiter.company_name } });
  } catch (error) {
    console.error("ACM recruiter account link:", error);
    return res.status(500).json({ error: "Impossible de vérifier votre accès recruteur." });
  }
}
