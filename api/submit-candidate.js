import crypto from "node:crypto";
import "pdf-parse/worker";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import AdmZip from "adm-zip";

const MAX_FILE_SIZE = 2 * 1024 * 1024;
const BUCKET = "candidate-documents";
const MIME_TYPES = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt: "application/vnd.oasis.opendocument.text" };

function normalize(value) {
  return String(value || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9+#. ]/g, " ").replace(/\s+/g, " ").replace(/\s*\+\s*/g, "+").trim();
}

function extractOdtText(buffer) {
  const zip = new AdmZip(buffer);
  const mimeEntry = zip.getEntry("mimetype");
  const contentEntry = zip.getEntry("content.xml");
  if (!mimeEntry || mimeEntry.getData().toString("utf8").trim() !== MIME_TYPES.odt || !contentEntry) throw new Error("Fichier ODT invalide");
  return contentEntry.getData().toString("utf8").replace(/<text:tab\b[^>]*\/>/g, " ").replace(/<\/(?:text:p|text:h)>/g, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

async function readDocument(ext, bytes) {
  if (ext === "docx") return (await mammoth.extractRawText({ buffer: bytes })).value;
  if (ext === "odt") return extractOdtText(bytes);
  let parser;
  try { parser = new PDFParse({ data: bytes }); return (await parser.getText()).text || ""; }
  finally { if (parser) await parser.destroy(); }
}

function getMandatoryCriteria(criteriaText) {
  return String(criteriaText || "").split(/[\r\n]+/).map(line => line.replace(/^\s*[-*•]+\s*/, "").trim())
    .filter(line => /\b(obligatoire|obligatoires|exige|exigee|exiges|exigees|indispensable|indispensables|minimum requis|requis|requise)\b/i.test(line))
    .map(line => line.replace(/^(?:dipl[oô]me|formation|exp[eé]rience|comp[eé]tence|niveau)?\s*[:\-]?\s*/i, "").trim()).filter(Boolean).slice(0, 20);
}

function assessCriteria(cvText, mandatory) {
  const cv = normalize(cvText), matched = [], uncertain = [], missing = [];
  for (const criterion of mandatory) {
    const normalizedCriterion = normalize(criterion);
    const yearsRequired = normalizedCriterion.match(/(\d{1,2})\s*(?:ans?|annees?)\b/);
    if (yearsRequired && /experience/.test(normalizedCriterion)) {
      const yearsFound = [...cv.matchAll(/(\d{1,2})\s*(?:ans?|annees?)\b/g)].map(m => Number(m[1]));
      if (yearsFound.some(years => years >= Number(yearsRequired[1]))) matched.push(criterion);
      else if (yearsFound.length) missing.push(criterion);
      else uncertain.push(criterion);
      continue;
    }
    const phrase = normalizedCriterion.replace(/\b(obligatoire|obligatoires|exige|exigee|exiges|exigees|indispensable|indispensables|minimum requis|requis|requise)\b/g, "").trim();
    const tokens = [...new Set(phrase.split(" ").filter(t => t.length >= 3 && !["avec", "pour", "dans", "une", "des", "les", "sur", "ans", "annee", "annees", "minimum"].includes(t)))];
    if (!tokens.length) { uncertain.push(criterion); continue; }
    const ratio = tokens.filter(t => cv.includes(t)).length / tokens.length;
    if (ratio >= 0.85) matched.push(criterion); else if (ratio >= 0.5) uncertain.push(criterion); else missing.push(criterion);
  }
  return { matched, uncertain, missing };
}

function extractSafeProfile(text) {
  const lines = text.split(/[\r\n\t]+/).map(s => s.trim()).filter(Boolean), normalized = normalize(text);
  const terms = ["maintenance", "maintenance mecanique", "maintenance industrielle", "electromecanique", "mecanique", "electricite", "automatisme", "hydraulique", "pneumatique", "diagnostic", "depannage", "reparation", "groupe electrogene", "moteur diesel", "compresseur", "soudure", "lecture de plans", "excel", "word", "logistique", "magasinage", "vente", "commercial", "securite"];
  const skills = terms.filter(term => normalized.includes(normalize(term)));
  const education = lines.filter(line => /dipl[oô]me|licence|master|bts|dut|dts|bep|bacc|bac\b|certificat|formation|ing[eé]nieur|universit[eé]/i.test(line)).slice(0, 30);
  const experience = lines.filter(line => /exp[eé]rience|emploi|poste|technicien|responsable|agent|stage|maintenance|soci[eé]t[eé]|entreprise/i.test(line)).slice(0, 40);
  const years = [...text.matchAll(/(?:19|20)\d{2}/g)].map(m => Number(m[0]));
  const explicit = text.match(/(\d{1,2})\s*\+?\s*(?:ans?|années?)\s*(?:d['’ ]?expérience|experience)?/i);
  let experienceYears = explicit ? Number(explicit[1]) : null;
  if (experienceYears === null && years.length >= 2) { const span = Math.max(...years) - Math.min(...years); if (span > 0 && span <= 50) experienceYears = span; }
  return { skills, education, experience, experienceYears, location: null, extractionNote: "Profil extrait automatiquement du CV par le serveur ; vérification humaine obligatoire." };
}

async function getStoredCriteria(url, key) {
  const response = await fetch(`${url}/rest/v1/app_settings?setting_key=eq.active_recruitment_criteria&select=setting_value`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(`Lecture des critères impossible (${response.status}).`);
  const rows = await response.json(); return rows?.[0]?.setting_value || null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(503).json({ error: "Configuration serveur/Supabase incomplète." });
  let uploadedPath;
  let uploadedLetterPath;
  try {
    const { full_name, email, phone, desired_position, filename, fileBase64, cover_letter_filename, cover_letter_base64, consent_given } = req.body || {};
    if (!full_name?.trim() || !desired_position?.trim() || !filename || !fileBase64 || consent_given !== true) return res.status(400).json({ error: "Informations obligatoires ou consentement manquants." });
    const ext = String(filename).toLowerCase().split(".").pop(), mime = MIME_TYPES[ext];
    if (!mime) return res.status(400).json({ error: "Format accepté : PDF, DOCX ou ODT." });
    if (typeof fileBase64 !== "string" || fileBase64.length > Math.ceil(MAX_FILE_SIZE * 4 / 3) + 8) return res.status(400).json({ error: "Le fichier dépasse la limite autorisée." });
    const bytes = Buffer.from(fileBase64, "base64");
    if (!bytes.length || bytes.length > MAX_FILE_SIZE) return res.status(400).json({ error: "Le fichier est vide ou dépasse 2 Mo." });
    const validSignature = ext === "pdf" ? bytes.subarray(0, 5).toString() === "%PDF-" : bytes.subarray(0, 2).toString() === "PK";
    if (!validSignature) return res.status(400).json({ error: "Le contenu du fichier ne correspond pas à son extension." });

    let letter = null;
    if (cover_letter_filename || cover_letter_base64) {
      if (!cover_letter_filename || !cover_letter_base64 || typeof cover_letter_base64 !== "string") return res.status(400).json({ error: "Le fichier de lettre de motivation est incomplet." });
      const letterExt = String(cover_letter_filename).toLowerCase().split(".").pop();
      const letterMime = MIME_TYPES[letterExt];
      if (!letterMime) return res.status(400).json({ error: "Format de lettre accepté : PDF, DOCX ou ODT." });
      if (cover_letter_base64.length > Math.ceil(MAX_FILE_SIZE * 4 / 3) + 8) return res.status(400).json({ error: "La lettre de motivation dépasse 2 Mo." });
      const letterBytes = Buffer.from(cover_letter_base64, "base64");
      if (!letterBytes.length || letterBytes.length > MAX_FILE_SIZE) return res.status(400).json({ error: "La lettre est vide ou dépasse 2 Mo." });
      const letterSignature = letterExt === "pdf" ? letterBytes.subarray(0, 5).toString() === "%PDF-" : letterBytes.subarray(0, 2).toString() === "PK";
      if (!letterSignature) return res.status(400).json({ error: "Le contenu de la lettre ne correspond pas à son extension." });
      letter = { ext: letterExt, mime: letterMime, bytes: letterBytes };
    }

    const extractedText = await readDocument(ext, bytes);
    if (!extractedText.trim()) return res.status(422).json({ error: "Aucun texte exploitable trouvé dans le CV." });
    const criteria = await getStoredCriteria(url, key);
    if (!criteria?.job || !criteria?.text) return res.status(409).json({ error: "Aucun critère de recrutement actif. Aucun CV n'a été stocké." });
    const mandatory = getMandatoryCriteria(criteria.text);
    if (!mandatory.length) return res.status(409).json({ error: "Aucun critère obligatoire clairement identifié. Ajoutez une ligne par exigence avec le mot « obligatoire » ou « requis ». Aucun CV n'a été stocké." });

    const screening = assessCriteria(extractedText, mandatory);
    if (screening.missing.length || screening.uncertain.length) return res.status(200).json({
      success: false, stored: false, qualified: false, status: screening.missing.length ? "non_confirmé" : "vérification_humaine",
      reasons: [...screening.missing.map(s => `Non trouvé dans le CV : ${s}`), ...screening.uncertain.map(s => `À vérifier manuellement : ${s}`)],
      message: "Aucun CV n'a été stocké. Cette pré-analyse textuelle ne constitue pas une décision définitive de recrutement."
    });

    const candidateId = crypto.randomUUID(); uploadedPath = `candidates/${candidateId}/cv.${ext}`;
    const upload = await fetch(`${url}/storage/v1/object/${BUCKET}/${uploadedPath}`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": mime, "x-upsert": "false" }, body: bytes });
    if (!upload.ok) throw new Error(`Échec du dépôt du CV (${upload.status}) : ${(await upload.text()).slice(0, 220)}`);
    if (letter) {
      uploadedLetterPath = `candidates/${candidateId}/lettre-motivation.${letter.ext}`;
      const letterUpload = await fetch(`${url}/storage/v1/object/${BUCKET}/${uploadedLetterPath}`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": letter.mime, "x-upsert": "false" }, body: letter.bytes });
      if (!letterUpload.ok) throw new Error(`Échec du dépôt de la lettre de motivation (${letterUpload.status}) : ${(await letterUpload.text()).slice(0, 220)}`);
    }
    const profile = extractSafeProfile(extractedText);
    const record = { full_name: full_name.trim(), email: email?.trim() || null, phone: phone?.trim() || null, desired_position: desired_position.trim(), cv_path: uploadedPath, cover_letter_path: uploadedLetterPath || null, consent_given: true, profile_data: { ...profile, screening: { status: "mandatory_criteria_matched", matched: screening.matched, criteria_job: criteria.job } } };
    const insert = await fetch(`${url}/rest/v1/candidates`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(record) });
    if (!insert.ok) { const detail = await insert.text(); await fetch(`${url}/storage/v1/object/${BUCKET}/${uploadedPath}`, { method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}` } }).catch(() => {}); if (uploadedLetterPath) await fetch(`${url}/storage/v1/object/${BUCKET}/${uploadedLetterPath}`, { method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}` } }).catch(() => {}); uploadedPath = null; uploadedLetterPath = null; throw new Error(`Enregistrement refusé par Supabase (${insert.status}) : ${detail.slice(0, 240)}`); }
    return res.status(201).json({ success: true, stored: true, qualified: true, candidateId, message: "CV lu par le serveur, critères obligatoires repérés et candidature enregistrée pour vérification humaine." });
  } catch (error) {
    if (uploadedPath) await fetch(`${url}/storage/v1/object/${BUCKET}/${uploadedPath}`, { method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}` } }).catch(() => {});
    if (uploadedLetterPath) await fetch(`${url}/storage/v1/object/${BUCKET}/${uploadedLetterPath}`, { method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}` } }).catch(() => {});
    console.error("Erreur soumission candidature:", error);
    return res.status(500).json({ error: error.message || "Erreur pendant l'enregistrement." });
  }
}
