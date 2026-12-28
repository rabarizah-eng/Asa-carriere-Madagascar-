import { createClient } from "@supabase/supabase-js";
import "pdf-parse/worker";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";

async function authorize(req) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const adminEmail = (process.env.ACM_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!url || !key || !adminEmail) throw new Error("Configuration administrateur indisponible");
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { error: "Connexion administrateur requise", status: 401 };
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { error: "Session invalide. Reconnectez-vous.", status: 401 };
  if ((data.user.email || "").trim().toLowerCase() !== adminEmail) {
    return { error: "Accès administrateur non autorisé", status: 403 };
  }
  return { ok: true };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  let parser;
  try {
    const auth = await authorize(req);
    if (auth.error) return res.status(auth.status).json({ error: auth.error });

    const { filename, fileBase64 } = req.body || {};
    if (typeof filename !== "string" || typeof fileBase64 !== "string" || !filename || !fileBase64) {
      return res.status(400).json({ error: "Fichier CV manquant" });
    }
    if (fileBase64.length > 2_800_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(fileBase64)) {
      return res.status(413).json({ error: "Fichier invalide ou trop volumineux (2 Mo maximum)" });
    }

    const buffer = Buffer.from(fileBase64, "base64");
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) {
      return res.status(413).json({ error: "Le CV doit peser au maximum 2 Mo" });
    }

    const extension = filename.toLowerCase().split(".").pop();
    let extractedText = "";
    if (extension === "pdf") {
      if (buffer.subarray(0, 5).toString() !== "%PDF-") {
        return res.status(415).json({ error: "Le contenu du fichier ne correspond pas à un PDF valide" });
      }
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      extractedText = result.text || "";
    } else if (extension === "docx") {
      if (buffer.subarray(0, 2).toString() !== "PK") {
        return res.status(415).json({ error: "Le contenu du fichier ne correspond pas à un DOCX valide" });
      }
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value || "";
    } else {
      return res.status(415).json({ error: "Format accepté : PDF ou DOCX" });
    }

    extractedText = extractedText.replace(/\u0000/g, "").trim().slice(0, 100000);
    if (!extractedText) return res.status(422).json({ error: "Aucun texte trouvé dans le CV" });

    return res.status(200).json({
      success: true,
      filename: filename.slice(0, 150),
      extractedText,
      status: "CV lu, en attente de l'analyse IA"
    });
  } catch (error) {
    console.error("Erreur analyse CV:", error);
    return res.status(500).json({ error: "Impossible de lire le CV" });
  } finally {
    if (parser) {
      try { await parser.destroy(); } catch (error) { console.error("Fermeture PDF:", error); }
    }
  }
}
