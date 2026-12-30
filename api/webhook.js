import { createHmac, timingSafeEqual } from "node:crypto";

const VERIFY_TOKEN = process.env.MESSENGER_VERIFY_TOKEN || "asa-carriere-123";
const GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v26.0";
const META_PAGE_ID = process.env.META_PAGE_ID || "1233592619840764";
const MADAGASCAR_OFFSET_MS = 3 * 60 * 60 * 1000;

// Vercel must leave the request body untouched so Meta's HMAC can be checked.
export const config = { api: { bodyParser: false } };

async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > 1_000_000) throw new Error("Webhook payload too large");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

function isValidMetaSignature(rawBody, signature, appSecret) {
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature) || !appSecret) return false;
  const received = Buffer.from(signature.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

const MENU_TEXT =
  "Bonjour 😊 Merci pour votre message !\\nBienvenue chez ASA & CARRIÈRE !\\n\\nTe hanao inona ianao ?\\n1. CV Pro — 5.000 Ar\\n2. Lettre de motivation — 5.000 Ar\\n3. Pack CV + Lettre — 8.000 Ar\\n4. Mitady offre d'emploi — Tana / Tamatave / Diégo\\n5. Fanontaniana hafa ?\\n\\nSoraty 1, 2, 3, 4 na 5.";

const MENU_ELEMENTS = [
  {
    title: "🦺 OFFRE D'EMPLOI",
    subtitle: "Jereo ireo tolotr'asa sy ny fomba fandefasana candidature.",
    image_url:
      "https://images.unsplash.com/photo-1581092160562-40aa08e78837?w=640&h=360&fit=crop&auto=format&q=70",
    buttons: [{ type: "postback", title: "Hijery", payload: "ACM_MENU_JOBS" }],
  },
  {
    title: "📄 CV + LETTRE",
    subtitle: "Fanampiana amin'ny CV sy lettre de motivation.",
    image_url:
      "https://images.unsplash.com/photo-1586281380349-632531db7ed4?w=640&h=360&fit=crop&auto=format&q=70",
    buttons: [{ type: "postback", title: "Hanohy", payload: "ACM_MENU_CV" }],
  },
  {
    title: "🎤 CONSEILS ENTRETIEN",
    subtitle: "Torohevitra hiomanana amin'ny entretien professionnel.",
    image_url:
      "https://images.unsplash.com/photo-1560250097-0b93528c311a?w=640&h=360&fit=crop&auto=format&q=70",
    buttons: [{ type: "postback", title: "Hijery", payload: "ACM_MENU_INTERVIEW" }],
  },
];

const OPTION_REPLIES = {
  cv:
    "Mila fanampiana amin'ny CV na Lettre de motivation ve ianao? Afaka manampy amin'ny CV Pro sy Lettre de motivation izahay. Lazao anay ny asa kendrenao sy izay antontan-kevitra efa anananao.",
  interview:
    "Torohevitra entretien: 1) Fantaro tsara ny orinasa sy ny poste. 2) Omano ny valin'ny fanontaniana mahazatra. 3) Hazavao amin'ny ohatra ny traikefanao. 4) Tongava ara-potoana ary mitafia madio. Mirary soa! 😊",
  other:
    "Eny ary 😊 Soraty eto ny fanontanianao na izay fanampiana ilainao momba ny asa, CV, na candidature. Hamaly anao izahay.",
};

const FRENCH_MONTHS = {
  janvier: 1, janv: 1, janvier: 1,
  février: 2, fevrier: 2, févr: 2, fevr: 2,
  mars: 3, avril: 4, avr: 4, mai: 5, juin: 6,
  juillet: 7, juil: 7, août: 8, aout: 8,
  septembre: 9, sept: 9, octobre: 10, oct: 10,
  novembre: 11, nov: 11, décembre: 12, decembre: 12, déc: 12, dec: 12,
};

function todayInMadagascar() {
  const d = new Date(Date.now() + MADAGASCAR_OFFSET_MS);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

function dateNumber(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) return null;
  return year * 10000 + month * 100 + day;
}

function parseDeadline(message) {
  const text = String(message || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const marker = /(?:date\s*limite|deadline|cloture|au\s+plus\s+tard|avant\s+le|jusqu.{0,2}au)/.test(text);
  if (!marker) return null;

  const iso = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return dateNumber(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = text.match(/\b(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\b/);
  if (numeric) return dateNumber(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]));

  const named = text.match(/\b(\d{1,2})\s+(janvier|janv|fevrier|fevr|mars|avril|avr|mai|juin|juillet|juil|aout|septembre|sept|octobre|oct|novembre|nov|decembre|dec)\.?\s+(20\d{2})\b/);
  if (named) return dateNumber(Number(named[3]), FRENCH_MONTHS[named[2]], Number(named[1]));
  return null;
}

function isJobPost(message) {
  return /offre\s+d'emploi|offre\s+d’emploi|recrutement|recrute|candidature|technicien|responsable|vendeur|vendeuse|poste\s+a\s+pourvoir|poste\s+à\s+pourvoir/i.test(String(message || ""));
}

function shorten(value, max) {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + "…" : clean;
}

async function fetchActiveOffers() {
  const token = process.env.MESSENGER_PAGE_ACCESS_TOKEN;
  if (!token) throw new Error("Missing MESSENGER_PAGE_ACCESS_TOKEN.");
  const fields = "id,message,created_time,permalink_url";
  const url = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/${META_PAGE_ID}/published_posts`);
  url.searchParams.set("fields", fields);
  url.searchParams.set("limit", "100");
  url.searchParams.set("access_token", token);

  const response = await fetch(url);
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) {
    const message = result?.error?.message || `HTTP ${response.status}`;
    console.error("Facebook Page posts read failed:", message);
    throw new Error("Tsy afaka mamaky ny publications Facebook ny bot. Hamarino ny permission pages_read_engagement an'ilay Page token.");
  }

  const today = todayInMadagascar();
  return (result.data || [])
    .filter(post => post.message && post.permalink_url && isJobPost(post.message))
    .map(post => ({ post, deadline: parseDeadline(post.message) }))
    .filter(item => item.deadline && item.deadline >= today)
    .sort((a, b) => String(b.post.created_time || "").localeCompare(String(a.post.created_time || "")))
    .slice(0, 10)
    .map(({ post, deadline }) => {
      const lines = String(post.message).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const title = lines.find(line => /technicien|responsable|agent|vendeur|vendeuse|chauffeur|comptable|maintenance|stage|emploi|recrut/i.test(line)) || lines[0] || "Offre d'emploi";
      const date = new Date(Date.UTC(Math.floor(deadline / 10000), Math.floor((deadline % 10000) / 100) - 1, deadline % 100));
      const deadlineLabel = date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
      return {
        title: shorten(title.replace(/^[-•📢📣🟢🔵🟠🟡]+\s*/, ""), 80),
        subtitle: `Date limite : ${deadlineLabel}`,
        url: post.permalink_url,
      };
    });
}

function getOption(event) {
  const payload = event?.postback?.payload || event?.message?.quick_reply?.payload;
  if (payload === "ACM_MENU_JOBS") return "jobs";
  if (payload === "ACM_MENU_CV") return "cv";
  if (payload === "ACM_MENU_INTERVIEW") return "interview";

  const text = (event?.message?.text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[!?.,;:]+$/g, "")
    .replace(/\s+/g, " ");

  // Numbered menu: 1 = CV, 2 = letter, 3 = bundle, 4 = offers, 5 = other.
  if (text === "1" || /^(1|1[.) -]? ?cv)\b/.test(text)) return "cv";
  if (text === "2" || /^(2|2[.) -]? ?(?:lettre|motivation))\b/.test(text)) return "letter";
  if (text === "3" || /^(3|3[.) -]? ?(?:pack|cv\s*\+\s*lettre))\b/.test(text)) return "pack";

  // Requests for currently active job offers, including natural French/Malagasy wording.
  if (
    /\b(offres?\s+(?:actifs?|actives?|disponibles?))\b/.test(text) ||
    /\b(offres?\s+d.?emploi\s+(?:actifs?|actives?|disponibles?))\b/.test(text) ||
    /\b(asa\s+(?:mbola\s+)?disponible)\b/.test(text) ||
    /\b(hijery|jereo|asehoy|alefaso)\s+(?:ny\s+)?offres?\b/.test(text) ||
    /^(4|4[.) -]? ?(?:offre|emploi|asa))\b/.test(text)
  ) return "jobs";

  if (text === "5" || /^(5|5[.) -]? ?(?:fanontaniana|question|autre))\b/.test(text)) return "other";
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
  if (!response.ok) console.error("Messenger Send API error:", response.status, result);
}

async function sendJobsReply(recipientId) {
  try {
    const offers = await fetchActiveOffers();
    if (!offers.length) {
      return sendMessengerReply(recipientId, {
        text: "Tsy mbola misy offre d'emploi active hita amin'izao fotoana izao. Araho hatrany ny pejy Asa & Carrière Madagascar fa havaozina eto ny lisitra. 😊",
      });
    }

    return sendMessengerReply(recipientId, {
      attachment: {
        type: "template",
        payload: {
          template_type: "generic",
          elements: offers.map(offer => ({
            title: offer.title,
            subtitle: offer.subtitle,
            buttons: [{ type: "web_url", title: "Hijery ny offre", url: offer.url }],
          })),
        },
      },
    });
  } catch (error) {
    console.error("Active offers retrieval failed:", error.message);
    return sendMessengerReply(recipientId, {
      text: "Miala tsiny, misy olana kely amin'ny fakana ireo offres amin'izao. Azafady jereo mivantana ny publication farany ao amin'ny pejy Asa & Carrière Madagascar.",
    });
  }
}

async function sendMessengerMenu(recipientId) {
  return sendMessengerReply(recipientId, {
    attachment: {
      type: "template",
      payload: { template_type: "generic", elements: MENU_ELEMENTS },
    },
  });
}


async function acmDb(path, options = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error("Supabase Preview config missing");
  const response = await fetch(base + "/rest/v1/" + path, {
    method: options.method || "GET",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      Prefer: options.prefer || "return=representation"
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  if (!response.ok) throw new Error("Supabase " + response.status + ": " + text.slice(0,250));
  return text ? JSON.parse(text) : [];
}

async function startCvIntake(psid, serviceType) {
  const services = {
    cv: { label: "CV Pro", price: 5000 },
    letter: { label: "Lettre de motivation", price: 5000 },
    pack: { label: "Pack CV + Lettre", price: 8000 }
  };
  const service = services[serviceType] || services.pack;
  await acmDb("acm_messenger_sessions?on_conflict=psid", {
    method: "POST", prefer: "resolution=merge-duplicates,return=representation",
    body: { psid, stage: "full_name", data: { service_type: serviceType }, updated_at: new Date().toISOString() }
  });
  await sendMessengerReply(psid, { text: "Tsara! Serivisy: " + service.label + "\\nSarany: " + service.price.toLocaleString("fr-FR") + " Ar.\\nHanangona tsikelikely ny mombamomba anao izahay. Tsy mamorona CV/LM ho azy ny bot; alefa amin'ny administrateur aloha ny fangatahanao. Rehefa nekena sy voamarina ny fandoavana vao manomboka ny asa.\\n\\n1/5 — Inona ny anaranao feno? (Soraty ANNULER raha hijanona.)" });
}

async function continueCvIntake(psid, message) {
  const rows = await acmDb("acm_messenger_sessions?psid=eq." + encodeURIComponent(psid) + "&select=*");
  const session = rows[0];
  if (!session) return false;
  const value = String(message || "").trim();
  if (!value) return true;
  if (/^(annuler|cancel|ajanony)$/i.test(value)) {
    await acmDb("acm_messenger_sessions?psid=eq." + encodeURIComponent(psid), { method: "DELETE" });
    await sendMessengerReply(psid, { text: "Najanona ny fangatahanao. Raha hanomboka indray dia safidio CV + LETTRE." });
    return true;
  }
  const data = session.data || {};
  const steps = {
    full_name: ["full_name", "email", "2/5 — Inona ny email-nao? (Soraty TSY MANANA raha tsy manana.)"],
    email: ["email", "phone", "3/5 — Inona ny numéro téléphone-nao?"],
    phone: ["phone", "desired_position", "4/5 — Inona ny asa na poste kendrenao?"],
    desired_position: ["desired_position", "notes", "5/5 — Lazao fohifohy ny traikefanao na izay tianao hasongadina. (Soraty TSIA raha tsy misy.)"]
  };
  if (session.stage === "notes") {
    data.notes = /^(tsia|non|aucun)$/i.test(value) ? "" : value;
    const saved = await acmDb("acm_cv_requests", { method: "POST", body: {
      psid: psid, full_name: data.full_name, email: /^(tsy manana|non|aucun)$/i.test(data.email || "") ? null : (data.email || null),
      phone: data.phone, desired_position: data.desired_position, notes: ("Service: " + (data.service_type || "pack") + "\\n" + data.notes).trim(), status: "pending_admin"
    }});
    await acmDb("acm_messenger_sessions?psid=eq." + encodeURIComponent(psid), { method: "DELETE" });
    await sendMessengerReply(psid, { text: "Voaray ny fangatahanao! Miandry ny fanekena avy amin'ny administrateur izy izao. Aza mandoa vola aloha." });
    const admin = process.env.ACM_ADMIN_PSID;
    if (admin && saved[0]) {
      const r = saved[0];
      await sendMessengerReply(admin, { attachment: { type: "template", payload: {
        template_type: "button",
        text: "FANGATAHANA " + (data.service_type || "pack").toUpperCase() + " #" + r.id + "\\nAnarana: " + data.full_name + "\\nEmail: " + (data.email || "Tsy misy") + "\\nTéléphone: " + data.phone + "\\nAsa kendrena: " + data.desired_position + "\\nFanamarihana: " + (data.notes || "Tsy misy"),
        buttons: [
          { type: "postback", title: "ACCEPTER", payload: "ACM_CV_APPROVE:" + r.id },
          { type: "postback", title: "REFUSER", payload: "ACM_CV_REJECT:" + r.id }
        ]
      }}});
    } else {
      console.error("ACM_ADMIN_PSID missing; request stored but no Messenger admin alert.");
    }
    return true;
  }
  const step = steps[session.stage];
  if (!step) return false;
  data[step[0]] = value;
  await acmDb("acm_messenger_sessions?on_conflict=psid", {
    method: "POST", prefer: "resolution=merge-duplicates,return=representation",
    body: { psid: psid, stage: step[1], data: data, updated_at: new Date().toISOString() }
  });
  await sendMessengerReply(psid, { text: step[2] });
  return true;
}

async function handlePaymentProof(psid, attachments) {
  const proof = (attachments || []).find(item =>
    item?.type === "image" && /^https:\/\//i.test(item?.payload?.url || "")
  );
  if (!proof) {
    await sendMessengerReply(psid, { text: "Azafady alefaso ho sary (photo) ny porofo fandoavana Orange Money." });
    return true;
  }

  const rows = await acmDb(
    "acm_cv_requests?psid=eq." + encodeURIComponent(psid) +
    "&status=eq.awaiting_payment&select=id,status,notes"
  );
  const request = rows[0];
  if (!request) {
    await sendMessengerReply(psid, { text: "Tsy nahita fangatahana miandry fandoavana mifandray amin'ity kaonty ity izahay. Raha efa nandefa porofo ianao dia miandrasa kely na manorata amin'ny administrateur." });
    return true;
  }

  const proofUrl = proof.payload.url;
  const notes = [request.notes || "", "Payment proof (Messenger attachment): " + proofUrl].filter(Boolean).join("\n");
  await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(request.id), {
    method: "PATCH",
    body: { status: "payment_submitted_ok", notes }
  });

  await sendMessengerReply(psid, { text: "Voaray ny sarin'ny porofo fandoavana. Miandry fanamarinana avy amin'ny administrateur ianao. Tsy mbola manomboka ny fanamboarana CV + Lettre raha tsy voamarina ny fandoavana." });

  const admin = process.env.ACM_ADMIN_PSID;
  if (admin) {
    const buttons = [];
    if (proofUrl) buttons.push({ type: "web_url", title: "JEREO NY POROFO", url: proofUrl });
    buttons.push(
      { type: "postback", title: "VOAMARINA / PAID", payload: "ACM_PAYMENT_CONFIRM:" + request.id },
      { type: "postback", title: "TSY VOAMARINA", payload: "ACM_PAYMENT_REJECT:" + request.id }
    );
    await sendMessengerReply(admin, { attachment: { type: "template", payload: {
      template_type: "button",
      text: "POROFO ORANGE MONEY — fangatahana #" + request.id + "\\nJereo aloha ny porofo, dia ianao no manamarina na mandà. Tsy manomboka ho azy ny CV/LM.",
      buttons
    }}});
  } else {
    console.error("ACM_ADMIN_PSID missing; payment proof stored but no admin alert.");
  }
  return true;
}

async function handlePaymentReview(senderId, payload) {
  const match = String(payload || "").match(/^ACM_PAYMENT_(CONFIRM|REJECT):([0-9a-f-]+)$/i);
  if (!match) return false;
  if (!process.env.ACM_ADMIN_PSID || senderId !== process.env.ACM_ADMIN_PSID) {
    await sendMessengerReply(senderId, { text: "Tsy nahazo alalana hanamarina fandoavana ianao." });
    return true;
  }

  const id = match[2];
  const rows = await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(id) + "&select=*");
  const request = rows[0];
  if (!request || request.status !== "payment_submitted_ok") {
    await sendMessengerReply(senderId, { text: "Tsy hita na efa nokarakaraina ilay porofo fandoavana." });
    return true;
  }

  if (match[1].toUpperCase() === "REJECT") {
    await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(id), {
      method: "PATCH", body: { status: "awaiting_payment" }
    });
    await sendMessengerReply(request.psid, { text: "Mbola tsy voamarina ilay porofo fandoavana. Azafady jereo ny transaction Orange Money ary alefaso indray ny porofo mazava raha ilaina." });
    await sendMessengerReply(senderId, { text: "Voarakitra: tsy nekena ilay porofo. Mbola miandry fandoavana ilay fangatahana." });
  } else {
    await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(id), {
      method: "PATCH", body: { status: "paid_ok" }
    });
    await sendMessengerReply(request.psid, { text: "Voamarina ny fandoavanao. Afaka manomboka ny fikarakarana CV + Lettre ny administrateur. Hampandre anao izahay rehefa misy fivoarana." });
    await sendMessengerReply(senderId, { text: "Voamarina ny fandoavana. Voamarika ho PAID ilay fangatahana; mbola ny administrateur no manomboka ny fanamboarana CV/LM." });
  }
  return true;
}

async function handleCvApproval(senderId, payload) {
  const match = String(payload || "").match(/^ACM_CV_(APPROVE|REJECT):([0-9a-f-]+)$/i);
  if (!match) return false;
  if (!process.env.ACM_ADMIN_PSID || senderId !== process.env.ACM_ADMIN_PSID) {
    await sendMessengerReply(senderId, { text: "Tsy nahazo alalana hanao izany ianao." });
    return true;
  }
  const id = match[2];
  const rows = await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(id) + "&select=*");
  const request = rows[0];
  if (!request || request.status !== "pending_admin") {
    await sendMessengerReply(senderId, { text: "Tsy hita na efa nokarakaraina io fangatahana io." });
    return true;
  }
  if (match[1].toUpperCase() === "REJECT") {
    await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(id), { method: "PATCH", body: { status: "rejected", reviewed_at: new Date().toISOString() } });
    await sendMessengerReply(request.psid, { text: "Miala tsiny, tsy nekena ny fangatahanao amin'izao fotoana izao. Misaotra anao." });
    await sendMessengerReply(senderId, { text: "Voarakitra: nolavina ilay fangatahana." });
  } else {
    await acmDb("acm_cv_requests?id=eq." + encodeURIComponent(id), { method: "PATCH", body: { status: "awaiting_payment", reviewed_at: new Date().toISOString() } });
    const number = process.env.ACM_ORANGE_MONEY_NUMBER;
    const holder = process.env.ACM_ORANGE_MONEY_HOLDER || "Asa & Carrière Madagascar";
    const serviceMatch = String(request.notes || "").match(/Service:\\s*(cv|letter|pack)/i);
    const serviceType = serviceMatch ? serviceMatch[1].toLowerCase() : "pack";
    const servicePrices = { cv: 5000, letter: 5000, pack: 8000 };
    const serviceLabels = { cv: "CV Pro", letter: "Lettre de motivation", pack: "Pack CV + Lettre" };
    const amount = servicePrices[serviceType];
    if (number) {
      await sendMessengerReply(request.psid, { text: "Nekena ny fangatahanao!\\nSerivisy: " + serviceLabels[serviceType] + "\\nSarany: " + amount.toLocaleString("fr-FR") + " Ar\\nOrange Money: " + number + "\\nAnarana: " + holder + "\\nAlefaso eto ny porofo fandoavana. Hanamarina izany ny administrateur vao manomboka ny fikarakarana (vita ao anatin'ny 1 heure aorian'ny fanamarinana)." });
    } else {
      await sendMessengerReply(request.psid, { text: "Nekena ny fangatahanao! Hifandray aminao ny administrateur handefa ny toromarika momba ny Orange Money." });
    }
    await sendMessengerReply(senderId, { text: number ? "Nekena ilay fangatahana ary nalefa ny toromarika Orange Money." : "Nekena ilay fangatahana, saingy mbola tsy voapetraka ny numéro Orange Money ao amin'ny Preview." });
  }
  return true;
}

async function processWebhook(body) {
  if (body?.object !== "page" || !Array.isArray(body.entry)) return;
  const tasks = [];

  for (const entry of body.entry) {
    for (const event of entry.messaging || []) {
      const senderId = event?.sender?.id;
      if (!senderId || event?.message?.is_echo || event?.message?.is_deleted) continue;

      const option = getOption(event);
      const payload = event?.postback?.payload || event?.message?.quick_reply?.payload;
      if (payload && await handlePaymentReview(senderId, payload)) continue;
      if (payload && await handleCvApproval(senderId, payload)) continue;
      if (option === "jobs") {
        tasks.push(sendJobsReply(senderId));
        continue;
      }
      if (option === "cv" || option === "letter" || option === "pack") {
        tasks.push(startCvIntake(senderId, option));
        continue;
      }
      if (option) {
        tasks.push(sendMessengerReply(senderId, { text: OPTION_REPLIES[option] }));
        continue;
      }

      const message = event?.message;
      if (!message || (!message.text && !message.attachments?.length)) continue;
      if (message.text) {
        tasks.push((async () => {
          const handled = await continueCvIntake(senderId, message.text);
          if (!handled) { await sendMessengerReply(senderId, { text: MENU_TEXT }); }
        })());
      } else if (message.attachments?.length) {
        tasks.push(handlePaymentProof(senderId, message.attachments));
      }
    }
  }
  await Promise.allSettled(tasks);
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    // Read Meta's dotted query parameters from both Vercel's parsed query
    // and the raw request URL, so verification works across runtimes.
    const requestUrl = new URL(req.url || "/", "https://" + (req.headers?.host || "localhost"));
    const mode = req.query?.["hub.mode"] ?? requestUrl.searchParams.get("hub.mode");
    const token = req.query?.["hub.verify_token"] ?? requestUrl.searchParams.get("hub.verify_token");
    const challenge = req.query?.["hub.challenge"] ?? requestUrl.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token === VERIFY_TOKEN && challenge) return res.status(200).send(challenge);
    console.warn("Messenger webhook verification rejected:", {
      method: req.method,
      modeReceived: mode === "subscribe",
      tokenReceived: Boolean(token),
      challengeReceived: Boolean(challenge),
      tokenMatched: token === VERIFY_TOKEN
    });
    return res.status(403).send("Forbidden");
  }

  if (req.method === "POST") {
    const appSecret = process.env.MESSENGER_APP_SECRET;
    if (!appSecret) {
      console.error("MESSENGER_APP_SECRET is missing; rejecting webhook request.");
      return res.status(500).send("Webhook security is not configured");
    }

    let rawBody;
    try {
      rawBody = await readRawBody(req);
    } catch (error) {
      console.error("Messenger webhook body read failed:", error.message);
      return res.status(400).send("Invalid request body");
    }

    const signature = req.headers?.["x-hub-signature-256"];
    if (!isValidMetaSignature(rawBody, signature, appSecret)) {
      console.warn("Messenger webhook rejected: invalid X-Hub-Signature-256.");
      return res.status(401).send("Invalid signature");
    }

    let body;
    try {
      body = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.status(400).send("Invalid JSON");
    }

    try {
      await processWebhook(body);
    } catch (error) {
      console.error("Messenger webhook processing failed:", error);
    }
    return res.status(200).send("EVENT_RECEIVED");
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).send("Method Not Allowed");
}
