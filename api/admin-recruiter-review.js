import { createSupabaseServerClient } from "./_lib/supabase-server.js";

async function authorizeAdmin(req, supabase) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { status: 401, error: "Connexion requise." };
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { status: 401, error: "Session invalide." };
  const admin = String(process.env.ACM_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!admin || String(data.user.email || "").trim().toLowerCase() !== admin) {
    return { status: 403, error: "Accès administrateur non autorisé." };
  }
  return { user: data.user };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "PATCH"].includes(req.method)) {
    res.setHeader("Allow", "GET, PATCH");
    return res.status(405).json({ error: "Méthode non autorisée." });
  }
  try {
    const supabase = createSupabaseServerClient();
    const auth = await authorizeAdmin(req, supabase);
    if (auth.error) return res.status(auth.status).json({ error: auth.error });

    if (req.method === "GET") {
      const [recruiters, offers] = await Promise.all([
        supabase.from("acm_recruiters").select("id,company_name,contact_name,email,phone,status,created_at").eq("status", "pending").order("created_at", { ascending: false }),
        supabase.from("acm_job_offers").select("id,title,company,location,contract_type,deadline,description,desired_skills,approval_status,is_active,recruiter_id,created_at").eq("approval_status", "pending").order("created_at", { ascending: false })
      ]);
      if (recruiters.error) throw recruiters.error;
      if (offers.error) throw offers.error;
      return res.status(200).json({ success: true, recruiters: recruiters.data || [], offers: offers.data || [] });
    }

    const kind = String(req.body?.kind || "");
    const id = String(req.body?.id || "");
    const decision = String(req.body?.decision || "");
    if (!id || !["approve", "reject"].includes(decision)) return res.status(400).json({ error: "Demande ou décision invalide." });

    if (kind === "recruiter") {
      const status = decision === "approve" ? "approved" : "rejected";
      const { data, error } = await supabase.from("acm_recruiters")
        .update({ status, reviewed_at: new Date().toISOString(), reviewed_by: auth.user.id })
        .eq("id", id).eq("status", "pending")
        .select("id,company_name,status").maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Demande recruteur introuvable ou déjà traitée." });
      return res.status(200).json({ success: true, item: data });
    }

    if (kind === "offer") {
      const update = decision === "approve"
        ? { approval_status: "approved", is_fictional: false, is_active: true }
        : { approval_status: "rejected", is_active: false };
      const { data, error } = await supabase.from("acm_job_offers")
        .update(update).eq("id", id).eq("approval_status", "pending")
        .select("id,title,company,approval_status,is_active").maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Offre introuvable ou déjà traitée." });
      return res.status(200).json({ success: true, item: data });
    }
    return res.status(400).json({ error: "Type de demande invalide." });
  } catch (error) {
    console.error("ACM admin recruiter review:", error);
    return res.status(500).json({ error: "Impossible de traiter la validation pour le moment." });
  }
}
