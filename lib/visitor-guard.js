// ShowPilot — Visitors: blocks, recent activity and the spam guard
// (v0.33.288-beta.1+).
//
// Every viewer action (vote, request, cancel, message, show button, tap race)
// goes through check(req, res, action) before it runs:
//
//   1. Blocks. A block is on a visitor ID (lib/viewer-token.js) or an IP /
//      CIDR range (lib/client-ip.js), for 1 hour, until tomorrow 6 AM, or
//      forever. "Actions" blocks keep the page working but turn every action
//      away; "page" blocks also refuse the page itself and its audio
//      (pageBlocked(), used by server.js and the audio endpoints). The old
//      Settings "Blocked IPs" list still counts, as actions blocks, and now
//      understands CIDR ranges too.
//   2. The spam guard. More than `spam_guard_actions` actions from one
//      visitor in `spam_guard_window_sec` seconds blocks that visitor's
//      actions for `spam_guard_block_min` minutes. Tap races and request
//      removals don't count. Optional, off by default: one IP that
//      shows up as more than `spam_guard_ip_ids` different visitors in 10
//      minutes (someone clearing cookies or scripting) gets its actions
//      blocked for `spam_guard_ip_block_min` minutes. Off by default
//      because a whole school, a phone carrier or a misconfigured proxy can
//      put many real people behind one IP.
//   3. The action is written to visitor_activity (kept 3 days) for the admin
//      Visitors page. Page loads are written too, once per visitor every 10
//      minutes, and never count toward the spam guard.
//
// Admin browsers are never checked or counted (lib/admin-viewers.js).
// A turned-away action gets one generic 403 ("That isn't available right
// now."), the same for every reason, so a spammer can't tell what tripped.
//
// Server-side only; the admin page is public/admin/visitors.js, its API is
// router() below (mounted at /api/admin/visitors behind requireAdmin).

const crypto = require('crypto');
const express = require('express');
const { db, getConfig, updateConfig } = require('./db');
const { clientIp, parseRule, ipMatches, isPrivateIp } = require('./client-ip');
const viewerToken = require('./viewer-token');
const { countryOf } = require('./ip-country');

const KEEP_MS = 3 * 24 * 3600 * 1000;
const PAGE_LOG_EVERY_MS = 10 * 60 * 1000;
const IP_WINDOW_MS = 10 * 60 * 1000;
const BLOCKED_MSG = "That isn't available right now.";
const ACTIONS = ['vote', 'tiebreak', 'race', 'request', 'cancel', 'message', 'button', 'trigger'];
// Tap races are meant to be fast; removing a request has its own limit
// (20 a minute, routes/viewer.js).
const UNCOUNTED = new Set(['race', 'cancel', 'page']);

// Make the signing secret now, so it exists before the first visitor.
viewerToken.init();

db.exec(`
  CREATE TABLE IF NOT EXISTS visitor_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,              -- 'visitor' | 'ip'
    value TEXT NOT NULL,             -- visitor key (16 hex) or IP / CIDR
    scope TEXT NOT NULL DEFAULT 'actions',  -- 'actions' | 'page'
    until_ms INTEGER,                -- NULL = forever
    reason TEXT DEFAULT '',
    source TEXT DEFAULT 'admin',     -- 'admin' | 'auto'
    created_ms INTEGER NOT NULL,
    hits INTEGER DEFAULT 0,
    last_hit_ms INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_visitor_blocks_until ON visitor_blocks(until_ms);
  CREATE TABLE IF NOT EXISTS visitor_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at_ms INTEGER NOT NULL,
    visitor TEXT,                    -- visitor key (16 hex), never the cookie
    ip TEXT,
    action TEXT NOT NULL,
    detail TEXT DEFAULT '',
    outcome TEXT DEFAULT 'ok',       -- 'ok' | 'blocked' | 'auto-blocked'
    ua TEXT DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_visitor_activity_at ON visitor_activity(at_ms);
  CREATE INDEX IF NOT EXISTS idx_visitor_activity_visitor ON visitor_activity(visitor, at_ms);
  CREATE INDEX IF NOT EXISTS idx_visitor_activity_ip ON visitor_activity(ip, at_ms);
`);

// The visitor key: a hash of the visitor ID, so the cookie value itself is
// never stored or shown. The admin page shows its first 8 characters.
function keyFor(id) {
  return id ? crypto.createHash('sha256').update('sp-visitor:' + id).digest('hex').slice(0, 16) : '';
}
function shortId(key) { return String(key || '').slice(0, 8).toUpperCase(); }

function isAdmin(id) {
  try { return !!id && require('./admin-viewers').isAdminViewerToken(id); } catch (_) { return false; }
}

// ---- blocks ------------------------------------------------------------

let cache = null;   // active blocks, parsed
function invalidate() { cache = null; }
function activeBlocks(now = Date.now()) {
  if (!cache || cache.at + 30000 < now) {
    const rows = db.prepare(`SELECT * FROM visitor_blocks WHERE until_ms IS NULL OR until_ms > ? ORDER BY id DESC`).all(now);
    cache = { at: now, rows: rows.map(r => Object.assign(r, { rule: r.kind === 'ip' ? parseRule(r.value) : null })) };
  }
  return cache.rows.filter(r => r.until_ms === null || r.until_ms > now);
}

function legacyRules(cfg) {
  return String((cfg || getConfig()).blocked_ips || '')
    .split(/[,\s]+/).map(s => s.trim()).filter(Boolean)
    .map(text => ({ id: null, kind: 'ip', value: text, scope: 'actions', until_ms: null, source: 'settings', rule: parseRule(text) }))
    .filter(r => r.rule);
}

// The block that applies to this visitor / IP, page blocks first.
function findBlock(key, ip, cfg, now = Date.now()) {
  let hit = null;
  for (const b of activeBlocks(now).concat(legacyRules(cfg))) {
    const match = b.kind === 'visitor' ? (key && b.value === key) : (ip && ipMatches(ip, b.rule));
    if (!match) continue;
    if (b.scope === 'page') return b;
    hit = hit || b;
  }
  return hit;
}

function noteHit(b) {
  if (!b || !b.id) return;
  try { db.prepare(`UPDATE visitor_blocks SET hits = hits + 1, last_hit_ms = ? WHERE id = ?`).run(Date.now(), b.id); } catch (_) {}
}

// "1h" | "tonight" | "forever" | a number of minutes → until_ms (null = forever)
function untilFor(duration, now = Date.now()) {
  if (duration === 'forever' || duration === null || duration === undefined) return null;
  if (duration === 'tonight') {
    const d = new Date(now);
    d.setHours(6, 0, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  if (duration === '1h') return now + 3600 * 1000;
  const min = Number(duration);
  if (Number.isFinite(min) && min > 0) return now + Math.min(min, 60 * 24 * 365) * 60 * 1000;
  return undefined;
}

function addBlock({ kind, value, scope, until_ms, reason, source }) {
  const r = db.prepare(`INSERT INTO visitor_blocks (kind, value, scope, until_ms, reason, source, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(kind, value, scope === 'page' ? 'page' : 'actions', until_ms === undefined ? null : until_ms, String(reason || '').slice(0, 200), source || 'admin', Date.now());
  invalidate();
  return r.lastInsertRowid;
}

// ---- activity ----------------------------------------------------------

let lastPrune = 0;
function prune(now) {
  if (now - lastPrune < 10 * 60 * 1000) return;
  lastPrune = now;
  try {
    db.prepare(`DELETE FROM visitor_activity WHERE at_ms < ?`).run(now - KEEP_MS);
    // Expired blocks stay a day so the admin can see what just ran out.
    db.prepare(`DELETE FROM visitor_blocks WHERE until_ms IS NOT NULL AND until_ms < ?`).run(now - 24 * 3600 * 1000);
  } catch (_) {}
}

function record(key, ip, action, detail, outcome, ua) {
  const now = Date.now();
  try {
    db.prepare(`INSERT INTO visitor_activity (at_ms, visitor, ip, action, detail, outcome, ua) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(now, key || '', ip || '', action, String(detail || '').replace(/[\r\n]+/g, ' ').slice(0, 120), outcome || 'ok', String(ua || '').slice(0, 160));
  } catch (_) {}
  prune(now);
}

function detailFor(req, action) {
  const b = req.body || {};
  if (action === 'message') return typeof b.message === 'string' ? b.message : '';
  if (action === 'button') return b.id != null ? 'button ' + b.id : '';
  if (action === 'trigger') return typeof b.code === 'string' ? '/' + b.code.slice(0, 40) : '';
  if (action === 'cancel') return b.queueId != null ? 'queue #' + b.queueId : '';
  return typeof b.sequenceName === 'string' ? b.sequenceName : '';
}

// ---- spam guard ----------------------------------------------------------

const perVisitor = new Map();   // key → [ms, ...]
const perIp = new Map();        // ip → Map(key → last ms)

function n(v, d, lo, hi) {
  const x = Number(v);
  return Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d;
}
function settings(cfg) {
  cfg = cfg || getConfig();
  return {
    enabled: cfg.spam_guard_enabled !== 0,
    actions: n(cfg.spam_guard_actions, 30, 3, 1000),
    windowSec: n(cfg.spam_guard_window_sec, 120, 10, 3600),
    blockMin: n(cfg.spam_guard_block_min, 30, 1, 1440),
    ipEnabled: cfg.spam_guard_ip_enabled === 1,
    ipIds: n(cfg.spam_guard_ip_ids, 15, 3, 500),
    ipBlockMin: n(cfg.spam_guard_ip_block_min, 15, 1, 1440),
  };
}

function sweep(now) {
  if (perVisitor.size > 5000) for (const [k, a] of perVisitor) if (!a.length || now - a[a.length - 1] > 3600 * 1000) perVisitor.delete(k);
  if (perIp.size > 5000) for (const [ip, m] of perIp) { for (const [k, t] of m) if (now - t > IP_WINDOW_MS) m.delete(k); if (!m.size) perIp.delete(ip); }
}

// Counts the action; returns the auto-block it made, or null.
function spamCheck(key, ip, action, cfg, now) {
  const s = settings(cfg);
  if (!s.enabled) return null;
  sweep(now);
  if (s.ipEnabled && ip && !isPrivateIp(ip) && key) {
    let m = perIp.get(ip);
    if (!m) { m = new Map(); perIp.set(ip, m); }
    m.set(key, now);
    for (const [k, t] of m) if (now - t > IP_WINDOW_MS) m.delete(k);
    if (m.size > s.ipIds) {
      perIp.delete(ip);
      const until_ms = now + s.ipBlockMin * 60 * 1000;
      const id = addBlock({ kind: 'ip', value: ip, scope: 'actions', until_ms, source: 'auto', reason: `${m.size} different visitors from this IP in 10 minutes` });
      return { id, kind: 'ip' };
    }
  }
  if (!key || UNCOUNTED.has(action)) return null;
  const arr = (perVisitor.get(key) || []).filter(t => now - t < s.windowSec * 1000);
  arr.push(now);
  perVisitor.set(key, arr);
  if (arr.length > s.actions) {
    perVisitor.delete(key);
    const until_ms = now + s.blockMin * 60 * 1000;
    const id = addBlock({ kind: 'visitor', value: key, scope: 'actions', until_ms, source: 'auto', reason: `${arr.length} actions in ${s.windowSec} seconds` });
    return { id, kind: 'visitor' };
  }
  return null;
}

// ---- the checks ----------------------------------------------------------

// Before a viewer action. True = go ahead; false = a 403 was sent.
function check(req, res, action) {
  const id = viewerToken.ensure(req, res);
  if (isAdmin(id)) return true;
  const cfg = getConfig();
  const key = keyFor(id);
  const ip = clientIp(req);
  const ua = req.headers && req.headers['user-agent'];
  const detail = detailFor(req, action);
  const now = Date.now();
  const b = findBlock(key, ip, cfg, now);
  if (b) {
    noteHit(b);
    record(key, ip, action, detail, 'blocked', ua);
    res.status(403).json({ error: BLOCKED_MSG, blocked: true });
    return false;
  }
  const auto = spamCheck(key, ip, action, cfg, now);
  if (auto) {
    record(key, ip, action, detail, 'auto-blocked', ua);
    console.log(`[visitors] spam guard blocked ${auto.kind === 'ip' ? 'an IP' : 'visitor ' + shortId(key)}`);
    res.status(403).json({ error: BLOCKED_MSG, blocked: true });
    return false;
  }
  record(key, ip, action, detail, 'ok', ua);
  return true;
}

// Before the viewer page or its audio. True = a page-scope block applies.
const lastPageLog = new Map();
function pageBlocked(req, opts) {
  const id = viewerToken.peek(req);
  if (isAdmin(id)) return false;
  const key = keyFor(id);
  const ip = clientIp(req);
  const now = Date.now();
  const b = findBlock(key, ip, null, now);
  const blocked = !!(b && b.scope === 'page');
  if (opts && opts.log) {
    const logKey = key || ('ip:' + ip);
    if (blocked || now - (lastPageLog.get(logKey) || 0) > PAGE_LOG_EVERY_MS) {
      lastPageLog.set(logKey, now);
      if (lastPageLog.size > 5000) for (const [k, t] of lastPageLog) if (now - t > PAGE_LOG_EVERY_MS) lastPageLog.delete(k);
      record(key, ip, 'page', '', blocked ? 'blocked' : 'ok', req.headers && req.headers['user-agent']);
    }
  }
  if (blocked) noteHit(b);
  return blocked;
}

// The blocked page checks /api/state every 3 s and reloads into the show as
// soon as it answers 200, so an unblock (or a block running out) is live too.
const BLOCKED_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Not available</title><style>body{font-family:system-ui,sans-serif;background:#111;color:#ddd;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;text-align:center;padding:1rem}</style></head><body><p>This page isn't available right now.</p><script>setInterval(function(){fetch('/api/state',{cache:'no-store',credentials:'same-origin'}).then(function(r){if(r.ok)location.reload();}).catch(function(){});},3000);</script></body></html>`;

// ---- live kick ------------------------------------------------------------
// A new whole-page block reaches open pages at once: every connected viewer
// socket is checked (its cookie and IP from the handshake) and a blocked one
// gets 'spBlocked', which makes the page go dark. Pages without a socket
// find out from GET /api/state (403 blocked) within a few seconds.
function cookieFrom(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { return part.slice(i + 1).trim(); }
    }
  }
  return '';
}
function socketWho(socket) {
  if (socket.data && socket.data.spWho) return socket.data.spWho;
  const r = socket.request || {};
  const fake = { headers: r.headers || {}, socket: r.socket || r.connection, connection: r.connection, cookies: {} };
  fake.cookies[viewerToken.COOKIE()] = cookieFrom(fake.headers.cookie, viewerToken.COOKIE());
  const id = viewerToken.peek(fake);
  const who = { id, key: keyFor(id), ip: clientIp(fake) };
  if (socket.data) socket.data.spWho = who;
  return who;
}
function kick(io) {
  if (!io) return 0;
  let n = 0;
  try {
    const now = Date.now();
    for (const s of io.of('/').sockets.values()) {
      const who = socketWho(s);
      if (isAdmin(who.id)) continue;
      const b = findBlock(who.key, who.ip, null, now);
      if (b && b.scope === 'page') { s.emit('spBlocked'); n++; }
    }
  } catch (e) { console.error('[visitors] live kick failed:', e.message); }
  return n;
}

// ---- admin API -----------------------------------------------------------

function blockView(b, now) {
  return {
    id: b.id, kind: b.kind,
    value: b.kind === 'visitor' ? shortId(b.value) : b.value,
    key: b.kind === 'visitor' ? b.value : undefined,
    scope: b.scope, until: b.until_ms, reason: b.reason || '', source: b.source,
    created: b.created_ms, hits: b.hits || 0, lastHit: b.last_hit_ms || null,
    expired: b.until_ms !== null && b.until_ms <= now,
  };
}

function router() {
  const r = express.Router();

  r.get('/', (req, res) => {
    const now = Date.now();
    const hours = n(req.query.hours, 6, 1, 72);
    const since = now - hours * 3600 * 1000;
    const rows = db.prepare(`
      SELECT visitor, ip, action, outcome, at_ms, detail, ua FROM visitor_activity
      WHERE at_ms >= ? ORDER BY at_ms DESC LIMIT 20000`).all(since);
    const byVisitor = new Map();
    const ipVisitors = new Map();
    // ip → country code, and per country who came and how many actions. An
    // action counts for the IP it came from.
    const countries = {};
    const where = (ip) => (ip in countries ? countries[ip] : (countries[ip] = countryOf(ip)));
    const perCountry = new Map();
    for (const a of rows) {
      const code = where(a.ip || '');
      let pc = perCountry.get(code);
      if (!pc) { pc = { code, who: new Set(), actions: 0 }; perCountry.set(code, pc); }
      pc.who.add(a.visitor || ('ip:' + a.ip));
      if (a.action !== 'page') pc.actions++;
      const k = a.visitor || ('ip:' + a.ip);
      let v = byVisitor.get(k);
      if (!v) {
        v = { key: a.visitor || '', id: a.visitor ? shortId(a.visitor) : '', ips: [], last: a.at_ms, first: a.at_ms, counts: {}, turnedAway: 0, lastAction: a.action, lastDetail: a.detail, ua: a.ua };
        byVisitor.set(k, v);
      }
      v.first = a.at_ms;
      if (a.ip && !v.ips.includes(a.ip) && v.ips.length < 5) v.ips.push(a.ip);
      if (a.action !== 'page') v.counts[a.action] = (v.counts[a.action] || 0) + 1;
      if (a.outcome !== 'ok') v.turnedAway++;
      if (a.ip && a.visitor) {
        let s = ipVisitors.get(a.ip);
        if (!s) { s = new Set(); ipVisitors.set(a.ip, s); }
        s.add(a.visitor);
      }
    }
    const blocks = db.prepare(`SELECT * FROM visitor_blocks ORDER BY (until_ms IS NULL OR until_ms > ?) DESC, id DESC LIMIT 300`).all(now);
    const active = blocks.filter(b => b.until_ms === null || b.until_ms > now);
    const visitors = Array.from(byVisitor.values())
      .sort((a, b) => b.last - a.last).slice(0, 300)
      .map(v => {
        const actions = Object.values(v.counts).reduce((s, x) => s + x, 0);
        const blockedBy = active.find(b => (b.kind === 'visitor' && b.value === v.key) || (b.kind === 'ip' && v.ips.some(ip => ipMatches(ip, b.value))));
        return Object.assign(v, {
          actions,
          sharedIp: v.ips.reduce((m, ip) => Math.max(m, (ipVisitors.get(ip) || new Set()).size), 0),
          blocked: blockedBy ? blockView(blockedBy, now) : null,
        });
      });
    for (const b of blocks) if (b.kind === 'ip') where(String(b.value).split('/')[0]);
    const byCountry = [...perCountry.values()]
      .map(c => ({ code: c.code, visitors: c.who.size, actions: c.actions }))
      .sort((a, b) => !a.code - !b.code || b.actions - a.actions || b.visitors - a.visitors); // unknown last
    // A hint when every visitor seems to come from the proxy or the LAN:
    // the real IPs aren't reaching ShowPilot, so IP blocks would hit everyone.
    const ips = new Set(rows.map(a => a.ip).filter(Boolean));
    const ipHint = (ips.size === 1 && byVisitor.size >= 3) || (ips.size > 0 && [...ips].every(isPrivateIp) && byVisitor.size >= 3)
      ? 'Every visitor shows the same or a local IP address, so IP blocks would block everyone. Visitor blocks still work. If you use a reverse proxy other than a Cloudflare tunnel, set trustProxy in config.js.'
      : '';
    const legacy = legacyRules().map(l => ({ value: l.rule.text }));
    res.json({ hours, now, visitors, blocks: blocks.map(b => blockView(b, now)), legacy, settings: settings(), ipHint, countries, byCountry });
  });

  r.get('/activity', (req, res) => {
    const key = String(req.query.key || '');
    const ip = String(req.query.ip || '');
    let rows;
    if (/^[0-9a-f]{16}$/.test(key)) rows = db.prepare(`SELECT at_ms, ip, action, detail, outcome FROM visitor_activity WHERE visitor = ? ORDER BY at_ms DESC LIMIT 100`).all(key);
    else if (ip) rows = db.prepare(`SELECT at_ms, visitor, ip, action, detail, outcome FROM visitor_activity WHERE ip = ? ORDER BY at_ms DESC LIMIT 100`).all(ip)
      .map(a => Object.assign(a, { visitor: shortId(a.visitor) }));
    else return res.status(400).json({ error: 'Pick a visitor or an IP.' });
    res.json({ activity: rows.map(a => Object.assign(a, { country: countryOf(a.ip) })) });
  });

  // Take a visitor (or an IP's visitor-less rows) off the list by deleting
  // its recorded activity. Blocks stay; a blocked visitor that comes back
  // shows up again.
  r.delete('/activity', (req, res) => {
    const key = String(req.query.key || '');
    const ip = String(req.query.ip || '');
    let n;
    if (/^[0-9a-f]{16}$/.test(key)) n = db.prepare(`DELETE FROM visitor_activity WHERE visitor = ?`).run(key).changes;
    else if (ip) n = db.prepare(`DELETE FROM visitor_activity WHERE ip = ? AND (visitor IS NULL OR visitor = '')`).run(ip).changes;
    else return res.status(400).json({ error: 'Pick a visitor or an IP.' });
    res.json({ ok: true, removed: n });
  });

  r.post('/block', (req, res) => {
    const b = req.body || {};
    const until_ms = untilFor(b.duration);
    if (until_ms === undefined) return res.status(400).json({ error: 'Pick how long: 1 hour, tonight or forever.' });
    const scope = b.scope === 'page' ? 'page' : 'actions';
    const reason = typeof b.reason === 'string' ? b.reason : '';
    const made = [];
    if (b.visitor) {
      const key = String(b.visitor);
      if (!/^[0-9a-f]{16}$/.test(key)) return res.status(400).json({ error: 'That visitor ID is not valid.' });
      made.push(addBlock({ kind: 'visitor', value: key, scope, until_ms, reason }));
    }
    if (b.ip) {
      const rule = parseRule(b.ip);
      if (!rule) return res.status(400).json({ error: 'That IP address or range is not valid.' });
      if (rule.bits < (rule.fam === 4 ? 16 : 32)) return res.status(400).json({ error: 'That range is too wide. Use /16 or narrower (IPv6: /32 or narrower).' });
      if (ipMatches(clientIp(req), rule)) return res.status(400).json({ error: "That would block you too (it's your own IP address)." });
      made.push(addBlock({ kind: 'ip', value: rule.text, scope, until_ms, reason }));
    }
    if (!made.length) return res.status(400).json({ error: 'Nothing to block.' });
    const kicked = scope === 'page' ? kick(req.app.get('io')) : 0;
    res.json({ ok: true, ids: made, kicked });
  });

  r.delete('/block/:id', (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Bad id' });
    db.prepare(`DELETE FROM visitor_blocks WHERE id = ?`).run(id);
    invalidate();
    res.json({ ok: true });
  });

  r.put('/settings', (req, res) => {
    const b = req.body || {};
    const up = {};
    if ('enabled' in b) up.spam_guard_enabled = b.enabled ? 1 : 0;
    if ('actions' in b) up.spam_guard_actions = n(b.actions, 30, 3, 1000);
    if ('windowSec' in b) up.spam_guard_window_sec = n(b.windowSec, 120, 10, 3600);
    if ('blockMin' in b) up.spam_guard_block_min = n(b.blockMin, 30, 1, 1440);
    if ('ipEnabled' in b) up.spam_guard_ip_enabled = b.ipEnabled ? 1 : 0;
    if ('ipIds' in b) up.spam_guard_ip_ids = n(b.ipIds, 15, 3, 500);
    if ('ipBlockMin' in b) up.spam_guard_ip_block_min = n(b.ipBlockMin, 15, 1, 1440);
    updateConfig(up);
    res.json({ ok: true, settings: settings() });
  });

  return r;
}

module.exports = { check, pageBlocked, kick, BLOCKED_PAGE, BLOCKED_MSG, keyFor, shortId, untilFor, findBlock, router, ACTIONS, _reset() { perVisitor.clear(); perIp.clear(); lastPageLog.clear(); invalidate(); } };
