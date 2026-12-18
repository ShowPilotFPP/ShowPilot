// ============================================================
// Home Assistant and other home automation (v0.33.288-beta.22+)
// ============================================================
// A small API for a home automation system on the owner's side, used by the
// "ShowPilot" Home Assistant integration (github.com/ShowPilotFPP/showpilot-ha):
//
//   GET  /api/integration/state                 the show's status right now
//   GET  /api/integration/state?rev=X&wait=25   the same, but if nothing has
//        changed since rev X it waits (up to `wait` seconds) until something does
//   POST /api/integration/viewer-page {id} | {name}   makes that page live
//
// Auth: Authorization: Bearer <key>. Keys are made in Settings → Home
// Assistant, one per system, and can be deleted there. A key reaches only the
// addresses above: never the admin, and never the show player's API (that's
// the show token). Only a SHA-256 hash of each key is stored.
//
// Nothing about viewers goes out: only counts and song names.
// ============================================================
'use strict';
const crypto = require('crypto');
const express = require('express');
const config = require('./config-loader');
const { db, getConfig, updateConfig, getNowPlaying, getNextUpInfo, getActiveViewerCount } = require('./db');

const MAX_KEYS = 10;
const MAX_WAIT_S = 25;        // well under the 100 s a Cloudflare tunnel allows
const CHECK_MS = 1000;        // how often waiting callers look for a change
const MAX_WAITING = 20;       // callers waiting at once; more are answered right away
const RECENT_REQUESTS = 10;

db.exec(`
  CREATE TABLE IF NOT EXISTS integration_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  );
`);

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const cleanName = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 60);

// ---- Keys ----
function listKeys() {
  return db.prepare('SELECT id, name, created_at, last_used_at FROM integration_keys ORDER BY id').all()
    .map((k) => ({ id: k.id, name: k.name, createdAt: k.created_at, lastUsedAt: k.last_used_at }));
}
// → { ok, id, name, key } (the only time the key itself is available) or { error }.
function createKey(name) {
  if (db.prepare('SELECT COUNT(*) AS n FROM integration_keys').get().n >= MAX_KEYS) {
    return { error: `There are already ${MAX_KEYS} keys. Delete one you don't use first.` };
  }
  const key = 'sph_' + crypto.randomBytes(32).toString('base64url');
  const clean = cleanName(name) || 'Home Assistant';
  const r = db.prepare('INSERT INTO integration_keys (name, key_hash, created_at) VALUES (?, ?, ?)').run(clean, sha256(key), new Date().toISOString());
  return { ok: true, id: Number(r.lastInsertRowid), name: clean, key };
}
function deleteKey(id) {
  return db.prepare('DELETE FROM integration_keys WHERE id = ?').run(Number(id) || 0).changes > 0;
}
// The key's row, or null. Notes when it was last used (at most every 20 s).
function checkKey(key) {
  if (!key || key.length > 200) return null;
  const row = db.prepare('SELECT id, name, last_used_at FROM integration_keys WHERE key_hash = ?').get(sha256(key));
  if (!row) return null;
  if (!(Date.now() - Date.parse(row.last_used_at || '') < 20_000)) {
    db.prepare('UPDATE integration_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
  }
  return row;
}

// ---- Status ----
// Stays the same for this install (also after a restore onto a new machine),
// so Home Assistant recognises it if its address changes. Says nothing about
// the secret it's made from.
const instanceId = crypto.createHmac('sha256', String(config.jwtSecret)).update('showpilot-integration').digest('hex').slice(0, 16);

function utcIso(v) {
  if (!v) return null;
  const s = String(v);
  const ms = Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
function song(name) {
  if (!name) return null;
  const s = db.prepare('SELECT display_name, artist, duration_seconds, is_psa FROM sequences WHERE name = ? COLLATE NOCASE LIMIT 1').get(name) || {};
  return { name, title: s.display_name || name, artist: s.artist || null, durationSeconds: s.duration_seconds > 0 ? s.duration_seconds : null, psa: s.is_psa === 1 };
}
function playerConnected(cfg) { return require('./show-buttons').pluginConnected(cfg); }

function state() {
  const cfg = getConfig();
  const np = getNowPlaying() || {};
  const connected = playerConnected(cfg);
  // now_playing keeps the last song if the show player vanishes mid-song, so
  // "playing" also needs recent reports.
  const playing = connected && require('./show-buttons').songPlaying(np);
  const up = playing ? getNextUpInfo(cfg, np.sequence_name) : { name: null, source: null };
  const requests = db.prepare('SELECT id, sequence_name, requested_at FROM jukebox_queue ORDER BY id DESC LIMIT ?').all(RECENT_REQUESTS);
  return {
    id: instanceId,
    version: require('../package.json').version,
    showName: cfg.show_name || '',
    mode: cfg.viewer_control_mode || 'OFF',
    playing,
    nowPlaying: playing ? { ...song(np.sequence_name), startedAt: utcIso(np.started_at) } : null,
    upNext: up.name ? { ...song(up.name), source: up.source } : null,
    viewers: getActiveViewerCount(),
    listeners: require('./listeners').current(),
    queueLength: db.prepare('SELECT COUNT(*) AS n FROM jukebox_queue WHERE played = 0 AND handed_off_at IS NULL').get().n,
    // Votes left in an unfinished round stay in the table when the mode changes;
    // they only mean something while Voting is on (v0.33.288-beta.24).
    votes: cfg.viewer_control_mode === 'VOTING' ? db.prepare('SELECT COUNT(*) AS n FROM votes WHERE round_id = ?').get(cfg.current_voting_round).n : 0,
    recentRequests: requests.reverse().map((r) => ({ id: r.id, name: r.sequence_name, title: song(r.sequence_name).title, at: utcIso(r.requested_at) })),
    showPlayer: { connected, version: cfg.plugin_version || null },
    viewerPages: db.prepare('SELECT id, name, is_active FROM viewer_page_templates ORDER BY name COLLATE NOCASE, id').all()
      .map((t) => ({ id: t.id, name: t.name, active: t.is_active === 1 })),
  };
}
function stateWithRev() {
  const s = state();
  return { rev: sha256(JSON.stringify(s)).slice(0, 16), ...s };
}

// ---- Waiting for a change ----
let waiting = new Set();
let timer = null;
function check() {
  if (!waiting.size) { clearInterval(timer); timer = null; return; }
  let s;
  try { s = stateWithRev(); } catch (e) { console.warn('[integration] status check failed:', e.message); return; }
  const now = Date.now();
  for (const w of [...waiting]) if (w.rev !== s.rev || now >= w.until) w.done(s);
}
function waitForChange(rev, seconds, done) {
  const w = { rev, until: Date.now() + seconds * 1000 };
  w.done = (s) => { if (waiting.delete(w)) done(s); };
  waiting.add(w);
  if (!timer) { timer = setInterval(check, CHECK_MS); timer.unref(); }
  return () => waiting.delete(w);   // the caller went away
}

// ---- Switching the viewer page ----
// Same effect as Set Active in the admin. → { ok, id, name, changed } or { error, code }.
function setViewerPage(io, { id, name }, by) {
  const rows = db.prepare('SELECT id, name, is_active FROM viewer_page_templates ORDER BY id').all();
  const clean = String(name == null ? '' : name).trim();
  const hit = id !== undefined && id !== null
    ? rows.find((r) => r.id === Number(id))
    : clean && (rows.find((r) => r.name === clean) || rows.find((r) => r.name.toLowerCase() === clean.toLowerCase()));
  if (!hit) return { error: 'That viewer page doesn’t exist.', code: 404 };
  if (!hit.is_active) {
    db.transaction(() => {
      db.prepare('UPDATE viewer_page_templates SET is_active = 0').run();
      db.prepare('UPDATE viewer_page_templates SET is_active = 1 WHERE id = ?').run(hit.id);
    })();
    // The page that just went live no longer needs an admin preview.
    if ((Number(getConfig().admin_preview_template_id) || 0) === hit.id) updateConfig({ admin_preview_template_id: 0 });
    if (io) io.emit('viewerTemplateChanged', { templateId: hit.id });
    console.log(`[viewer-page] switched to "${hit.name}" by ${by}`);
  }
  return { ok: true, id: hit.id, name: hit.name, changed: !hit.is_active };
}

// ---- Routes: /api/integration ----
function router() {
  const r = express.Router();
  const keyOf = (req) => ((req.header('authorization') || '').match(/^Bearer\s+(\S+)$/i) || [])[1];
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    req.integrationKey = checkKey(keyOf(req));
    if (!req.integrationKey) return res.status(401).json({ error: 'Unknown key. Make one in ShowPilot under Settings → Home Assistant.' });
    next();
  });
  r.get('/state', (req, res) => {
    const now = stateWithRev();
    const rev = String(req.query.rev || '');
    const wait = Math.min(MAX_WAIT_S, Math.max(0, Number(req.query.wait) || 0));
    if (!wait || rev !== now.rev || waiting.size >= MAX_WAITING) return res.json(now);
    req.longPoll = true;   // not a slow request (server.js request log)
    const stop = waitForChange(rev, wait, (s) => {
      // The key may have been deleted while this call was waiting.
      if (!checkKey(keyOf(req))) return res.status(401).json({ error: 'This key was deleted.' });
      res.json(s);
    });
    res.on('close', stop);
  });
  r.post('/viewer-page', (req, res) => {
    const b = req.body || {};
    const out = setViewerPage(req.app.get('io'), { id: b.id, name: b.name }, `Home Assistant (key "${req.integrationKey.name}")`);
    if (out.error) return res.status(out.code).json({ error: out.error });
    res.json(out);
  });
  return r;
}

// ---- Routes: /api/admin/integrations (Settings → Home Assistant) ----
function adminRouter() {
  const r = express.Router();
  r.get('/', (req, res) => res.json({ keys: listKeys(), now: new Date().toISOString() }));
  r.post('/keys', (req, res) => {
    const out = createKey((req.body || {}).name);
    if (out.error) return res.status(400).json(out);
    console.log(`[integration] ${req.user.username} made the key "${out.name}"`);
    res.set('Cache-Control', 'no-store').json(out);
  });
  r.delete('/keys/:id', (req, res) => {
    if (!deleteKey(req.params.id)) return res.status(404).json({ error: 'That key is already gone.' });
    console.log(`[integration] ${req.user.username} deleted a key`);
    res.json({ ok: true });
  });
  return r;
}

module.exports = { router, adminRouter, state, createKey, listKeys, deleteKey, setViewerPage, playerConnected };
