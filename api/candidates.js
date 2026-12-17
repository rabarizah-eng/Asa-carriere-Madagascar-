import { createClient } from "@supabase/supabase-js";

function getAdminClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuration Supabase serveur manquante");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function authorize(req, supabase) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { error: "Connexion requise", status: 401 };
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { error: "Session invalide. Reconnectez-vous.", status: 401 };
  const adminEmail = (process.env.ACM_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!adminEmail || (data.user.email || "").toLowerCase() !== adminEmail) {
    return { error: "Accès administrateur non autorisé", status: 403 };
  }
  return { user: data.user };
}

export default async function handler(req, res) {
  if (!["GET", "POST", "PATCH"].includes(req.method)) return res.status(405).json({ error: "Méthode non autorisée" });

  let supabase;
  try {
    supabase = getAdminClient();
    const auth = await authorize(req, supabase);
    if (auth.error) return res.status(auth.status).json({ error: auth.error });

    if (req.method === "PATCH") {
      const { candidateId, status } = req.body || {};
      const allowedStatuses = ["À vérifier", "Présélectionné", "Retenu", "Refusé"];
      if (!candidateId || !allowedStatuses.includes(status)) {
        return res.status(400).json({ error: "Candidat ou statut invalide" });
      }
      const { data, error } = await supabase
        .from("acm_candidates")
        .update({ status })
        .eq("id", candidateId)
        .select("id, status")
        .single();
      if (error) throw error;
      return res.status(200).json({ success: true, candidate: data });
    }

    if (req.method === "GET") {
      const { data, error } = await supabase
        .from("acm_candidates")
        .select("id, full_name, email, phone, desired_position, notes, status, extracted_text, created_at, acm_candidate_documents(id, original_filename, storage_path, mime_type, file_size)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      for (const candidate of (data || [])) {
        for (const doc of (candidate.acm_candidate_documents || [])) {
          const { data: signed, error: signedError } = await supabase.storage
            .from("candidate-documents").createSignedUrl(doc.storage_path, 300);
          doc.signed_url = signedError ? null : signed.signedUrl;
        }
      }
      return res.status(200).json({ success: true, candidates: data || [] });
    }

    const {
      fullName, email, phone, desiredPosition, notes, extractedText,
      filename, mimeType, fileBase64
    } = req.body || {};

    if (!fullName || !desiredPosition || !filename || !fileBase64 || !extractedText) {
      return res.status(400).json({ error: "Informations obligatoires ou fichier manquants" });
    }

    const buffer = Buffer.from(fileBase64, "base64");
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) {
      return res.status(413).json({ error: "Le CV doit peser au maximum 2 Mo" });
    }
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
    const candidateId = crypto.randomUUID();
    const storagePath = "candidates/" + candidateId + "/" + safeName;

    const { error: uploadError } = await supabase.storage
      .from("candidate-documents")
      .upload(storagePath, buffer, {
        contentType: mimeType || "application/octet-stream",
        upsert: false
      });
    if (uploadError) throw uploadError;

    const { data: candidate, error: candidateError } = await supabase
      .from("acm_candidates")
      .insert({
        id: candidateId,
        full_name: String(fullName).trim(),
        email: email ? String(email).trim() : null,
        phone: phone ? String(phone).trim() : null,
        desired_position: String(desiredPosition).trim(),
        notes: notes ? String(notes).trim() : null,
        extracted_text: String(extractedText).slice(0, 100000),
        status: "À vérifier"
      })
      .select("id, full_name, desired_position, created_at")
      .single();

    if (candidateError) {
      await supabase.storage.from("candidate-documents").remove([storagePath]);
      throw candidateError;
    }

    const { error: documentError } = await supabase
      .from("acm_candidate_documents")
      .insert({
        candidate_id: candidateId,
        original_filename: filename,
        storage_path: storagePath,
        mime_type: mimeType || null,
        file_size: buffer.length,
        document_type: "CV"
      });

    if (documentError) {
      await supabase.from("acm_candidates").delete().eq("id", candidateId);
      await supabase.storage.from("candidate-documents").remove([storagePath]);
      throw documentError;
    }

    return res.status(201).json({ success: true, candidate });
  } catch (error) {
    console.error("ACM candidates API:", error);
    return res.status(500).json({ error: error.message || "Erreur serveur pendant l'enregistrement" });
  }
}
