import "pdf-parse/worker";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import { createClient } from "@supabase/supabase-js";

async function authorize(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { status: 401, error: "Connexion administrateur requise." };
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const adminEmail = (process.env.ACM_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!url || !key || !adminEmail) return { status: 503, error: "Configuration administrateur indisponible." };
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return { status: 401, error: "Session invalide. Reconnectez-vous." };
  if ((data.user.email || "").trim().toLowerCase() !== adminEmail) return { status: 403, error: "Accès administrateur non autorisé." };
  return { user: data.user };
}

function cleanList(value, max = 6) {
  return Array.isArray(value) ? value.slice(0, max).map(x => String(x).slice(0, 300)) : [];
}

async function reviewWithAI(req, { position, criteria, cvText }) {
  const oidcToken = req.headers["x-vercel-oidc-token"] || process.env.VERCEL_OIDC_TOKEN;
  const apiKey = process.env.AI_GATEWAY_API_KEY || oidcToken;
  if (!apiKey) return { status: "unavailable", message: "Authentification Vercel AI Gateway indisponible sur ce déploiement." };

  const prompt = `Tu es un assistant d'aide au tri de candidatures pour Asa & Carrière Madagascar.
Analyse le CV uniquement au regard du poste et des critères professionnels fournis.
Poste visé : ${position || "Non précisé"}
Critères du poste : ${criteria || "Non précisés"}
CV (texte extrait, non vérifié) :
${cvText.slice(0, 18000)}

Règles impératives :
- Réponds en français, avec un JSON valide uniquement.
- Évalue uniquement les compétences, expériences, formations et exigences professionnelles pertinentes.
- Ignore totalement l'âge, le sexe/genre, la photo, l'origine, la nationalité, la religion, la situation familiale, le handicap, la santé et toute autre caractéristique personnelle protégée.
- N'invente aucune information. Si une donnée manque, indique qu'elle n'est pas précisée.
- Les diplômes et certificats mentionnés ne sont PAS authentifiés : marque-les « à vérifier ».
- Le score est un indicateur d'adéquation professionnelle, jamais une décision d'embauche.
- Si le poste ou les critères sont trop vagues, score=null et explique la limite.
Retourne exactement ces champs :
{
 "score": number|null,
 "level": string,
 "summary": string,
 "matchingSkills": string[],
 "missingOrUnclear": string[],
 "experience": string,
 "education": string[],
 "strengths": string[],
 "pointsToVerify": string[],
 "interviewQuestions": string[],
 "humanDecisionRequired": true
}`;

  try {
    const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        temperature: 0.2,
        max_tokens: 1300,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Tu analyses des candidatures de manière neutre, factuelle et prudente. Tu retournes exclusivement du JSON valide." },
          { role: "user", content: prompt }
        ]
      }),
      signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) {
      const detail = await response.text();
      console.error("ACM AI Gateway HTTP:", response.status, detail.slice(0, 500));
      return { status: "unavailable", message: "Le service IA n'a pas répondu correctement (HTTP " + response.status + ")." };
    }
    const payload = await response.json();
    const raw = payload.choices?.[0]?.message?.content;
    if (typeof raw !== "string") throw new Error("Réponse IA vide");
    const parsed = JSON.parse(raw);
    const score = parsed.score === null ? null : Number(parsed.score);
    return {
      status: "ready",
      model: "google/gemini-2.5-flash",
      score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null,
      level: String(parsed.level || "À examiner").slice(0, 80),
      summary: String(parsed.summary || "Analyse à compléter par l'administrateur.").slice(0, 1200),
      matchingSkills: cleanList(parsed.matchingSkills),
      missingOrUnclear: cleanList(parsed.missingOrUnclear),
      experience: String(parsed.experience || "Non précisée").slice(0, 1000),
      education: cleanList(parsed.education),
      strengths: cleanList(parsed.strengths),
      pointsToVerify: cleanList(parsed.pointsToVerify),
      interviewQuestions: cleanList(parsed.interviewQuestions, 5),
      humanDecisionRequired: true,
      notice: "Analyse indicative de l'IA. Les informations et justificatifs doivent être vérifiés par un humain."
    };
  } catch (error) {
    console.error("ACM AI review error:", error.message);
    return { status: "unavailable", message: "Analyse IA indisponible pour le moment. La lecture du CV reste disponible." };
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Méthode non autorisée" });
  }
  let parser;
  try {
    const auth = await authorize(req);
    if (auth.error) return res.status(auth.status).json({ error: auth.error });

    const { filename, fileBase64, desiredPosition, jobCriteria } = req.body || {};
    if (typeof filename !== "string" || typeof fileBase64 !== "string" || !filename || !fileBase64) {
      return res.status(400).json({ error: "Fichier CV manquant" });
    }
    const extension = filename.toLowerCase().split(".").pop();
    if (!["pdf", "docx"].includes(extension)) return res.status(415).json({ error: "Format accepté : PDF ou DOCX" });
    if (fileBase64.length > 2_800_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(fileBase64) || fileBase64.length % 4 !== 0) {
      return res.status(413).json({ error: "Fichier trop volumineux ou encodage invalide" });
    }
    const buffer = Buffer.from(fileBase64, "base64");
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) return res.status(413).json({ error: "Le CV doit peser au maximum 2 Mo" });
    if (extension === "pdf" && buffer.subarray(0, 5).toString("ascii") !== "%PDF-") return res.status(415).json({ error: "Le contenu du fichier ne correspond pas à un PDF valide" });
    if (extension === "docx" && !(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) return res.status(415).json({ error: "Le contenu du fichier ne correspond pas à un DOCX valide" });

    let extractedText = "";
    if (extension === "pdf") {
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      extractedText = result.text;
    } else {
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value;
    }
    if (!extractedText.trim()) return res.status(422).json({ error: "Aucun texte trouvé dans le CV" });

    const reviewLines = extractedText.split(/\r?\n/)
      .map(line => line.replace(/\s+/g, " ").trim())
      .filter(line => line.length >= 4 && line.length <= 240)
      .filter(line => /\b(dipl[oô]me|certificat|attestation|licence|master|bachelor|doctorat|bts|dts|dut|cap|bepc|baccalaur[eé]at|formation qualifiante|titre professionnel)\b/i.test(line))
      .slice(0, 30)
      .map(line => ({ mention: line, status: "À vérifier", note: "Mention repérée dans le CV ; authenticité et validité non vérifiées." }));

    const aiAnalysis = await reviewWithAI(req, {
      position: String(desiredPosition || "").slice(0, 200),
      criteria: String(jobCriteria || "").slice(0, 4000),
      cvText: extractedText
    });

    return res.status(200).json({
      success: true,
      filename: filename.slice(0, 180),
      extractedText,
      credentialReview: reviewLines,
      credentialReviewNotice: "L'extraction repère des mentions uniquement. Elle ne confirme jamais l'authenticité d'un diplôme ou certificat.",
      aiAnalysis,
      status: "CV lu ; analyse indicative IA à valider par l'administrateur"
    });
  } catch (error) {
    console.error("Erreur analyse CV:", error);
    return res.status(500).json({ error: "Impossible de lire le CV pour le moment." });
  } finally {
    if (parser) {
      try { await parser.destroy(); } catch (error) { console.error("Erreur fermeture analyseur PDF:", error); }
    }
  }
}
