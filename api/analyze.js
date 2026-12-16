
import "pdf-parse/worker";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import AdmZip from "adm-zip";


const SKILL_TERMS = [
  "maintenance", "maintenance industrielle", "maintenance mécanique", "maintenance électrique",
  "électromécanique", "mécanique", "électricité", "automatisme", "hydraulique", "pneumatique",
  "diagnostic", "dépannage", "réparation", "préventive", "corrective", "curative",
  "groupe électrogène", "groupes électrogènes", "moteur diesel", "compresseur", "climatisation",
  "froid industriel", "soudure", "lecture de plans", "gestion de stock", "sécurité",
  "informatique", "bureautique", "excel", "word", "comptabilité", "vente", "commercial",
  "logistique", "magasinage", "conduite", "permis b", "permis c", "gestion de projet",
  "ressources humaines", "recrutement", "communication", "marketing", "développement web",
  "javascript", "python", "sql", "réseau", "électronique", "métrologie"
];

function normalize(value) {
  return String(value || "").toLocaleLowerCase("fr")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9+.# ]/g, " ").replace(/\s+/g, " ").trim();
}

export function extractProfile(text) {
  const lines = text.split(/[\r\n\t]+/).map(line => line.trim()).filter(Boolean);
  const normalized = normalize(text);
  const skills = SKILL_TERMS.filter(term => normalized.includes(normalize(term)));
  const yearMatches = [...text.matchAll(/(?:19|20)\d{2}/g)].map(match => Number(match[0]));
  let experienceYears = null;
  const explicit = text.match(/(\d{1,2})\s*\+?\s*(?:ans?|années?)\s*(?:d['’ ]?expérience|experience)?/i);
  if (explicit) experienceYears = Number(explicit[1]);
  else if (yearMatches.length >= 2) {
    const span = Math.max(...yearMatches) - Math.min(...yearMatches);
    if (span > 0 && span <= 50) experienceYears = span;
  }
  const educationLines = lines.filter(line =>
    /dipl[oô]me|licence|master|bts|dut|dts|bep|bacc|bac|certificat|formation|ing[eé]nieur|universit[eé]/i.test(line)
  ).slice(0, 8);
  const experienceLines = lines.filter(line =>
    /exp[eé]rience|professionnel|emploi|stage|technicien|responsable|assistant|ouvrier|agent|chef|maintenance|soci[eé]t[eé]|entreprise/i.test(line)
  ).slice(0, 10);
  const locations = ["Antananarivo","Toamasina","Tamatave","Mahajanga","Toliara","Tuléar","Antsirabe","Fianarantsoa","Antsiranana","Diego-Suarez","Moramanga","Nosy Be"];
  const location = locations.find(place => normalized.includes(normalize(place))) || null;
  return {
    skills,
    education: educationLines,
    experience: experienceLines,
    experienceYears,
    location,
    extractionNote: "Extraction automatique indicative : les informations doivent être vérifiées par un responsable."
  };
}

function extractOdtText(buffer) {
  const zip = new AdmZip(buffer);
  const mimeEntry = zip.getEntry("mimetype");
  const contentEntry = zip.getEntry("content.xml");
  if (!mimeEntry || mimeEntry.getData().toString("utf8").trim() !== "application/vnd.oasis.opendocument.text" || !contentEntry) {
    throw new Error("Fichier ODT invalide");
  }
  const xml = contentEntry.getData().toString("utf8");
  return xml
    .replace(/<text:tab\b[^>]*\/>/g, "\t")
    .replace(/<\/(?:text:p|text:h)>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Méthode non autorisée"
    });
  }

  let parser;

  try {
    const { filename, fileBase64 } = req.body || {};

    if (!filename || !fileBase64) {
      return res.status(400).json({
        error: "Fichier CV manquant"
      });
    }

    if (fileBase64.length > 4_000_000) {
      return res.status(413).json({
        error: "Fichier trop volumineux"
      });
    }

    const buffer = Buffer.from(fileBase64, "base64");
    const extension = filename.toLowerCase().split(".").pop();

    let extractedText = "";

    if (extension === "pdf") {
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      extractedText = result.text;
    } else if (extension === "docx") {
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value;
    } else if (extension === "odt") {
      extractedText = extractOdtText(buffer);
    } else {
      return res.status(415).json({
        error: "Format accepté : PDF, DOCX ou ODT"
      });
    }

    if (!extractedText.trim()) {
      return res.status(422).json({
        error: "Aucun texte trouvé dans le CV"
      });
    }

    return res.status(200).json({
      success: true,
      filename,
      extractedText,
      profile: extractProfile(extractedText),
      status: "CV lu et profil pré-extrait ; vérification humaine requise"
    });

  } catch (error) {
    console.error("Erreur analyse CV:", error);

    return res.status(500).json({
      error: "Impossible de lire le CV"
    });
  } finally {
    if (parser) {
      await parser.destroy();
    }
  }
}
