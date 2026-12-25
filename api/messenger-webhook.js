import { createHmac, timingSafeEqual } from "node:crypto";

export const config = { api: { bodyParser: false } };

const GRAPH_VERSION = process.env.MESSENGER_GRAPH_VERSION || "v27.0";
const PAGE_URL = "https://www.facebook.com/share/1BSJ3Ph62i/";

const MENU = "Tongasoa eto amin’ny Asa & Carrière Madagascar!\n\nInona no ilainao? Safidio eto ambany azafady :\n\n1️⃣ Service CV sy Lettre de Motivation\n2️⃣ Fanontaniana momba ny offre\n3️⃣ Hijery offre d’emploi vaovao\n4️⃣ Mahakasika ny page Asa & Carrière Madagascar\n\nValio amin’ny isa 1, 2, 3 na 4. Manorata MENU raha hiverina eto.";

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function validSignature(rawBody, signature, appSecret) {
  if (!signature || !signature.startsWith("sha256=") || !appSecret) return false;
  const received = Buffer.from(signature.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function sendText(psid, message) {
  const token = process.env.MESSENGER_PAGE_ACCESS_TOKEN;
  if (!token) throw new Error("MESSENGER_PAGE_ACCESS_TOKEN is not configured");
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/me/messages?access_token=${encodeURIComponent(token)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: psid },
      messaging_type: "RESPONSE",
      message: { text: message }
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Messenger Send API error:", result.error?.message || response.status);
    throw new Error("Messenger Send API request failed");
  }
}

function getReply(input) {
  const value = String(input || "").trim().toLowerCase();
  if (!value || /^(bonjour|salut|hello|hi|menu|start|commencer|aide|help)$/.test(value)) return MENU;

  if (/^(1|cv|candidature|lettre de motivation|lm|acm_menu_cv_lm)$/.test(value)) {
    return "SERVICE CV & LETTRE DE MOTIVATION — ASA & CARRIÈRE MADAGASCAR\n\nCV professionnel ATS-friendly : 5 000 Ar\nLettre de Motivation adaptée à l’offre : 3 000 Ar\nPack CV + Lettre de Motivation : 8 000 Ar\n\nNos CV sont sobres, professionnels et adaptés au poste, sans inventer de diplôme ni d’expérience. Pour demander ce service, précisez le poste visé et envoyez vos documents lorsque l’administrateur vous l’indique.\n\nÉcrivez MENU pour revenir aux choix.";
  }
  if (/^(2|offre|question|question sur une offre|acm_menu_question_offre)$/.test(value)) {
    return "Envoyez le titre de l’offre ou une capture de l’annonce, puis posez votre question. Les informations qui ne figurent pas dans l’annonce seront vérifiées par un administrateur ; nous n’inventons pas de salaire, de condition ni de contact.\n\nÉcrivez MENU pour revenir aux choix.";
  }
  if (/^(3|offres|offre nouvelle|offres nouvelles|emploi|travail|job|acm_menu_nouvelles_offres)$/.test(value)) {
    return "Pour consulter les offres récentes, ouvrez la page Facebook Asa & Carrière Madagascar : " + PAGE_URL + "\n\nVérifiez la date de publication et les coordonnées de chaque annonce. ACM relaie les opportunités ; les candidatures se font directement auprès de l’employeur.\n\nÉcrivez MENU pour revenir aux choix.";
  }
  if (/^(4|page|asa|carrière|carriere|information|informations|acm_menu_infos_page)$/.test(value)) {
    return "Asa & Carrière Madagascar partage des offres d’emploi, des conseils et des opportunités. Nous ne sommes pas l’employeur et ne garantissons pas la sélection. Contactez directement l’entreprise via les coordonnées publiées dans l’annonce. Ne payez jamais quelqu’un pour obtenir un emploi.\n\nÉcrivez MENU pour revenir aux choix.";
  }
  return "Merci pour votre message. Je n’ai pas encore de réponse vérifiée à cette question. Pour le moment, ce bot ne transmet pas automatiquement les messages à l’administrateur. Écrivez directement à la page Asa & Carrière Madagascar pour obtenir une vérification humaine. Écrivez MENU pour afficher les choix.";
}

async function processEvent(event) {
  const psid = event?.sender?.id;
  if (!psid || event?.message?.is_echo) return;

  // Ignore delivery/read/typing events; only answer an actual text or postback.
  const input = event?.postback?.payload || event?.message?.text || event?.postback?.title || "";
  if (!input) return;

  await sendText(psid, getReply(input));
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    let rawParams = {};
    try {
      const parsedUrl = new URL(req.url, `https://${req.headers.host || "localhost"}`);
      rawParams = Object.fromEntries(parsedUrl.searchParams.entries());
    } catch {}
    const query = { ...rawParams, ...(req.query || {}) };
    const mode = query["hub.mode"] || query["hub[mode]"];
    const token = query["hub.verify_token"] || query["hub[verify_token]"];
    const challenge = query["hub.challenge"] || query["hub[challenge]"];
    const expectedToken = String(process.env.MESSENGER_VERIFY_TOKEN || "").trim();
    if (mode === "subscribe" && String(token || "").trim() && expectedToken && String(token).trim() === expectedToken && challenge) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send("Verification failed");
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).send("Method not allowed");
  }

  try {
    const rawBody = await readRawBody(req);
    if (!validSignature(rawBody, req.headers["x-hub-signature-256"], process.env.MESSENGER_APP_SECRET)) {
      return res.status(401).send("Invalid signature");
    }
    const body = JSON.parse(rawBody.toString("utf8"));
    if (body.object !== "page") return res.status(404).send("Not a Page event");

    for (const entry of body.entry || []) {
      for (const event of entry.messaging || []) {
        console.info("ACM Messenger event received:", event?.postback ? "postback" : event?.message ? "message" : "other");
        try {
          await processEvent(event);
        } catch (error) {
          console.error("ACM Messenger event error:", error.message);
        }
      }
    }
    return res.status(200).send("EVENT_RECEIVED");
  } catch (error) {
    console.error("ACM Messenger webhook error:", error.message);
    return res.status(400).send("Webhook error");
  }
}
