// ============================================================
// ShowPilot install counter
// ============================================================
// Small Node app that receives a once-a-day "I'm running" check-in from
// each ShowPilot install and shows how many are running. ShowPilot-Lite
// is retired: its check-ins are accepted and dropped, and its old records
// are removed on start.
// Meant to sit behind a Cloudflare Tunnel (see README.md).
//
// What a check-in contains:  a random install ID, the product name, the
//                            version, and the owner's map choice:
//                            off | country | region | city.
// What we store:             a SHA-256 hash of the ID, product, version,
//                            last-seen date, and — ONLY at the level the
//                            owner opted into — country, state and town,
//                            read from Cloudflare's visitor-location
//                            headers. The install never sends a location.
// What we never store:       IP addresses, show names, URLs, anything else.
// What we send back:         nothing (204 No Content).
//
// The same app also hosts the ShowPilot app's nearby-shows directory
// (directory.js): a separate, opt-in list that only shows whose owner
// turned on app listing check in to. See directory.js for what it keeps.
// ============================================================
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const Database = require('better-sqlite3');
const { createDirectory } = require('./directory');
const { createSync } = require('./sync');
const { createAdminAuth } = require('./admin-auth');
const { createSupport } = require('./support');

const PORT = Number(process.env.PORT || 3040);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STATS_KEY = process.env.STATS_KEY || ''; // set to make the stats page private (?key=...)

const PRODUCTS = ['showpilot'];
const RETIRED = ['showpilot-lite']; // still answered 204, never stored
const LEVELS = new Set(['off', 'country', 'region', 'city']);
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,5}(-[0-9A-Za-z.]{1,20})?$/;
const DAY = 86400;
const ACTIVE_DAYS = 30;
const FORGET_AFTER_DAYS = 400; // seasonal shows come back each year; forget after ~13 months

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'installs.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS installs (
  id_hash    TEXT PRIMARY KEY,
  product    TEXT NOT NULL,
  version    TEXT,
  country    TEXT,      -- level: country, region, city
  region     TEXT,      -- level: region, city
  city       TEXT,      -- level: city
  lat        REAL,      -- level: city, rounded to ~10 km
  lon        REAL,
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_installs_last_seen ON installs(last_seen);
CREATE TABLE IF NOT EXISTS daily (
  day     TEXT NOT NULL,
  product TEXT NOT NULL,
  active  INTEGER NOT NULL,
  PRIMARY KEY (day, product)
);
`);

// Retired products: forget their installs and trend lines.
db.prepare(`DELETE FROM installs WHERE product NOT IN (${PRODUCTS.map(() => '?').join(',')})`).run(...PRODUCTS);
db.prepare(`DELETE FROM daily WHERE product NOT IN (${PRODUCTS.map(() => '?').join(',')}, 'master')`).run(...PRODUCTS);

// Update channel, from the version alone (nothing extra is sent):
// 1.2.3-master.4 = Master, 1.2.3-beta.4 = Beta, 1.2.3 = Stable.
function channelOf(v) {
  if (/-master\./.test(v || '')) return 'master';
  if (/-beta/.test(v || '')) return 'beta';
  return 'stable';
}
// Newer-than for versions: X.Y.Z, then the -master.N / -beta.N number
// (a plain release is newer than its own -master/-beta builds).
function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-[A-Za-z]+\.?(\d+)?)?/.exec(v || '');
  if (!m) return null;
  const pre = /-/.test(v) ? Number(m[4] || 0) : Infinity;
  return [Number(m[1]), Number(m[2]), Number(m[3]), pre];
}
function newer(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x) return false; if (!y) return true;
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const upsert = db.prepare(`
  INSERT INTO installs (id_hash, product, version, country, region, city, lat, lon, first_seen, last_seen)
  VALUES (@id_hash, @product, @version, @country, @region, @city, @lat, @lon, @now, @now)
  ON CONFLICT(id_hash) DO UPDATE SET product = @product, version = @version, country = @country,
    region = @region, city = @city, lat = @lat, lon = @lon, last_seen = @now`);

// Cloudflare headers may be percent-encoded for non-ASCII names.
function header(req, name) {
  const v = req.get(name);
  if (typeof v !== 'string' || !v.trim()) return null;
  let t = v.trim();
  try { t = decodeURIComponent(t); } catch { /* keep raw */ }
  return t.slice(0, 80) || null;
}

function locationFor(req, level) {
  const out = { country: null, region: null, city: null, lat: null, lon: null };
  if (level === 'off') return out;
  const c = (req.get('cf-ipcountry') || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c) || c === 'XX' || c === 'T1') return out;
  out.country = c;
  if (level === 'region' || level === 'city') out.region = header(req, 'cf-region');
  if (level === 'city') {
    out.city = header(req, 'cf-ipcity');
    const la = Number(req.get('cf-iplatitude')), lo = Number(req.get('cf-iplongitude'));
    if (out.city && Number.isFinite(la) && Number.isFinite(lo) && (la || lo)) {
      out.lat = Math.round(la * 10) / 10; out.lon = Math.round(lo * 10) / 10;
    } else { out.lat = out.lon = null; }
  }
  return out;
}

function snapshot() {
  const now = Math.floor(Date.now() / 1000);
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  const rows = db.prepare('SELECT product, COUNT(*) AS n FROM installs WHERE last_seen >= ? GROUP BY product').all(now - ACTIVE_DAYS * DAY);
  const put = db.prepare('INSERT OR REPLACE INTO daily (day, product, active) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const p of PRODUCTS) { const r = rows.find(x => x.product === p); put.run(day, p, r ? r.n : 0); }
    put.run(day, 'master', db.prepare("SELECT COUNT(*) AS n FROM installs WHERE last_seen >= ? AND version LIKE '%-master.%'").get(now - ACTIVE_DAYS * DAY).n);
    db.prepare('DELETE FROM installs WHERE last_seen < ?').run(now - FORGET_AFTER_DAYS * DAY);
  })();
  directory.cleanup();
}

function getStats() {
  const now = Math.floor(Date.now() / 1000);
  const since30 = now - ACTIVE_DAYS * DAY;
  const products = Object.fromEntries(PRODUCTS.map(p => [p, 0]));
  for (const r of db.prepare('SELECT product, COUNT(*) AS n FROM installs WHERE last_seen >= ? GROUP BY product').all(since30)) products[r.product] = r.n;
  // Channels and "up to date": the newest version seen on each channel
  // counts as that channel's latest.
  const channels = { stable: 0, master: 0, beta: 0 };
  const latest = {};
  const byVersion = db.prepare("SELECT version, COUNT(*) AS n FROM installs WHERE last_seen >= ? AND version IS NOT NULL GROUP BY version").all(since30);
  for (const r of byVersion) {
    const c = channelOf(r.version); channels[c] += r.n;
    if (!latest[c] || newer(r.version, latest[c])) latest[c] = r.version;
  }
  const upToDate = byVersion.reduce((a, r) => a + (latest[channelOf(r.version)] === r.version ? r.n : 0), 0);
  const countries = {}; let countryHidden = 0;
  for (const r of db.prepare("SELECT COALESCE(country, '') AS country, COUNT(*) AS n FROM installs WHERE last_seen >= ? GROUP BY country ORDER BY n DESC").all(since30)) {
    if (r.country) countries[r.country] = r.n; else countryHidden += r.n;
  }
  return {
    generatedAt: new Date(now * 1000).toISOString(),
    activeDays: ACTIVE_DAYS,
    active: Object.values(products).reduce((a, b) => a + b, 0),
    activeLast7Days: db.prepare('SELECT COUNT(*) AS n FROM installs WHERE last_seen >= ?').get(now - 7 * DAY).n,
    seenThisYear: db.prepare('SELECT COUNT(*) AS n FROM installs').get().n,
    products,
    channels,
    latest,
    upToDate,
    withVersion: byVersion.reduce((a, r) => a + r.n, 0),
    versions: db.prepare("SELECT product, COALESCE(version, 'unknown') AS version, COUNT(*) AS n FROM installs WHERE last_seen >= ? GROUP BY product, version ORDER BY n DESC").all(since30),
    countries,
    countryHidden,
    regions: db.prepare('SELECT country, region, COUNT(*) AS n FROM installs WHERE last_seen >= ? AND region IS NOT NULL GROUP BY country, region ORDER BY n DESC').all(since30),
    towns: db.prepare('SELECT country, region, city, ROUND(AVG(lat), 1) AS lat, ROUND(AVG(lon), 1) AS lon, COUNT(*) AS n FROM installs WHERE last_seen >= ? AND city IS NOT NULL AND lat IS NOT NULL GROUP BY country, region, city ORDER BY n DESC').all(since30),
    trend: db.prepare('SELECT day, product, active FROM daily WHERE day >= ? ORDER BY day').all(new Date((now - 365 * DAY) * 1000).toISOString().slice(0, 10)),
    appShows: directory.counts(),
  };
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false); // we never look at the client IP

// sync.showpilot.dev points at this same service, but only for the app sync
// handoff: the /sync page, the result calls, the show lookup the app does
// and the app-link files. Everything else (the installs page, stats, admin,
// the directory) answers only on the other names, so sync.showpilot.dev never
// shows the installs page. SHOWPILOT_SYNC_HOSTS: comma-separated names.
const SYNC_HOSTS = String(process.env.SHOWPILOT_SYNC_HOSTS || 'sync.showpilot.dev')
  .split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
const SYNC_PATHS = [/^\/sync\/?$/, /^\/sync\//, /^\/api\/sync\/[^/]+$/, /^\/api\/shows\/lookup$/,
  /^\/\.well-known\/apple-app-site-association$/, /^\/\.well-known\/assetlinks\.json$/,
  /^\/favicon\.(svg|ico|png)$/, /^\/apple-touch-icon\.png$/]; // the /sync page's logo and icons
app.use((req, res, next) => {
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  if (!SYNC_HOSTS.includes(host)) {
    // The /sync page lives on sync.showpilot.dev only; old links to it on
    // this name (web players from before the move) are sent there. The
    // result and lookup calls still answer here for app builds from before
    // the move.
    if ((req.path === '/sync' || req.path.startsWith('/sync/')) && (req.method === 'GET' || req.method === 'HEAD')) {
      return res.redirect(301, 'https://' + SYNC_HOSTS[0] + req.originalUrl);
    }
    return next();
  }
  if (SYNC_PATHS.some(re => re.test(req.path))) return next();
  if (req.method === 'GET' && req.path === '/') return res.redirect(302, 'https://showpilot.dev/');
  res.status(404).send('Not found');
});

// Support reports' own hostname answers only POST /api/support.
const SUPPORT_HOST = (process.env.SUPPORT_HOST || 'logs.showpilot.dev').toLowerCase();
app.use((req, res, next) => {
  if (String(req.hostname || '').toLowerCase() !== SUPPORT_HOST) return next();
  if (req.path === '/api/support') return next();
  res.status(404).type('text').send('Not found');
});
const support = createSupport(db);
app.use(support.router);

// ShowPilot app nearby-shows directory (opt-in listings only).
const directory = createDirectory(db);
app.use(directory.router);

// ShowPilot app sync handoff: the page someone without the app lands on.
app.use(createSync(db).router);

app.post('/ping', express.json({ limit: '1kb' }), (req, res) => {
  const b = req.body || {};
  const id = String(b.id || '').toLowerCase();
  const product = String(b.product || '');
  if (RETIRED.includes(product)) return res.status(204).end();
  if (!ID_RE.test(id) || !PRODUCTS.includes(product)) return res.status(400).end();
  const version = VERSION_RE.test(String(b.version || '')) ? String(b.version) : null;
  const level = LEVELS.has(b.location) ? b.location : 'off';
  const id_hash = crypto.createHash('sha256').update('showpilot-install:' + id).digest('hex');
  // Lowering or turning off the map option clears the extra detail on this check-in.
  upsert.run({ id_hash, product, version, ...locationFor(req, level), now: Math.floor(Date.now() / 1000) });
  res.status(204).end();
  pushSoon();
});

// ------------------------------------------------------------
// Live stats page: Server-Sent Events. Open pages get fresh numbers
// whenever an install checks in (bursts are combined into one push per
// second). A comment every 25 s keeps the connection open through
// Cloudflare.
// ------------------------------------------------------------
const MAX_LIVE = 500;
const liveClients = new Set();
let pushTimer = null;

function pushSoon() {
  if (pushTimer || liveClients.size === 0) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const data = 'event: stats\ndata: ' + JSON.stringify(getStats()) + '\n\n';
    for (const res of liveClients) res.write(data);
  }, 1000);
}

setInterval(() => { for (const res of liveClients) res.write(': ping\n\n'); }, 25000).unref();

function requireKey(req, res, next) {
  if (!STATS_KEY || req.query.key === STATS_KEY) return next();
  res.status(404).send('Not found');
}

app.get('/api/stats', requireKey, (req, res) => {
  res.set('Cache-Control', 'no-store').json(getStats());
});
app.get('/api/live', requireKey, (req, res) => {
  if (liveClients.size >= MAX_LIVE) return res.status(503).end();
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n');
  liveClients.add(res);
  req.on('close', () => liveClients.delete(res));
});
// ------------------------------------------------------------
// Directory admin: username + password (admin-auth.js). Off until a user
// is added on the server with `node admin-user.js add <name>`.
// ------------------------------------------------------------
const adminAuth = createAdminAuth(db);
app.use('/api/admin', adminAuth.router);
app.use('/api/admin', adminAuth.requireSession, directory.adminRouter);
app.use('/api/admin', adminAuth.requireSession, support.adminRouter);
app.get('/admin', (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  if (!adminAuth.hasUsers()) return res.status(404).type('text').send('The admin page is off until an admin user exists. On the server, in this app\'s folder, run:  node admin-user.js add <username>');
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});

app.get('/', requireKey, (req, res) => {
  res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.use(express.static(path.join(__dirname, 'public'), { index: false, maxAge: '1d' }));
app.use((req, res) => res.status(404).send('Not found'));

// Daily totals for the trend line: once at start, then every 6 hours
// (the row for today is simply replaced).
snapshot();
setInterval(() => { snapshot(); pushSoon(); }, 6 * 60 * 60 * 1000).unref();

app.listen(PORT, HOST, () => console.log(`ShowPilot install counter on http://${HOST}:${PORT}`));
