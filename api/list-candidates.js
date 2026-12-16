import crypto from "node:crypto";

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
      error: "Accès administrateur à la base non configuré."
    });
  }

  if (!safeEqual(req.headers["x-admin-delete-token"], adminToken)) {
    return res.status(401).json({ error: "Code administrateur incorrect." });
  }

  try {
    const response = await fetch(
      url + "/rest/v1/candidates?select=id,full_name,email,phone,desired_position,profile_data,created_at&order=created_at.desc&limit=500",
      {
        headers: {
          apikey: serviceKey,
          Authorization: "Bearer " + serviceKey
        }
      }
    );

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 200);
      console.error("Candidate list query failed:", response.status, detail);
      return res.status(502).json({ error: "Lecture des candidatures impossible." });
    }

    const rows = await response.json();
    return res.status(200).json({
      success: true,
      count: rows.length,
      candidates: rows
    });
  } catch (error) {
    console.error("Candidate list error:", error);
    return res.status(500).json({ error: "Erreur serveur pendant la lecture." });
  }
}
