import crypto from 'node:crypto';

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function todayInMadagascar() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Indian/Antananarivo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function present(row) {
  const status = row.status === 'draft' ? 'draft' : (row.deadline < todayInMadagascar() ? 'expired' : 'active');
  return { ...row, effective_status: status };
}

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Méthode non autorisée.' });
  const token = process.env.ACM_ADMIN_DELETE_TOKEN;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !url || !key) return res.status(503).json({ error: 'Configuration administrateur/Supabase incomplète.' });
  if (!safeEqual(req.headers['x-admin-delete-token'], token)) return res.status(401).json({ error: 'Code administrateur incorrect.' });
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  try {
    if (req.method === 'GET') {
      const response = await fetch(`${url}/rest/v1/job_offers?select=*&order=deadline.asc,created_at.desc`, { headers });
      if (!response.ok) throw new Error(`Lecture Supabase (${response.status}): ${(await response.text()).slice(0, 200)}`);
      return res.status(200).json({ offers: (await response.json()).map(present) });
    }
    const body = req.body || {};
    const title = String(body.title || '').trim().slice(0, 180);
    const deadline = String(body.deadline || '').trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return res.status(400).json({ error: 'Titre et date limite valides obligatoires.' });
    const [year, month, day] = deadline.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return res.status(400).json({ error: 'Date limite invalide.' });
    const record = {
      title, company: String(body.company || '').trim().slice(0, 180) || null,
      location: String(body.location || '').trim().slice(0, 180) || null,
      contract_type: String(body.contract_type || '').trim().slice(0, 100) || null,
      description: String(body.description || '').trim().slice(0, 12000) || null,
      application_url: String(body.application_url || '').trim().slice(0, 1000) || null,
      contact_email: String(body.contact_email || '').trim().slice(0, 254) || null,
      deadline, status: body.status === 'draft' ? 'draft' : 'active'
    };
    const response = await fetch(`${url}/rest/v1/job_offers`, { method: 'POST', headers, body: JSON.stringify(record) });
    if (!response.ok) throw new Error(`Enregistrement Supabase (${response.status}): ${(await response.text()).slice(0, 220)}`);
    const rows = await response.json();
    return res.status(201).json({ offer: present(rows[0]) });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Erreur serveur.' });
  }
}
