import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export const config = { api: { bodyParser: false } };

const DEMO_OFFER_ID = "7a1c6e50-3e1a-4e90-9d2a-202612170001";
const GRAPH_VERSION = process.env.MESSENGER_GRAPH_VERSION || "v27.0";

function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuration Supabase serveur manquante");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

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

async function sendText(psid, text) {
  const token = process.env.MESSENGER_PAGE_ACCESS_TOKEN;
  if (!token) throw new Error("Token Messenger non configuré");
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/me/messages?access_token=${encodeURIComponent(token)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || "Erreur Send API Messenger");
  return result;
}

async function getOffer(supabase, requestedId) {
  const id = requestedId || DEMO_OFFER_ID;
  const { data, error } = await supabase.from("acm_job_offers").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

function isYes(value) {
  const answer = String(value || "").trim();
  return /\b(dts|bts)\b/i.test(answer)
    || /^(oui|yes)\b/i.test(answer)
    || /\b(j'ai|je possède|titulaire)\b/i.test(answer);
}
function isNo(value) {
  const answer = String(value || "").trim();
  return /^(non|aucun|aucune|sans diplôme|je n'ai aucun diplôme|je n'ai pas de diplôme|je ne possède pas de diplôme)\b/i.test(answer);
}
function isRelevantSpecialty(value) {
  return /(m[eé]canique|maintenance|industriel|g[eé]nie m[eé]ca)/i.test(value);
}
function isClearlyUnrelated(value) {
  return /\b(comptabilit[eé]|droit|marketing|tourisme|informatique|communication|lettres)\b/i.test(value)
    && !isRelevantSpecialty(value);
}

async function startOrLoadSession(supabase, psid, offerId) {
  const offer = await getOffer(supabase, offerId);
  if (!offer) {
    await sendText(psid, "Cette offre n’est pas disponible pour le moment. Merci de revenir depuis le lien de l’offre Asa & Carrière Madagascar.");
    return null;
  }
  if (!offer.is_active && !offer.is_fictional) {
    await sendText(psid, "Cette offre est clôturée ou indisponible.");
    return null;
  }
  const { data: existing, error: readError } = await supabase
    .from("acm_messenger_sessions").select("*").eq("psid", psid).maybeSingle();
  if (readError) throw readError;
  if (existing && existing.offer_id === offer.id && existing.screening_status === "in_progress") {
    return { session: existing, offer };
  }
  const initial = {
    psid, offer_id: offer.id, current_step: "diploma",
    answers: {}, screening_status: "in_progress", updated_at: new Date().toISOString()
  };
  const { data: session, error } = await supabase.from("acm_messenger_sessions")
    .upsert(initial, { onConflict: "psid" }).select("*").single();
  if (error) throw error;
  await sendText(psid,
    `Bonjour et bienvenue sur Asa & Carrière Madagascar.\n\nOffre : ${offer.title} — ${offer.location}.\n\nCette présélection est un test. Nous allons vérifier uniquement les critères obligatoires.\n\nQuestion 1/5 : Possédez-vous déjà le diplôme obligatoire indiqué dans l’offre : ${offer.required_diploma_text} ? Répondez Oui, Non ou À préciser.`);
  return { session, offer, justStarted: true };
}

async function updateSession(supabase, psid, patch) {
  const { data, error } = await supabase.from("acm_messenger_sessions")
    .update({ ...patch, updated_at: new Date().toISOString() }).eq("psid", psid).select("*").single();
  if (error) throw error;
  return data;
}

async function handleCandidateMessage(supabase, psid, text, offerId) {
  const loaded = await startOrLoadSession(supabase, psid, offerId);
  if (!loaded || loaded.justStarted) return;
  const { session, offer } = loaded;
  if (session.screening_status !== "in_progress") {
    await sendText(psid, "Votre présélection précédente est terminée. Pour recommencer, ouvrez à nouveau le lien de l’offre.");
    return;
  }
  const answers = { ...(session.answers || {}) };
  const answer = String(text || "").trim();
  if (!answer) {
    await sendText(psid, "Merci de répondre par message texte pour continuer.");
    return;
  }

  if (session.current_step === "diploma") {
    answers.diploma = answer;
    if (isNo(answer)) {
      await updateSession(supabase, psid, { answers, screening_status: "blocked", current_step: "finished" });
      await sendText(psid, "Merci pour votre réponse. Le diplôme indiqué est obligatoire pour cette offre. Votre candidature ne peut donc pas poursuivre cette présélection. Vous pourrez consulter d’autres offres correspondant à votre profil.");
      return;
    }
    if (!isYes(answer)) {
      await updateSession(supabase, psid, { answers, screening_status: "human_review", current_step: "finished" });
      await sendText(psid, "Votre réponse ne permet pas de confirmer le diplôme obligatoire. Nous ne vous refusons pas automatiquement : votre situation devra être vérifiée par un administrateur.");
      return;
    }
    await updateSession(supabase, psid, { answers, current_step: "specialty" });
    await sendText(psid, "Question 2/5 : Quelle est l’intitulé exact de votre diplôme et votre spécialité ?");
    return;
  }

  if (session.current_step === "specialty") {
    answers.specialty = answer;
    if (isClearlyUnrelated(answer)) {
      await updateSession(supabase, psid, { answers, screening_status: "blocked", current_step: "finished" });
      await sendText(psid, "Merci. La spécialité déclarée ne correspond pas au domaine obligatoire de cette offre. La présélection s’arrête ici ; vous pourrez consulter d’autres offres.");
      return;
    }
    if (!isRelevantSpecialty(answer)) {
      await updateSession(supabase, psid, { answers, screening_status: "human_review", current_step: "finished" });
      await sendText(psid, "La spécialité n’est pas assez claire pour prendre une décision automatique. Votre dossier devra être vérifié par un administrateur ; vous n’êtes pas rejeté automatiquement.");
      return;
    }
    await updateSession(supabase, psid, { answers, current_step: "experience" });
    await sendText(psid, "Question 3/5 : Combien d’années d’expérience avez-vous en maintenance ou dans un domaine proche ? (L’expérience est souhaitée, pas éliminatoire.)");
    return;
  }

  if (session.current_step === "experience") {
    answers.experience = answer;
    await updateSession(supabase, psid, { answers, current_step: "location" });
    await sendText(psid, "Question 4/5 : Dans quelle ville ou région êtes-vous actuellement ?");
    return;
  }

  if (session.current_step === "location") {
    answers.location = answer;
    await updateSession(supabase, psid, { answers, current_step: "availability" });
    await sendText(psid, "Question 5/5 : À partir de quand seriez-vous disponible ?");
    return;
  }

  if (session.current_step === "availability") {
    answers.availability = answer;
    await updateSession(supabase, psid, { answers, screening_status: "prequalified", current_step: "finished" });
    await sendText(psid, "Merci. Vous avez passé le premier filtre déclaratif pour cette offre. Ce résultat n’est pas une décision d’embauche et les diplômes devront être vérifiés par un humain.\n\nIMPORTANT : le dépôt sécurisé du CV et de la lettre de motivation n’est pas encore activé dans cette version de test. N’envoyez pas de document sensible ici pour le moment.");
    return;
  }

  await sendText(psid, "La session est terminée. Ouvrez à nouveau le lien de l’offre pour recommencer.");
}


const ACM_SITE = "https://asa-carriere-madagascar-mpgy0buyv-rabarizah-6357.vercel.app";
const GENERAL_MENU = "Bonjour et bienvenue chez Asa & Carrière Madagascar !\n\nJe suis l’assistant d’orientation ACM. Choisissez un sujet :\n\n1️⃣ Trouver un emploi\n2️⃣ Préparer ou déposer un CV\n3️⃣ Entreprise / recrutement\n4️⃣ Partenariat\n5️⃣ Services publics et démarches\n6️⃣ Santé et pharmacies de garde\n7️⃣ Autre question\n\nRépondez simplement par le numéro correspondant. Vous pouvez écrire MENU à tout moment.";

async function handleGeneralMessage(psid, text) {
  const value = String(text || "").trim().toLowerCase();
  if (!value || /^(bonjour|salut|hello|hi|menu|start|commencer|aide|help)$/i.test(value)) {
    await sendText(psid, GENERAL_MENU);
    return;
  }
  if (/^(1|emploi|travail|offre|offres|job)$/i.test(value)) {
    await sendText(psid, "Pour consulter les opportunités, retrouvez les annonces publiées sur notre page Facebook Asa & Carrière Madagascar : https://www.facebook.com/share/1BSJ3Ph62i/\n\nLisez chaque annonce et contactez directement l’employeur avec les coordonnées indiquées. ACM relaie les opportunités et ne garantit pas la sélection.");
    return;
  }
  if (/^(2|cv|candidature|candidat)$/i.test(value)) {
    await sendText(psid, "Pour préparer votre candidature :\n1. Préparez un CV à jour.\n2. Lisez les critères de l’offre.\n3. Suivez le canal de candidature indiqué par l’employeur.\n\n⚠️ Le dépôt sécurisé de CV directement dans ce Bot n’est pas encore activé. N’envoyez pas de document personnel ici pour le moment.\n\nÉcrivez MENU pour revenir aux rubriques.");
    return;
  }
  if (/^(3|entreprise|recruteur|recrutement)$/i.test(value)) {
    await sendText(psid, "Vous représentez une entreprise ? Asa & Carrière Madagascar peut étudier une demande de diffusion d’offre et présenter ses solutions RH en développement.\n\nContact : Rabarizah@gmail.com\nEspace client : " + ACM_SITE + "/client.html\n\nLes outils de présélection et les espaces RH sont encore en développement.");
    return;
  }
  if (/^(4|partenariat|partenaire)$/i.test(value)) {
    await sendText(psid, "Merci pour votre intérêt pour un partenariat avec Asa & Carrière Madagascar. Présentez votre organisation, votre objectif et le type de collaboration envisagé par e-mail : Rabarizah@gmail.com\n\nInformations : " + ACM_SITE + "/#partenaires");
    return;
  }
  if (/^(5|service public|services publics|administration|démarche|demarche)$/i.test(value)) {
    await sendText(psid, "Le guide ACM rassemble des liens vers des portails et informations administratives. Consultez : " + ACM_SITE + "/services-publics.html\n\nVérifiez toujours les formalités, pièces et horaires auprès du service officiel concerné. ACM est un relais d’information indépendant.");
    return;
  }
  if (/^(6|santé|sante|pharmacie|pharmacies|hôpital|hopital)$/i.test(value)) {
    await sendText(psid, "Consultez les rubriques santé et pharmacies de garde sur le site ACM : " + ACM_SITE + "/#pharmacies\n\nLes gardes peuvent changer : appelez la pharmacie avant de vous déplacer. En urgence à Madagascar, les numéros nationaux affichés sur le site sont 930 (BNGRC), 117 (police) et 118 (pompiers).");
    return;
  }
  if (/^(7|autre|autre question)$/i.test(value)) {
    await sendText(psid, "Écrivez votre question en quelques phrases. Je peux vous orienter vers les rubriques ACM. Pour une réponse plus précise, indiquez le sujet et la ville ou région concernée.\n\nÉcrivez MENU pour revoir les rubriques.");
    return;
  }
  await sendText(psid, "Merci pour votre message. Pour le moment, je peux vous orienter vers les rubriques principales d’ACM. Choisissez un numéro ou écrivez MENU pour afficher la liste. Les questions libres ne sont pas encore traitées par une IA générative.");
}

async function processEvent(supabase, event) {
  const psid = event?.sender?.id;
  if (!psid || event?.message?.is_echo) return;
  const messageId = event?.message?.mid;
  if (messageId) {
    const { error } = await supabase.from("acm_messenger_events").insert({ message_id: messageId });
    if (error?.code === "23505") return;
    if (error) throw error;
  }
  const referral = event?.referral?.ref || event?.message?.referral?.ref || "";
  const text = event?.message?.text || event?.postback?.title || event?.postback?.payload || "";
  if (referral.startsWith("offer:")) {
    await handleCandidateMessage(supabase, psid, text, referral.slice(6));
    return;
  }
  await handleGeneralMessage(psid, text);
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const mode = req.query["hub.mode"] || req.query["hub[mode]"];
    const token = req.query["hub.verify_token"] || req.query["hub[verify_token]"];
    const challenge = req.query["hub.challenge"] || req.query["hub[challenge]"];
    if (mode === "subscribe" && token && token === process.env.MESSENGER_VERIFY_TOKEN && challenge) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send("Verification failed");
  }

  if (req.method !== "POST") return res.status(405).send("Method not allowed");
  let rawBody;
  try {
    rawBody = await readRawBody(req);
    if (!validSignature(rawBody, req.headers["x-hub-signature-256"], process.env.MESSENGER_APP_SECRET)) {
      return res.status(401).send("Invalid signature");
    }
    const body = JSON.parse(rawBody.toString("utf8"));
    if (body.object !== "page") return res.status(404).send("Not a Page event");
    const supabase = getSupabase();
    for (const entry of body.entry || []) {
      for (const event of entry.messaging || []) {
        try {
          await processEvent(supabase, event);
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
