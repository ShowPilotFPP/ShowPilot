// ============================================================
// Listeners' sync reports (v0.33.288-beta.18)
// ============================================================
// Every player that plays the show on a phone (the web player and the
// ShowPilot apps) sends its timing every ~10 s while playing:
// POST /api/listen-report. Kept in memory only (not the database), for
// Settings → Debug → Listeners' sync and Send to support, so the owner sees
// every listener's timing side by side instead of guessing which one is off.
//
// Per report: which player (web / app-ios / app-android), a random id per
// listening session (no device id, no IP), the phone type from the browser
// or app (lib/viewer-problems deviceFromUA), the song and position, drift
// and speed, the output delay the phone reports and how it was measured,
// the output path and buffer, the listener's own timing and the show's,
// the clock sync's round trip. Plus the server's own expected position for
// that song at that moment, so each report says how far that phone is from
// the show as ShowPilot sees it.
//
// Limits: 60 sessions, 90 reports each (about 15 minutes), sessions
// forgotten after 30 minutes without a report; at most one report per
// session per 3 s is kept.
// ============================================================
'use strict';

const MAX_SESSIONS = 60;
const PER_SESSION = 90;
const FORGET_MS = 30 * 60 * 1000;
const MIN_GAP_MS = 3000;

const sessions = new Map();   // session -> { player, device, version, reports: [] }

const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');

function sweep(now) {
  for (const [k, s] of sessions) if (now - s.last > FORGET_MS) sessions.delete(k);
  while (sessions.size > MAX_SESSIONS) {
    let oldest = null;
    for (const [k, s] of sessions) if (!oldest || s.last < oldest[1].last) oldest = [k, s];
    sessions.delete(oldest[0]);
  }
}

// expected: (song) => the show's position right now for that song, in
// seconds, or null (supplied by the route; keeps this module db-free).
function record(body, { userAgent, expected } = {}) {
  const b = body || {};
  const player = ['web', 'app-ios', 'app-android'].includes(b.player) ? b.player : null;
  const session = str(b.session, 24);
  if (!player || !/^[A-Za-z0-9_-]{4,24}$/.test(session)) return false;
  const now = Date.now();
  let s = sessions.get(session);
  if (s && now - s.last < MIN_GAP_MS) return true;
  let device = '';
  try { device = require('./viewer-problems').deviceFromUA(userAgent); } catch (_) { /* */ }
  const model = str(b.device, 40);
  if (!s) { s = { player, device: model ? `${device} (${model})` : device, version: str(b.appVersion, 20), reports: [], last: now }; sessions.set(session, s); }
  s.last = now;
  const song = str(b.song, 120);
  const pos = num(b.positionSec, 0, 86400);
  let showPos = null;
  try { showPos = expected ? expected(song) : null; } catch (_) { /* */ }
  s.reports.push({
    at: now,
    song,
    pos,
    vsShowMs: pos !== null && showPos !== null ? Math.round((pos - showPos) * 1000) : null,
    drift: num(b.driftMs, -600000, 600000),
    speed: num(b.speedPercent, -100, 100),
    osLat: num(b.osLatencyMs, -10000, 60000),
    hwTs: b.hardwareTimestamps === true,
    path: str(b.outputPath, 24) || null,
    buf: num(b.bufferMs, 0, 60000),
    offset: num(b.listenerOffsetMs, -60000, 60000),
    showOffset: num(b.showOffsetMs, -60000, 60000),
    route: str(b.routeType, 24) || null,
    rtt: num(b.clockRttMs, 0, 60000),
    muted: b.muted === true,
  });
  if (s.reports.length > PER_SESSION) s.reports.shift();
  sweep(now);
  return true;
}

const fmt = (v, unit = '') => (v === null || v === undefined ? '-' : `${Math.round(v)}${unit}`);

function summaryText() {
  const now = Date.now();
  sweep(now);
  if (!sessions.size) return 'No listener has sent sync reports in the last 30 minutes (web player and ShowPilot app 1.0.6+ send them while playing).';
  const out = [`Listeners reporting in the last 30 minutes: ${sessions.size}. "vs show" = the phone's position minus where ShowPilot says the show is at that moment (positive = phone ahead); it doesn't include the phone's own output delay unless the player already allowed for it.`];
  const list = [...sessions.entries()].sort((a, b) => b[1].last - a[1].last);
  for (const [id, s] of list) {
    const r = s.reports[s.reports.length - 1];
    const ago = Math.round((now - s.last) / 1000);
    out.push('', `${s.player} ${s.version ? 'v' + s.version + ' ' : ''}— ${s.device || 'unknown phone'} — session ${id.slice(0, 6)} — last report ${ago} s ago`);
    out.push(`  now: "${r.song}" at ${r.pos === null ? '-' : r.pos.toFixed(1) + ' s'}; drift ${fmt(r.drift, ' ms')}, speed ${r.speed === null ? '-' : r.speed.toFixed(2) + '%'}; output delay ${fmt(r.osLat, ' ms')} (${r.hwTs ? 'hardware clock' : 'estimate'}); path ${r.path || '-'}, buffer ${fmt(r.buf, ' ms')}; timing ${fmt(r.offset, ' ms')}, show offset ${fmt(r.showOffset, ' ms')}; route ${r.route || '-'}; clock round trip ${fmt(r.rtt, ' ms')}${r.muted ? '; muted' : ''}`);
    const vs = s.reports.map((x) => x.vsShowMs).filter((v) => v !== null);
    if (vs.length) {
      const sorted = [...vs].sort((a, b) => a - b);
      out.push(`  vs show over ${vs.length} reports: median ${sorted[Math.floor(sorted.length / 2)]} ms, range ${sorted[0]} to ${sorted[sorted.length - 1]} ms, latest ${vs[vs.length - 1]} ms`);
    }
    const recent = s.reports.slice(-6).map((x) => `${new Date(x.at).toISOString().slice(11, 19)} ${fmt(x.vsShowMs)}/${fmt(x.drift)}`);
    out.push(`  last reports (UTC time vs-show/drift ms): ${recent.join(', ')}`);
  }
  return out.join('\n');
}

function _reset() { sessions.clear(); }

module.exports = { record, summaryText, _reset, MIN_GAP_MS };
