// Server-only Supabase access. Never import this file from anything that
// ships to the browser — it reads the SECRET key, which must stay on the
// server (Vercel injects it from your Project Settings -> Environment
// Variables; it is never sent to the client).

const { createClient } = require('@supabase/supabase-js');

let _admin = null;

function getConfigError() {
  const missing = [];
  if (!process.env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!process.env.SUPABASE_SECRET_KEY) missing.push('SUPABASE_SECRET_KEY');
  if (missing.length) {
    return 'Server is missing required environment variable(s): ' + missing.join(', ') +
      '. Set them in your Vercel project (Settings -> Environment Variables), matching the values from your Supabase project (Settings -> API Keys), then redeploy.';
  }
  return null;
}

// Admin client: uses the SECRET key, bypasses Row Level Security entirely.
// This is the only client KBBL's backend ever uses to read/write data.
function supabaseAdmin() {
  if (_admin) return _admin;
  const err = getConfigError();
  if (err) throw new Error(err);
  _admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  return _admin;
}

// Verifies the Supabase Auth session JWT the frontend sends after login
// (Authorization: Bearer <token>). Returns the user object if valid,
// or null if missing/invalid/expired. This is unrelated to the project's
// own API key (publishable/secret) — it's the end user's login session.
async function getAuthedUser(req) {
  const header = req.headers['authorization'] || req.headers['Authorization'];
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const { data, error } = await supabaseAdmin().auth.getUser(token);
    if (error || !data || !data.user) return null;
    return data.user;
  } catch (e) {
    return null;
  }
}

// Convenience for handlers: verifies auth and, if it fails, writes the 401
// response itself and returns null so the caller can just do
//   const user = await requireAuth(req, res); if (!user) return;
async function requireAuth(req, res) {
  const user = await getAuthedUser(req);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Login diperlukan untuk aksi ini.' });
    return null;
  }
  return user;
}

module.exports = { supabaseAdmin, getAuthedUser, requireAuth, getConfigError };
