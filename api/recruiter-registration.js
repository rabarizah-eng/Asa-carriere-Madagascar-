import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

function client() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuration Supabase serveur manquante");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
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

    const adminEmail = String(process.env.ACM_ADMIN_EMAIL || "").trim();
    if (!adminEmail) throw new Error("ACM_ADMIN_EMAIL non configuré.");
    const company = escapeHtml(companyName);
    const contact = escapeHtml(contactName);
    const safeEmail = escapeHtml(email);
    const safePhone = escapeHtml(phone);
    const date = new Date(recruiter.created_at).toLocaleString("fr-FR", { timeZone: "Indian/Antananarivo" });

    const adminHtml = `<h2>Nouvelle inscription recruteur</h2><p>Une société vient de s'inscrire sur Asa &amp; Carrière Madagascar.</p><ul><li><b>Société :</b> ${company}</li><li><b>Responsable :</b> ${contact}</li><li><b>Email :</b> ${safeEmail}</li><li><b>Téléphone :</b> ${safePhone}</li><li><b>Date :</b> ${escapeHtml(date)}</li></ul><p><b>Statut :</b> En attente de validation dans l'espace administrateur ACM.</p>`;
    const companyHtml = `<h2>Inscription reçue</h2><p>Bonjour ${contact},</p><p>Nous avons bien reçu la demande d'inscription de <b>${company}</b> à l'espace recruteur d'Asa &amp; Carrière Madagascar.</p><p>Votre demande est en attente de vérification par l'équipe ACM. Vous recevrez un nouvel email lorsque votre accès sera activé.</p><p>Merci,<br>Asa &amp; Carrière Madagascar</p>`;

    const mailResults = await Promise.allSettled([
      sendEmail({ to: adminEmail, subject: `Nouvelle inscription recruteur – ${companyName}`, html: adminHtml }),
      sendEmail({ to: email, subject: "Confirmation de réception de votre inscription – ACM", html: companyHtml })
    ]);
    const failed = mailResults.some(result => result.status === "rejected");
    if (failed) console.error("ACM registration notification status:", mailResults);
    return res.status(201).json({
      success: true,
      status: "pending",
      notifications: failed ? "partial_or_failed" : "sent",
      message: failed
        ? "Inscription enregistrée. Au moins un email de notification n'a pas pu être envoyé ; vérifiez la configuration email."
        : "Inscription enregistrée. Les deux emails de notification ont été envoyés."
    });
  } catch (error) {
    console.error("ACM recruiter registration:", error);
    return res.status(500).json({ error: error.message || "Impossible d'enregistrer l'inscription." });
  }
}
