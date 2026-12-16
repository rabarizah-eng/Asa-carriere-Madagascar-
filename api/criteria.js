import crypto from 'node:crypto';

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée.' });
  const token = process.env.ACM_ADMIN_DELETE_TOKEN;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !url || !key) return res.status(503).json({ error: 'Configuration administrateur/Supabase incomplète.' });
  if (!safeEqual(req.headers['x-admin-delete-token'], token)) return res.status(401).json({ error: 'Code administrateur incorrect.' });
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  try {
    if (req.body?.action === 'save') {
      const job = String(req.body.job || '').trim().slice(0, 160);
      const text = String(req.body.text || '').trim().slice(0, 12000);
      if (!job || !text) return res.status(400).json({ error: 'Poste et critères obligatoires.' });
      const response = await fetch(`${url}/rest/v1/app_settings?on_conflict=setting_key`, {
        method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ setting_key: 'active_recruitment_criteria', setting_value: { job, text, updated_at: new Date().toISOString() } })
      });
      if (!response.ok) throw new Error(`Enregistrement Supabase (${response.status}): ${(await response.text()).slice(0, 220)}`);
      return res.status(200).json({ success: true, message: 'Critères enregistrés sur le serveur.' });
    }
    const response = await fetch(`${url}/rest/v1/app_settings?setting_key=eq.active_recruitment_criteria&select=setting_value&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!response.ok) throw new Error(`Lecture Supabase (${response.status}): ${(await response.text()).slice(0, 220)}`);
    const rows = await response.json();
    return res.status(200).json({ success: true, criteria: rows[0]?.setting_value || null });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Erreur critères.' });
  }
}
