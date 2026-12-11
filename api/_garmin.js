// Shared helpers for the Garmin Connect Personal API.
// The key lives only in the GARMIN_API_KEY environment variable on Vercel; it is never sent to the browser.
const BASE = process.env.GARMIN_API_BASE || 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';

let cached = null; // { token, exp } reused while this function instance stays warm

class GarminError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

function parseToken(text) {
  const t = String(text || '').trim();
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t);
      const tok = j.access_token || j.accessToken || j.token;
      const ttl = +(j.expires_in || j.expiresIn) || 86400;
      if (tok) return { token: tok, exp: Date.now() + (ttl - 600) * 1000 };
    } catch (e) { /* fall through */ }
  }
  const raw = t.replace(/^"|"$/g, '');
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(raw)) throw new GarminError('Garmin returned an unexpected token response', 502);
  let exp = Date.now() + 23 * 3600e3;
  try {
    const p = JSON.parse(Buffer.from(raw.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    if (p.exp) exp = p.exp * 1000 - 600e3;
  } catch (e) { /* keep default */ }
  return { token: raw, exp };
}

let pending = null;
function token() {
  if (cached && cached.exp > Date.now()) return Promise.resolve(cached.token);
  if (!pending) pending = fetchToken().finally(() => { pending = null; });
  return pending;
}

async function fetchToken() {
  const key = process.env.GARMIN_API_KEY;
  if (!key) throw new GarminError('no-key', 503);
  const r = await fetch(BASE + TOKEN_PATH, { method: 'POST', headers: { Authorization: 'ApiKey ' + key.trim() } });
  if (r.status === 401 || r.status === 403) throw new GarminError('key-rejected', 502);
  if (!r.ok) throw new GarminError('Garmin token request failed with HTTP ' + r.status, 502);
  cached = parseToken(await r.text());
  return cached.token;
}

async function get(path, { binary = false, retry = true } = {}) {
  const tok = await token();
  const r = await fetch(BASE + path, { headers: { Authorization: 'Bearer ' + tok, Accept: binary ? '*/*' : 'application/json' } });
  if ((r.status === 401) && retry) { cached = null; return get(path, { binary, retry: false }); }
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) throw new GarminError('HTTP ' + r.status + ' from ' + path.split('?')[0], 502);
  if (binary) return Buffer.from(await r.arrayBuffer());
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

function fail(res, e) {
  const status = e.status || 500;
  const reason = e.message === 'no-key' || e.message === 'key-rejected' ? e.message : 'upstream';
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ ok: false, reason, detail: reason === 'upstream' ? String(e.message).slice(0, 200) : undefined });
}

module.exports = { get, fail, GarminError, parseToken };
