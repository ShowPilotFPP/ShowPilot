'use strict';
// ============================================================
// Custom Triggers (ShowPilot v0.33.288-beta.9+, GitHub #117)
// ============================================================
// Short web addresses that run something on the show: https://<show>/Santa
// starts the "Ho Ho Ho" effect, /RockAndRoll triggers an FPP command preset
// that inserts a rock playlist. Made for QR codes on signs and props.
//
// Flow: a phone opens /<code> → the landing page (landingHtml) loads and
// POSTs /api/trigger {code} from the browser (link previews and crawlers
// fetch the address but don't run scripts, so they never fire it) → checks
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

const SONG_ACTIONS = {
  song_next:   { label: 'Play a song next', kind: 'song', when: 'next' },
  song_now:    { label: 'Play a song now (cuts in)', kind: 'song', when: 'now' },
  random_next: { label: 'Play a random song from a category next', kind: 'category', when: 'next' },
  random_now:  { label: 'Play a random song from a category now (cuts in)', kind: 'category', when: 'now' },
};
function actionList() {
  return Object.entries(showButtons.ACTIONS).map(([value, a]) => ({ value, label: a.label, kind: 'fpp' }))
    .concat(Object.entries(SONG_ACTIONS).map(([value, a]) => ({ value, label: a.label, kind: a.kind })));
}
function isAction(a) {
  return Object.prototype.hasOwnProperty.call(showButtons.ACTIONS, a) || Object.prototype.hasOwnProperty.call(SONG_ACTIONS, a);
}
function targetWord(a) {
  if (SONG_ACTIONS[a]) return SONG_ACTIONS[a].kind === 'song' ? 'song' : 'category';
  return a === 'effect' ? 'effect' : a === 'preset' ? 'command preset' : 'script';
}
// Run it. Returns { ok } or { ok:false, error }.
function run(r) {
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
    redirectSeconds: clampInt(c.custom_triggers_redirect_seconds, 0, 60, 4),
  };
}
function sanitizeSettings(u) {
  if ('custom_triggers_enabled' in u) u.custom_triggers_enabled = u.custom_triggers_enabled ? 1 : 0;
  if ('custom_triggers_cooldown_seconds' in u) u.custom_triggers_cooldown_seconds = clampInt(u.custom_triggers_cooldown_seconds, 0, 86400, 60);
  if ('custom_triggers_when' in u) u.custom_triggers_when = u.custom_triggers_when === 'always' ? 'always' : 'show';
  if ('custom_triggers_viewer_gap_seconds' in u) u.custom_triggers_viewer_gap_seconds = clampInt(u.custom_triggers_viewer_gap_seconds, 0, 600, 10);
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
    lastFiredAt: r.last_fired_at || 0, fireCount: r.fire_count || 0,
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
  if (!target) return { error: SONG_ACTIONS[action] ? 'Pick the ' + targetWord(action) + '.' : 'Enter the name of the ' + targetWord(action) + ' in FPP.' };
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
  const vals = [code, code.toLowerCase(), name, cleanText(t.icon, 8), cleanText(t.message, 140), action, target, cooldown, when, expires, enabled];
  if (t.id) {
    const info = db.prepare('UPDATE custom_triggers SET code=?, code_key=?, name=?, icon=?, message=?, action=?, target=?, cooldown_seconds=?, run_when=?, expires_at=?, enabled=? WHERE id=?')
      .run(...vals, Number(t.id));
    if (!info.changes) return { error: 'That trigger no longer exists.' };
    return { ok: true, trigger: get(t.id) };
  }
  const info = db.prepare('INSERT INTO custom_triggers (code, code_key, name, icon, message, action, target, cooldown_seconds, run_when, expires_at, enabled) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(...vals);
  return { ok: true, trigger: get(info.lastInsertRowid) };
}
function remove(id) {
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
  return !!db.prepare('SELECT 1 FROM custom_triggers WHERE enabled = 1 AND (expires_at IS NULL OR expires_at > ?) LIMIT 1').get(Date.now());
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
  const closed = closedReason(r, cfg, np, now);
  if (closed) return { error: closed, status: 400, closed: true };
  const s = settings(cfg);
  const cd = cooldownOf(r, s);
  const ready = (r.last_fired_at || 0) + cd * 1000;
  if (now < ready) return { error: 'Someone just set this one off!', status: 429, waitMs: ready - now };
  const viewer = opts && opts.viewer;
  if (viewer && s.viewerGapSeconds > 0) {
    const last = lastByViewer.get(viewer) || 0;
    if (now - last < s.viewerGapSeconds * 1000) return { error: 'Give it a few seconds before trying again.', status: 429, waitMs: last + s.viewerGapSeconds * 1000 - now };
  }
  if (recent.length >= FLOOD_PER_MINUTE) return { error: 'Lots going on right now. Try again in a moment.', status: 429, waitMs: 5000 };
  const claimed = db.prepare('UPDATE custom_triggers SET last_fired_at = ?, fire_count = fire_count + 1 WHERE id = ? AND last_fired_at = ?')
    .run(now, r.id, r.last_fired_at || 0).changes;
  if (!claimed) return { error: 'Someone just set this one off!', status: 429, waitMs: cd * 1000 };
  const out = run(r);
  if (!out.ok) {
    // Didn't go out (e.g. a song couldn't be queued): give the cooldown back.
    db.prepare('UPDATE custom_triggers SET last_fired_at = ?, fire_count = MAX(0, fire_count - 1) WHERE id = ? AND last_fired_at = ?')
      .run(r.last_fired_at || 0, r.id, now);
    return { error: out.error || 'That didn’t work. Try again.', status: 409 };
  }
  if (viewer) lastByViewer.set(viewer, now);
  recent.push(now);
  return { ok: true, message: r.message || (out.song ? '“' + out.song + '” is coming up!' : '') };
}
// Admin Test: runs it now, ignoring cooldowns, expiry and show hours.
function test(id, cfg) {
  const r = db.prepare('SELECT * FROM custom_triggers WHERE id = ?').get(Number(id));
  if (!r) return { error: 'That trigger no longer exists.' };
  const out = run(r);
  if (!out.ok) return { error: out.error };
  return { ok: true, song: out.song || '', pluginConnected: pluginConnected(cfg), pluginPolling: showButtons.pluginWanted(cfg) };
}

// ---- Landing page (GET /<code>) ----
// Standalone and small. The fire happens from the browser (POST
// /api/trigger), so link previews never set a trigger off.
function landingHtml(r, cfg) {
  const s = settings(cfg);
  const showName = (cfg && cfg.show_name) || 'the show';
  const title = (r.icon ? r.icon + ' ' : '') + r.name;
  const boot = JSON.stringify({ code: r.code, redirect: s.redirectSeconds, gps: !!(cfg && cfg.check_viewer_present && cfg.viewer_present_mode === 'GPS') })
    .replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · ${esc(showName)}</title>
<style>
[hidden]{display:none!important}
html,body{margin:0;height:100%;background:#0b1020;color:#f3f4f6;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:2rem 1.25rem;box-sizing:border-box}
.icon{font-size:4rem;line-height:1;margin-bottom:.5rem}
h1{margin:.25rem 0 .5rem;font-size:1.6rem}
.show{opacity:.7;font-size:.95rem;margin:0 0 1.5rem}
#st{font-size:1.15rem;min-height:3em;max-width:420px}
#st.ok{color:#86efac}#st.bad{color:#fca5a5}
.go{display:inline-block;margin-top:1.25rem;padding:.8rem 1.4rem;border-radius:12px;background:#dc2626;color:#fff;text-decoration:none;font-weight:700}
button.go{border:0;font:inherit;font-weight:700;cursor:pointer}
.spin{display:inline-block;width:1em;height:1em;border:3px solid currentColor;border-right-color:transparent;border-radius:50%;animation:s .8s linear infinite;vertical-align:-.15em}
@keyframes s{to{transform:rotate(360deg)}}
</style></head><body><main>
${r.icon ? `<div class="icon" aria-hidden="true">${esc(r.icon)}</div>` : ''}
<h1>${esc(r.name)}</h1>
<p class="show">${esc(showName)}</p>
<div id="st" role="status" aria-live="polite"><span class="spin" aria-hidden="true"></span> Sending to the show…</div>
<button type="button" class="go" id="again" hidden>Try again</button>
<a class="go" href="/" id="open" style="background:transparent;border:1px solid rgba(255,255,255,.35)">Open the show page</a>
</main>
<script>
(function(){
  var B=${boot}, st=document.getElementById('st'), again=document.getElementById('again'), t=null;
  function say(txt,cls){st.className=cls||'';st.textContent=txt;}
  function send(pos){
    again.hidden=true;
    var body={code:B.code};
    if(pos){body.viewerLat=pos.coords.latitude;body.viewerLng=pos.coords.longitude;}
    fetch('/api/trigger',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d||{}};});})
      .then(function(x){
        if(x.ok){
          say(x.d.message||'Sent! Watch the lights.','ok');
          if(B.redirect>0) t=setTimeout(function(){location.href='/';},B.redirect*1000);
          return;
        }
        if(x.d.needLocation && !pos && navigator.geolocation){
          say('Checking that you’re at the show…');
          navigator.geolocation.getCurrentPosition(send,function(){say('This needs your location to check you’re at the show. Allow location and try again.','bad');again.hidden=false;},{enableHighAccuracy:true,timeout:15000});
          return;
        }
        var msg=x.d.error||'That didn’t work. Try again.';
        if(x.d.waitMs>0) msg+=' Ready again in '+Math.ceil(x.d.waitMs/1000)+'s.';
        say(msg,'bad');
        if(!x.d.closed) again.hidden=false;
      })
      .catch(function(){say('Couldn’t reach the show. Check your connection and try again.','bad');again.hidden=false;});
  }
  again.addEventListener('click',function(){send(null);});
  document.getElementById('open').addEventListener('click',function(){if(t)clearTimeout(t);});
  send(null);
})();
</script></body></html>`;
}

module.exports = {
  RESERVED, CODE_RE, SONG_ACTIONS, actionList, settings, sanitizeSettings, list, get, byCode, save, remove, setEnabled,
  pluginWanted, fire, test, landingHtml, viewerHash, closedReason,
  _resetForTests() { lastByViewer.clear(); recent = []; },
};
