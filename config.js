// Publishable key + project URL are meant to be public (same trust level
// as the old "anon" key) — Supabase's own docs say they're safe in page
// source. This endpoint just lets the static frontend read them from
// Vercel's environment variables instead of having them hardcoded into
// index.html, so all configuration stays in one place (Vercel's dashboard).
// The SECRET key is never read or exposed here.

module.exports = function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return res.status(500).json({
      ok: false,
      error: 'Server belum dikonfigurasi: set SUPABASE_URL dan SUPABASE_PUBLISHABLE_KEY di Vercel (Project Settings -> Environment Variables), lalu deploy ulang.'
    });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, data: { url, publishableKey: key } });
};
