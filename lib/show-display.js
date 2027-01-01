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
// Sections (v0.33.290-beta.19+): each panel is a list of parts the owner
// can turn off, reorder and reword. Text sections take {placeholders}
// (public/display.html fills them). Owners can add up to MAX_LINES lines of
// their own per panel (id "line-<n>").
// [id, has text, default text ('' = worked out on the page)]
const SECTIONS = {
  qr: [['code', false], ['headline', true, ''], ['address', false], ['line', true, '']],
  now: [['cover', false], ['kicker', true, 'Now playing'], ['title', false], ['artist', false], ['progress', false], ['lyrics', false, '', false], ['upnext', true, 'Up next: {NEXT_PLAYLIST}']],
  board: [['title', true, ''], ['sub', true, ''], ['rows', false]],
  messages: [['title', true, 'From the sidewalk'], ['cards', false]],
  custom: [['text', true, 'Thanks for visiting!'], ['sub', true, '']],
  countdown: [['lead', true, 'The show starts in'], ['count', false], ['hours', true, '{SHOW_HOURS}']],
};
const MAX_LINES = 4;
// Layouts of the owner's own (v0.33.290-beta.20+): HTML + CSS with the same
// {PLACEHOLDERS} plus picture ones ({QR_CODE}, {LIVE_BOARD}, …), filled by
// public/display.html. design 'sections' = the built-in panels; 'code' = the
// layout picked in activeLayout. The screen gets the layout itself from
// GET /api/display/layout, only when layoutRev changes.
// Sites allowed to show the display in a frame (beta.91, GitHub #157): whole
// origins only, as a CSP frame-ancestors source wants them: http(s), a host
// (a leading *. for its subdomains), an optional port, nothing after. Never
// a bare *, so turning it on can't open the page to every site.
const MAX_ORIGINS = 10;
// An http(s) address with a host, or '' (beta.22: the QR code's own address).
function webUrl(v) {
  const t = String(v || '').trim().slice(0, 300);
  if (!t) return '';
  try { const x = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t); return /^https?:$/.test(x.protocol) && x.hostname.includes('.') ? x.href : ''; } catch (_) { return ''; }
}
function origins(list) {
  const arr = Array.isArray(list) ? list : String(list || '').split(/[\s,]+/);
  const out = [];
  for (const raw of arr) {
    const v = String(raw || '').trim().toLowerCase().replace(/\/+$/, '');
    if (!/^https?:\/\/(\*\.)?([a-z0-9-]+(\.[a-z0-9-]+)*|\[[0-9a-f:]+\])(:\d{1,5})?$/.test(v)) continue;
    if (!out.includes(v)) out.push(v);
    if (out.length >= MAX_ORIGINS) break;
  }
  return out;
}
// The headers for GET /display: helmet's X-Frame-Options SAMEORIGIN unless
// embedding is on with at least one site, then CSP frame-ancestors instead.
function frameHeaders(s) {
  s = s || settings();
  if (!s.embed || !s.embedOrigins || !s.embedOrigins.length) return null;
  return { csp: "frame-ancestors 'self' " + s.embedOrigins.join(' ') };
}
// beta.22: much roomier (a layout with several screens of QR codes ran past
// 60,000), and too long is refused with a message instead of cut off: a
// cut-off layout showed on the screens while the preview showed it whole.
const MAX_LAYOUTS = 20, MAX_HTML = 250000, MAX_CSS = 100000, MAX_ALL = 1500000;
// What's too long in a set of layouts, in words, or '' when it all fits.
function tooLong(list) {
  if (!Array.isArray(list)) return '';
  let all = 0;
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const n = (v) => String(v == null ? '' : v).length, name = String(x.name || 'A layout').slice(0, 60);
    if (n(x.html) > MAX_HTML) return `“${name}”: its HTML is ${n(x.html).toLocaleString('en-US')} characters, and a layout can have ${MAX_HTML.toLocaleString('en-US')}.`;
    if (n(x.css) > MAX_CSS) return `“${name}”: its CSS is ${n(x.css).toLocaleString('en-US')} characters, and a layout can have ${MAX_CSS.toLocaleString('en-US')}.`;
    all += n(x.html) + n(x.css);
  }
  return all > MAX_ALL ? `All your layouts together are ${all.toLocaleString('en-US')} characters, and the most is ${MAX_ALL.toLocaleString('en-US')}. Delete a layout you don’t use.` : '';
}
function sanitizeLayouts(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const id = /^[a-z0-9]{4,16}$/.test(String(x.id || '')) ? String(x.id) : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: text(x.name, 60) || 'My layout',
      html: String(x.html == null ? '' : x.html).slice(0, MAX_HTML),
      css: String(x.css == null ? '' : x.css).slice(0, MAX_CSS),
    });
    if (out.length >= MAX_LAYOUTS) break;
  }
  return out;
}
// More screens (beta.35). Every screen opens the same /display page; its key
// says which screen it is, and each screen picks its own layout: the same
// as the main screen ('main', so a show player's layout change reaches it
// too), the built-in panels, or one of the owner's layouts. Keys are made
// here, never taken from the admin page.
const MAX_SCREENS = 10;
function sanitizeScreens(list, prev, s) {
  if (!Array.isArray(list)) return [];
  const old = new Map((Array.isArray(prev) ? prev : []).filter(x => x && x.id && x.key).map(x => [x.id, x]));
  const seen = new Set(), out = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    let id = /^[a-z0-9]{4,16}$/.test(String(x.id || '')) ? String(x.id) : crypto.randomBytes(5).toString('hex');
    if (seen.has(id)) continue;
    seen.add(id);
    const was = old.get(id);
    let layout = String(x.layout || 'main');
    if (layout !== 'main' && layout !== 'sections' && !s.layouts.some(l => l.id === layout)) layout = 'sections';
    const sc = { id, name: text(x.name, 40) || 'Screen ' + (out.length + 2), key: (was && was.key) || newKey(), layout };
    if (x.look && typeof x.look === 'object') sc.look = cleanLook(x.look, s);
    out.push(sc);
    if (out.length >= MAX_SCREENS) break;
  }
  return out;
}
// A screen's own look (beta.47): colors, screen shape, text size, edge
// margin and what's on top; the background picture stays shared. Missing or
// wrong values take the main screen's.
const LOOK_KEYS = ['look', 'accent', 'orientation', 'margin', 'textSize', 'showName', 'clock', 'cornerQr'];
function cleanLook(x, base) {
  const bo = (k) => (x[k] === undefined ? !!base[k] : !!x[k]);
  return {
    look: pick(x.look, ['night', 'dark', 'evergreen', 'candy', 'custom'], base.look),
    accent: color(x.accent, base.accent),
    orientation: pick(x.orientation, ['landscape', 'portrait', 'portrait-left'], base.orientation),
    margin: clampInt(x.margin ?? base.margin, 0, 2, 0),
    textSize: pick(x.textSize, ['m', 'l', 'xl'], base.textSize),
    showName: bo('showName'), clock: bo('clock'), cornerQr: bo('cornerQr'),
  };
}
// The settings as one screen sees them: its own layout choice and look in
// place of the main screen's.
function forScreen(s, screen) {
  if (!screen) return s;
  const out = screen.look ? { ...s, ...screen.look } : s;
  if (screen.layout === 'main') return out;
  if (screen.layout === 'sections') return { ...out, design: 'sections' };
  return { ...out, design: 'code', activeLayout: screen.layout };
}
function screenKey(screen) {
  const s = settings();
  const sc = (s.screens || []).find(x => x.id === screen);
  if (!sc) return null;
  sc.key = newKey();
  store(s);
  return sc;
}
function activeLayout(s) {
  if (!s || s.design !== 'code') return null;
  return (s.layouts || []).find((l) => l.id === s.activeLayout) || null;
}
function layoutRev(l) {
  return l ? crypto.createHash('sha1').update(l.id + '\n' + l.html + '\n' + l.css).digest('hex').slice(0, 12) : '';
}
function defaultSections(legacy) {
  const l = legacy || {};
  const out = {};
  for (const [panel, list] of Object.entries(SECTIONS)) {
    out[panel] = list.map(([id, hasText, def, onByDefault]) => {
      const sec = { id, on: onByDefault !== false };
      if (hasText) {
        let t = def;
        // Before sections these four had settings of their own.
        if (panel === 'qr' && id === 'headline' && l.qrHeadline) t = l.qrHeadline;
        if (panel === 'qr' && id === 'line' && l.qrLine) t = l.qrLine;
        if (panel === 'custom' && id === 'text' && l.customText !== undefined) t = l.customText;
        if (panel === 'custom' && id === 'sub' && l.customSub) t = l.customSub;
        sec.text = t;
      }
      return sec;
    });
  }
  return out;
}
function sanitizeSections(input, legacy) {
  const base = defaultSections(legacy);
  if (!input || typeof input !== 'object') return base;
  const out = {};
  for (const [panel, list] of Object.entries(SECTIONS)) {
    const known = new Map(list.map(([id, hasText]) => [id, hasText]));
    const got = Array.isArray(input[panel]) ? input[panel] : null;
    if (!got) { out[panel] = base[panel]; continue; }
    const seen = new Set();
    let lines = 0;
    const arr = [];
    for (const x of got) {
      if (!x || typeof x.id !== 'string' || seen.has(x.id)) continue;
      const isLine = /^line-[a-z0-9]{1,12}$/.test(x.id);
      if (!known.has(x.id) && !(isLine && lines < MAX_LINES)) continue;
      if (isLine) lines++;
      seen.add(x.id);
      const sec = { id: x.id, on: x.on !== false };
      if (isLine || known.get(x.id)) sec.text = text(x.text, 140);
      if (isLine) sec.size = pick(x.size, ['s', 'm', 'ml', 'mxl', 'l'], 'm');   // ml, mxl: beta.44, between Medium and Huge
      // Live lyrics (beta.57): light up each word as it's sung, like the phone.
      if (x.id === 'lyrics' && panel === 'now') sec.highlight = x.highlight === true;
      arr.push(sec);
    }
    // A built-in part the list left out comes back at the end, turned off.
    for (const b of base[panel]) if (!seen.has(b.id)) arr.push({ ...b, on: false });
    out[panel] = arr;
  }
  return out;
}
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
  sections: null,              // null = defaults (see SECTIONS)
  design: 'sections',          // sections | code (the owner's own layout)
  layouts: [],                 // [{ id, name, html, css }]
  activeLayout: '',            // the layout shown when design is 'code'
  screens: [],                 // more screens (beta.35): [{ id, name, key, layout: 'main'|'sections'|<layout id> }]
  qrHeadline: '',              // '' = by mode ("Scan to vote for the next song")
  qrLine: '',                  // e.g. "Sound on 98.9 FM"
  customText: 'Thanks for visiting!',
  customSub: '',
  showStart: '',               // before beta.26: one nightly start/end ("17:30"); now the
  showEnd: '',                 //   first show day's, kept for anything that still reads them
  week: null,                  // beta.26+: [{ on, start, end }] Sunday..Saturday, show's time zone
  dates: [],                   // beta.26+: [{ date: 'MM-DD' (every year) | 'YYYY-MM-DD', on, start, end }]
  embed: false,                // beta.91 (GitHub #157): other sites may show it in a frame
  embedOrigins: [],            //   …only these, e.g. "http://localhost"
  onWhen: 'playing',           // beta.22: when the show counts as on: playing | times | on | off
  embedStatus: false,          // beta.22: tell that page how the display is doing (postMessage)
  qrUrl: '',                   // beta.22: where {QR_CODE} goes ('' = the viewer page)
  linkText: '',                // beta.22: what {VIEWER_LINK} says ('' = the address's name)
  offlineText: 'We’ll be right back.',   // beta.22: while ShowPilot can't be reached
  offlineQr: true,             //   …with the QR code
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
    embed: b('embed'),
    embedOrigins: origins(u.embedOrigins !== undefined ? u.embedOrigins : p.embedOrigins),
    embedStatus: b('embedStatus'),
    onWhen: pick(u.onWhen ?? p.onWhen, ON_WHEN, 'playing'),
    qrUrl: webUrl(u.qrUrl !== undefined ? u.qrUrl : p.qrUrl),
    linkText: text(u.linkText !== undefined ? u.linkText : p.linkText, 80),
    offlineText: text(u.offlineText !== undefined ? u.offlineText : (p.offlineText ?? DEFAULTS.offlineText), 140),
    offlineQr: u.offlineQr === undefined ? (p.offlineQr === undefined ? true : !!p.offlineQr) : !!u.offlineQr,
  };
  // Show times (beta.26+): a week, and special dates that override it. Before
  // there was one start/end for every night: that becomes every day's.
  // A caller that only sends showStart/showEnd (older admin pages, scripts)
  // sets every day to those.
  const oldStyle = !Array.isArray(u.week) && (u.showStart !== undefined || u.showEnd !== undefined);
  const wk = Array.isArray(u.week) ? u.week : (!oldStyle && Array.isArray(p.week) ? p.week : null);
  s.week = Array.from({ length: 7 }, (_, i) => {
    const d = wk && wk[i] && typeof wk[i] === 'object' ? wk[i] : null;
    if (!d) return { on: !!s.showStart, start: s.showStart, end: s.showEnd };
    return { on: !!d.on, start: hhmm(d.start), end: hhmm(d.end) };
  });
  const dl = Array.isArray(u.dates) ? u.dates : (Array.isArray(p.dates) ? p.dates : []);
  const seenDates = new Set();
  s.dates = dl.filter(d => d && /^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(d.date || '')) && !seenDates.has(d.date) && seenDates.add(d.date))
    .slice(0, 40).map(d => ({ date: String(d.date), on: !!d.on, start: hhmm(d.start), end: hhmm(d.end) }))
    .sort((a, b) => a.date.slice(-5).localeCompare(b.date.slice(-5)) || a.date.length - b.date.length);
  const firstOn = s.week.find(d => d.on && d.start);
  s.showStart = firstOn ? firstOn.start : '';
  s.showEnd = firstOn ? firstOn.end : '';
  s.sections = sanitizeSections(u.sections !== undefined ? u.sections : p.sections, s);
  s.layouts = sanitizeLayouts(u.layouts !== undefined ? u.layouts : p.layouts);
  s.activeLayout = String(u.activeLayout ?? p.activeLayout ?? '');
  if (!s.layouts.some((l) => l.id === s.activeLayout)) s.activeLayout = s.layouts.length ? s.layouts[0].id : '';
  s.design = pick(u.design ?? p.design, ['sections', 'code'], 'sections');
  if (s.design === 'code' && !s.activeLayout) s.design = 'sections';
  s.screens = sanitizeScreens(u.screens !== undefined ? u.screens : p.screens, p.screens, s);
  // The four old text settings follow their sections, for anything that still reads them.
  const tx = (panel, id) => { const x = s.sections[panel].find((y) => y.id === id); return x && x.on ? x.text || '' : ''; };
  s.qrHeadline = tx('qr', 'headline'); s.qrLine = tx('qr', 'line'); s.customText = tx('custom', 'text'); s.customSub = tx('custom', 'sub');
  return s;
}

function settings(cfg) {
  let raw = {};
  try { raw = JSON.parse((cfg || getConfig()).display_settings || '{}') || {}; } catch (_) { raw = {}; }
  const s = sanitize(raw, { ...DEFAULTS, key: raw.key || '', background: raw.background || '', screens: Array.isArray(raw.screens) ? raw.screens : [] });
  return s;
}
function store(s) {
  updateConfig({ display_settings: JSON.stringify(s) });
  return s;
}
// Admin save: everything but the key and picture (they have their own calls).
function save(input) {
  const cur = settings();
  // Too long: nothing is saved, so what's on the screens stays as it was.
  const bad = input && input.layouts !== undefined ? tooLong(input.layouts) : '';
  if (bad) { const e = new Error(bad + ' Nothing was saved, so your screens still show what they did.'); e.status = 400; throw e; }
  const s = sanitize(input, cur);
  if (!s.key) s.key = newKey();
  return store(s);
}
function makeKey() { const s = settings(); s.key = newKey(); return store(s); }
function reset() {
  const cur = settings();
  // Layouts the owner wrote are kept; only the choice goes back to the panels.
  return store({ ...sanitize({ layouts: cur.layouts, screens: cur.screens }, { ...DEFAULTS, screens: cur.screens }), enabled: cur.enabled, key: cur.key || newKey(), background: cur.background });
}

// ---- Key ----
function same(a, b) { return !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); }
// Which screen is asking: null for the main screen, a screen of
// s.screens, or false when the key is wrong (and keys are required).
function screenOf(req, s) {
  const k = String((req.query && req.query.key) || '');
  for (const sc of s.screens || []) if (same(k, sc.key)) return sc;
  if (!s.keyRequired || same(k, s.key)) return null;
  return false;
}
function keyOk(req, s) { return screenOf(req, s) !== false; }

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
// What {QR_CODE} encodes: the owner's own address if set (beta.22), else the
// viewer page.
function qrTarget(req, cfg) { return settings().qrUrl || publicUrl(req, cfg); }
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
// When the show counts as on (beta.22, from a user whose display came on
// with a static sequence before the show): while songs play (as before),
// during the Show times only, or always on / off (an FPP command can set it).
const ON_WHEN = ['playing', 'times', 'on', 'off'];
function showOn(cfg, np, s) {
  const how = (s && s.onWhen) || 'playing';
  if (how === 'on') return true;
  if (how === 'off') return false;
  if (!cfg || cfg.viewer_control_mode === 'OFF') return false;
  if (how === 'times' && s) {
    const now = Date.now();
    // No show times set: fall back to "while songs play".
    const set = (s.week || []).some(d => d && d.on && d.start) || (s.dates || []).some(d => d && d.on && d.start);
    if (set) return showsFrom(s, now).some(x => x.at <= now && (x.end ? x.end > now : x.at + 6 * 3600_000 > now));
  }
  if (np && np.sequence_name && Date.now() - utcMs(np.last_updated) <= 90_000) return true;
  const row = db.prepare('SELECT MAX(played_at) AS t FROM play_history').get();
  return Date.now() - utcMs(row && row.t) <= 10 * 60_000;
}
// ---- Show times (beta.26+): the week, and special dates ----
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function timeText(t) { const [h, m] = t.split(':').map(Number); return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + ' ' + (h >= 12 ? 'PM' : 'AM'); }
// The hours on one calendar day: a dated exception first (this year's, then
// an every-year one), else that weekday's.
function hoursOn(s, y, mo, d) {
  const md = String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  const ex = (s.dates || []).find(x => x.date === y + '-' + md) || (s.dates || []).find(x => x.date === md);
  if (ex) return { on: ex.on && !!ex.start, start: ex.start, end: ex.end, special: true };
  const w = (s.week || [])[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()] || {};
  return { on: !!w.on && !!w.start, start: w.start, end: w.end, special: false };
}
// The next show to come (start in server ms), or the one on now: { at, end, y, mo, d, start, endText, add }.
function showsFrom(s, nowMs) {
  const ts = require('./template-schedule');
  const tz = ts.showTimezone();
  const now = nowMs || Date.now();
  const out = [];
  for (let add = -1; add < 9; add++) {
    const w = ts.wallTime(now + add * 86_400_000, tz);
    const hr = hoursOn(s, w.y, w.mo, w.d);
    if (!hr.on) continue;
    const [h, mi] = hr.start.split(':').map(Number);
    const at = ts.zonedToUtc(w.y, w.mo, w.d, h, mi, tz);
    let end = null;
    if (hr.end) { const [eh, em] = hr.end.split(':').map(Number); end = ts.zonedToUtc(w.y, w.mo, w.d, eh, em, tz); if (end <= at) end += 86_400_000; }
    out.push({ at, end, add, start: hr.start, endText: hr.end, special: hr.special, dow: new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay() });
  }
  return out;
}
function nextStart(s, nowMs) {
  const now = nowMs || Date.now();
  const n = showsFrom(s, now).find(x => x.at > now);
  return n ? n.at : null;
}
// "Nightly 5:30 PM – 10 PM" when every day is the same and no special date
// is involved; else the show on now or the next one: "Tonight …", "Tomorrow
// …", "Friday …".
function hoursText(s, nowMs) {
  const now = nowMs || Date.now();
  const list = showsFrom(s, now);
  const cur = list.find(x => x.at <= now && x.end && x.end > now) || list.find(x => x.at > now);
  if (!cur) return '';
  const span = cur.endText ? timeText(cur.start) + ' – ' + timeText(cur.endText) : 'from ' + timeText(cur.start);
  const wk = s.week || [];
  const same = wk.length === 7 && wk.every(d => d.on && d.start === wk[0].start && d.end === wk[0].end);
  if (same && !cur.special) return 'Nightly ' + span;
  const ts = require('./template-schedule');
  const tz = ts.showTimezone();
  const today = ts.wallTime(now, tz), that = ts.wallTime(cur.at, tz);
  const dayDiff = Math.round((Date.UTC(that.y, that.mo - 1, that.d) - Date.UTC(today.y, today.mo - 1, today.d)) / 86_400_000);
  const when = dayDiff <= 0 ? 'Tonight' : dayDiff === 1 ? 'Tomorrow' : DAY_NAMES[cur.dow];
  return when + ' ' + span;
}
// The show's end (beta.43): the one on now, else the next one with an end.
// { endText: "10:00 PM" | '', endMs: when the show on now ends | null }
function showEnd(s, nowMs) {
  const now = nowMs || Date.now();
  const list = showsFrom(s, now);
  const cur = list.find(x => x.at <= now && x.end && x.end > now);
  if (cur) return { endText: timeText(cur.endText), endMs: cur.end };
  const n = list.find(x => x.at > now);
  return { endText: n && n.endText ? timeText(n.endText) : '', endMs: null };
}
function nextStartText(s, nowMs) {
  const now = nowMs || Date.now();
  const n = showsFrom(s, now).find(x => x.at > now);
  return n ? timeText(n.start) : '';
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
  const { key, background, layouts, screens, ...rest } = s;
  // The layout itself comes from /api/display/layout when this changes.
  return { ...rest, hasBackground: !!background, bgVersion: background || '', layoutRev: layoutRev(activeLayout(s)) };
}
function layout(screen) {
  const l = activeLayout(forScreen(settings(), screen));
  return l ? { rev: layoutRev(l), name: l.name, html: l.html, css: l.css } : { rev: '', html: '', css: '' };
}
// Live lyrics (beta.38): when the song has lyrics and they're on, where the
// show is in it (FPP's live position when fresh, else the start time) at
// serverNowMs, and the version that says when to fetch the lines again
// (GET /api/display/lyrics).
function lyricsNow(cfg, np, startedAt) {
  try {
    const lyrics = require('./lyrics');
    if (!lyrics.enabled(cfg)) return null;
    const data = lyrics.linesFor(np.sequence_name);
    if (!data) return null;
    const now = Date.now();
    let posMs = null;
    try {
      const lp = require('../routes/plugin').getLivePosition();
      if (lp && lp.sequence === np.sequence_name && now - lp.updatedAt < 5000) posMs = lp.position * 1000 + (now - lp.updatedAt);
    } catch (_) {}
    if (posMs == null && Number.isFinite(startedAt)) posMs = now - startedAt;
    return posMs == null ? null : { version: data.version, posMs: Math.max(0, Math.round(posMs)) };
  } catch (_) { return null; }
}
function lyricLines(name) {
  const lyrics = require('./lyrics');
  if (!lyrics.enabled()) return null;
  const d = lyrics.linesFor(String(name || ''));
  // w: each word's [start, end, text] in ms (beta.57), for the sung-word highlight.
  return d ? { version: d.version, lines: d.lines.map(l => ({ s: l.s, e: l.e, text: l.w.map(w => w[2]).join(' '), w: l.w.map(w => [w[0], w[1], w[2]]) })) } : null;
}
function state(req, since, screen) {
  const cfg = getConfig();
  const s = forScreen(settings(cfg), screen);
  const np = getNowPlaying() || {};
  const on = showOn(cfg, np, s);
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
    url: publicUrl(req, cfg), qrUrl: qrTarget(req, cfg),
    mode: cfg.viewer_control_mode || 'OFF',
    showOn: on,
    nowPlaying: playing ? { name: np.sequence_name, ...playing, startedAt: Number.isFinite(startedAt) ? startedAt : null, durationSeconds: duration, lyrics: lyricsNow(cfg, np, startedAt) } : null,
    upNext: next,
    board: on ? board(cfg, np) : { kind: 'none', rows: [], total: 0 },
    messages: messages(cfg),
    nextStartMs: nextStart(s),
    hours: hoursText(s),
    startText: nextStartText(s),
    ...(() => { const e = showEnd(s); return { endText: e.endText, endMs: e.endMs }; })(),
    // Counts only (never who), for {WATCHING} and {LISTENING}.
    watching: (() => { try { return require('./db').getActiveViewerCount(); } catch (_) { return 0; } })(),
    listening: (() => { try { const c = require('./listeners').current(); return typeof c === 'number' ? c : (c && (c.count ?? c.listening)) || 0; } catch (_) { return 0; } })(),
    events: events.filter((e) => e.id > sinceId && Date.now() - e.at < 30_000),
    lastEventId: eventId,
  };
}

module.exports = { ON_WHEN, qrTarget, webUrl, tooLong, MAX_HTML, MAX_CSS, MAX_ALL, frameHeaders, origins, showEnd, lyricLines, MAX_SCREENS, screenOf, screenKey, forScreen, hoursOn, hoursText, showsFrom, DEFAULTS, PANELS, SECTIONS, MAX_LINES, MAX_LAYOUTS, defaultSections, layout, settings, sanitize, save, makeKey, reset, keyOk, setBackground, clearBackground, backgroundFile, event, state, publicUrl, nextStart };
