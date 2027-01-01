'use strict';
// ============================================================
// Virtual show: watch the lights from anywhere
// ============================================================
// A page of its own (/virtual, public/virtual.html) that draws the show's
// real props and plays the real sequences on them, in time with the music,
// for people who can't make it out. The owner links to it from wherever they
// like; it's never part of the viewer page and doesn't count as a viewer.
//
// Where the data comes from: the show player. xLights' FPP Connect already
// gives the player the exact position of every pixel (the "virtual display
// map") along with the sequences, so there's nothing to draw or export.
// ShowPilot fetches both over the local network when the owner asks.
//
//   data/virtual-show/layout.json    pixels: position + channel per model
//   data/virtual-show/songs/<id>.bin/.json   light data per song, cut into
//                                    two-second gzipped pieces
//   songs/0.bin/.json                the sequence that runs after the show, when
//                                    it isn't one of ShowPilot's songs
//   data/virtual-show/heads.json     optional settings of the moving heads (which channel
//                                    turns them, which is the color), read by the admin
//                                    page from the owner's xLights layout file: the show
//                                    player isn't given those
//   data/virtual-show/photo          optional picture of the house
//   data/virtual-show/backdrop       optional picture behind the show
//   data/virtual-show/house.vsh      optional 3D model of the house, already made
//                                    small by the admin page (virtual-model.js)
//
// Settings: one JSON column, config.virtual_settings (DEFAULTS below).
// access: 'off' | 'private' (needs the link with its key) | 'public'.
//
// Public API (/api/virtual/*, publicRouter): state, layout, lights, sound,
// photo. Lights and sound are only given out for the song playing now, the
// next one, or, when replays are on, any song that's ready. The sound is
// scrambled with a per-start key so the response isn't a playable music
// file; the page unscrambles it in memory and never offers a download.
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Worker } = require('worker_threads');
const config = require('./config-loader');
const { db, getConfig, updateConfig, getNowPlaying, getSequenceByName, getNextUp } = require('./db');
const { bustCoverUrl } = require('./cover-art');

const DIR = path.join(path.dirname(path.resolve(config.dbPath)), 'virtual-show');
const SONGS = path.join(DIR, 'songs');
const LAYOUT = path.join(DIR, 'layout.json');
const HEADS = path.join(DIR, 'heads.json');
const PHOTO = path.join(DIR, 'photo');
const BACKDROP = path.join(DIR, 'backdrop');
const MODEL = path.join(DIR, 'house.vsh');
const MAX_MODEL = 60 * 1024 * 1024;
const MAX_SONG_SECONDS = 20 * 60;       // "Add all songs" skips hour-long loops
// Copying sequences from the show player (beta.20): as fast as the network
// allows while nothing plays, 1 MB a second while a song does, also when a
// song starts halfway through a copy (the worker is told every second).
const PACE = 0;                         // bytes a second while nothing plays (0: no limit)
const PACE_SHOW = 1024 * 1024;          // … and while a song plays
const TOKEN_MS = 3 * 60 * 1000;

const DEFAULTS = {
  access: 'off', key: '', music: true, replay: false,
  scene: 'yard',                         // yard (a plain house) | model (the owner's 3D model) | photo
  ground: 'plain',                       // plain | snow | grass
  house: true,
  back: 'plain',                         // behind it all: plain (a starry sky) | woods (moon and pines) | picture (the owner's)
  backdrop: { dim: 0.6, type: '', rev: '' },
  glow: 1,                               // 0.4 .. 2
  sizes: 'xlights', pixel: 1,            // pixel sizes as set in xLights | auto; and a multiplier
  hidden: [],                            // model names not drawn
  lyrics: 'sky',                         // where the words go: sky | bar (above the controls)
  view: null,                            // where the camera starts: { yaw, pitch, zoom }; null = straight on
  heights: {},                           // real heights in feet, per kind of prop ("Tree 1", "Tree 2" → Tree)
  rest: '',                              // the sequence shown while nothing plays, the same way; empty = a soft glow
  after: '',                             // the sequence that runs after the show (a file on the player, without .fseq)
  photo: { x: 0, y: 0, scale: 1, dim: 0.45, type: '', rev: '' },
  // space: 'free' = placed by the page, 'layout' = already where xLights has it
  model: { rev: '', name: '', space: 'free', turn: 0, up: false, size: 1, sw: 1, sh: 1, sd: 1, x: 0, y: 0, z: 0, light: 1, lights: 1, snap: true, pins: {} },
};
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const pick = (v, list, d) => (list.includes(v) ? v : d);

// Props put somewhere by hand: { prop name: one spot, or the points of a line, as [x, y, z] in the model }
function sanitizePins(v) {
  const out = {};
  for (const [k, p] of Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {}).slice(0, 300)) {
    if (k === '__proto__' || !Array.isArray(p) || p.length < 1 || p.length > 40 || !p.every((a) => Array.isArray(a) && a.length === 3 && a.every((n) => Number.isFinite(n) && Math.abs(n) < 1000))) continue;
    out[k.slice(0, 120)] = p.map((a) => a.map((n) => Math.round(n * 1e5) / 1e5));
  }
  return out;
}
function sanitizeHeights(v) {
  const out = {};
  for (const [k, n] of Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {}).slice(0, 300)) if (k !== '__proto__' && Number.isFinite(n) && n > 0) out[k.slice(0, 120)] = clamp(n, 0.2, 100, 1);
  return out;
}
// Moving heads: { prop name: which channels do what, and the size of the beam }
function sanitizeHeads(list) {
  const out = {}, chan = (v) => Math.round(clamp(v, 0, 1000, 0)), num = (v, lo, hi, d) => Math.round(clamp(v, lo, hi, d) * 1e4) / 1e4, byte = (v) => Math.round(clamp(v, 0, 255, 0)), arr = (v) => (Array.isArray(v) ? v : []);
  const motor = (m) => { const q = m && typeof m === 'object' ? m : {}; return { c: chan(q.c), f: chan(q.f), range: num(q.range, -1440, 1440, 180), zero: num(q.zero, -1440, 1440, 0), rev: q.rev === true, slew: num(q.slew, 0, 1e5, 0) }; };
  for (const h of arr(list).slice(0, 300)) {
    if (!h || typeof h.name !== 'string' || !h.name || h.name === '__proto__') continue;
    const c = h.color && typeof h.color === 'object' ? h.color : {}, s = h.shutter && typeof h.shutter === 'object' ? h.shutter : {};
    out[h.name.slice(0, 120)] = {
      pan: motor(h.pan), tilt: motor(h.tilt), dimmer: chan(h.dimmer), orient: num(h.orient, -360, 360, 0),
      shutter: { c: chan(s.c), open: Math.round(clamp(s.open, -255, 255, 1)), closed: Array.isArray(s.closed) ? s.closed.slice(0, 40).map((r) => [byte(arr(r)[0]), byte(arr(r)[1])]) : null },
      color: { type: pick(c.type, ['rgb', 'cmy', 'wheel', 'none'], 'none'), ch: arr(c.ch).slice(0, 4).map(chan), dimmer: chan(c.dimmer), slots: arr(c.slots).slice(0, 60).map((q) => [byte(arr(q)[0]), [0, 1, 2].map((i) => byte(arr(arr(q)[1])[i]))]) },
      length: num(h.length, 0, 1e5, 0), width: num(h.width, 0.2, 120, 4), y: num(h.y, -1e4, 1e4, 0), turn: [0, 1, 2].map((i) => num(arr(h.turn)[i], -360, 360, 0)),
    };
  }
  return out;
}
const fileName = (v) => (typeof v === 'string' && !/[\\/\u0000-\u001f]/.test(v) ? v.slice(0, 200) : '');
function sanitize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const p = r.photo && typeof r.photo === 'object' ? r.photo : {};
  const m = r.model && typeof r.model === 'object' ? r.model : {};
  const b = r.backdrop && typeof r.backdrop === 'object' ? r.backdrop : {};
  return {
    access: pick(r.access, ['off', 'private', 'public'], 'off'),
    key: /^[a-f0-9]{24}$/.test(r.key || '') ? r.key : '',
    music: r.music !== false, replay: r.replay === true,
    scene: pick(r.scene, ['yard', 'model', 'photo'], 'yard'),
    // Before there was a background choice (r.back) everyone got snow without
    // asking for it, so that isn't taken as the owner's choice.
    ground: pick(r.back === undefined && r.ground === 'snow' ? 'plain' : r.ground, ['plain', 'snow', 'grass'], 'plain'),
    house: r.house !== false,
    back: pick(r.back, ['plain', 'woods', 'picture'], 'plain'),
    backdrop: { dim: clamp(b.dim, 0.05, 1, 0.6), type: pick(b.type, ['image/jpeg', 'image/png', 'image/webp'], ''), rev: String(b.rev || '').replace(/[^a-f0-9]/g, '').slice(0, 12) },
    glow: clamp(r.glow, 0.4, 2, 1),
    sizes: pick(r.sizes, ['xlights', 'auto'], 'xlights'), pixel: clamp(r.pixel, 0.4, 4, 1),
    hidden: (Array.isArray(r.hidden) ? r.hidden : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, 120)).slice(0, 2000),
    heights: sanitizeHeights(r.heights),
    view: r.view && [r.view.yaw, r.view.pitch, r.view.zoom].every(Number.isFinite) ? { yaw: clamp(r.view.yaw, -3.14, 3.14, 0), pitch: clamp(r.view.pitch, -0.07, 0.75, 0), zoom: clamp(r.view.zoom, 0.28, 1.6, 1) } : null,
    lyrics: pick(r.lyrics, ['sky', 'bar'], 'sky'),
    after: fileName(r.after), rest: fileName(r.rest),
    photo: { x: clamp(p.x, -1, 1, 0), y: clamp(p.y, -1, 1, 0), scale: clamp(p.scale, 0.2, 4, 1), dim: clamp(p.dim, 0.05, 1, 0.45), type: pick(p.type, ['image/jpeg', 'image/png', 'image/webp'], ''), rev: String(p.rev || '').replace(/[^a-f0-9]/g, '').slice(0, 12) },
    model: {
      rev: String(m.rev || '').replace(/[^a-f0-9]/g, '').slice(0, 12), name: String(m.name || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120), space: pick(m.space, ['free', 'layout'], 'free'),
      turn: clamp(m.turn, -180, 180, 0), up: m.up === true, size: clamp(m.size, 0.1, 10, 1), sw: clamp(m.sw, 0.3, 3, 1), sh: clamp(m.sh, 0.3, 3, 1), sd: clamp(m.sd, 0.3, 3, 1), x: clamp(m.x, -150, 150, 0), y: clamp(m.y, -100, 100, 0), z: clamp(m.z, -200, 200, 0), light: clamp(m.light, 0.2, 4, 1), lights: clamp(m.lights, 0.3, 3, 1), snap: m.snap !== false, pins: sanitizePins(m.pins),
    },
  };
}
function settings() {
  let raw = {};
  try { raw = JSON.parse(getConfig().virtual_settings || '{}') || {}; } catch (_) { raw = {}; }
  return sanitize(raw);
}
function save(patch, own) {
  const cur = settings();
  const next = sanitize({ ...cur, ...patch, photo: { ...cur.photo, ...((patch && patch.photo) || {}) }, backdrop: { ...cur.backdrop, ...((patch && patch.backdrop) || {}) }, model: { ...cur.model, ...((patch && patch.model) || {}) } });
  if (!own) { next.key = cur.key; next.after = cur.after; next.rest = cur.rest; next.photo.type = cur.photo.type; next.photo.rev = cur.photo.rev; next.backdrop.type = cur.backdrop.type; next.backdrop.rev = cur.backdrop.rev; next.model.rev = cur.model.rev; next.model.name = cur.model.name; next.model.space = cur.model.space; }
  if (!next.key) next.key = crypto.randomBytes(12).toString('hex');
  updateConfig({ virtual_settings: JSON.stringify(next) });
  return next;
}

// ---- files -----------------------------------------------------------------
let layoutCache = null;   // { mtimeMs, data }
function layout() {
  let st;
  try { st = fs.statSync(LAYOUT); } catch (_) { layoutCache = null; return null; }
  if (!layoutCache || layoutCache.mtimeMs !== st.mtimeMs) {
    try { layoutCache = { mtimeMs: st.mtimeMs, data: JSON.parse(fs.readFileSync(LAYOUT, 'utf8')) }; } catch (_) { return null; }
  }
  return layoutCache.data;
}
let headsCache;           // { rev, heads } | null; undefined = not read yet
function heads() {
  if (headsCache === undefined) { try { headsCache = JSON.parse(fs.readFileSync(HEADS, 'utf8')); } catch (_) { headsCache = null; } }
  return headsCache;
}
const headOf = (m) => { const h = heads(); return h && !m.big && !m.thin && m.ch.length >= 3 && Object.prototype.hasOwnProperty.call(h.heads, m.name) ? h.heads[m.name] : null; };
// For the page: also changes when props only moved. layout.rev doesn't (it
// covers the channels), so songs that were already added stay good.
const placeRev = (l) => l.rev + '-' + Math.round(layoutCache.mtimeMs).toString(36) + (heads() ? '-' + heads().rev : '');
const metas = new Map();   // id → { mtimeMs, meta }
function songMeta(id) {
  const f = path.join(SONGS, id + '.json');
  let st;
  try { st = fs.statSync(f); } catch (_) { metas.delete(id); return null; }
  const c = metas.get(id);
  if (c && c.mtimeMs === st.mtimeMs) return c.meta;
  try { const meta = JSON.parse(fs.readFileSync(f, 'utf8')); metas.set(id, { mtimeMs: st.mtimeMs, meta }); return meta; } catch (_) { return null; }
}
// Ready = converted with the layout that's in use now.
function readyMeta(id) {
  const m = songMeta(id), l = layout();
  return m && l && m.layoutRev === l.rev ? m : null;
}
function removeSong(id) { for (const x of ['.bin', '.json']) fs.rmSync(path.join(SONGS, id + x), { force: true }); metas.delete(id); }

// ---- after the show --------------------------------------------------------
// Many shows end and then leave a still scene on, on repeat, until the lights
// go off. That sequence usually isn't one of ShowPilot's songs, so the owner
// picks its file; it's kept as song 0. When it is one of the songs, that's used.
const plain = (n) => String(n || '').replace(/\.fseq$/i, '').toLowerCase();
// The one for when the show isn't running at all is kept the same way, under a
// number no real song reaches.
const REST = 2147483647;
function fileSeq(name, slot) {
  const row = getSequenceByName(name);
  if (row && (readyMeta(row.id) || !readyMeta(slot))) return row;
  return { id: slot, name, display_name: name, media_name: null };
}
const afterSeq = (s) => (s.after ? fileSeq(s.after, 0) : null);
const restSeq = (s) => (!s.rest ? null : plain(s.rest) === plain(s.after) ? afterSeq(s) : fileSeq(s.rest, REST));
const isAfter = (seq, s) => !!s.after && plain(seq.name) === plain(s.after);
const seqById = (id) => (id === 0 ? afterSeq(settings()) : id === REST ? restSeq(settings()) : db.prepare('SELECT * FROM sequences WHERE id = ?').get(id));

// ---- what's playing --------------------------------------------------------
// The show player's live messages while fresh, else what the plugin reported.
function liveNow() {
  // Viewer control being off doesn't matter: the last song, and what runs after
  // the show, still play on the real lights.
  const now = Date.now();
  const np = getNowPlaying();
  const s = settings();
  const npSeq = !np || !np.sequence_name ? null : isAfter({ name: np.sequence_name }, s) ? afterSeq(s) : getSequenceByName(np.sequence_name);
  let live = null;
  try { live = require('./audio-position-relay').getLiveFpp(); } catch (_) {}
  if (live && now - live.receivedAt < 3000) {
    // It reports sound: a sequence without music counts as "not playing" there.
    if (!live.playing && (!npSeq || npSeq.media_name)) return null;
    if (live.playing && live.filename) {
      const same = npSeq && String(npSeq.media_name || '').toLowerCase() === live.filename.toLowerCase();
      const seq = same ? npSeq : db.prepare('SELECT * FROM sequences WHERE media_name = ? COLLATE NOCASE LIMIT 1').get(live.filename);
      if (seq) return { seq, pos: live.positionSec, atMs: live.serverTs || live.receivedAt };
    }
  }
  if (!npSeq) return null;
  const seen = Date.parse(String(np.last_updated).replace(' ', 'T') + 'Z');
  if (Number.isFinite(seen) && now - seen > 90_000) return null;   // the player went quiet
  try {
    const lp = require('../routes/plugin').getLivePosition();
    if (lp && lp.sequence === npSeq.name && now - lp.updatedAt < 10_000) return { seq: npSeq, pos: lp.position, atMs: lp.updatedAt };
  } catch (_) {}
  const started = Date.parse(String(np.started_at).replace(' ', 'T') + 'Z');
  return Number.isFinite(started) ? { seq: npSeq, pos: 0, atMs: started } : null;
}

// Was this song added with the moving heads' settings in use now? If not, it
// still plays, without beams.
const beamsIn = (m) => !!heads() && m.heads === heads().rev;
const readySongs = () => db.prepare('SELECT * FROM sequences WHERE COALESCE(is_psa, 0) = 0 ORDER BY display_order, display_name').all().filter((s) => readyMeta(s.id));
// Which songs have lyrics to show, and their version: one small query now and
// then, since every page asks for the state every 2 seconds.
let words = { at: 0, of: new Map() };
function lyricsVersion(name) {
  const lyrics = require('./lyrics');
  if (!lyrics.enabled()) return null;
  if (Date.now() - words.at > 5000) words = { at: Date.now(), of: new Map(db.prepare("SELECT sequence_name AS n, updated_at AS v FROM sequence_lyrics WHERE lines_json != '[]'").all().map((r) => [r.n, String(r.v)])) };
  return words.of.get(name) || null;
}
function songOut(seq, s) {
  const m = readyMeta(seq.id);
  return {
    id: seq.id, title: seq.display_name || seq.name, artist: seq.artist || '', cover: bustCoverUrl(seq.image_url) || null,
    loop: isAfter(seq, s),                 // on repeat
    seconds: seq.duration_seconds || (m && m.seconds) || null,
    lights: m ? { rev: m.rev, stepMs: m.stepMs, frames: m.frames, perPiece: m.perPiece, pieces: m.pieces.length - 1, nodes: m.nodes, beams: beamsIn(m), turned: m.turned && m.turned.length ? m.turned : undefined } : null,
    sound: !!(s.music && seq.media_name && getConfig().audio_enabled !== 0),
    lyrics: lyricsVersion(seq.name),
    gainDb: Number.isFinite(Number(seq.audio_gain_db)) ? clamp(seq.audio_gain_db, -30, 20, 0) : 0,
  };
}
function nextSeq(live) {
  if (isAfter(live.seq, settings())) return null;       // it repeats
  try { const n = getNextUp(getConfig(), live.seq.name); const q = n ? getSequenceByName(n) : null; return q && q.id !== live.seq.id ? q : null; } catch (_) { return null; }
}
// May this visitor have this song's lights and sound right now?
function allowed(id, s, isAdmin) {
  if (isAdmin || (s.replay && readyMeta(id))) return true;
  const live = liveNow();
  if (!live) return false;
  if (live.seq.id === id) return true;
  // The end of the song before, and the next one a little early.
  if (lastLive && lastLive.id === id && Date.now() - lastLive.until < 15_000) return true;
  const n = nextSeq(live);
  return !!n && n.id === id;
}
let curLive = null, lastLive = null;
function noteLive(live) {
  const id = live ? live.seq.id : null;
  if (curLive !== id) { if (curLive !== null) lastLive = { id: curLive, until: Date.now() }; curLive = id; }
}
// Also with nobody watching, so the page knows the lights went off for the night.
setInterval(() => { try { if (settings().after) noteLive(liveNow()); } catch (_) {} }, 5000).unref();
// What the page shows while nothing plays: only its lights, never its sound.
function restOut(s) { const q = restSeq(s); return q && readyMeta(q.id) ? { id: q.id, lights: songOut(q, s).lights } : null; }
// After the after-show sequence ends, the lights are off until something plays.
function lightsOff(live, s) { const a = live ? null : afterSeq(s); return !!(a && lastLive && lastLive.id === a.id); }

// ---- sound tokens ----------------------------------------------------------
const sign = (text) => crypto.createHmac('sha256', String(config.jwtSecret)).update('virtual-show:' + text).digest();
function soundTicket(id) {
  const exp = Date.now() + TOKEN_MS;
  const nonce = crypto.randomBytes(8).toString('hex');
  const body = `${id}.${exp}.${nonce}`;
  return { url: `/api/virtual/sound/${body}.${sign('t:' + body).toString('hex').slice(0, 32)}`, key: sign('k:' + body).toString('base64') };
}
function readTicket(t) {
  const m = /^(\d+)\.(\d+)\.([a-f0-9]{16})\.([a-f0-9]{32})$/.exec(String(t || ''));
  if (!m) return null;
  const body = `${m[1]}.${m[2]}.${m[3]}`;
  if (!crypto.timingSafeEqual(Buffer.from(sign('t:' + body).toString('hex').slice(0, 32)), Buffer.from(m[4]))) return null;
  if (Number(m[2]) < Date.now()) return null;
  return { id: Number(m[1]), key: sign('k:' + body) };
}
// A part of a song, or its smaller copy: { body, startSec, endSec (null: the
// song's end), totalSec, skipSec }. null: send the song as it is.
async function songPart(cached, q) {
  const webm = q.fmt === 'webm', small = webm || q.fmt === 'opus' ? require('./small-audio').fileFor(cached.hash) : null;
  const from = Math.max(0, Number(q.from) || 0), len = Math.max(0, Math.min(3600, Number(q.for) || 0));
  if (small) {
    const op = require('./opus-pieces'), idx = op.getIndex(small);
    if (idx) return op.piece(idx, from, len, webm);
  }
  if (!len || !/mpeg|mp3/i.test(String(cached.mimeType || ''))) return null;
  const p = require('./mp3-tail').planPiece(cached.path, from, len);
  if (!p) return null;
  const fh = await fs.promises.open(cached.path, 'r');
  try {
    const h = p.headerEnd - p.headerStart, body = Buffer.alloc(h + p.sliceEnd - p.sliceStart);
    await fh.read(body, 0, h, p.headerStart); await fh.read(body, h, p.sliceEnd - p.sliceStart, p.sliceStart);
    return { body, startSec: p.startSec, endSec: p.endSec, totalSec: p.totalSec };
  } finally { await fh.close(); }
}
function scramble(buf, key, at) { for (let i = 0; i < buf.length; i++) buf[i] ^= key[(at + i) & 31]; return buf; }

// Everything the page needs to draw the place. Sent once and again when it
// changes (sceneRev in the state), not with every poll.
function sceneOut(s) {
  const m = s.model;
  return { scene: s.scene === 'photo' && s.photo.rev ? 'photo' : s.scene === 'model' && m.rev ? 'model' : 'yard', ground: s.ground, house: s.house, back: s.back, backdrop: { dim: s.backdrop.dim, rev: s.backdrop.rev }, model: { rev: m.rev, space: m.space, turn: m.turn, up: m.up, size: m.size, sw: m.sw, sh: m.sh, sd: m.sd, x: m.x, y: m.y, z: m.z, light: m.light, lights: m.lights, snap: m.snap, pins: m.pins }, glow: s.glow, sizes: s.sizes, pixel: s.pixel, heights: s.heights, view: s.view, lyrics: s.lyrics, hidden: s.hidden, photo: { x: s.photo.x, y: s.photo.y, scale: s.photo.scale, dim: s.photo.dim, rev: s.photo.rev } };
}
const sceneRev = (s) => crypto.createHash('sha1').update(JSON.stringify(sceneOut(s))).digest('hex').slice(0, 12);

function publicRouter() {
  const r = express.Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    // Only this show's own page uses these: no reading them from other sites.
    res.removeHeader('Access-Control-Allow-Origin');
    if (require('./visitor-guard').pageBlocked(req)) return res.status(403).json({ error: 'This page isn’t available right now.' });
    const s = settings();
    const admin = require('./admin-session').isAdminRequest(req);
    const given = String(req.query.key || req.headers['x-virtual-key'] || '');
    const keyed = !!s.key && given === s.key;
    // Signed-in admins can always look, so it can be set up while it's off.
    if (!admin && s.access === 'off') return res.status(404).json({ error: 'The virtual show isn’t on.', off: true });
    if (!admin && s.access === 'private' && !keyed) return res.status(403).json({ error: 'This virtual show needs its private link.', needsKey: true });
    req.vs = { s, admin };
    next();
  });
  r.get('/state', (req, res) => {
    const { s, admin } = req.vs;
    const l = layout();
    const live = liveNow();
    noteLive(live);
    const n = live ? nextSeq(live) : null;
    const cfg = getConfig(), quick = cfg.audio_quick_start === 1;
    // With quick start the song's ticket comes along, so the tap only has to
    // wait for the music (same rule as /sound-ticket: this is the live song).
    const withTicket = (o) => (quick && o.sound ? { ...o, ticket: soundTicket(o.id) } : o);
    res.json({
      quick, small: require('./small-audio').isOn(),   // Settings, Audio: the same switches as Listen on Phone
      serverNowMs: Date.now(), version: require('../package.json').version,
      showName: getConfig().show_name || '', layoutRev: l ? placeRev(l) : null,
      sceneRev: sceneRev(s),
      live: live ? { ...withTicket(songOut(live.seq, s)), pos: live.pos, atMs: live.atMs, file: live.seq.media_name || '' } : null,
      soundDelayMs: getConfig().audio_sync_offset_ms || 0, ownTiming: getConfig().listener_timing_enabled !== 0,   // as on the viewer page
      next: n ? songOut(n, s) : null, rest: restOut(s), dark: !restOut(s) && lightsOff(live, s),
      songs: s.replay || admin ? readySongs().concat(readyMeta(0) && afterSeq(s) && afterSeq(s).id === 0 ? [afterSeq(s)] : []).map((q) => songOut(q, s)) : [],
    });
  });
  r.get('/scene', (req, res) => res.json({ rev: sceneRev(req.vs.s), scene: sceneOut(req.vs.s) }));
  r.get('/layout', (req, res) => {
    const l = layout();
    if (!l) return res.status(404).json({ error: 'No layout yet.' });
    // Positions only; which channel drives what stays here.
    res.json({ rev: placeRev(l), size: l.size, nodes: l.nodes, models: l.models.filter((m) => !m.big).map((m) => { const h = headOf(m); return { name: m.name, px: m.px, xyz: m.xyz, thin: m.thin || undefined, head: h ? { length: h.length, width: h.width, y: h.y, turn: h.turn } : undefined }; }) });
  });
  // The words of a song, under the same rule as its lights.
  r.get('/lyrics/:id(\\d+)', (req, res) => {
    const id = Number(req.params.id), lyrics = require('./lyrics');
    if (!allowed(id, req.vs.s, req.vs.admin)) return res.status(403).json({ error: 'Not playing now.' });
    const seq = seqById(id), d = seq && lyrics.enabled() ? lyrics.linesFor(seq.name) : null;
    if (!d) return res.status(404).json({ error: 'No lyrics for that song.' });
    res.json({ lines: d.lines.map((l) => ({ s: l.s, e: l.e, w: l.w.map((w) => [w[0], w[1], w[2]]) })) });
  });
  r.get('/lights/:id(\\d+)/:rev([a-f0-9]{10})/:n(\\d+)', (req, res) => {
    const id = Number(req.params.id), n = Number(req.params.n);
    const m = readyMeta(id);
    if (!m || m.rev !== req.params.rev || n >= m.pieces.length - 1) return res.status(404).end();
    const rest = restSeq(req.vs.s);
    if (!(rest && rest.id === id) && !allowed(id, req.vs.s, req.vs.admin)) return res.status(403).json({ error: 'Not playing now.' });
    res.set('Cache-Control', 'private, max-age=3600, no-transform');
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Encoding', 'gzip');
    res.set('Content-Length', String(m.pieces[n + 1] - m.pieces[n]));
    fs.createReadStream(path.join(SONGS, id + '.bin'), { start: m.pieces[n], end: m.pieces[n + 1] - 1 }).on('error', () => res.destroy()).pipe(res);
  });
  // A short-lived address and key for one song's sound.
  r.get('/sound-ticket/:id(\\d+)', (req, res) => {
    const id = Number(req.params.id);
    const { s, admin } = req.vs;
    if (!s.music || getConfig().audio_enabled === 0) return res.status(404).json({ error: 'No sound.' });
    if (!allowed(id, s, admin)) return res.status(403).json({ error: 'Not playing now.' });
    res.json(soundTicket(id));
  });
  r.get('/sound/:ticket', async (req, res) => {
    const t = readTicket(req.params.ticket);
    if (!t) return res.status(403).end();
    const seq = db.prepare('SELECT * FROM sequences WHERE id = ?').get(t.id);
    if (!seq || !seq.media_name) return res.status(404).end();
    res.set('Cache-Control', 'no-store, no-transform');
    res.set('Content-Type', 'application/octet-stream');
    let at = 0;
    const send = (b) => { const out = scramble(Buffer.from(b), t.key, at); at += out.length; return res.write(out); };
    const pump = async (src) => {
      for await (const b of src) {
        if (res.destroyed) return;
        if (!send(b)) await new Promise((ok) => { const f = () => { res.off('drain', f); res.off('close', f); ok(); }; res.on('drain', f); res.on('close', f); });
      }
      res.end();
    };
    try {
      const cached = require('./audio-cache').getCachedFileForSequence(seq.name);
      // ?from= &for= (quick start) and ?fmt=opus|webm (smaller songs), as on the
      // viewer page's /api/audio-stream.
      const part = cached ? await songPart(cached, req.query) : null;
      if (part) {
        for (const [k, v] of [['Start', part.startSec], ['End', part.endSec], ['Total', part.totalSec], ['Skip', part.skipSec]]) if (Number.isFinite(v)) res.set(`X-Audio-${k}-Sec`, String(v));
        res.set('Content-Length', String(part.body.length));
        return res.end(scramble(part.body, t.key, 0));
      }
      if (cached) { res.set('Content-Length', String(fs.statSync(cached.path).size)); return await pump(fs.createReadStream(cached.path, { highWaterMark: 1 << 18 })); }
      const base = playerBase();
      if (!base || /[\\/]|\.\./.test(seq.media_name)) return res.status(404).end();
      const up = await fetch(`${base}/api/file/Music/${encodeURIComponent(seq.media_name)}`, { redirect: 'error' });
      if (!up.ok) return res.status(404).end();
      await pump(up.body);
    } catch (e) {
      console.warn('[virtual-show] sound failed:', e.message);
      if (!res.headersSent) res.status(502).end(); else res.destroy();
    }
  });
  r.get('/photo', (req, res) => {
    const { s } = req.vs;
    if (!s.photo.rev || !fs.existsSync(PHOTO)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('Content-Type', s.photo.type);
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(PHOTO, { cacheControl: false });
  });
  r.get('/backdrop', (req, res) => {
    const { s } = req.vs;
    if (!s.backdrop.rev || !fs.existsSync(BACKDROP)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('Content-Type', s.backdrop.type);
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(BACKDROP, { cacheControl: false });
  });
  r.get('/model', (req, res) => {
    if (!req.vs.s.model.rev || !fs.existsSync(MODEL)) return res.status(404).end();
    res.set('Cache-Control', req.query.rev === req.vs.s.model.rev ? 'private, max-age=604800' : 'no-store');
    res.set('Content-Type', 'application/octet-stream');
    res.sendFile(MODEL, { cacheControl: false });
  });
  return r;
}

// Is this really the file the admin page makes? Every size in it must add up.
function checkModel(b) {
  if (b.length < 16 || b.toString('latin1', 0, 4) !== 'VSH1') return false;
  const n = b.readUInt32LE(4); if (n > 1e6 || 8 + n > b.length) return false;
  let h; try { h = JSON.parse(b.toString('utf8', 8, 8 + n)); } catch (_) { return false; }
  const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max, three = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
  if (!h || !int(h.verts, 3e6) || !int(h.idx, 9e6) || !h.idx || h.idx % 3 || n % 4 || !three(h.min) || !three(h.size) || !Array.isArray(h.pics) || h.pics.length > 64 || !Array.isArray(h.groups) || h.groups.length > 5000) return false;
  let at = 0; for (const p of h.pics) { if (!Array.isArray(p) || p[0] !== at || !int(p[1], MAX_MODEL) || !['image/jpeg', 'image/png', 'image/webp'].includes(p[2])) return false; at += p[1]; }
  for (const g of h.groups) if (!Array.isArray(g) || !int(g[0], h.idx) || !int(g[1], h.idx) || g[0] + g[1] > h.idx || !(g[2] === -1 || int(g[2], h.pics.length - 1))) return false;
  const i0 = 8 + n + h.verts * 24, end = i0 + h.idx * 4;
  if (end + at !== b.length) return false;
  for (let i = i0; i < end; i += 4) if (b.readUInt32LE(i) >= h.verts) return false;
  return true;
}

// ---- fetching from the show player -----------------------------------------
// Same rule as the audio proxy: only ever a private address on the show's
// network. Tests point it at a fake player.
const playerFiles = require('./player-files');
const carried = () => playerFiles.wanted();
function playerBase() {
  // It can't be reached from here (a ShowPilot on a rented server): the plugin
  // carries the requests. An address from before may still be saved.
  if (carried()) return playerFiles.base();
  if (getConfig().fpp_web_off === 1) return null;      // only through the plugin (beta.18)
  if (process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_PLAYER) return process.env.SHOWPILOT_TEST_PLAYER;
  const h = String(getConfig().plugin_fpp_host || '').trim();
  return isPrivate(h) ? 'http://' + h : null;
}
// Why there's no address to copy from: 'hosted', 'quiet' (no heartbeat
// lately), 'link' (the plugin is about to connect out to us) or 'address' (it
// checks in, but from somewhere else on the internet).
function whyNoPlayer(cfg) {
  if (require('./config-loader').hosted) return 'hosted';
  const seen = Date.parse(cfg.plugin_last_seen_at || '');
  if (!Number.isFinite(seen) || Date.now() - seen >= 2 * 60 * 1000) return 'quiet';
  return carried() ? 'link' : 'address';
}
function isPrivate(h) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) && h !== '169.254.169.254' && /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
}

let job = null;          // { kind, id, title, stage, pct }
let queue = [];          // sequence ids waiting
const urgent = new Set(); // added one by one: fetched right away, the rest wait for the show to stop
const errors = new Map();  // id | 'layout' → text
// Is what we have still what the show player has? (beta.18) The list of its
// sequences says each one's size and date; a song copied from another version
// is out of date. The layout is checked by its fingerprint now and then.
let layoutNews = null;     // { at } when the show player's layout no longer matches ours
let lastLook = 0;
function changed(m, f) {
  if (!m || !m.src || !f || m.src.uploaded) return false;   // uploaded: not the show player's copy
  return (m.src.size && f.sizeBytes && m.src.size !== f.sizeBytes) || (!!m.src.mtime && !!f.mtime && m.src.mtime !== f.mtime);
}
async function lookForNews() {
  const l = layout(), base = playerBase();
  if (!l || !base || job || busyShow()) return;
  lastLook = Date.now();
  await fetchList().catch(() => {});
  if (!l.src) return;
  try {
    const r = await fetch(base + '/api/configfile/virtualdisplaymap', { redirect: 'error', signal: AbortSignal.timeout(60_000) });
    if (!r.ok) return;
    const h = crypto.createHash('sha1').update(Buffer.from(await r.arrayBuffer())).digest('hex').slice(0, 16);
    layoutNews = h !== l.src ? { at: Date.now() } : null;
  } catch (_) { /* try again later */ }
}
setInterval(() => { if (Date.now() - lastLook > 15 * 60_000) lookForNews(); }, 60_000).unref();
let listing = null;      // { at, files: Map(lower base name → {name, sizeBytes, seconds}) }

function runWorker(data, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'virtual-show-worker.js'), { workerData: data, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    let done = false;
    const playing = () => { try { return !!liveNow(); } catch (_) { return false; } };
    const tell = () => { try { w.postMessage({ playing: playing() }); } catch (_) { /* gone */ } };
    tell(); const ticker = setInterval(tell, 1000); ticker.unref();
    const end = (f, v) => { if (!done) { done = true; clearInterval(ticker); f(v); w.terminate(); } };
    w.on('message', (m) => { if (m.progress) onProgress(m.progress); else if (m.error) end(reject, new Error(m.error)); else end(resolve, m.result); });
    w.on('error', (e) => end(reject, e));
    w.on('exit', () => end(reject, new Error('It stopped before it was finished.')));
  });
}

async function fetchList() {
  const base = playerBase();
  if (!base) throw new Error('ShowPilot doesn’t know the show player’s address on your network yet. It learns it when the plugin checks in.');
  let r;
  try { r = await fetch(base + '/api/files/Sequences', { redirect: 'error', signal: AbortSignal.timeout(20_000) }); } catch (_) { throw new Error('Could not reach the show player.'); }
  if (!r.ok) throw new Error('The show player answered ' + r.status + '.');
  const j = await r.json().catch(() => null);
  const files = new Map();
  for (const f of (j && Array.isArray(j.files) ? j.files : [])) {
    if (typeof f.name !== 'string' || !/\.fseq$/i.test(f.name) || /[\\/]/.test(f.name)) continue;
    files.set(f.name.replace(/\.fseq$/i, '').toLowerCase(), { name: f.name, sizeBytes: Number(f.sizeBytes) || 0, seconds: Number(f.playtimeSeconds) || null, mtime: String(f.mtime || f.modified || '').slice(0, 40) });
  }
  listing = { at: Date.now(), files };
  return listing;
}
// The show's other FPPs, as the show player sees them: for each, the addresses
// to ask (its own, then through the show player). MultiSync's typeId is
// 1-0x7F for FPPs; Falcon and other controllers can't give a sequence back.
async function otherFpps(base) {
  let list = [];
  try {
    const r = await fetch(base + '/api/fppd/multiSyncSystems', { redirect: 'error', signal: AbortSignal.timeout(8000) });
    const j = r.ok ? await r.json() : null;
    if (j && Array.isArray(j.systems)) list = j.systems.filter((x) => x && typeof x === 'object');
  } catch (_) { return []; }
  const test = process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_PLAYER;
  const name = (x) => String(x.hostname || '').trim().toLowerCase();
  const id = (x) => { const u = String(x.uuid || '').trim().toLowerCase(); return u && u !== 'unknown' ? 'u:' + u : name(x) && name(x) !== String(x.address) ? 'h:' + name(x) : 'a:' + x.address; };
  const self = new Set(); for (const x of list) if (x.local) { self.add(id(x)); if (name(x)) self.add('h:' + name(x)); }
  const groups = new Map();
  for (const x of list) {
    const type = Number(x.typeId), a = String(x.address || '');
    if (x.local || !(type >= 1 && type < 0x80) || self.has(id(x)) || self.has('h:' + name(x)) || 'http://' + a === base) continue;
    if (!isPrivate(a) && !(test && /^127\.0\.0\.1:\d+$/.test(a))) continue;
    if (!groups.has(id(x)) && groups.size >= 32) continue;
    groups.set(id(x), [...(groups.get(id(x)) || []), a]);
  }
  // Only the show player can reach them when it's not reachable itself.
  return [...groups.values()].map((as) => [...(carried() ? [] : as.map((a) => 'http://' + a)), ...as.map((a) => base + '/proxy/' + a)]);
}
const fileFor = (seq) => (listing ? listing.files.get(plain(seq.name)) : null);

// ---- sequences uploaded from the owner's computer (beta.20) -----------------
// xLights renders full sequence files into the show folder, so an upload never
// misses props the way a sparse copy on the show player can, and it goes as
// fast as the network. It comes in pieces (a tunnel refuses big requests) and
// picks up where it stopped. A finished one is converted like a copy from the
// show player, then deleted.
const UPLOADS = path.join(DIR, 'uploads');
const MAX_UPLOAD = 4e9;
const uploads = new Map();   // upload id → { id, seqId, name, size, at, file, ready, touched }
const uploaded = new Map();  // song id → its finished file, waiting to be converted
function tidyUploads() {
  const old = Date.now() - 24 * 3600e3;
  for (const [k, u] of uploads) if (u.touched < old && !u.ready) { fs.rmSync(u.file, { force: true }); uploads.delete(k); }
  try { for (const f of fs.readdirSync(UPLOADS)) { const p = path.join(UPLOADS, f); if (![...uploads.values()].some((u) => u.file === p) && ![...uploaded.values()].includes(p)) fs.rmSync(p, { force: true }); } } catch (_) { /* none yet */ }
}
setInterval(tidyUploads, 3600e3).unref();
setTimeout(tidyUploads, 5000).unref();   // leftovers from before a restart
function seqForFile(name) {
  const want = plain(name);
  return db.prepare('SELECT * FROM sequences').all().find((q) => plain(q.name) === want) || null;
}

async function getLayout() {
  if (job) throw new Error('Something is already being fetched. Try again when it’s done.');
  const base = playerBase();
  if (!base) throw new Error('ShowPilot doesn’t know the show player’s address on your network yet. It learns it when the plugin checks in.');
  job = { kind: 'layout', stage: 'Downloading', pct: 0 };
  errors.delete('layout');
  try {
    fs.mkdirSync(SONGS, { recursive: true });
    await runWorker({ job: 'layout', url: base + '/api/configfile/virtualdisplaymap', out: LAYOUT }, (p) => Object.assign(job, p));
    layoutNews = null;
    await fetchList().catch(() => {});
  } catch (e) {
    const msg = e.message === 'NOT_FOUND' ? 'The show player has no layout yet. In xLights, open FPP Connect, tick Models for your player and upload once, then try again.' : e.message;
    errors.set('layout', msg);
    throw new Error(msg);
  } finally { job = null; setImmediate(work); }
}

function addSongs(ids, idle) {
  for (const id of ids) {
    if (job && job.id === id) continue;
    if (!queue.includes(id)) queue.push(id);
    if (!idle) urgent.add(id);
    errors.delete(id);
  }
  setImmediate(work);
}
// The slow, bulk copying waits for songs to end, not for the scene after the show.
function busyShow() { const l = liveNow(); return !!l && !isAfter(l.seq, settings()); }
async function work() {
  if (job || !queue.length) return;
  // The show player has a newer layout: a song copied now wouldn't match the
  // one here, so copying waits until the layout is got again (beta.18).
  if (layoutNews) return;
  if (!layout()) { queue = []; urgent.clear(); return; }
  let id = queue.find((x) => urgent.has(x));
  if (id === undefined) {
    if (busyShow()) return;                      // the timer tries again
    id = queue[0];
  }
  queue = queue.filter((x) => x !== id);
  urgent.delete(id);
  const seq = seqById(id);
  if (!seq) return setImmediate(work);
  job = { kind: 'song', id, title: seq.display_name || seq.name, stage: 'Downloading', pct: 0 };
  const up = uploaded.get(id);
  if (up) {
    uploaded.delete(id);
    job.stage = 'Converting';
    try {
      const size = fs.statSync(up).size;
      await runWorker({ job: 'song', file: up, others: [], layout: LAYOUT, heads: HEADS, out: path.join(SONGS, String(id)), src: { uploaded: true, size } }, (p) => Object.assign(job, p));
    } catch (e) { errors.set(id, e.message); }
    finally { fs.rmSync(up, { force: true }); job = null; setImmediate(work); }
    return;
  }
  try {
    if (!listing || Date.now() - listing.at > 30_000) await fetchList();   // fresh: the copy notes which version it is
    const f = fileFor(seq);
    if (!f) throw new Error('No sequence file with this name on the show player.');
    const st = fs.statfsSync ? fs.statfsSync(DIR) : null;
    if (st && st.bavail * st.bsize < f.sizeBytes * 3 + 500e6) throw new Error('Not enough free disk space.');
    const base = playerBase(), at = '/api/file/Sequences/' + encodeURIComponent(f.name);
    await runWorker({ job: 'song', url: base + at, others: (await otherFpps(base)).map((urls) => urls.map((u) => u + at)), layout: LAYOUT, heads: HEADS, out: path.join(SONGS, String(id)), bytesPerSec: PACE, bytesPerSecShow: PACE_SHOW, src: { size: f.sizeBytes, mtime: f.mtime } }, (p) => Object.assign(job, p));
  } catch (e) {
    errors.set(id, e.message === 'NOT_FOUND' ? 'No sequence file with this name on the show player.' : e.message);
  } finally { job = null; setImmediate(work); }
}
setInterval(work, 15_000).unref();

const plainName = (n) => !!n && n.length < 200 && !/[\\/\u0000-\u001f]/.test(n) && n !== '.' && n !== '..';

// Much wider than tall (a roof line): placed by its ends and corners.
function isLong(m) {
  if (m.big || m.ch.length < 2) return false;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < m.xyz.length; i += 3) { x0 = Math.min(x0, m.xyz[i]); x1 = Math.max(x1, m.xyz[i]); y0 = Math.min(y0, m.xyz[i + 1]); y1 = Math.max(y1, m.xyz[i + 1]); }
  return x1 - x0 > (y1 - y0) * 2.5;
}

// ---- admin -----------------------------------------------------------------
function adminOut(req) {
  const s = settings(), cfg = getConfig(), l = layout();
  const base = (String(cfg.public_base_url || '').trim() || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const fileOf = (id) => { const q = seqById(id); return q ? fileFor(q) : null; };
  const stateOf = (id) => (job && job.id === id ? 'working' : queue.includes(id) ? 'waiting' : readyMeta(id) ? (changed(songMeta(id), fileOf(id)) ? 'old' : 'ready') : songMeta(id) ? 'old' : errors.has(id) ? 'error' : 'none');
  const whyOld = (id) => (readyMeta(id) ? 'changed' : 'layout');
  const np = getNowPlaying(), picked = (q, name) => (q ? { id: q.id, name, state: stateOf(q.id), error: errors.get(q.id) || '' } : null);
  const turning = !!heads() && !!l && l.models.some(headOf);
  const songs = db.prepare('SELECT id, name, display_name, artist, active, is_psa, duration_seconds, media_name FROM sequences ORDER BY display_order, display_name').all();
  return {
    settings: { ...s, key: undefined }, url: base + '/virtual' + (s.access === 'private' && s.key ? '?key=' + s.key : ''),
    player: !!playerBase(), away: carried(), playerWhy: playerBase() ? '' : whyNoPlayer(cfg), playerTry: playerBase() ? null : { ...require('./player-address').lastTry(), plugin: String(cfg.plugin_version || ''), port: cfg.audio_daemon_port || 8090 }, showPlaying: !!liveNow(), distanceLimit: cfg.audio_gate_enabled === 1, lyricsOn: require('./lyrics').enabled(cfg),
    layout: l ? { nodes: l.nodes, drawn: l.drawn || l.nodes, rev: l.rev, models: l.models.map((m) => ({ name: m.name, count: m.big ? m.count : m.ch.length, big: !!m.big, thin: m.thin ? m.thin.b : 0, long: isLong(m) })) } : null,
    heads: heads() ? { total: Object.keys(heads().heads).length, names: l ? l.models.filter(headOf).map((m) => m.name) : [] } : null,
    layoutError: errors.get('layout') || '', layoutNews, job, waiting: queue.some((x) => !urgent.has(x)) && busyShow(), queued: queue.length,
    after: picked(afterSeq(s), s.after), rest: picked(restSeq(s), s.rest),
    files: listing ? [...listing.files.values()].map((f) => f.name.replace(/\.fseq$/i, '')).sort((x, y) => x.localeCompare(y)) : null, playingFile: (np && np.sequence_name) || '',
    songs: songs.map((q) => {
      const m = songMeta(q.id), f = fileFor(q);
      return { id: q.id, title: q.display_name || q.name, artist: q.artist || '', active: q.active !== 0, psa: q.is_psa === 1, music: !!q.media_name, seconds: q.duration_seconds || (f && f.seconds) || null,
        state: stateOf(q.id), why: stateOf(q.id) === 'old' ? whyOld(q.id) : '', uploaded: !!(m && m.src && m.src.uploaded), file: q.name,
        beams: !m || !(turning || (m.turned && m.turned.length)) ? '' : !beamsIn(m) ? 'old' : m.beams ? 'ok' : 'none',      // the moving heads in it; none = no FPP has their channels
        error: errors.get(q.id) || '', bytes: m ? m.bytes : 0, missing: m && Array.isArray(m.missing) ? m.missing.filter((n) => !s.hidden.includes(n)) : [] };
    }),
  };
}
function adminRouter() {
  const r = express.Router();
  const fail = (res, e) => res.status(400).json({ error: e.message });
  let asked = 0;
  r.get('/', async (req, res) => {
    // The after-show choice lists the player's files; ask for them now and then.
    if (!listing && layout() && playerBase() && Date.now() - asked > 60_000) {
      asked = Date.now();
      await Promise.race([fetchList().catch(() => {}), new Promise((ok) => setTimeout(ok, 3000))]);
    } else if (Date.now() - lastLook > (process.env.NODE_ENV === 'test' ? 2000 : 3 * 60_000)) lookForNews();   // the page is open: check sooner
    res.json(adminOut(req));
  });
  // The sequence after the show, and the one while nothing plays.
  for (const [key, slot] of [['after', 0], ['rest', REST]]) r.post('/' + key, (req, res) => {
    const name = fileName(String((req.body && req.body.name) || '').trim());
    if (job && job.id === slot) return fail(res, new Error('The one you picked before is still being added. Try again in a moment.'));
    if (name && !layout()) return fail(res, new Error('Get the layout first.'));
    if (name !== settings()[key]) {
      queue = queue.filter((x) => x !== slot); urgent.delete(slot); errors.delete(slot); removeSong(slot);
      if (lastLive && lastLive.id === slot) lastLive = null;
      save({ [key]: name }, true);
    }
    // Both: when they were the same one, the other may need its own copy now.
    const s = settings();
    for (const q of [afterSeq(s), restSeq(s)]) if (q && !readyMeta(q.id)) addSongs([q.id], false);
    res.json(adminOut(req));
  });
  r.put('/', (req, res) => { save(req.body || {}); res.json(adminOut(req)); });
  r.post('/key', (req, res) => { save({ key: crypto.randomBytes(12).toString('hex') }, true); res.json(adminOut(req)); });
  r.post('/layout', async (req, res) => { try { await getLayout(); res.json(adminOut(req)); } catch (e) { fail(res, e); } });
  r.post('/songs/:id(\\d+)', (req, res) => {
    if (!layout()) return fail(res, new Error('Get the layout first.'));
    if (layoutNews) return fail(res, new Error('Your layout changed on the show player. Get the layout again first, so the songs match it.'));
    addSongs([Number(req.params.id)], false); res.json(adminOut(req));
  });
  r.post('/songs', (req, res) => {
    if (!layout()) return fail(res, new Error('Get the layout first.'));
    if (layoutNews) return fail(res, new Error('Your layout changed on the show player. Get the layout again first, so the songs match it.'));
    // again: also the ones that are here already, whatever their length.
    // old: only the ones that are out of date (beta.18).
    const again = req.query.again === '1', old = req.query.old === '1';
    const ids = adminOut(req).songs.filter((q) => q.state !== 'working' && (old ? q.state === 'old' : (again && songMeta(q.id)) || (q.active && !q.psa && q.state !== 'ready' && !(q.seconds > MAX_SONG_SECONDS)))).map((q) => q.id);
    const s = settings(); for (const q of [afterSeq(s), restSeq(s)]) if (q && (again || !readyMeta(q.id)) && !ids.includes(q.id)) ids.push(q.id);
    addSongs(ids, true); res.json(adminOut(req));
  });
  r.delete('/queue', (req, res) => { queue = []; urgent.clear(); res.json(adminOut(req)); });
  r.delete('/songs/:id(\\d+)', (req, res) => { const id = Number(req.params.id); queue = queue.filter((x) => x !== id); urgent.delete(id); errors.delete(id); if (!(job && job.id === id)) removeSong(id); res.json(adminOut(req)); });
  // The moving heads' settings out of the owner's xlights_rgbeffects.xml. The
  // admin page reads the file and sends only these.
  r.post('/heads', (req, res) => {
    const h = sanitizeHeads(req.body && req.body.heads), text = JSON.stringify(h);
    if (text === '{}') return fail(res, new Error('There are no moving heads in that file.'));
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(HEADS + '.tmp', JSON.stringify({ rev: crypto.createHash('sha1').update(text).digest('hex').slice(0, 12), heads: h })); fs.renameSync(HEADS + '.tmp', HEADS);
    headsCache = undefined; res.json(adminOut(req));
  });
  r.delete('/heads', (req, res) => { fs.rmSync(HEADS, { force: true }); headsCache = undefined; res.json(adminOut(req)); });
  // Uploads (beta.20): start (or pick up again), pieces, done.
  r.post('/upload', (req, res) => {
    const name = fileName(String((req.body && req.body.name) || '')), size = Number(req.body && req.body.size);
    if (!layout()) return fail(res, new Error('Get the layout first.'));
    if (layoutNews) return fail(res, new Error('Your layout changed on the show player. Get the layout again first, so the songs match it.'));
    if (!/\.fseq$/i.test(name)) return fail(res, new Error(`${name || 'That file'} isn’t a sequence (.fseq) file.`));
    if (!(size > 32 && size <= MAX_UPLOAD)) return fail(res, new Error(`${name} is empty or too big.`));
    const seq = seqForFile(name);
    if (!seq) return fail(res, new Error(`No song called ${name.replace(/\.fseq$/i, '')} in ShowPilot. Sync your playlist first, or check the file name.`));
    const st = fs.statfsSync ? (fs.mkdirSync(UPLOADS, { recursive: true }), fs.statfsSync(UPLOADS)) : null;
    if (st && st.bavail * st.bsize < size * 2 + 500e6) return fail(res, new Error('Not enough free disk space for that file.'));
    fs.mkdirSync(UPLOADS, { recursive: true });
    let u = [...uploads.values()].find((x) => x.seqId === seq.id && x.name === name && x.size === size && !x.ready);
    if (!u) {
      for (const [k, x] of uploads) if (x.seqId === seq.id && !x.ready) { fs.rmSync(x.file, { force: true }); uploads.delete(k); }
      const id = crypto.randomBytes(9).toString('hex');
      u = { id, seqId: seq.id, name, size, at: 0, file: path.join(UPLOADS, id + '.fseq'), ready: false, touched: Date.now() };
      fs.writeFileSync(u.file, Buffer.alloc(0));
      uploads.set(id, u);
    }
    u.at = fs.statSync(u.file).size; u.touched = Date.now();
    res.json({ id: u.id, at: u.at, song: seq.display_name || seq.name, songId: seq.id });
  });
  r.put('/upload/:id([a-f0-9]{18})', express.raw({ type: () => true, limit: '16mb' }), (req, res) => {
    const u = uploads.get(req.params.id), at = Number(req.query.at);
    if (!u || u.ready) return res.status(404).json({ error: 'That upload isn’t going on any more. Start it again.' });
    const b = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const have = fs.statSync(u.file).size;
    if (at !== have) return res.status(409).json({ error: 'out of step', at: have });
    if (have + b.length > u.size) return fail(res, new Error('More came than the file’s size.'));
    if (have === 0 && !/^[PF]SEQ$/.test(b.toString('latin1', 0, 4))) { uploads.delete(u.id); fs.rmSync(u.file, { force: true }); return fail(res, new Error(`${u.name} isn’t a sequence file.`)); }
    fs.appendFileSync(u.file, b);
    u.at = have + b.length; u.touched = Date.now();
    res.json({ at: u.at });
  });
  r.post('/upload/:id([a-f0-9]{18})/done', (req, res) => {
    const u = uploads.get(req.params.id);
    if (!u || u.ready) return res.status(404).json({ error: 'That upload isn’t going on any more. Start it again.' });
    if (fs.statSync(u.file).size !== u.size) return fail(res, new Error(`${u.name} didn’t come in whole. Try again.`));
    u.ready = true; uploads.delete(u.id);
    const was = uploaded.get(u.seqId); if (was) fs.rmSync(was, { force: true });
    uploaded.set(u.seqId, u.file);
    addSongs([u.seqId], false);
    res.json(adminOut(req));
  });
  r.post('/photo', express.raw({ type: () => true, limit: '16mb' }), (req, res) => {
    const b = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const type = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 1, 4) === 'PNG' ? 'image/png' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : '';
    if (!type) return fail(res, new Error('Use a JPG, PNG or WebP picture.'));
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(PHOTO, b);
    save({ scene: 'photo', photo: { type, rev: crypto.createHash('sha1').update(b).digest('hex').slice(0, 12) } }, true);
    res.json(adminOut(req));
  });
  r.post('/backdrop', express.raw({ type: () => true, limit: '16mb' }), (req, res) => {
    const b = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const type = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 1, 4) === 'PNG' ? 'image/png' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : '';
    if (!type) return fail(res, new Error('Use a JPG, PNG or WebP picture.'));
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(BACKDROP, b);
    save({ back: 'picture', backdrop: { type, rev: crypto.createHash('sha1').update(b).digest('hex').slice(0, 12) } }, true);
    res.json(adminOut(req));
  });
  r.delete('/backdrop', (req, res) => { fs.rmSync(BACKDROP, { force: true }); save({ back: 'plain', backdrop: { ...DEFAULTS.backdrop } }, true); res.json(adminOut(req)); });
  r.post('/model', express.raw({ type: () => true, limit: MAX_MODEL }), (req, res) => {
    const b = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!checkModel(b)) return fail(res, new Error('That model didn’t arrive in one piece. Try again.'));
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(MODEL + '.tmp', b); fs.renameSync(MODEL + '.tmp', MODEL);
    const space = req.query.space === 'layout' ? 'layout' : 'free';
    const was = settings().model, keep = req.query.keep === '1' && was.rev;   // the same model again, now with its pictures
    save({ scene: 'model', model: { ...DEFAULTS.model, ...(keep ? was : { light: was.light }), rev: crypto.createHash('sha1').update(b).digest('hex').slice(0, 12), name: String(req.query.name || ''), space } }, true);
    res.json(adminOut(req));
  });
  r.delete('/model', (req, res) => { fs.rmSync(MODEL, { force: true }); save({ scene: 'yard', model: { ...DEFAULTS.model } }, true); res.json(adminOut(req)); });
  // A house the owner already has in xLights (a Mesh in its 3D preview): FPP
  // Connect puts it on the show player along with the layout. The admin page
  // reads these and turns them into the one small file.
  r.get('/xlights-house', async (req, res) => {
    const base = playerBase(); if (!base) return fail(res, new Error('ShowPilot doesn’t know the show player’s address yet.'));
    try {
      const up = await fetch(base + '/api/configfile/virtdisplay.json', { redirect: 'error', signal: AbortSignal.timeout(20_000) });
      const j = up.ok ? await up.json().catch(() => null) : null;
      const meshes = (j && Array.isArray(j.view_objects) ? j.view_objects : []).filter((o) => o && o.DisplayAs === 'Mesh' && typeof o.ObjFile === 'string' && plainName(o.ObjFile) && o.Active !== '0').slice(0, 20)
        .map((o) => Object.fromEntries(['ObjFile', 'WorldPosX', 'WorldPosY', 'WorldPosZ', 'ScaleX', 'ScaleY', 'ScaleZ', 'RotateX', 'RotateY', 'RotateZ'].map((k) => [k, String(o[k] ?? '').slice(0, 200)])));
      if (!meshes.length) return fail(res, new Error('There’s no 3D house in your xLights layout on the show player. If you have one, open FPP Connect, tick Models, upload once and try again. Otherwise choose a file.'));
      res.json({ meshes });
    } catch (_) { fail(res, new Error('Could not reach the show player.')); }
  });
  r.get('/xlights-house/file/:name', async (req, res) => {
    const base = playerBase(); if (!base || !plainName(req.params.name)) return res.status(404).json({ error: 'Not found.' });
    try {
      const up = await fetch(`${base}/api/file/virtualdisplay_assets/${encodeURIComponent(req.params.name)}`, { redirect: 'error', signal: AbortSignal.timeout(5 * 60_000) });
      if (!up.ok || Number(up.headers.get('content-length')) > 300e6) return res.status(404).json({ error: req.params.name + ' isn’t on the show player.' });
      res.set('Content-Type', 'application/octet-stream'); res.set('Cache-Control', 'no-store');
      await require('stream/promises').pipeline(require('stream').Readable.fromWeb(up.body), res);
    } catch (_) { if (!res.headersSent) res.status(502).json({ error: 'Could not reach the show player.' }); else res.destroy(); }
  });
  r.delete('/photo', (req, res) => { fs.rmSync(PHOTO, { force: true }); save({ scene: 'yard', photo: { ...DEFAULTS.photo } }, true); res.json(adminOut(req)); });
  return r;
}

// For the support report (lib/support-bundle.js, beta.18): how the Virtual
// Show is set up and how its songs are, without its key.
function supportText() {
  try {
    const s = settings(), l = layout(), m = s.model, lines = [];
    lines.push(`Who can watch: ${s.access}; house: ${s.scene === 'model' ? (m.rev ? `3D model (${m.space === 'layout' ? 'from xLights' : 'uploaded'})` : '3D model, none yet') : s.scene === 'photo' ? 'photo' : s.house === false ? 'none' : 'plain'}`);
    if (s.scene === 'model' && m.rev) lines.push(`House settings: size ${m.size}, wide ${m.sw}, high ${m.sh}, deep ${m.sd}, left/right ${m.x}, up/down ${m.y}, back/forward ${m.z}, turn ${m.turn}, on its back ${m.up}, roof lights ${m.lights}, on the surface ${m.snap}, placed by hand ${Object.keys(m.pins || {}).length}`);
    const t = require('./player-address').lastTry();
    lines.push(`Show player: ${playerBase() ? (carried() ? 'sends its files through the plugin' : 'reached directly') : 'not reachable (' + whyNoPlayer(getConfig()) + ')'}; last check ${t.result}${t.web === false ? ', its web server (port 80) not reachable' : ''}`);
    if (!l) { lines.push('Layout: none yet' + (errors.get('layout') ? ` (${errors.get('layout')})` : '')); return lines.join('\n'); }
    const on = l.models.filter((q) => !q.big && !s.hidden.includes(q.name));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of on) for (let i = 0; i < q.xyz.length; i += 3) { x0 = Math.min(x0, q.xyz[i]); x1 = Math.max(x1, q.xyz[i]); y0 = Math.min(y0, q.xyz[i + 1]); y1 = Math.max(y1, q.xyz[i + 1]); z0 = Math.min(z0, q.xyz[i + 2]); z1 = Math.max(z1, q.xyz[i + 2]); }
    lines.push(`Layout: ${l.models.length} props (${on.length} shown), ${l.nodes} colors sent per picture, ${l.drawn || l.nodes} lights drawn; spread x ${Math.round(x0)}..${Math.round(x1)}, y ${Math.round(y0)}..${Math.round(y1)}, z ${Math.round(z0)}..${Math.round(z1)}; preview ${l.size.join('×')}${layoutNews ? '; the show player has a newer layout' : ''}`);
    const thin = l.models.filter((q) => q.thin), big = l.models.filter((q) => q.big);
    if (thin.length) lines.push('Drawn lighter: ' + thin.map((q) => `${q.name} (${q.ch.length}, ${q.thin.b}×${q.thin.b}${q.thin.grid ? '' : ', not a grid'})`).join('; '));
    if (big.length) lines.push('Too big to draw: ' + big.map((q) => `${q.name} (${q.count})`).join('; '));
    const songs = db.prepare('SELECT id, name, display_name FROM sequences').all(), n = { ready: 0, old: 0, missing: 0, error: 0 }, miss = [];
    for (const q of songs) {
      const meta = songMeta(q.id), f = fileFor(q);
      if (errors.has(q.id)) n.error++;
      if (!meta) continue;
      if (!readyMeta(q.id) || changed(meta, f)) n.old++; else n.ready++;
      const gone = (meta.missing || []).filter((x) => !s.hidden.includes(x));
      if (gone.length) { n.missing++; if (miss.length < 8) miss.push(`${q.display_name || q.name}: ${gone.length} props`); }
    }
    lines.push(`Songs: ${n.ready} ready, ${n.old} out of date, ${n.missing} missing props, ${n.error} errors`);
    if (miss.length) lines.push('Missing props: ' + miss.join('; '));
    return lines.join('\n');
  } catch (e) { return '(not available: ' + e.message + ')'; }
}

// For the menu's dot (routes/admin.js /stats, beta.18): how many things need
// the owner here: a newer layout on the show player, and songs out of date.
function newsCount() {
  try {
    const l = layout(); if (!l) return 0;
    let n = layoutNews ? 1 : 0;
    for (const q of db.prepare('SELECT id, name FROM sequences').all()) { const m = songMeta(q.id); if (m && (!readyMeta(q.id) || changed(m, fileFor(q)))) n++; }
    return n;
  } catch (_) { return 0; }
}

module.exports = { publicRouter, adminRouter, settings, DEFAULTS, supportText, newsCount };
