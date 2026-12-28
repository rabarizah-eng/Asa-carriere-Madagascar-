import { createClient } from "@supabase/supabase-js";

function keyKind(value) {
  if (!value) return "missing";
  if (value.startsWith("sb_secret_")) return "sb_secret";
  if (value.startsWith("sb_publishable_")) return "sb_publishable";
  if (value.startsWith("eyJ")) return "legacy_jwt";
  return "other";
}

// Server routes must never initialize with a publishable/anon key.
export function getSupabaseServerKey() {
  const secretKey = process.env.SUPABASE_SECRET_KEY || "";
  const legacyKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const candidates = [
    { name: "SUPABASE_SECRET_KEY", value: secretKey },
    { name: "SUPABASE_SERVICE_ROLE_KEY", value: legacyKey }
  ];
  const selected = candidates.find(({ value }) => {
    const kind = keyKind(value);
    return kind === "sb_secret" || kind === "legacy_jwt";
  });

  console.info("ACM Supabase server key diagnostic:", {
    selectedVariable: selected?.name || "none",
    secretKeyKind: keyKind(secretKey),
    legacyKeyKind: keyKind(legacyKey)
  });

  if (!selected) {
    throw new Error(
      "Clé Supabase serveur invalide : fournissez une clé sb_secret_ ou une ancienne clé service_role JWT. Une clé sb_publishable_ ne convient pas."
    );
  }
  return selected.value;
}

export function createSupabaseServerClient() {
  const url = process.env.SUPABASE_URL;
  if (!url) throw new Error("SUPABASE_URL manquant.");
  return createClient(url, getSupabaseServerKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}
