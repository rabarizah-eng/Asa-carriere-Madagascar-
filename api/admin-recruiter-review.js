import { createSupabaseServerClient } from "./_lib/supabase-server.js";
import { randomBytes } from "node:crypto";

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

async function issueRecruiterKey(supabase, recruiter) {
  // The key is a long random Supabase Auth password. Supabase stores only
  // its password hash; ACM displays the plaintext once to the approving admin.
  const accessKey = "ACM-" + randomBytes(24).toString("base64url");
  let authUser = null;

  if (recruiter.auth_user_id) {
    const { data, error } = await supabase.auth.admin.updateUserById(
      recruiter.auth_user_id, { password: accessKey, email_confirm: true }
    );
    if (error) throw error;
    authUser = data.user;
  } else {
    const { data: listed, error: listError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) throw listError;
    authUser = (listed.users || []).find(u =>
      String(u.email || "").trim().toLowerCase() === recruiter.email.toLowerCase()
    ) || null;

    if (authUser) {
      const { data, error } = await supabase.auth.admin.updateUserById(
        authUser.id, { password: accessKey, email_confirm: true }
      );
      if (error) throw error;
      authUser = data.user;
    } else {
      const { data, error } = await supabase.auth.admin.createUser({
        email: recruiter.email, password: accessKey, email_confirm: true
      });
      if (error) throw error;
      authUser = data.user;
    }
  }
  if (!authUser?.id) throw new Error("Impossible de créer le compte sécurisé du recruteur.");

  const { data: approved, error: updateError } = await supabase.from("acm_recruiters")
    .update({
      status: "approved", auth_user_id: authUser.id,
      reviewed_at: new Date().toISOString(), reviewed_by: recruiter.reviewed_by
    })
    .eq("id", recruiter.id).eq("status", "pending")
    .select("id,company_name,status").maybeSingle();
  if (updateError) throw updateError;
  if (!approved) throw new Error("Demande recruteur introuvable ou déjà traitée.");

  return { item: approved, accessKey };
}

async function reissueRecruiterKey(supabase, recruiter) {
  const accessKey = "ACM-" + randomBytes(24).toString("base64url");
  let authUser = null;
  if (recruiter.auth_user_id) {
    const { data, error } = await supabase.auth.admin.updateUserById(recruiter.auth_user_id, {
      password: accessKey, email_confirm: true
    });
    if (error) throw error;
    authUser = data.user;
  } else {
    const { data: listed, error: listError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) throw listError;
    authUser = (listed.users || []).find(u =>
      String(u.email || "").trim().toLowerCase() === recruiter.email.toLowerCase()
    ) || null;
    if (authUser) {
      const { data, error } = await supabase.auth.admin.updateUserById(authUser.id, {
        password: accessKey, email_confirm: true
      });
      if (error) throw error;
      authUser = data.user;
    } else {
      const { data, error } = await supabase.auth.admin.createUser({
        email: recruiter.email, password: accessKey, email_confirm: true
      });
      if (error) throw error;
      authUser = data.user;
    }
  }
  if (!authUser?.id) throw new Error("Impossible de créer le compte sécurisé du recruteur.");
  const { error } = await supabase.from("acm_recruiters")
    .update({ auth_user_id: authUser.id, updated_at: new Date().toISOString() })
    .eq("id", recruiter.id).eq("status", "approved");
  if (error) throw error;
  return accessKey;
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
    if (!id || !["approve", "reject", "reissue_key"].includes(decision)) return res.status(400).json({ error: "Demande ou décision invalide." });

    if (kind === "recruiter" && decision === "reissue_key") {
      const { data: recruiter, error: lookupError } = await supabase.from("acm_recruiters")
        .select("id,company_name,email,status,auth_user_id")
        .ilike("email", id).eq("status", "approved").maybeSingle();
      if (lookupError) throw lookupError;
      if (!recruiter) return res.status(404).json({ error: "Aucun recruteur déjà approuvé ne correspond à cet email." });
      const accessKey = await reissueRecruiterKey(supabase, recruiter);
      return res.status(200).json({ success: true, access_key: accessKey, message: "Nouvelle clé créée. L’ancienne clé ne fonctionne plus." });
    }

    if (kind === "recruiter") {
      const { data: recruiter, error: lookupError } = await supabase.from("acm_recruiters")
        .select("id,company_name,email,status,auth_user_id")
        .eq("id", id).eq("status", "pending").maybeSingle();
      if (lookupError) throw lookupError;
      if (!recruiter) return res.status(404).json({ error: "Demande recruteur introuvable ou déjà traitée." });

      if (decision === "approve") {
        const result = await issueRecruiterKey(supabase, { ...recruiter, reviewed_by: auth.user.id });
        return res.status(200).json({
          success: true, item: result.item, access_key: result.accessKey,
          message: "Société approuvée. Copiez et transmettez cette clé au recruteur : elle ne sera plus affichée."
        });
      }

      const { data, error } = await supabase.from("acm_recruiters")
        .update({ status: "rejected", reviewed_at: new Date().toISOString(), reviewed_by: auth.user.id })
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
    return res.status(500).json({ error: error.message || "Impossible de traiter la validation pour le moment." });
  }
}
