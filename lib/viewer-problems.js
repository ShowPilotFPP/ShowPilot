// ============================================================
// Viewer problems (v0.33.287-master.19)
// ============================================================
// What went wrong for viewers, kept on this server so the owner (Settings
// → Debug, and Send to support) can see it without anyone's phone:
//
//   problems  - sent by the viewer page (rf-compat.js spReportProblem):
//               audio didn't start / wouldn't load / stopped by itself /
//               stayed out of sync, slow loads, a failed clock sync, page
//               errors. POST /api/viewer-problem.
//   refusals  - requests and votes ShowPilot turned down, by reason
//               (counted from the answers of /api/vote and
//               /api/jukebox/add; see routes/viewer.js).
//
// Stored: the time, the kind, the phone type worked out from the browser
// (like "iPhone Safari 18"; never the full browser string), the song and
// a short detail with digits in long runs masked. No IP address, no
// viewer id. Kept 7 days, at most MAX_ROWS rows.
//
// Limits: at most 20 reports an hour from one viewer (by their viewer
// cookie, in memory only), 600 an hour in all; the same kind + phone type
// + song is logged to the server log at most once a minute.
// ============================================================
'use strict';
const { db } = require('./db');

const MAX_ROWS = 5000;
const KEEP_DAYS = 7;
const KINDS = {
  'audio-load-failed': 'audio wouldn\'t load',
  'audio-slow-load': 'audio still loading after 15 s',
  'audio-slow-start': 'more than 4 s from tapping Listen to the first sound',
  'audio-paused-by-device': 'audio blocked or paused by the phone at song start',
  'audio-stopped': 'audio stopped by itself',
  'out-of-sync': 'stayed out of sync',
  'clock-sync-failed': 'clock sync with ShowPilot failed',
  'page-error': 'page error',
  'app-problem': 'app problem',
};

db.exec(`
CREATE TABLE IF NOT EXISTS viewer_problems (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     INTEGER NOT NULL,
  type   TEXT NOT NULL,      -- 'problem' or 'refusal'
  kind   TEXT NOT NULL,      -- problem kind, or 'request' / 'vote' for refusals
  device TEXT NOT NULL,
  song   TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_viewer_problems_at ON viewer_problems(at);
`);
const insert = db.prepare(`INSERT INTO viewer_problems (at, type, kind, device, song, detail) VALUES (?, ?, ?, ?, ?, ?)`);
const pruneOld = db.prepare(`DELETE FROM viewer_problems WHERE at < ?`);
const pruneOver = db.prepare(`DELETE FROM viewer_problems WHERE id <= (SELECT id FROM viewer_problems ORDER BY id DESC LIMIT 1 OFFSET ${MAX_ROWS})`);
const since = db.prepare(`SELECT at, type, kind, device, song, detail FROM viewer_problems WHERE at >= ? ORDER BY at DESC LIMIT 2000`);

// "iPhone Safari 18", "Android Chrome 131", "Android Firefox 133",
// "Mac Safari 17", "Windows Edge 131", "ShowPilot app (iOS)".
function deviceFromUA(ua) {
  ua = String(ua || '');
  let os = 'Other';
  if (/iPhone/.test(ua)) os = 'iPhone';
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile\//.test(ua))) os = 'iPad';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Macintosh|Mac OS X/.test(ua)) os = 'Mac';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/CrOS/.test(ua)) os = 'Chromebook';
  else if (/Linux/.test(ua)) os = 'Linux';
  let m;
  let br = 'browser';
  // The ShowPilot app: "ShowPilotApp/1.4.0 (Android 34)" or "(iOS 18.1)"
  // (master.20; older app requests say just "(iOS)" or "(Android)").
  if ((m = ua.match(/ShowPilotApp\/([\d.]+)(?:\s*\((iOS|Android)\s*([\d.]*)(?:;[^)]*)?\))?/))) {
    return `ShowPilot app ${m[1]} (${m[2] ? (m[2] + (m[3] ? ' ' + m[3] : '')) : os})`;
  }
  if ((m = ua.match(/SamsungBrowser\/(\d+)/))) br = 'Samsung Internet ' + m[1];
  else if ((m = ua.match(/(?:Firefox|FxiOS)\/(\d+)/))) br = 'Firefox ' + m[1];
  else if ((m = ua.match(/EdgA?\/(\d+)|EdgiOS\/(\d+)/))) br = 'Edge ' + (m[1] || m[2]);
  else if ((m = ua.match(/OPR\/(\d+)/))) br = 'Opera ' + m[1];
  else if ((m = ua.match(/(?:Chrome|CriOS)\/(\d+)/))) br = 'Chrome ' + m[1];
  else if (/Safari\//.test(ua) && (m = ua.match(/Version\/(\d+)/))) br = 'Safari ' + m[1];
  else if (/FBAN|FBAV|Instagram/.test(ua)) br = 'Facebook/Instagram app';
  return `${os} ${br}`;
}

function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\d{6,}/g, '#')          // long digit runs (ids, numbers that could identify)
    .slice(0, max).trim();
}

// Limits (memory only).
const perViewer = new Map(); // viewer cookie -> [times]
let recentAll = [];
const lastLogged = new Map(); // kind|device|song -> time
function allowed(viewerKey) {
  const now = Date.now();
  recentAll = recentAll.filter((t) => now - t < 3600e3);
  if (recentAll.length >= 600) return false;
  if (viewerKey) {
    const t = (perViewer.get(viewerKey) || []).filter((x) => now - x < 3600e3);
    if (t.length >= 20) { perViewer.set(viewerKey, t); return false; }
    t.push(now); perViewer.set(viewerKey, t);
    if (perViewer.size > 5000) for (const [k, v] of perViewer) if (!v.some((x) => now - x < 3600e3)) perViewer.delete(k);
  }
  recentAll.push(now);
  return true;
}

let lastPrune = 0;
function store(type, kind, device, song, detail) {
  const now = Date.now();
  insert.run(Math.floor(now / 1000), type, kind, device, song || null, detail || null);
  if (now - lastPrune > 600e3) {
    lastPrune = now;
    pruneOld.run(Math.floor(now / 1000) - KEEP_DAYS * 86400);
    pruneOver.run();
  }
}

// From the viewer page. Returns true when stored.
function recordProblem({ kind, song, detail, hidden }, { userAgent, viewerKey } = {}) {
  kind = String(kind || '');
  if (!KINDS[kind]) return false;
  if (!allowed(viewerKey)) return false;
  const device = deviceFromUA(userAgent);
  song = clean(song, 120);
  detail = clean(detail, 200);
  if (hidden && kind !== 'audio-stopped' && !/screen off/.test(detail)) detail = (detail ? detail + '; ' : '') + 'page in background';
  store('problem', kind, device, song, detail);
  const k = `${kind}|${device}|${song}`;
  const now = Date.now();
  if (now - (lastLogged.get(k) || 0) > 60e3) {
    lastLogged.set(k, now);
    if (lastLogged.size > 2000) lastLogged.clear();
    console.warn(`[viewer] ${device}: ${KINDS[kind]}${song ? ` during "${song}"` : ''}${detail ? ` (${detail})` : ''}`);
  }
  return true;
}

// A request or vote ShowPilot turned down. reason: the message the viewer
// was shown (digits masked, so "3.2 miles away" counts as one reason).
function recordRefusal(action, reason, userAgent) {
  if (!allowed(null)) return;
  const r = clean(String(reason || 'refused').replace(/\d+(\.\d+)?/g, '#'), 120);
  store('refusal', action === 'vote' ? 'vote' : 'request', deviceFromUA(userAgent), null, r);
}

// Plain-text summary for Send to support and the Debug page.
function summaryText(hours = 24) {
  const rows = since.all(Math.floor(Date.now() / 1000) - hours * 3600);
  const problems = rows.filter((r) => r.type === 'problem');
  const refusals = rows.filter((r) => r.type === 'refusal');
  const out = [];
  out.push(`Viewer problems: ${problems.length}${problems.length >= 2000 ? '+' : ''}; refused requests/votes: ${refusals.length}`);
  try {
    const l = require('./listeners');
    const t = l.todayStats();
    out.push(`Phone audio listeners now: ${t.now}; today: peak ${t.peakToday} at once, ${t.uniqueToday} different phones`);
  } catch (_) { /* listeners not running (tests) */ }
  if (problems.length) {
    const byKind = new Map();
    for (const r of problems) {
      const key = `${KINDS[r.kind] || r.kind} — ${r.device}`;
      byKind.set(key, (byKind.get(key) || 0) + 1);
    }
    out.push('', 'By problem and phone:');
    for (const [k, n] of [...byKind].sort((a, b) => b[1] - a[1]).slice(0, 25)) out.push(`  ${String(n).padStart(4)}  ${k}`);
    out.push('', 'Latest (newest first, times UTC):');
    for (const r of problems.slice(0, 40)) {
      out.push(`  ${new Date(r.at * 1000).toISOString().slice(0, 19)}Z  ${r.device}: ${KINDS[r.kind] || r.kind}${r.song ? ` during "${r.song}"` : ''}${r.detail ? ` (${r.detail})` : ''}`);
    }
  }
  if (refusals.length) {
    const byReason = new Map();
    for (const r of refusals) {
      const key = `${r.kind === 'vote' ? 'vote' : 'request'}: ${r.detail}`;
      byReason.set(key, (byReason.get(key) || 0) + 1);
    }
    out.push('', 'Refused requests and votes, by reason:');
    for (const [k, n] of [...byReason].sort((a, b) => b[1] - a[1]).slice(0, 20)) out.push(`  ${String(n).padStart(4)}  ${k}`);
  }
  return out.join('\n');
}

module.exports = { recordProblem, recordRefusal, summaryText, deviceFromUA, KINDS };
