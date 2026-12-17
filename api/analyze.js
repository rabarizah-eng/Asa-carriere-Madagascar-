
import "pdf-parse/worker";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";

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
    } else {
      return res.status(415).json({
        error: "Format accepté : PDF ou DOCX"
      });
    }

    if (!extractedText.trim()) {
      return res.status(422).json({
        error: "Aucun texte trouvé dans le CV"
      });
    }

    const reviewLines = extractedText
      .split(/\r?\n/)
      .map(line => line.replace(/\s+/g, " ").trim())
      .filter(line => line.length >= 4 && line.length <= 240)
      .filter(line => /\b(dipl[oô]me|certificat|attestation|licence|master|bachelor|doctorat|bts|dts|dut|cap|bepc|baccalaur[eé]at|formation qualifiante|titre professionnel)\b/i.test(line))
      .slice(0, 30)
      .map(line => ({
        mention: line,
        status: "À vérifier",
        note: "Mention repérée dans le CV ; authenticité et validité non vérifiées."
      }));

    return res.status(200).json({
      success: true,
      filename,
      extractedText,
      credentialReview: reviewLines,
      credentialReviewNotice: "L'extraction repère des mentions uniquement. Elle ne confirme jamais l'authenticité d'un diplôme ou certificat.",
      status: "CV lu ; mentions de formation à vérifier par l'administrateur"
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
