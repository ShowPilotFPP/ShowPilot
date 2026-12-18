// ShowPilot — the viewer's visitor ID (v0.33.288-beta.1+).
//
// Every phone gets a random ID in an httpOnly cookie
// (<sessionCookieName>_viewer). Votes, requests, listeners and blocks all
// key on it. Since beta.2 the cookie is signed:
//
//   <32 hex id>.<16 hex HMAC of the id>
//
// so an ID can't be made up: a script that invents IDs to look like many
// different phones gets a fresh signed one instead, and the spam guard
// (lib/visitor-guard.js) still counts it from its IP.
//
// The ID is also mirrored in the page's localStorage (rf-compat.js stores
// the heartbeat's `vt`), and sent back in an X-SP-Viewer header, so
// clearing cookies alone doesn't give a phone a new identity.
//
// Unsigned IDs from before beta.2 keep working (and get signed) only if this
// server has seen them before, so nobody's vote or request is lost
// mid-season.
//
//   peek(req)         the ID, or null; never sets a cookie
//   ensure(req, res)  the ID, making or upgrading the cookie as needed
//   signed(id)        the cookie value for an ID (what the page mirrors)

const crypto = require('crypto');
const config = require('./config-loader');

const COOKIE = () => config.sessionCookieName + '_viewer';
const ID_RE = /^[0-9a-f]{32}$/;
const SIGNED_RE = /^([0-9a-f]{32})\.([0-9a-f]{16})$/;
const MAX_AGE = 1000 * 60 * 60 * 24 * 365;

let secret = null;
function getSecret() {
  if (secret) return secret;
  const { db } = require('./db');
  db.exec(`CREATE TABLE IF NOT EXISTS visitor_guard_meta (key TEXT PRIMARY KEY, value TEXT)`);
  const row = db.prepare(`SELECT value FROM visitor_guard_meta WHERE key = 'token_secret'`).get();
  if (row && row.value) { secret = row.value; return secret; }
  const s = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT OR IGNORE INTO visitor_guard_meta (key, value) VALUES ('token_secret', ?)`).run(s);
  secret = db.prepare(`SELECT value FROM visitor_guard_meta WHERE key = 'token_secret'`).get().value;
  return secret;
}

function sig(id) {
  return crypto.createHmac('sha256', getSecret()).update(id).digest('hex').slice(0, 16);
}
function signed(id) { return id + '.' + sig(id); }

function verify(value) {
  const m = SIGNED_RE.exec(String(value || ''));
  if (!m) return null;
  const want = Buffer.from(sig(m[1]));
  const got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? m[1] : null;
}

// An unsigned pre-beta.2 ID counts only if this server already knows it.
function knownLegacy(id) {
  if (!ID_RE.test(id)) return false;
  try {
    const { db } = require('./db');
    const q = (sql) => { try { return !!db.prepare(sql).get(id); } catch (_) { return false; } };
    return q(`SELECT 1 FROM active_viewers WHERE viewer_token = ? LIMIT 1`)
        || q(`SELECT 1 FROM vote_log WHERE viewer_token = ? LIMIT 1`)
        || q(`SELECT 1 FROM jukebox_queue WHERE viewer_token = ? LIMIT 1`);
  } catch (_) { return false; }
}

function cookieValue(req) {
  return (req && req.cookies && req.cookies[COOKIE()]) || '';
}
function headerValue(req) {
  const v = req && req.headers && req.headers['x-sp-viewer'];
  return String(Array.isArray(v) ? v[0] : (v || '')).slice(0, 64);
}

function setCookie(req, res, id) {
  if (!res || res.headersSent) return;
  res.cookie(COOKIE(), signed(id), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !!req.secure,
    maxAge: MAX_AGE,
  });
}

// Works out the ID without changing anything. `fix` says what ensure()
// would need to write back.
function resolve(req) {
  if (req && req._spViewer) return req._spViewer;
  const c = cookieValue(req);
  let out = null;
  const fromCookie = verify(c);
  if (fromCookie) out = { id: fromCookie, fix: false };
  else if (ID_RE.test(c) && knownLegacy(c)) out = { id: c, fix: true };
  else {
    const fromHeader = verify(headerValue(req));
    if (fromHeader) out = { id: fromHeader, fix: true };
  }
  if (out && req) req._spViewer = out;
  return out;
}

function peek(req) {
  const r = resolve(req);
  return r ? r.id : null;
}

function ensure(req, res) {
  let r = resolve(req);
  if (!r) {
    r = { id: crypto.randomBytes(16).toString('hex'), fix: true };
    if (req) req._spViewer = r;
  }
  if (r.fix) { setCookie(req, res, r.id); r.fix = false; }
  return r.id;
}

module.exports = { peek, ensure, signed, verify, COOKIE, init: getSecret };
