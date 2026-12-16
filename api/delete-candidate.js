import crypto from "node:crypto";

const BUCKET = "candidate-documents";

function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Méthode non autorisée." });
  }

  const adminToken = process.env.ACM_ADMIN_DELETE_TOKEN;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;

  if (!adminToken || !serviceKey || !url) {
    return res.status(503).json({
      error: "Suppression serveur non configurée : ajoutez les deux secrets requis dans Vercel."
    });
  }

  if (!safeEqual(req.headers["x-admin-delete-token"], adminToken)) {
    return res.status(401).json({ error: "Code administrateur incorrect." });
  }

  const { candidateId } = req.body || {};
  if (typeof candidateId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidateId)) {
    return res.status(400).json({ error: "Identifiant de candidature invalide." });
  }

  const headers = {
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey
  };

  try {
    const lookup = await fetch(
      url + "/rest/v1/candidates?id=eq." + encodeURIComponent(candidateId) + "&select=id,cv_path",
      { headers }
    );
    if (!lookup.ok) throw new Error("Lecture Supabase impossible (" + lookup.status + ").");
    const rows = await lookup.json();
    if (!rows.length) return res.status(404).json({ error: "Candidature introuvable." });

    const cvPath = rows[0].cv_path;
    if (cvPath) {
      const removeFile = await fetch(url + "/storage/v1/object/" + BUCKET, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [cvPath] })
      });
      if (!removeFile.ok) {
        const detail = await removeFile.text();
        throw new Error("Suppression du CV impossible (" + removeFile.status + "): " + detail.slice(0, 180));
      }
    }

    const removeRow = await fetch(
      url + "/rest/v1/candidates?id=eq." + encodeURIComponent(candidateId),
      { method: "DELETE", headers: { ...headers, Prefer: "return=minimal" } }
    );
    if (!removeRow.ok) throw new Error("Suppression de la candidature impossible (" + removeRow.status + ").");

    return res.status(200).json({ success: true, message: "Candidature et CV supprimés." });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Erreur pendant la suppression." });
  }
}
