'use strict';
// ============================================================
// Custom Triggers (ShowPilot v0.33.288-beta.9+, GitHub #117)
// ============================================================
// Short web addresses that run something on the show: https://<show>/Santa
// starts the "Ho Ho Ho" effect, /RockAndRoll triggers an FPP command preset
// that inserts a rock playlist. Made for QR codes on signs and props.
//
// Flow: a phone opens /<code> → redirected to the viewer page as
// /?trigger=<code> (beta.11+; beta.9-10 had a separate landing page) → the
// player script (public/rf-compat.js, runTriggerFromUrl) POSTs /api/trigger
// {code} from the browser (link previews and crawlers fetch the address but
// don't run scripts, so they never fire it) and shows a toast → checks
// here (enabled, not expired, when it may run, the trigger's own cooldown,
// a per-visitor gap, a show-wide cap) → the command goes into the show
// buttons queue (lib/show-buttons.js enqueueCommand) → the FPP plugin,
// which polls GET /api/plugin/show-buttons while buttons OR triggers are on,
// runs it with FPP's POST /api/command.
//
// What a trigger runs (ACTIONS):
//   FPP (through the plugin's allow-list, same as show buttons): an effect
//   (.eseq), a command preset or a script. A command preset covers anything
//   else FPP can do. Whether it cuts into the playing song is up to that FPP
//   command: an effect plays over the show, Insert Playlist Immediate takes
//   over the player.
//   Songs (lib/play-song.js, the PSAs page's Play now / Play next path): a
//   chosen song, or a random one from a ShowPilot category, next or now.
//   ShowPilot holds votes and requests until it plays, so it can't knock a
//   visitor's request out of FPP's single "after the current song" slot the
//   way an Insert Playlist preset could. Needs plugin 0.14.37+.
//
// Off by default (config.custom_triggers_enabled = 0).
// ============================================================

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db } = require('./db');
const showButtons = require('./show-buttons');

db.exec(`
CREATE TABLE IF NOT EXISTS custom_triggers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,                        -- the web address part, as typed (letters, digits, - and _)
  code_key TEXT NOT NULL UNIQUE,             -- lower-case code; addresses match ignoring capitals
  name TEXT NOT NULL,                        -- shown on the landing page and in the admin (max 60)
  icon TEXT DEFAULT '',                      -- optional emoji (max 8)
  message TEXT DEFAULT '',                   -- optional text shown after it fires (max 140)
  action TEXT NOT NULL DEFAULT 'effect',     -- 'effect' | 'preset' | 'script' (show-buttons ACTIONS)
  target TEXT NOT NULL,                      -- effect / preset / script name in FPP
  cooldown_seconds INTEGER DEFAULT NULL,     -- NULL = the global default
  run_when TEXT DEFAULT 'default',           -- 'default' | 'show' | 'always'
  expires_at INTEGER DEFAULT NULL,           -- ms since epoch; NULL = never
  enabled INTEGER DEFAULT 1,
  last_fired_at INTEGER DEFAULT 0,           -- ms since epoch
  fire_count INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`);
// Scavenger hunt (beta.12+): a trigger can count toward the hunt. Finds are
// kept per phone (viewer cookie hash), so the phone's own camera app works.
try { db.exec('ALTER TABLE custom_triggers ADD COLUMN hunt INTEGER DEFAULT 0'); } catch (_) { /* already there */ }
db.exec(`
CREATE TABLE IF NOT EXISTS hunt_finds (
  viewer TEXT NOT NULL,                      -- viewerHash() of the phone's viewer cookie
  trigger_id INTEGER NOT NULL,
  found_at INTEGER NOT NULL,                 -- ms since epoch
  PRIMARY KEY (viewer, trigger_id)
)`);

const SONG_ACTIONS = {
  song_next:   { label: 'Play a song next', kind: 'song', when: 'next' },
  song_now:    { label: 'Play a song now (cuts in)', kind: 'song', when: 'now' },
  random_next: { label: 'Play a random song from a category next', kind: 'category', when: 'next' },
  random_now:  { label: 'Play a random song from a category now (cuts in)', kind: 'category', when: 'now' },
};
// 'none' (beta.12+): runs nothing on the show; for scavenger hunt codes.
const NONE_ACTION = { value: 'none', label: 'Nothing on the show (scavenger hunt only)', kind: 'none' };
function actionList() {
  return Object.entries(showButtons.ACTIONS).map(([value, a]) => ({ value, label: a.label, kind: 'fpp' }))
    .concat(Object.entries(SONG_ACTIONS).map(([value, a]) => ({ value, label: a.label, kind: a.kind })))
    .concat([NONE_ACTION]);
}
function isAction(a) {
  return a === 'none' || Object.prototype.hasOwnProperty.call(showButtons.ACTIONS, a) || Object.prototype.hasOwnProperty.call(SONG_ACTIONS, a);
}
function targetWord(a) {
  if (SONG_ACTIONS[a]) return SONG_ACTIONS[a].kind === 'song' ? 'song' : 'category';
  return a === 'effect' ? 'effect' : a === 'preset' ? 'command preset' : 'script';
}
// Run it. Returns { ok } or { ok:false, error }.
function run(r) {
  if (r.action === 'none') return { ok: true };
  const sa = SONG_ACTIONS[r.action];
  if (sa) {
    const out = require('./play-song').play(sa.kind === 'song' ? { song: r.target, when: sa.when } : { category: r.target, when: sa.when });
    return out.ok ? { ok: true, song: out.title } : { ok: false, error: out.error };
  }
  const a = showButtons.ACTIONS[r.action];
  if (!a) return { ok: false, error: 'Unknown action.' };
  showButtons.enqueueCommand(a.command, a.args(r.target));
  return { ok: true };
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const WHEN = ['default', 'show', 'always'];
const FLOOD_PER_MINUTE = 30;
// Addresses ShowPilot already uses (and the names of everything in public/),
// so a trigger can never hide a real page.
const RESERVED = new Set([
  'admin', 'api', 'health', 'covers', 'help-images', 'share-image', 'viewer-icon', 'admin-icon',
  'socket.io', 'sw', 'robots', 'sitemap', 'viewer-global', 'viewer-manifest', 'admin-manifest',
  'trigger', 'triggers', 'index', 'login', 'logout', 'setup', 'static', 'assets', 'public',
]);
try {
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public'))) RESERVED.add(f.toLowerCase().replace(/\.[^.]*$/, ''));
} catch (_) { /* best effort */ }

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- Settings ----
function settings(cfg) {
  const c = cfg || {};
  return {
    enabled: c.custom_triggers_enabled === 1,
    cooldownSeconds: clampInt(c.custom_triggers_cooldown_seconds, 0, 86400, 60),
    when: c.custom_triggers_when === 'always' ? 'always' : 'show',
    viewerGapSeconds: clampInt(c.custom_triggers_viewer_gap_seconds, 0, 600, 10),
    hunt: {
      enabled: c.custom_hunt_enabled === 1,
      title: cleanText(c.custom_hunt_title, 60) || 'Scavenger Hunt',
      intro: cleanText(c.custom_hunt_intro, 300),
      reward: cleanText(c.custom_hunt_reward, 300) || 'You found them all!',
    },
  };
}
function sanitizeSettings(u) {
  if ('custom_triggers_enabled' in u) u.custom_triggers_enabled = u.custom_triggers_enabled ? 1 : 0;
  if ('custom_triggers_cooldown_seconds' in u) u.custom_triggers_cooldown_seconds = clampInt(u.custom_triggers_cooldown_seconds, 0, 86400, 60);
  if ('custom_triggers_when' in u) u.custom_triggers_when = u.custom_triggers_when === 'always' ? 'always' : 'show';
  if ('custom_triggers_viewer_gap_seconds' in u) u.custom_triggers_viewer_gap_seconds = clampInt(u.custom_triggers_viewer_gap_seconds, 0, 600, 10);
  if ('custom_hunt_enabled' in u) u.custom_hunt_enabled = u.custom_hunt_enabled ? 1 : 0;
  if ('custom_hunt_title' in u) u.custom_hunt_title = cleanText(u.custom_hunt_title, 60);
  if ('custom_hunt_intro' in u) u.custom_hunt_intro = cleanText(u.custom_hunt_intro, 300);
  if ('custom_hunt_reward' in u) u.custom_hunt_reward = cleanText(u.custom_hunt_reward, 300);
  if ('custom_triggers_redirect_seconds' in u) u.custom_triggers_redirect_seconds = clampInt(u.custom_triggers_redirect_seconds, 0, 60, 4);
  return u;
}

// ---- Triggers (admin) ----
function rowOut(r) {
  return {
    id: r.id, code: r.code, name: r.name, icon: r.icon || '', message: r.message || '',
    action: r.action, target: r.target,
    cooldownSeconds: r.cooldown_seconds == null ? null : r.cooldown_seconds,
    when: WHEN.includes(r.run_when) ? r.run_when : 'default',
    expiresAt: r.expires_at || null, enabled: r.enabled === 1,
    lastFiredAt: r.last_fired_at || 0, fireCount: r.fire_count || 0, hunt: r.hunt === 1,
  };
}
function list() {
  return db.prepare('SELECT * FROM custom_triggers ORDER BY code_key').all().map(rowOut);
}
function get(id) {
  const r = db.prepare('SELECT * FROM custom_triggers WHERE id = ?').get(Number(id));
  return r ? rowOut(r) : null;
}
function byCode(code) {
  if (!CODE_RE.test(String(code || ''))) return null;
  return db.prepare('SELECT * FROM custom_triggers WHERE code_key = ?').get(String(code).toLowerCase()) || null;
}
function checkCode(code) {
  if (!code) return 'Enter the web address part, e.g. Santa.';
  if (!CODE_RE.test(code)) return 'Use only letters, numbers, - and _ (up to 40, starting with a letter or number).';
  if (RESERVED.has(code.toLowerCase())) return '“' + code + '” is already used by ShowPilot. Pick another.';
  return null;
}
// Create (no id) or update. Returns { ok, trigger } or { error }.
function save(t) {
  t = t || {};
  const code = String(t.code == null ? '' : t.code).trim().replace(/^\/+/, '');
  const bad = checkCode(code);
  if (bad) return { error: bad };
  const name = cleanText(t.name, 60) || code;
  const action = isAction(t.action) ? t.action : null;
  if (!action) return { error: 'Pick what the trigger runs.' };
  const target = cleanText(t.target, 200);
  if (!target && action !== 'none') return { error: SONG_ACTIONS[action] ? 'Pick the ' + targetWord(action) + '.' : 'Enter the name of the ' + targetWord(action) + ' in FPP.' };
  const cooldown = t.cooldownSeconds === null || t.cooldownSeconds === '' || t.cooldownSeconds === undefined ? null : clampInt(t.cooldownSeconds, 0, 86400, 60);
  const when = WHEN.includes(t.when) ? t.when : 'default';
  let expires = null;
  if (t.expiresAt !== null && t.expiresAt !== '' && t.expiresAt !== undefined) {
    const ms = typeof t.expiresAt === 'number' ? t.expiresAt : Date.parse(t.expiresAt);
    if (!Number.isFinite(ms)) return { error: 'That expiry date isn’t valid.' };
    expires = Math.round(ms);
  }
  const enabled = t.enabled === false || t.enabled === 0 ? 0 : 1;
  const clash = db.prepare('SELECT id FROM custom_triggers WHERE code_key = ?').get(code.toLowerCase());
  if (clash && Number(clash.id) !== Number(t.id || 0)) return { error: 'Another trigger already uses /' + code + '.' };
  const hunt = t.hunt ? 1 : 0;
  if (action === 'none' && !hunt) return { error: 'A trigger that runs nothing on the show only makes sense in the scavenger hunt. Tick “Part of the scavenger hunt”.' };
  const vals = [code, code.toLowerCase(), name, cleanText(t.icon, 8), cleanText(t.message, 140), action, action === 'none' ? '' : target, cooldown, when, expires, enabled, hunt];
  if (t.id) {
    const info = db.prepare('UPDATE custom_triggers SET code=?, code_key=?, name=?, icon=?, message=?, action=?, target=?, cooldown_seconds=?, run_when=?, expires_at=?, enabled=?, hunt=? WHERE id=?')
      .run(...vals, Number(t.id));
    if (!info.changes) return { error: 'That trigger no longer exists.' };
    return { ok: true, trigger: get(t.id) };
  }
  const info = db.prepare('INSERT INTO custom_triggers (code, code_key, name, icon, message, action, target, cooldown_seconds, run_when, expires_at, enabled, hunt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(...vals);
  return { ok: true, trigger: get(info.lastInsertRowid) };
}
function remove(id) {
  db.prepare('DELETE FROM hunt_finds WHERE trigger_id = ?').run(Number(id));
  return db.prepare('DELETE FROM custom_triggers WHERE id = ?').run(Number(id)).changes;
}
function setEnabled(id, on) {
  return db.prepare('UPDATE custom_triggers SET enabled = ? WHERE id = ?').run(on ? 1 : 0, Number(id)).changes;
}

// ---- When a trigger can run ----
function pluginConnected(cfg) {
  const ms = Date.parse(cfg && cfg.plugin_last_seen_at || '');
  return Number.isFinite(ms) && Date.now() - ms <= 60_000;
}
function songPlaying(np) {
  if (!np || !np.sequence_name) return false;
  const s = String(np.last_updated || '');
  const ms = Date.parse(s.replace(' ', 'T') + (/[Z+]|-\d\d:\d\d$/.test(s) ? '' : 'Z'));
  return Number.isFinite(ms) && Date.now() - ms <= 60_000;
}
function effectiveWhen(r, s) { return r.run_when === 'show' || r.run_when === 'always' ? r.run_when : s.when; }
function cooldownOf(r, s) { return r.cooldown_seconds == null ? s.cooldownSeconds : r.cooldown_seconds; }
// Why a trigger can't run right now (null = it can). 'show' = viewer
// control on and a song playing; 'always' = any time, even off hours.
function closedReason(r, cfg, np, now) {
  const s = settings(cfg);
  if (!s.enabled || !r || r.enabled !== 1) return 'This one isn’t active right now.';
  if (r.expires_at && now >= r.expires_at) return 'This one has ended. Thanks for stopping by!';
  if (effectiveWhen(r, s) === 'show' && (!cfg || cfg.viewer_control_mode === 'OFF' || !songPlaying(np))) return 'This works while the show is running. Come back when the lights are on!';
  if (!pluginConnected(cfg)) return 'The show isn’t connected right now. Try again in a minute.';
  return null;
}
// The plugin needs to poll while any trigger could fire.
function pluginWanted(cfg) {
  if (!settings(cfg).enabled) return false;
  return !!db.prepare("SELECT 1 FROM custom_triggers WHERE enabled = 1 AND action IN ('effect', 'preset', 'script') AND (expires_at IS NULL OR expires_at > ?) LIMIT 1").get(Date.now());
}

// ---- Firing ----
const lastByViewer = new Map();
let recent = [];
function viewerHash(token) {
  return crypto.createHash('sha256').update('trigger|' + String(token || '')).digest('hex').slice(0, 24);
}
// A visitor opened a trigger's address. Returns { ok, message } or
// { error, status, waitMs?, closed? }.
function fire(code, cfg, np, opts) {
  const now = Date.now();
  recent = recent.filter(t => now - t < 60_000);
  if (lastByViewer.size > 5000) for (const [k, t] of lastByViewer) if (now - t > 3_600_000) lastByViewer.delete(k);
  const r = byCode(code);
  if (!r) return { error: 'There’s nothing at this address.', status: 404 };
  const who = { name: r.name, icon: r.icon || '' };
  const s = settings(cfg);
  const viewer = opts && opts.viewer;
  // Scavenger hunt: a find counts whenever triggers and the hunt are on and
  // this code is on and not expired, show running or not, and no wait
  // applies (every visitor can find every code). The show part below still
  // follows the trigger's own rules.
  let hunt = null;
  if (s.enabled && s.hunt.enabled && r.hunt === 1 && r.enabled === 1 && !(r.expires_at && now >= r.expires_at) && viewer) {
    const isNew = db.prepare('INSERT OR IGNORE INTO hunt_finds (viewer, trigger_id, found_at) VALUES (?, ?, ?)').run(viewer, r.id, now).changes === 1;
    hunt = Object.assign(huntProgress(viewer, cfg), { isNew });
    if (isNew) db.prepare('UPDATE custom_triggers SET fire_count = fire_count + 1 WHERE id = ?').run(r.id);
  }
  const huntMsg = hunt ? huntMessage(r, hunt, s) : '';
  if (hunt && r.action === 'none') return { ok: true, message: huntMsg, hunt, ...who };
  const closed = closedReason(r, cfg, np, now);
  if (closed) return hunt ? { ok: true, message: huntMsg, hunt, ...who } : { error: closed, status: 400, closed: true, ...who };
  // The show part is waiting or busy: a hunt find still counts.
  const huntOk = (extra) => ({ ok: true, message: huntMsg + (extra ? ' ' + extra : ''), hunt, ...who });
  const cd = cooldownOf(r, s);
  const ready = (r.last_fired_at || 0) + cd * 1000;
  if (now < ready) return hunt ? huntOk('') : { error: 'Someone just set this one off!', status: 429, waitMs: ready - now, ...who };
  if (viewer && s.viewerGapSeconds > 0) {
    const last = lastByViewer.get(viewer) || 0;
    if (now - last < s.viewerGapSeconds * 1000) return hunt ? huntOk('') : { error: 'Give it a few seconds before trying again.', status: 429, waitMs: last + s.viewerGapSeconds * 1000 - now, ...who };
  }
  if (recent.length >= FLOOD_PER_MINUTE) return hunt ? huntOk('') : { error: 'Lots going on right now. Try again in a moment.', status: 429, waitMs: 5000, ...who };
  const claimed = db.prepare('UPDATE custom_triggers SET last_fired_at = ?, fire_count = fire_count + 1 WHERE id = ? AND last_fired_at = ?')
    .run(now, r.id, r.last_fired_at || 0).changes;
  if (!claimed) return hunt ? huntOk('') : { error: 'Someone just set this one off!', status: 429, waitMs: cd * 1000, ...who };
  const out = run(r);
  if (!out.ok) {
    // Didn't go out (e.g. a song couldn't be queued): give the cooldown back.
    db.prepare('UPDATE custom_triggers SET last_fired_at = ?, fire_count = MAX(0, fire_count - 1) WHERE id = ? AND last_fired_at = ?')
      .run(r.last_fired_at || 0, r.id, now);
    return hunt ? huntOk('') : { error: out.error || 'That didn’t work. Try again.', status: 409, ...who };
  }
  if (viewer) lastByViewer.set(viewer, now);
  recent.push(now);
  if (hunt) return huntOk(out.song ? '“' + out.song + '” is coming up!' : '');
  return { ok: true, message: r.message || (out.song ? '“' + out.song + '” is coming up!' : ''), ...who };
}
// ---- Scavenger hunt (beta.12+) ----
function huntTriggers() {
  return db.prepare('SELECT id, name, icon FROM custom_triggers WHERE hunt = 1 AND enabled = 1 AND (expires_at IS NULL OR expires_at > ?) ORDER BY code_key').all(Date.now());
}
// { total, count, complete, found: [{ name, icon }] } for one phone. Codes
// and names of what's still hidden are never sent.
function huntProgress(viewer, cfg) {
  const all = huntTriggers();
  const got = viewer ? new Set(db.prepare('SELECT trigger_id FROM hunt_finds WHERE viewer = ?').all(viewer).map(x => x.trigger_id)) : new Set();
  const found = all.filter(t => got.has(t.id)).map(t => ({ name: t.name, icon: t.icon || '' }));
  return { total: all.length, count: found.length, complete: all.length > 0 && found.length === all.length, found };
}
function huntMessage(r, h, s) {
  const tally = h.count + ' of ' + h.total + ' found.';
  if (h.isNew && h.complete) return (r.message ? r.message + ' ' : '') + s.hunt.reward;
  if (h.isNew) return (r.message || 'You found ' + r.name + '!') + ' ' + tally;
  return 'You already found ' + r.name + '. ' + tally;
}
// GET /api/hunt for the {SCAVENGER_HUNT} block.
function huntState(viewer, cfg) {
  const s = settings(cfg);
  if (!s.enabled || !s.hunt.enabled) return { enabled: false };
  const p = huntProgress(viewer, cfg);
  if (!p.total) return { enabled: false };
  return { enabled: true, title: s.hunt.title, intro: s.hunt.intro, reward: p.complete ? s.hunt.reward : '', ...p };
}
function huntStats() {
  const total = huntTriggers().length;
  const phones = db.prepare('SELECT COUNT(DISTINCT viewer) AS n FROM hunt_finds').get().n;
  const ids = huntTriggers().map(t => t.id);
  let completed = 0;
  if (ids.length) {
    completed = db.prepare(`SELECT COUNT(*) AS n FROM (SELECT viewer FROM hunt_finds WHERE trigger_id IN (${ids.map(() => '?').join(',')}) GROUP BY viewer HAVING COUNT(*) = ?)`).get(...ids, ids.length).n;
  }
  return { total, phones, completed };
}
function huntReset() {
  db.prepare('DELETE FROM hunt_finds').run();
  db.prepare('UPDATE custom_triggers SET fire_count = 0 WHERE hunt = 1 AND action = ?').run('none');
}
const HUNT_HTML = '<section class="sp-hunt" data-showpilot-hunt hidden aria-label="Scavenger hunt">'
  + '<div class="sp-hunt-title"></div><div class="sp-hunt-intro"></div>'
  + '<div class="sp-hunt-count"></div><div class="sp-hunt-bar"><div class="sp-hunt-bar-fill"></div></div>'
  + '<ul class="sp-hunt-list"></ul><div class="sp-hunt-reward" hidden></div></section>';
// Default look; in ShowPilot's base style block at the top of <head>, so
// any template rule wins. Knobs: --sp-hunt-bg, --sp-hunt-fg, --sp-hunt-accent,
// --sp-hunt-radius.
const HUNT_CSS = `
.sp-hunt { box-sizing: border-box; max-width: 560px; margin: 1rem auto; padding: 1rem 1.1rem; border-radius: var(--sp-hunt-radius, 14px); background: var(--sp-hunt-bg, rgba(0,0,0,.35)); color: var(--sp-hunt-fg, inherit); text-align: center; }
.sp-hunt[hidden] { display: none !important; }
.sp-hunt .sp-hunt-title { font-weight: 700; font-size: 1.2em; }
.sp-hunt .sp-hunt-intro { opacity: .9; margin-top: .3em; }
.sp-hunt .sp-hunt-intro:empty { display: none; }
.sp-hunt .sp-hunt-count { margin-top: .6em; font-weight: 600; }
.sp-hunt .sp-hunt-bar { height: 8px; border-radius: 99px; background: rgba(255,255,255,.15); overflow: hidden; margin: .4em auto 0; max-width: 320px; }
.sp-hunt .sp-hunt-bar-fill { height: 100%; width: 0; background: var(--sp-hunt-accent, #22c55e); transition: width .4s ease; }
.sp-hunt .sp-hunt-list { list-style: none; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; padding: 0; margin: .8em 0 0; }
.sp-hunt .sp-hunt-item { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 99px; background: rgba(255,255,255,.1); font-size: .95em; }
.sp-hunt .sp-hunt-item--hidden { opacity: .55; letter-spacing: .1em; }
.sp-hunt .sp-hunt-reward { margin-top: .8em; padding: .7em; border-radius: 10px; background: var(--sp-hunt-accent, #22c55e); color: #fff; font-weight: 700; }
.sp-hunt .sp-hunt-reward[hidden] { display: none; }
`;

// Admin Test: runs it now, ignoring cooldowns, expiry and show hours.
function test(id, cfg) {
  const r = db.prepare('SELECT * FROM custom_triggers WHERE id = ?').get(Number(id));
  if (!r) return { error: 'That trigger no longer exists.' };
  const out = run(r);
  if (!out.ok) return { error: out.error };
  return { ok: true, song: out.song || '', pluginConnected: pluginConnected(cfg), pluginPolling: showButtons.pluginWanted(cfg) };
}

module.exports = {
  RESERVED, CODE_RE, SONG_ACTIONS, actionList, settings, sanitizeSettings, list, get, byCode, save, remove, setEnabled,
  pluginWanted, fire, test, viewerHash, closedReason,
  huntState, huntStats, huntReset, HUNT_HTML, HUNT_CSS,
  _resetForTests() { lastByViewer.clear(); recent = []; },
};
