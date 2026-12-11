// GET /api/laps?id=<activityId>: lap splits read from the activity's original FIT file.
// Returns { ok, laps: [[seconds, km, avgHR, avgPower, ascentM], ...] }.
const zlib = require('zlib');
const { get, fail } = require('./_garmin');

function unzipFit(buf) {
  if (buf.length > 12 && buf.toString('ascii', 8, 12) === '.FIT') return buf; // not zipped
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('download was neither a FIT file nor a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + xl + cl;
    if (!/\.fit$/i.test(name)) continue;
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(start, start + csize);
    if (method === 0) return data;
    if (method === 8) return zlib.inflateRawSync(data);
    throw new Error('unsupported zip compression');
  }
  throw new Error('no FIT file inside the download');
}

// Minimal FIT reader: collects lap messages (global message 19).
function fitLaps(buf) {
  const hs = buf[0];
  if (buf.length < 14 || buf.toString('ascii', 8, 12) !== '.FIT') throw new Error('not a FIT file');
  const end = Math.min(buf.length, hs + buf.readUInt32LE(4));
  const defs = {}, laps = [];
  const rd = (d, p, f) => {
    const [num, size] = f; const le = !d.be;
    if (size === 1) { const v = buf[p]; return v === 0xff ? null : v; }
    if (size === 2) { const v = le ? buf.readUInt16LE(p) : buf.readUInt16BE(p); return v === 0xffff ? null : v; }
    if (size === 4) { const v = le ? buf.readUInt32LE(p) : buf.readUInt32BE(p); return v === 0xffffffff ? null : v; }
    return null;
  };
  let p = hs;
  while (p < end) {
    const h = buf[p++];
    let lt, def = false;
    if (h & 0x80) lt = (h >> 5) & 3;
    else { lt = h & 0x0f; def = !!(h & 0x40); }
    if (def) {
      p++; // reserved
      const be = buf[p++] === 1;
      const g = be ? buf.readUInt16BE(p) : buf.readUInt16LE(p); p += 2;
      const n = buf[p++], fields = [];
      for (let i = 0; i < n; i++, p += 3) fields.push([buf[p], buf[p + 1], buf[p + 2]]);
      let dev = 0;
      if (h & 0x20) { const nd = buf[p++]; for (let i = 0; i < nd; i++, p += 3) dev += buf[p + 1]; }
      defs[lt] = { g, be, fields, size: fields.reduce((t, f) => t + f[1], 0) + dev };
      continue;
    }
    const d = defs[lt];
    if (!d) throw new Error('corrupt FIT file');
    if (d.g === 19) {
      const m = {}; let q = p;
      for (const f of d.fields) { m[f[0]] = rd(d, q, f); q += f[1]; }
      laps.push(m);
    }
    p += d.size;
  }
  return laps.map(m => {
    const sec = (m[8] ?? m[7]) / 1000, km = (m[9] || 0) / 100000;
    return [Math.round(sec), Math.round(km * 1000) / 1000, m[15] ?? null, m[19] ?? null, m[21] ?? 0];
  }).filter(l => l[0] > 0);
}

module.exports = async (req, res) => {
  const id = String((req.query && req.query.id) || '');
  if (!/^\d{1,20}$/.test(id)) return res.status(400).json({ ok: false, reason: 'bad-id' });
  try {
    const file = await get('/download-service/files/activity/' + id, { binary: true });
    if (!file) return res.status(404).json({ ok: false, reason: 'not-found' });
    const laps = fitLaps(unzipFit(file));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=604800');
    res.status(200).json({ ok: true, laps });
  } catch (e) {
    if (!e.status) e.status = 502;
    fail(res, e);
  }
};

module.exports.fitLaps = fitLaps;
module.exports.unzipFit = unzipFit;
