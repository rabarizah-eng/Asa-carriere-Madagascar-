const VERIFY_TOKEN = process.env.MESSENGER_VERIFY_TOKEN || "asa-carriere-123";
const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v26.0";

const MENU_TEXT =
  "Miarahaba anao! Tongasoa eto amin'ny Asa & Carrière Madagascar. 😊\nSafidio izay fanampiana ilainao:";

const MENU_ELEMENTS = [
  {
    title: "🦺 OFFRE D'EMPLOI",
    subtitle: "Jereo ireo tolotr'asa sy ny fomba fandefasana candidature.",
    image_url:
      "https://images.unsplash.com/photo-1581092160562-40aa08e78837?w=640&h=360&fit=crop&auto=format&q=70",
    buttons: [
      { type: "postback", title: "Hijery", payload: "ACM_MENU_JOBS" },
    ],
  },
  {
    title: "📄 CV + LETTRE",
    subtitle: "Fanampiana amin'ny CV sy lettre de motivation.",
    image_url:
      "https://images.unsplash.com/photo-1586281380349-632531db7ed4?w=640&h=360&fit=crop&auto=format&q=70",
    buttons: [
      { type: "postback", title: "Hanohy", payload: "ACM_MENU_CV" },
    ],
  },
  {
    title: "🎤 CONSEILS ENTRETIEN",
    subtitle: "Torohevitra hiomanana amin'ny entretien professionnel.",
    image_url:
      "https://images.unsplash.com/photo-1560250097-0b93528c311a?w=640&h=360&fit=crop&auto=format&q=70",
    buttons: [
      { type: "postback", title: "Hijery", payload: "ACM_MENU_INTERVIEW" },
    ],
  },
];

const OPTION_REPLIES = {
  jobs:
    "Momba ny tolotr'asa: araho ny pejy Asa & Carrière Madagascar mba hahitanao ireo offres vaovao. Ny fomba fandefasana candidature dia hita ao amin'ny annonce tsirairay. 😊",
  cv:
    "Mila fanampiana amin'ny CV na Lettre de motivation ve ianao? Afaka manampy amin'ny CV Pro sy Lettre de motivation izahay. Lazao anay ny asa kendrenao sy izay antontan-kevitra efa anananao.",
  interview:
    "Torohevitra entretien: 1) Fantaro tsara ny orinasa sy ny poste. 2) Omano ny valin'ny fanontaniana mahazatra. 3) Hazavao amin'ny ohatra ny traikefanao. 4) Tongava ara-potoana ary mitafia madio. Mirary soa! 😊",
};

function getOption(event) {
  const payload = event?.postback?.payload || event?.message?.quick_reply?.payload;
  if (payload === "ACM_MENU_JOBS") return "jobs";
  if (payload === "ACM_MENU_CV") return "cv";
  if (payload === "ACM_MENU_INTERVIEW") return "interview";

  const text = (event?.message?.text || "").trim().toLowerCase();
  if (/^(1|1[.) -]? ?offre)/.test(text)) return "jobs";
  if (/^(2|2[.) -]? ?cv)/.test(text)) return "cv";
  if (/^(3|3[.) -]? ?conseils?)/.test(text)) return "interview";
  return null;
}

async function sendMessengerReply(recipientId, message) {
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
        message,
      }),
    }
  );

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Messenger Send API error:", response.status, result);
  }
}

async function sendMessengerMenu(recipientId) {
  return sendMessengerReply(recipientId, {
    attachment: {
      type: "template",
      payload: {
        template_type: "generic",
        elements: MENU_ELEMENTS,
      },
    },
  });
}

async function processWebhook(body) {
  if (body?.object !== "page" || !Array.isArray(body.entry)) return;

  const tasks = [];

  for (const entry of body.entry) {
    for (const event of entry.messaging || []) {
      const senderId = event?.sender?.id;
      if (!senderId || event?.message?.is_echo || event?.message?.is_deleted) continue;

      // One-time admin-only capture: logs a PSID only for this exact phrase.
      if ((event?.message?.text || "").trim() === "ACM_ADMIN_PSID_CAPTURE_2026") {
        console.log("[ACM_ADMIN_PSID_CAPTURE]", senderId);
        continue;
      }

      const option = getOption(event);
      if (option) {
        tasks.push(sendMessengerReply(senderId, { text: OPTION_REPLIES[option] }));
        continue;
      }

      // Ignore delivery/read receipts, reactions, and unsupported events.
      const message = event?.message;
      if (!message || (!message.text && !message.attachments?.length)) continue;

      tasks.push(sendMessengerReply(senderId, { text: MENU_TEXT }));
      tasks.push(sendMessengerMenu(senderId));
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
