// Public Supabase settings for the browser. Both values are safe to expose:
// the publishable (anon) key only grants what Row Level Security allows.
// Never put the service_role / secret key here.
function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
module.exports = (req, res) => {
  if (req.method !== 'GET') return send(res, 405, { error: 'GETで取得してください。' });
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const supabasePublishableKey = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const looksSecret = /^sb_secret_/.test(supabasePublishableKey) || /service_role/.test(
    (() => { try { return Buffer.from(supabasePublishableKey.split('.')[1] || '', 'base64').toString(); } catch { return ''; } })()
  );
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(supabaseUrl) || !supabasePublishableKey || looksSecret) {
    return send(res, 200, { cloud: false });
  }
  return send(res, 200, { cloud: true, supabaseUrl: supabaseUrl.replace(/\/$/, ''), supabasePublishableKey });
};
