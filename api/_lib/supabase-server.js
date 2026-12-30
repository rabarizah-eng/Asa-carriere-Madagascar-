import { createClient } from "@supabase/supabase-js";

function keyKind(value) {
  if (!value) return "missing";
  if (value.startsWith("sb_secret_")) return "sb_secret";
  if (value.startsWith("sb_publishable_")) return "sb_publishable";
  if (value.startsWith("eyJ")) return "legacy_jwt";
  return "other";
}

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
  if (!selected) {
    throw new Error("Clé Supabase serveur manquante ou invalide. Configurez SUPABASE_SECRET_KEY ou SUPABASE_SERVICE_ROLE_KEY.");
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
