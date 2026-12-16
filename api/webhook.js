import { createHmac, timingSafeEqual } from "node:crypto";

export const config = { api: { bodyParser: false } };

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const AUTO_REPLY = "Miarahaba tompoko! Misaotra nifandray tamin'ny Asa & Carrière Madagascar. Ny pejy dia mizara tolotr'asa fa tsy cabinet de recrutement. Raha misy offre mahaliana anao dia araho ny laharana, email na WhatsApp voasoratra eo amin'ny affiche handefasana candidature. Tsy mandray CV amin'ny Messenger izahay. Mirary soa amin'ny fikarohana asa!";

function getQuery(req) {
  if (req.query) return req.query;
  const url = new URL(req.url || "/", "https://localhost");
  return Object.fromEntries(url.searchParams.entries());
}

async function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === "string") return Buffer.from(req.rawBody);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > MAX_WEBHOOK_BYTES) throw new Error("Webhook payload too large");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

function validSignature(rawBody, signature, appSecret) {
  if (!signature || !appSecret || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const supplied = Buffer.from(signature.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function sendPageMessage(recipientId, text) {
  const token = process.env.PAGE_ACCESS_TOKEN;
  const version = process.env.META_GRAPH_API_VERSION || "v23.0";
  if (!token) throw new Error("Messenger Page token is not configured");
  const response = await fetch(`https://graph.facebook.com/${version}/me/messages?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      recipient: { id: recipientId },
      messaging_type: "RESPONSE",
      message: { text }
    })
  });
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Messenger Send API failed (${response.status}): ${details.slice(0, 300)}`);
  }
}

async function processEvents(payload) {
  if (payload?.object !== "page" || !Array.isArray(payload.entry)) return;
  for (const entry of payload.entry) {
    for (const event of entry.messaging || []) {
      const senderId = event.sender?.id;
      if (!senderId || event.message?.is_echo) continue;
      if (event.message || event.postback) {
        await sendPageMessage(senderId, AUTO_REPLY);
      }
    }
  }
}

export default async function handler(req, res) {
  const query = getQuery(req);
  if (req.method === "GET") {
    const verifyToken = process.env.MESSENGER_VERIFY_TOKEN;
    const mode = query["hub.mode"] ?? query["hub_mode"];
    const token = query["hub.verify_token"] ?? query["hub_verify_token"];
    const challenge = query["hub.challenge"] ?? query["hub_challenge"];
    if (mode === "subscribe" && verifyToken && token === verifyToken && challenge) {
      return res.status(200).send(String(challenge));
    }
    return res.status(403).send("Forbidden");
  }

  if (req.method !== "POST") return res.status(405).send("Method Not Allowed");

  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) return res.status(503).send("Messenger webhook is not configured");

  try {
    const rawBody = await readRawBody(req);
    if (!validSignature(rawBody, req.headers?.["x-hub-signature-256"], appSecret)) {
      return res.status(401).send("Invalid signature");
    }
    const payload = JSON.parse(rawBody.toString("utf8"));
    await processEvents(payload);
    return res.status(200).send("EVENT_RECEIVED");
  } catch (error) {
    // Keep credentials and message contents out of logs.
    console.error("Messenger webhook processing failed:", error.message);
    return res.status(error.message === "Webhook payload too large" ? 413 : 400).send("Webhook processing failed");
  }
}
