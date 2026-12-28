import { createSupabaseServerClient } from "./_lib/supabase-server.js";
import { randomUUID } from "node:crypto";

function client() {
  return createSupabaseServerClient();
}

async function sendEmail({ to, subject, html }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ACM_EMAIL_FROM;
  if (!apiKey || !from) throw new Error("Configuration email manquante : RESEND_API_KEY et ACM_EMAIL_FROM.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, html })
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error("ACM email provider:", response.status, detail);
    throw new Error("L'envoi d'un email de notification a échoué.");
  }
}

const escapeHtml = value => String(value || "").replace(/[&<>"']/g, c => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
}[c]));

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }

  const companyName = String(req.body?.companyName || "").trim().slice(0, 180);
  const contactName = String(req.body?.contactName || "").trim().slice(0, 160);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 254);
  const phone = String(req.body?.phone || "").trim().slice(0, 50);
  if (!companyName || !contactName || !/^\S+@\S+\.\S+$/.test(email) || !phone) {
    return res.status(400).json({ error: "Société, responsable, email valide et téléphone sont obligatoires." });
  }

  try {
    const supabase = client();
    const { data: existing, error: lookupError } = await supabase
      .from("acm_recruiters").select("id,status").ilike("email", email).maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) {
      return res.status(409).json({ error: "Une inscription existe déjà avec cette adresse email. Contactez ACM si vous avez besoin d'aide." });
    }

    const { data: recruiter, error } = await supabase.from("acm_recruiters").insert({
      id: randomUUID(), company_name: companyName, contact_name: contactName,
      email, phone, status: "pending"
    }).select("id,company_name,contact_name,email,phone,created_at").single();
    if (error) throw error;

    return res.status(201).json({
      success: true,
      status: "pending",
      notifications: "deferred",
      message: "Inscription enregistrée. Votre demande est en attente de validation par l’équipe ACM."
    });
  } catch (error) {
    console.error("ACM recruiter registration:", error);
    return res.status(500).json({ error: error.message || "Impossible d'enregistrer l'inscription." });
  }
}
