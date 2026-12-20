'use strict';
// ============================================================
// Show display (v0.33.290-beta.6+)
// ============================================================
// A full-screen page (/display) for a TV or monitor in a window: the QR
// code, what's playing, the live board (votes, the request queue or race
// taps), the message wall, a custom slide, a countdown between shows, and
// short "someone just voted" pop-ups. Idea from a ShowPilot user.
//
// Settings: one JSON column, config.display_settings (see DEFAULTS).
// Page: public/display.html, served at /display. It polls
// GET /api/display/state every 2 s and works out vote / request / race /
// message / song pop-ups from the change between two answers. Show buttons
// and triggers report here (event()) because nothing else records a press.
//
// Privacy: the display never gets a visitor ID, IP, message author or
// anything else about who did what; only song names, counts and approved
// public messages (as on the viewer page). It doesn't count as a viewer and
// can't vote. With "Require a display key" on, the state, QR code and
// background picture need ?key=.
// ============================================================

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, getConfig, getNowPlaying, getSequenceLabel, getNextUp, getRaceTapCounts, updateConfig } = require('./db');

const PANELS = ['qr', 'now', 'board', 'messages', 'custom', 'countdown'];
const POP_KINDS = ['votes', 'requests', 'race', 'buttons', 'messages', 'song'];
const DEFAULTS = {
  enabled: false,
  keyRequired: true,
  key: '',
  layout: 'cycle',             // cycle | combined
  seconds: 10,                 // per panel (cycle)
  transition: 'fade',          // fade | slide | none
  orientation: 'landscape',    // landscape | portrait | portrait-left (a TV on its side, turned right / left)
  margin: 0,                   // 0 normal, 1 a little more, 2 a lot more (TV overscan)
  panels: PANELS.map((id) => ({ id, on: id !== 'custom' })),
  qrHeadline: '',              // '' = by mode ("Scan to vote for the next song")
  qrLine: '',                  // e.g. "Sound on 98.9 FM"
  customText: 'Thanks for visiting!',
  customSub: '',
  showStart: '',               // "17:30" in the show's time zone, for the countdown
  showEnd: '',
  popups: true,
  popKinds: { votes: true, requests: true, race: true, buttons: false, messages: false, song: true },
  popBatch: true,
  popPos: 'bottom',            // bottom | top | corner
  popSeconds: 4,
  look: 'night',               // night | dark | evergreen | candy | custom
  accent: '#ef4444',
  background: '',              // uploaded picture's file name in data/, or ''
  textSize: 'l',               // m | l | xl
  showName: true,
  clock: true,
  cornerQr: true,
  offAction: 'countdown',      // countdown | qr | custom | dim | black
  burnProtect: true,
  nightlyReload: true,
};

const clampInt = (v, min, max, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const pick = (v, list, d) => (list.includes(v) ? v : d);
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const hhmm = (v) => (/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(v || '').trim()) ? String(v).trim().padStart(5, '0') : '');
const color = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);

function newKey() { return crypto.randomBytes(9).toString('base64url'); }

function sanitize(input, prev) {
  const u = input && typeof input === 'object' ? input : {};
  const p = prev || DEFAULTS;
  const b = (k) => (u[k] === undefined ? p[k] : !!u[k]);
  let panels = Array.isArray(u.panels) ? u.panels : p.panels;
  const seen = new Set();
  panels = panels.filter((x) => x && PANELS.includes(x.id) && !seen.has(x.id) && seen.add(x.id)).map((x) => ({ id: x.id, on: !!x.on }));
  for (const id of PANELS) if (!seen.has(id)) panels.push({ id, on: false });
  const pk = u.popKinds && typeof u.popKinds === 'object' ? u.popKinds : p.popKinds;
  const popKinds = {};
  for (const k of POP_KINDS) popKinds[k] = pk[k] === undefined ? !!DEFAULTS.popKinds[k] : !!pk[k];
  const s = {
    enabled: b('enabled'),
    keyRequired: b('keyRequired'),
    key: p.key || '',
    layout: pick(u.layout ?? p.layout, ['cycle', 'combined'], 'cycle'),
    seconds: clampInt(u.seconds ?? p.seconds, 4, 60, 10),
    transition: pick(u.transition ?? p.transition, ['fade', 'slide', 'none'], 'fade'),
    orientation: pick(u.orientation ?? p.orientation, ['landscape', 'portrait', 'portrait-left'], 'landscape'),
    margin: clampInt(u.margin ?? p.margin, 0, 2, 0),
    panels,
    qrHeadline: text(u.qrHeadline ?? p.qrHeadline, 60),
    qrLine: text(u.qrLine ?? p.qrLine, 60),
    customText: text(u.customText ?? p.customText, 120),
    customSub: text(u.customSub ?? p.customSub, 120),
    showStart: hhmm(u.showStart ?? p.showStart),
    showEnd: hhmm(u.showEnd ?? p.showEnd),
    popups: b('popups'),
    popKinds,
    popBatch: b('popBatch'),
    popPos: pick(u.popPos ?? p.popPos, ['bottom', 'top', 'corner'], 'bottom'),
    popSeconds: clampInt(u.popSeconds ?? p.popSeconds, 2, 15, 4),
    look: pick(u.look ?? p.look, ['night', 'dark', 'evergreen', 'candy', 'custom'], 'night'),
    accent: color(u.accent ?? p.accent, DEFAULTS.accent),
    background: p.background || '',
    textSize: pick(u.textSize ?? p.textSize, ['m', 'l', 'xl'], 'l'),
    showName: b('showName'),
    clock: b('clock'),
    cornerQr: b('cornerQr'),
    offAction: pick(u.offAction ?? p.offAction, ['countdown', 'qr', 'custom', 'dim', 'black'], 'countdown'),
    burnProtect: b('burnProtect'),
    nightlyReload: b('nightlyReload'),
  };
  return s;
}

function settings(cfg) {
  let raw = {};
  try { raw = JSON.parse((cfg || getConfig()).display_settings || '{}') || {}; } catch (_) { raw = {}; }
  const s = sanitize(raw, { ...DEFAULTS, key: raw.key || '', background: raw.background || '' });
  return s;
}
function store(s) {
  updateConfig({ display_settings: JSON.stringify(s) });
  return s;
}
// Admin save: everything but the key and picture (they have their own calls).
function save(input) {
  const cur = settings();
  const s = sanitize(input, cur);
  if (!s.key) s.key = newKey();
  return store(s);
}
function makeKey() { const s = settings(); s.key = newKey(); return store(s); }
function reset() {
  const cur = settings();
  return store({ ...sanitize({}, DEFAULTS), enabled: cur.enabled, key: cur.key || newKey(), background: cur.background });
}

// ---- Key ----
function keyOk(req, s) {
  if (!s.keyRequired) return true;
  const k = String((req.query && req.query.key) || '');
  if (!k || !s.key || k.length !== s.key.length) return false;
  return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(s.key));
}

// ---- Background picture (data/display-background.<ext>) ----
const DATA = path.join(__dirname, '..', 'data');
const BG_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
function setBackground(buf) {
  const type = sniff(buf || Buffer.alloc(0));
  if (!type) return { error: 'Use a JPG, PNG or WebP picture.' };
  if (buf.length > 8 * 1024 * 1024) return { error: 'That picture is too big (8 MB at most).' };
  clearBackground();
  const name = 'display-background-' + Date.now().toString(36) + '.' + BG_TYPES[type];
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, name), buf);
  const s = settings(); s.background = name; store(s);
  return { ok: true };
}
function clearBackground() {
  const s = settings();
  if (s.background && /^display-background-[a-z0-9]+\.(jpg|png|webp)$/.test(s.background)) {
    try { fs.unlinkSync(path.join(DATA, s.background)); } catch (_) { /* gone already */ }
  }
  if (s.background) { s.background = ''; store(s); }
}
function backgroundFile() {
  const s = settings();
  if (!s.background || !/^display-background-[a-z0-9]+\.(jpg|png|webp)$/.test(s.background)) return null;
  const f = path.join(DATA, s.background);
  return fs.existsSync(f) ? f : null;
}

// ---- Show buttons / triggers (nothing else records a press) ----
let events = [];
let eventId = 0;
function event(kind, textValue) {
  events.push({ id: ++eventId, kind, text: String(textValue).slice(0, 120), at: Date.now() });
  if (events.length > 40) events = events.slice(-40);
}

// ---- The show's address ----
function publicUrl(req, cfg) {
  const base = String((cfg.public_base_url || '')).trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(base)) return base;
  if (!req) return '';
  return (req.protocol || 'http') + '://' + req.get('host');
}

// ---- Is the show on? ----
function utcMs(v) {
  if (!v) return NaN;
  const t = String(v);
  return Date.parse(t.includes('T') ? t : t.replace(' ', 'T') + 'Z');
}
function showOn(cfg, np) {
  if (!cfg || cfg.viewer_control_mode === 'OFF') return false;
  if (np && np.sequence_name && Date.now() - utcMs(np.last_updated) <= 90_000) return true;
  const row = db.prepare('SELECT MAX(played_at) AS t FROM play_history').get();
  return Date.now() - utcMs(row && row.t) <= 10 * 60_000;
}
// Next start of the nightly show (server ms), from showStart in the show's time zone.
function nextStart(s, nowMs) {
  if (!s.showStart) return null;
  const ts = require('./template-schedule');
  const tz = ts.showTimezone();
  const [h, mi] = s.showStart.split(':').map(Number);
  const now = nowMs || Date.now();
  for (let add = 0; add < 3; add++) {
    const w = ts.wallTime(now + add * 86_400_000, tz);
    const at = ts.zonedToUtc(w.y, w.mo, w.d, h, mi, tz);
    if (at > now) return at;
  }
  return null;
}
function hoursText(s) {
  const f = (t) => { const [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; const hh = h % 12 || 12; return hh + (m ? ':' + String(m).padStart(2, '0') : '') + ' ' + ap; };
  if (s.showStart && s.showEnd) return 'Nightly ' + f(s.showStart) + ' – ' + f(s.showEnd);
  if (s.showStart) return 'Nightly from ' + f(s.showStart);
  return '';
}

// ---- What the page shows ----
function label(name) {
  if (!name) return null;
  const l = getSequenceLabel(name);
  let cover = null;
  if (l.imageUrl) { try { cover = require('./cover-art').bustCoverUrl(l.imageUrl); } catch (_) { cover = l.imageUrl; } }
  return { title: l.displayName || name, artist: l.artist || '', cover };
}
function board(cfg, np) {
  const mode = cfg.viewer_control_mode;
  if (mode === 'VOTING') {
    const rows = db.prepare('SELECT sequence_name AS name, COUNT(*) AS n FROM votes WHERE round_id = ? GROUP BY sequence_name ORDER BY n DESC, MIN(id) ASC LIMIT 6').all(cfg.current_voting_round);
    return { kind: 'votes', rows: rows.map((r) => ({ key: r.name, title: label(r.name).title, n: r.n })), total: rows.reduce((a, r) => a + r.n, 0) };
  }
  if (mode === 'JUKEBOX') {
    const playing = np && np.sequence_name;
    const rows = db.prepare('SELECT id, sequence_name AS name, handed_off_at FROM jukebox_queue WHERE played = 0 ORDER BY requested_at ASC, id ASC LIMIT 12').all()
      .filter((r) => !(r.name === playing && r.handed_off_at)).slice(0, 6);
    const count = db.prepare('SELECT COUNT(*) AS n FROM jukebox_queue WHERE played = 0').get().n;
    return { kind: 'queue', rows: rows.map((r) => ({ key: 'q' + r.id, id: r.id, title: label(r.name).title })), total: count };
  }
  if (mode === 'RACE') {
    const rows = getRaceTapCounts().slice(0, 6);
    return { kind: 'race', rows: rows.map((r) => ({ key: r.sequence_name, title: label(r.sequence_name).title, n: r.count })), total: rows.reduce((a, r) => a + r.count, 0),
      endsAt: cfg.race_ends_at || null, active: cfg.race_active === 1, winner: cfg.race_winner ? label(cfg.race_winner).title : null };
  }
  return { kind: 'none', rows: [], total: 0 };
}
function messages(cfg) {
  if (cfg.visitor_messages_enabled !== 1) return [];
  // Approved public ones only (as on the viewer page's wall); never who wrote them.
  return db.prepare('SELECT id, message FROM visitor_messages WHERE is_public = 1 AND allow_public = 1 ORDER BY id DESC LIMIT 6').all()
    .map((r) => ({ id: r.id, text: String(r.message || '').slice(0, 200) }));
}
// Settings the page may see (no key).
function pageSettings(s) {
  const { key, background, ...rest } = s;
  return { ...rest, hasBackground: !!background, bgVersion: background || '' };
}
function state(req, since) {
  const cfg = getConfig();
  const s = settings(cfg);
  const np = getNowPlaying() || {};
  const on = showOn(cfg, np);
  const playing = on && np.sequence_name ? label(np.sequence_name) : null;
  let startedAt = null, duration = null;
  if (playing) {
    startedAt = utcMs(np.started_at);
    const row = db.prepare('SELECT duration_seconds FROM sequences WHERE name = ? COLLATE NOCASE LIMIT 1').get(np.sequence_name);
    duration = row && row.duration_seconds > 0 ? row.duration_seconds : null;
  }
  const next = on ? label(getNextUp(cfg, np.sequence_name)) : null;
  const sinceId = Number(since) || 0;
  return {
    version: require('../package.json').version,
    serverNowMs: Date.now(),
    settings: pageSettings(s),
    showName: cfg.show_name || '',
    url: publicUrl(req, cfg),
    mode: cfg.viewer_control_mode || 'OFF',
    showOn: on,
    nowPlaying: playing ? { name: np.sequence_name, ...playing, startedAt: Number.isFinite(startedAt) ? startedAt : null, durationSeconds: duration } : null,
    upNext: next,
    board: on ? board(cfg, np) : { kind: 'none', rows: [], total: 0 },
    messages: messages(cfg),
    nextStartMs: nextStart(s),
    hours: hoursText(s),
    events: events.filter((e) => e.id > sinceId && Date.now() - e.at < 30_000),
    lastEventId: eventId,
  };
}

module.exports = { DEFAULTS, PANELS, settings, sanitize, save, makeKey, reset, keyOk, setBackground, clearBackground, backgroundFile, event, state, publicUrl, nextStart };
