// ============================================================
// ShowPilot — Live announcements (speak now, over the show)
// ============================================================
// The operator types something (or taps a saved phrase) and the show's
// speakers say it within a few seconds, over whatever is playing: the song
// dips to a set level while the voice talks, then comes back.
//
//   1. speak(text)   → the voice is made with the Announcements voice
//                      settings (lib/tts-engines.js), loudness-matched to the
//                      songs (-18 LUFS + boost), 44.1 kHz stereo 16-bit WAV.
//                      Same text + same voice = same file (cache), so saved
//                      phrases play at once the second time.
//   2. take()        → the show player asks every loop tick
//                      (GET /api/plugin/announcements) while live
//                      announcements are on; it gets the ready ones and
//                      downloads each WAV (GET /api/plugin/announcements/:id/audio).
//   3. the player mixes the voice into the show audio itself, ducking the
//      song, and reports back (POST /api/plugin/announcements/:id/status).
//
// Nothing here touches a volume setting on the show player: the dip is part
// of the mix and the level returns to exactly what it was.
//
// A show player says it can do this with `features: ['announce']` in its
// heartbeat; players that don't never get the switch.
//
// Settings: data/tts/live.json (next to the other voice settings).
// Voices: data/tts/live-cache (kept across restarts and updates). Saved
// phrases stay as long as they're saved with the same voice; anything else
// expires 24 h after last use.
// ============================================================
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const norm = require('./audio-normalizer');
const tts = require('./tts-engines');

function liveDir() { return path.join(tts.ttsDir(), 'live-cache'); }
const FILE_TTL_MS = 24 * 60 * 60 * 1000;
const TAKE_WITHIN_MS = 60 * 1000;      // not picked up by the player in time → expired
const PLAY_WITHIN_MS = 10 * 60 * 1000; // picked up but never reported done → given up on
const KEEP_ITEMS = 30;
const MAX_TEXT = 500;
const MAX_PHRASES = 24;
const SAMPLE_RATE = 44100;
const BASE_LUFS = -18;                 // same as the songs (Audio Normalizer default)

const DEFAULTS = {
  enabled: false,
  duck: 25,           // % of the song's level while the voice talks (100 = no dip)
  fadeDownMs: 500,
  fadeUpMs: 1000,
  boostDb: 2,         // voice level above the songs' loudness
  behavior: 'queue',  // queue | interrupt
  phones: true,       // Listen on Phone listeners hear it too (and their song dips)
  phrases: [],        // [{ label, text }]
};

let items = [];       // newest last
let synthChain = Promise.resolve();
let stopSeq = 0;      // bumped by stop(); the player stops what it's playing when it changes
let player = { features: [], seenAt: 0, version: null };
let io = null;        // socket.io server (server.js): phones are told about announcements

function setIo(x) { io = x; }
function emit(ev, data) { trackPhone(ev, data); try { if (io) io.emit(ev, data); } catch (_) {} }

// The same events for players that poll instead of holding a socket (the
// phone apps): the newest announcement, kept briefly, goes out with
// GET /api/now-playing-audio as `liveAnnounce`.
//   state 'ready'   — made; fetch `audio` now (nothing to play yet)
//   state 'play'    — play it: at `voiceAtMs` into `song`, or at server time `atServerMs`
//   state 'stopped' — stop it if it's playing
let phoneNow = null;
function trackPhone(ev, data) {
  const t = Date.now();
  if (ev === 'liveAnnounceReady' && data && data.id) {
    if (phoneNow && phoneNow.id === data.id && phoneNow.state !== 'ready') return;
    phoneNow = Object.assign({}, data, { state: 'ready', t });
  } else if (ev === 'liveAnnounce' && data && data.id) {
    phoneNow = Object.assign({}, data, { state: 'play', t });
  } else if (ev === 'liveAnnounceStop' && phoneNow && (!data || !data.id || data.id === phoneNow.id)) {
    phoneNow = Object.assign({}, phoneNow, { state: 'stopped', t });
  }
}
function phoneState() {
  const p = phoneNow;
  if (!p) return null;
  const age = Date.now() - p.t;
  const keep = p.state === 'ready' ? 60000
    : p.state === 'play' ? (Number(p.durationMs) || 0) + (Number(p.fadeUpMs) || 0) + 20000
    : 15000;
  if (age > keep) { phoneNow = null; return null; }
  const out = Object.assign({}, p);
  delete out.t;
  return out;
}
function phoneAudio(it) { return '/api/announce/' + it.id + '.mp3'; }

const newId = () => crypto.randomBytes(8).toString('hex');

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------
function settingsFile() { return path.join(tts.ttsDir(), 'live.json'); }

function clampInt(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function getSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch (_) {}
  return sanitize(Object.assign({}, DEFAULTS, s));
}

function sanitize(s) {
  return {
    enabled: s.enabled === true,
    duck: clampInt(s.duck, 0, 100, DEFAULTS.duck),
    fadeDownMs: clampInt(s.fadeDownMs, 0, 3000, DEFAULTS.fadeDownMs),
    fadeUpMs: clampInt(s.fadeUpMs, 0, 5000, DEFAULTS.fadeUpMs),
    boostDb: clampInt(s.boostDb, -6, 10, DEFAULTS.boostDb),
    behavior: s.behavior === 'interrupt' ? 'interrupt' : 'queue',
    phones: s.phones !== false,
    phrases: (Array.isArray(s.phrases) ? s.phrases : [])
      .map((p) => ({ label: cleanText(p && p.label, 40), text: cleanText(p && p.text, MAX_TEXT) }))
      .filter((p) => p.text)
      .map((p) => ({ label: p.label || p.text.slice(0, 40), text: p.text }))
      .slice(0, MAX_PHRASES),
  };
}

function saveSettings(input) {
  const cur = getSettings();
  const next = sanitize(Object.assign({}, cur, input || {}));
  const file = settingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, file);
  return next;
}

// ------------------------------------------------------------
// Show player
// ------------------------------------------------------------
// From the heartbeat body. features: ['announce', ...].
function noteHeartbeat(body) {
  const f = body && Array.isArray(body.features) ? body.features.filter((x) => typeof x === 'string').slice(0, 20) : [];
  player = { features: f, seenAt: Date.now(), version: body && typeof body.pluginVersion === 'string' ? body.pluginVersion.slice(0, 40) : null };
}
function playerSupports() {
  return player.features.includes('announce') && Date.now() - player.seenAt < 5 * 60 * 1000;
}
// Heartbeat answer: should the player ask for announcements?
function pluginWanted() {
  return getSettings().enabled && playerSupports();
}

// ------------------------------------------------------------
// Tokens: {song} {next} {show}
// ------------------------------------------------------------
function fillTokens(text, ctx) {
  const c = ctx || {};
  return String(text).replace(/\{(song|next|show)\}/gi, (m, k) => {
    const v = c[k.toLowerCase()];
    return v ? String(v) : '';
  }).replace(/\s+/g, ' ').trim();
}

// ------------------------------------------------------------
// Items
// ------------------------------------------------------------
function publicItem(it) {
  return {
    id: it.id, text: it.text, status: it.status, error: it.error || null,
    durationMs: it.durationMs || null, cached: !!it.cached,
    createdAt: it.createdAt, updatedAt: it.updatedAt,
  };
}
function setStatus(it, status, error) {
  it.status = status;
  it.error = error || null;
  it.updatedAt = Date.now();
}
function list() {
  expire();
  return items.slice().reverse().map(publicItem);
}
function active() {
  return items.filter((it) => ['preparing', 'ready', 'sent', 'playing'].includes(it.status));
}

function expire() {
  const now = Date.now();
  for (const it of items) {
    if (it.status === 'ready' && now - it.readyAt > TAKE_WITHIN_MS) setStatus(it, 'expired', 'The show player didn’t pick it up within a minute');
    if ((it.status === 'sent' || it.status === 'playing') && now - it.updatedAt > PLAY_WITHIN_MS) setStatus(it, 'failed', 'The show player never said it finished');
  }
  if (items.length > KEEP_ITEMS) items = items.slice(-KEEP_ITEMS);
}

function voiceKey(engine, opts, text, boostDb) {
  return crypto.createHash('sha256').update(JSON.stringify([engine, opts, text, boostDb, BASE_LUFS, SAMPLE_RATE])).digest('hex').slice(0, 32);
}

function voiceSettings() {
  const s = tts.getSettings();
  let engine = ['kokoro', 'openai', 'elevenlabs'].includes(s.engine) ? s.engine : 'kokoro';
  // The free voices aren't offered on hosted installs, and may simply not be
  // installed: then use a voice that has a key rather than failing.
  if (engine === 'kokoro' && (hosted() || !kokoroReady())) {
    const keys = tts.keyStatus();
    if (keys.elevenlabs) engine = 'elevenlabs';
    else if (keys.openai) engine = 'openai';
    else if (hosted()) return { engine, opts: s[engine] || {}, missing: true };
  }
  return { engine, opts: s[engine] || {} };
}
function hosted() { try { return !!require('./config-loader').hosted; } catch (_) { return false; } }
function kokoroReady() { try { return !!tts.kokoroStatus().ready; } catch (_) { return false; } }

// Make (or reuse) the loudness-matched WAV for this text.
async function render(text, boostDb, step) {
  const dir = liveDir();
  fs.mkdirSync(dir, { recursive: true });
  const { engine, opts, missing } = voiceSettings();
  if (missing) throw new Error('Add an ElevenLabs or OpenAI key in Tools → Announcements first');
  const key = voiceKey(engine, opts, text, boostDb);
  const out = path.join(dir, key + '.wav');
  if (fs.existsSync(out)) {
    const now = new Date();
    try { fs.utimesSync(out, now, now); } catch (_) {}
    try { await phoneCopy(out); } catch (_) {}
    return { file: out, cached: true };
  }
  const tools = await norm.checkTools();
  if (!tools.ok) throw new Error('ffmpeg is needed on the server for announcements');
  step && step('speaking');
  const raw = path.join(dir, key + '.raw.wav');
  try {
    await tts.synthesize(engine, text, opts, raw);
    const m = await norm.measure(raw);
    if (!Number.isFinite(m.i)) throw new Error('The voice came back silent');
    const gain = Math.round((BASE_LUFS + boostDb - m.i) * 10) / 10;
    const chain = ['aresample=' + SAMPLE_RATE, 'aformat=channel_layouts=stereo', 'volume=' + gain.toFixed(1) + 'dB'];
    if (tools.alimiter) {
      chain.push('aresample=' + SAMPLE_RATE * 4, 'alimiter=limit=' + Math.pow(10, -2 / 20).toFixed(5) + ':attack=5:release=50:level=false' +
        (tools.limiterLatency ? ':latency=true' : ''), 'aresample=' + SAMPLE_RATE);
    }
    const tmp = out + '.part.wav';
    const r = await norm.run(norm.FFMPEG, ['-hide_banner', '-nostats', '-threads', '1', '-y', '-i', raw,
      '-af', chain.join(','), '-ar', String(SAMPLE_RATE), '-ac', '2', '-c:a', 'pcm_s16le', tmp], { timeoutMs: 120000 });
    if (r.code !== 0) throw new Error('Building the voice failed (' + norm.lastLine(r.stderr) + ')');
    fs.renameSync(tmp, out);
    await phoneCopy(out);
    return { file: out, cached: false };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

// A small MP3 of the same voice for phones (Listen on Phone). Best effort:
// without it phones just don't hear announcements.
async function phoneCopy(wav) {
  const mp3 = wav.replace(/\.wav$/, '.mp3');
  if (fs.existsSync(mp3)) return mp3;
  const tmp = mp3 + '.part.mp3';
  const r = await norm.run(norm.FFMPEG, ['-hide_banner', '-nostats', '-threads', '1', '-y', '-i', wav,
    '-c:a', 'libmp3lame', '-b:a', '128k', '-write_xing', '0', tmp], { timeoutMs: 60000 });
  if (r.code !== 0) { fs.rmSync(tmp, { force: true }); return null; }
  fs.renameSync(tmp, mp3);
  return mp3;
}

// WAV length from its header (our own 16-bit stereo files).
function wavDurationMs(file) {
  const st = fs.statSync(file);
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    let off = 12;
    let rate = SAMPLE_RATE, align = 4;
    while (off + 8 <= n) {
      const id = head.toString('ascii', off, off + 4);
      const size = head.readUInt32LE(off + 4);
      if (id === 'fmt ') { rate = head.readUInt32LE(off + 12); align = head.readUInt16LE(off + 20) || 4; }
      if (id === 'data') return Math.round(Math.min(size, st.size - off - 8) / align / rate * 1000);
      off += 8 + size + (size & 1);
    }
    return Math.round((st.size - 44) / 4 / SAMPLE_RATE * 1000);
  } finally { fs.closeSync(fd); }
}

// speak(text, { interrupt, ctx }) → item (public). Throws for bad input.
function speak(rawText, o) {
  const opt = o || {};
  const s = getSettings();
  if (!s.enabled) throw new Error('Live announcements are off. Turn them on first.');
  if (!playerSupports()) throw new Error('Your show player doesn’t support live announcements (or hasn’t checked in for a few minutes).');
  const text = cleanText(fillTokens(cleanText(rawText, MAX_TEXT * 2), opt.ctx), MAX_TEXT);
  if (!text) throw new Error('Type what the voice should say');
  expire();
  const interrupt = opt.interrupt === true || s.behavior === 'interrupt';
  const it = { id: newId(), text, status: 'preparing', interrupt, createdAt: Date.now(), updatedAt: Date.now(), file: null, durationMs: 0, cached: false };
  items.push(it);
  if (interrupt) {
    // Newest wins: anything not yet playing is dropped, and the player is
    // told to stop the one it's playing when this one is ready.
    for (const x of items) if (x !== it && ['preparing', 'ready'].includes(x.status)) setStatus(x, 'skipped', 'A newer announcement replaced it');
  }
  const opts = { boostDb: s.boostDb };
  synthChain = synthChain.then(async () => {
    if (it.status !== 'preparing') return;
    try {
      const r = await render(text, opts.boostDb);
      if (it.status !== 'preparing') return;
      it.file = r.file;
      it.cached = r.cached;
      it.durationMs = wavDurationMs(r.file);
      it.readyAt = Date.now();
      if (it.interrupt) stopSeq++;
      setStatus(it, 'ready');
      // Phones that are listening fetch the voice now, so it's ready when
      // the speakers start it.
      if (getSettings().phones) emit('liveAnnounceReady', { id: it.id, audio: phoneAudio(it), durationMs: it.durationMs });
    } catch (e) {
      setStatus(it, 'failed', String(e && e.message || e));
    }
  });
  return publicItem(it);
}

// Saved phrases are made ahead of time and kept (data/tts/live-cache), so
// tapping one plays within a second, after a restart too. {show} is filled
// in now; phrases with {song} or {next} change every song, so they're made
// when tapped. Runs after a settings save, at start, and whenever a status
// check finds a saved phrase missing (e.g. the voice was changed).
let warming = 0;
function showName() {
  try { return require('./db').getConfig().show_name || ''; } catch (_) { return ''; }
}
function phraseText(t) {
  if (/\{(song|next)\}/i.test(t)) return null;
  return cleanText(fillTokens(cleanText(t, MAX_TEXT * 2), { show: showName() }), MAX_TEXT) || null;
}
function phraseFile(text, boostDb) {
  const { engine, opts } = voiceSettings();
  return path.join(liveDir(), voiceKey(engine, opts, text, boostDb) + '.wav');
}
function phraseStatus() {
  const s = getSettings();
  return s.phrases.map((p) => {
    const text = phraseText(p.text);
    return { label: p.label, ready: text ? fs.existsSync(phraseFile(text, s.boostDb)) : null };
  });
}
function warm() {
  const s = getSettings();
  let n = 0;
  for (const p of s.phrases) {
    const text = phraseText(p.text);
    if (!text || fs.existsSync(phraseFile(text, s.boostDb))) continue;
    n++;
    warming++;
    synthChain = synthChain.then(() => render(text, s.boostDb)).catch(() => {}).finally(() => { warming--; });
  }
  return n;
}

// Stop what the player is playing and drop everything waiting.
function stop() {
  for (const it of items) if (['preparing', 'ready'].includes(it.status)) setStatus(it, 'skipped', 'Stopped');
  stopSeq++;
  emit('liveAnnounceStop', { id: null });
  return { stopSeq };
}

// The player takes the ready announcements (oldest first).
function take() {
  expire();
  const s = getSettings();
  const out = [];
  for (const it of items) {
    if (it.status !== 'ready') continue;
    if (!it.file || !fs.existsSync(it.file)) { setStatus(it, 'failed', 'The voice file is gone'); continue; }
    setStatus(it, 'sent');
    out.push({
      id: it.id, durationMs: it.durationMs, interrupt: !!it.interrupt,
      duck: s.duck, fadeDownMs: s.fadeDownMs, fadeUpMs: s.fadeUpMs,
      audio: '/api/plugin/announcements/' + it.id + '/audio',
    });
  }
  return { announcements: out, stopSeq, announce: pluginWanted() };
}

// The show player says when the voice is heard, one of:
//   voiceAtMs  — position in the playing song (ms) where the voice starts;
//                phones playing that song start it at the same point in
//                their own copy, so it lines up with their song whatever
//                their own delay is.
//   voiceInMs  — ms from now (nothing playing / background music); phones
//                use the server clock.
function announcePhones(it, body) {
  const s = getSettings();
  if (!s.phones) return;
  const ev = {
    id: it.id, audio: phoneAudio(it), durationMs: it.durationMs,
    duck: s.duck, fadeDownMs: s.fadeDownMs, fadeUpMs: s.fadeUpMs,
  };
  const at = Number(body.voiceAtMs);
  const inMs = Number(body.voiceInMs);
  if (Number.isFinite(at) && at >= 0) {
    let song = null;
    try { const np = require('./db').getNowPlaying(); song = np && np.sequence_name || null; } catch (_) {}
    if (!song) return;
    ev.song = song;
    ev.voiceAtMs = Math.round(at);
  } else if (Number.isFinite(inMs) && inMs >= 0 && inMs < 10000) {
    ev.atServerMs = Date.now() + Math.round(inMs);
  } else return;
  emit('liveAnnounce', ev);
}

// Phones' copy (MP3), while the announcement is current.
function phoneFile(id) {
  const it = items.find((x) => x.id === String(id || ''));
  if (!it || !it.file || !['ready', 'sent', 'playing', 'done'].includes(it.status)) return null;
  if (Date.now() - it.updatedAt > 10 * 60 * 1000) return null;
  const mp3 = it.file.replace(/\.wav$/, '.mp3');
  return fs.existsSync(mp3) ? mp3 : null;
}

function audioFile(id) {
  const it = items.find((x) => x.id === String(id || ''));
  if (!it || !it.file || !['sent', 'playing', 'ready'].includes(it.status)) return null;
  return fs.existsSync(it.file) ? it.file : null;
}

// The admin's own preview of an item (any state that still has its file).
function previewFile(id) {
  const it = items.find((x) => x.id === String(id || ''));
  return it && it.file && fs.existsSync(it.file) ? it.file : null;
}

// From the player: playing | done | failed (+ error).
function report(id, body) {
  const it = items.find((x) => x.id === String(id || ''));
  if (!it) return false;
  const st = body && body.status;
  if (!['playing', 'done', 'failed', 'skipped'].includes(st)) return false;
  if (['done', 'failed', 'skipped', 'expired'].includes(it.status)) return true;
  setStatus(it, st, st === 'failed' || st === 'skipped' ? cleanText(body.error, 200) || null : null);
  if (st === 'playing') announcePhones(it, body);
  if (st === 'skipped' || st === 'failed') emit('liveAnnounceStop', { id: it.id });
  return true;
}

function start() {
  const dir = liveDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  // Leftovers of a voice being made when the server stopped.
  try { for (const n of fs.readdirSync(dir)) if (/\.(raw|part)\./.test(n)) fs.rmSync(path.join(dir, n), { force: true }); } catch (_) {}
  // The old temp folder (before the cache moved to data/tts).
  try { fs.rmSync(path.join(os.tmpdir(), 'showpilot-live'), { recursive: true, force: true }); } catch (_) {}
  setInterval(sweep, 30 * 60 * 1000).unref();
  // Saved phrases missing (first start, or the voice changed while off).
  setTimeout(() => { try { if (getSettings().enabled) warm(); } catch (_) {} }, 15000).unref();
}
function sweep() {
  const now = Date.now();
  const dir = liveDir();
  const keep = new Set(active().map((it) => it.file).filter(Boolean));
  const s = getSettings();
  for (const p of s.phrases) {
    const text = phraseText(p.text);
    if (text) keep.add(phraseFile(text, s.boostDb));
  }
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return; }
  for (const n of names) {
    const f = path.join(dir, n);
    if (keep.has(f) || keep.has(f.replace(/\.mp3$/, '.wav'))) continue;
    try { if (now - fs.statSync(f).mtimeMs > FILE_TTL_MS) fs.rmSync(f, { force: true }); } catch (_) {}
  }
}

function status() {
  const s = getSettings();
  const phrases = phraseStatus();
  // A saved phrase is missing (voice or level changed): make it now.
  if (s.enabled && !warming && phrases.some((p) => p.ready === false)) warm();
  return {
    phrases: phrases.map((p) => Object.assign(p, { making: p.ready === false && warming > 0 })),
    settings: s,
    player: { supports: playerSupports(), seen: player.seenAt ? new Date(player.seenAt).toISOString() : null },
    voice: voiceSettings(),
    items: list(),
  };
}

module.exports = {
  phoneState,
  getSettings, saveSettings, noteHeartbeat, playerSupports, pluginWanted,
  speak, stop, take, warm, setIo, phoneFile, sweep, audioFile, previewFile, report, list, status, start, fillTokens,
  _internal: { items: () => items, reset: () => { items = []; stopSeq = 0; player = { features: [], seenAt: 0, version: null }; }, wavDurationMs, liveDir, phraseStatus },
};
