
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

    return res.status(200).json({
      success: true,
      filename,
      extractedText,
      status: "CV lu, en attente de l'analyse IA"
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
