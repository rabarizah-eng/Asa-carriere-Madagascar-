const VERIFY_TOKEN = process.env.MESSENGER_VERIFY_TOKEN || "asa-carriere-123";
const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v26.0";

const DEFAULT_REPLY =
  "Miarahaba anao! Tongasoa eto amin'ny Asa & Carrière Madagascar. Voaray ny hafatrao. Raha mitady asa ianao dia araho hatrany ny pejy mba hahitanao ireo tolotr'asa voamarina. Raha mila fanampiana momba ny CV ianao dia lazao anay izay ilainao. Misaotra!";

async function sendMessengerReply(recipientId, text) {
  const pageAccessToken = process.env.MESSENGER_PAGE_ACCESS_TOKEN;
  if (!pageAccessToken) {
    console.error("Missing MESSENGER_PAGE_ACCESS_TOKEN environment variable.");
    return;
  }

  const response = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages?access_token=${encodeURIComponent(pageAccessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: recipientId },
        messaging_type: "RESPONSE",
        message: { text },
      }),
    }
  );

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Messenger Send API error:", response.status, result);
  }
}

async function processWebhook(body) {
  if (body?.object !== "page" || !Array.isArray(body.entry)) return;

  const replyText = process.env.AUTO_REPLY_TEXT || DEFAULT_REPLY;
  const tasks = [];

  for (const entry of body.entry) {
    for (const event of entry.messaging || []) {
      const senderId = event?.sender?.id;
      const message = event?.message;

      // Ignore messages sent by the Page itself and delivery/read receipts.
      if (!senderId || !message || message.is_echo || message.is_deleted) continue;

      // Avoid replying to unsupported event types such as reactions.
      if (!message.text && !message.attachments?.length) continue;

      tasks.push(sendMessengerReply(senderId, replyText));
    }
  }

  await Promise.allSettled(tasks);
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const mode = req.query?.["hub.mode"];
    const token = req.query?.["hub.verify_token"];
    const challenge = req.query?.["hub.challenge"];

    if (mode === "subscribe" && token === VERIFY_TOKEN && challenge) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send("Forbidden");
  }

  if (req.method === "POST") {
    // Acknowledge quickly; process events asynchronously within this function.
    try {
      await processWebhook(req.body);
    } catch (error) {
      console.error("Messenger webhook processing failed:", error);
    }
    return res.status(200).send("EVENT_RECEIVED");
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).send("Method Not Allowed");
}
