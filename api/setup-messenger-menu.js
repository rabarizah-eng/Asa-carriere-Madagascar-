import { timingSafeEqual } from "node:crypto";

export default async function handler(req, res) {
  // This endpoint changes the Page's persistent menu, so it must never be public.
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).send("Method not allowed");
  }

  const expected = String(process.env.MESSENGER_VERIFY_TOKEN || "");
  const authorization = String(req.headers.authorization || "");
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);

  if (
    !expected ||
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }

  const token = process.env.MESSENGER_PAGE_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ ok: false, error: "Page token is not configured" });

  const version = process.env.MESSENGER_GRAPH_VERSION || "v27.0";
  const pageId = "1233592619840764";
  const payload = {
    persistent_menu: [{
      locale: "default",
      composer_input_disabled: false,
      call_to_actions: [
        { type: "postback", title: "CV et lettre de motivation", payload: "ACM_MENU_CV_LM" },
        { type: "postback", title: "Question sur une offre", payload: "ACM_MENU_QUESTION_OFFRE" },
        { type: "postback", title: "Nouvelles offres", payload: "ACM_MENU_NOUVELLES_OFFRES" },
        { type: "postback", title: "À propos d'Asa & Carrière", payload: "ACM_MENU_INFOS_PAGE" }
      ]
    }]
  };

  try {
    const response = await fetch(
      `https://graph.facebook.com/${version}/${pageId}/messenger_profile?access_token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("ACM persistent menu setup failed:", result.error?.message || response.status);
      return res.status(502).json({ ok: false, error: result.error?.message || "Meta API request failed" });
    }
    return res.status(200).json({ ok: true, result });
  } catch (error) {
    console.error("ACM persistent menu setup error:", error.message);
    return res.status(502).json({ ok: false, error: "Could not reach Meta Graph API" });
  }
}
