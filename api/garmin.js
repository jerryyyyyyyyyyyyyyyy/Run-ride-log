// GET /api/garmin: every run and ride plus recent health data, in the compact shape the page uses.
const { get, fail } = require('./_garmin');

const num = v => (v == null || v === '' || !isFinite(+v) ? null : +v);
const rnd = (v, p = 0) => (v == null ? null : Math.round(v * 10 ** p) / 10 ** p);
const secs = v => (v = num(v)) == null || v <= 0 ? null : rnd(v > 50000 ? v / 1000 : v, 1);
const day = d => d.toISOString().slice(0, 10);

function activity(x, t) {
  const km = (num(x.distance) || 0) / 1000;
  const s = num(x.duration) || num(x.movingDuration) || num(x.elapsedDuration) || 0;
  const d = String(x.startTimeLocal || '').slice(0, 16).replace('T', ' ');
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(d) || s <= 0) return null;
  const a = {
    id: String(x.activityId), t, d, n: String(x.activityName || (t === 'run' ? 'Run' : 'Ride')).slice(0, 90),
    km: rnd(km, 2), s: Math.round(s), hr: rnd(num(x.averageHR)), mx: rnd(num(x.maxHR)),
    up: rnd(num(x.elevationGain)) || 0, kc: rnd(num(x.calories)),
    ev: (x.eventType && x.eventType.typeKey) || null, sub: (x.activityType && x.activityType.typeKey) || null,
    pw: rnd(num(x.avgPower)), np: rnd(num(x.normPower)), te: rnd(num(x.aerobicTrainingEffect), 1),
    an: rnd(num(x.anaerobicTrainingEffect), 1), vo2: num(x.vO2MaxValue), load: rnd(num(x.activityTrainingLoad)),
  };
  if (t === 'run') {
    const st = num(x.avgStrideLength), vo = num(x.avgVerticalOscillation);
    Object.assign(a, {
      cad: rnd(num(x.averageRunningCadenceInStepsPerMinute)), gct: rnd(num(x.avgGroundContactTime)),
      vo: vo == null ? null : rnd(vo > 30 ? vo / 10 : vo, 1), st: st == null ? null : rnd(st > 10 ? st / 100 : st, 2),
      f1: secs(x.fastestSplit_1000), f5: secs(x.fastestSplit_5000), f10: secs(x.fastestSplit_10000), f21: secs(x.fastestSplit_21098),
    });
  }
  for (const k in a) if (a[k] == null) delete a[k];
  return a;
}

async function list(type, t) {
  const out = [];
  for (let start = 0, page = 0; page < 40; page++, start += 99) {
    const rows = await get(`/activitylist-service/activities/search/activities?activityType=${type}&start=${start}&limit=99&excludeChildren=true`);
    if (!Array.isArray(rows) || !rows.length) break;
    rows.forEach(x => { const a = activity(x, t); if (a && a.km > 0) out.push(a); });
    if (rows.length < 99) break;
  }
  return out;
}

async function wellness(days, warn) {
  const end = new Date(Date.now() + 8 * 3600e3); // Taipei calendar day
  const from = new Date(end - (days - 1) * 864e5);
  const chunks = [];
  for (let s = new Date(from); s <= end; s = new Date(+s + 28 * 864e5)) {
    const e = new Date(Math.min(+s + 27 * 864e5, +end));
    chunks.push([day(s), day(e)]);
  }
  const safe = (label, p) => p.catch(e => { warn.push(label + ': ' + e.message); return null; });
  const [sum, ...rest] = await Promise.all([
    safe('daily summaries', get(`/usersummary-service/v2/dailysummaries?startDate=${day(from)}&endDate=${day(end)}`)),
    ...chunks.map(([a, b]) => safe('sleep', get(`/sleep-service/sleep/dailySleepSummariesByDate?startDate=${a}&endDate=${b}`))),
    ...chunks.map(([a, b]) => safe('hrv', get(`/hrv-service/hrv/daily/${a}/${b}`))),
  ]);
  const D = new Map(), row = d => (D.has(d) || D.set(d, [d, null, null, null, null, null, null, null, null, null, null]), D.get(d));
  ((sum && sum.data) || []).forEach(x => {
    if (!x || !x.calendarDate) return;
    const r = row(x.calendarDate), h = x.heartRate || {}, st = x.stress || {}, bb = x.bodyBattery || {}, mv = (x.movement && x.movement.steps) || {};
    r[6] = num(h.restingValue); r[7] = num(st.avgLevel) != null && st.avgLevel >= 0 ? st.avgLevel : null;
    r[8] = num(bb.chargedValue); r[9] = num(bb.drainedValue); r[10] = num(mv.value);
  });
  rest.slice(0, chunks.length).forEach(arr => (Array.isArray(arr) ? arr : []).forEach(x => {
    if (!x || !x.calendarDate || !(x.sleepTimeSeconds > 0)) return;
    const r = row(x.calendarDate), sc = x.sleepScores || {};
    r[1] = Math.round(x.sleepTimeSeconds / 60); r[2] = Math.round((x.deepSleepSeconds || 0) / 60); r[3] = Math.round((x.remSleepSeconds || 0) / 60);
    r[4] = num((sc.overall && sc.overall.value) ?? (sc.overallScore && sc.overallScore.value));
  }));
  rest.slice(chunks.length).forEach(o => ((o && o.hrvSummaries) || []).forEach(x => {
    if (x && x.calendarDate && x.lastNightAvg > 0) row(x.calendarDate)[5] = x.lastNightAvg;
  }));
  return [...D.values()].filter(r => r.slice(1).some(v => v != null && v !== 0)).sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

module.exports = async (req, res) => {
  try {
    const warn = [];
    const [runs, rides] = await Promise.all([list('running', 'run'), list('cycling', 'ride')]);
    const well = await wellness(84, warn).catch(e => { warn.push('wellness: ' + e.message); return []; });
    const acts = runs.concat(rides).sort((a, b) => (a.d < b.d ? -1 : 1));
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    res.status(200).json({ ok: true, fetched: new Date().toISOString(), activities: acts, wellness: well, warn });
  } catch (e) {
    fail(res, e);
  }
};
