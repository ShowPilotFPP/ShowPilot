// ============================================================
// ShowPilot — Main server entry point
// ============================================================

const express = require('express');
const http = require('http');
const path = require('path');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const { Server } = require('socket.io');
const config = require('./lib/config-loader');
// Keep ShowPilot's log for Settings → Debug → Server log (v0.33.249+).
require('./lib/server-log').install(path.dirname(path.resolve(config.dbPath)), [config.showToken, config.jwtSecret]);
const { cleanupStaleViewers } = require('./lib/db');
// Register any pre-existing sequences.category text as categories (idempotent).
try { require('./lib/categories').seedFromSequences(); } catch (e) { console.warn('[categories] seed failed:', e.message); }

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  // Other sites may connect (no cookies sent cross-site); see the CORS note below.
  cors: { origin: true, credentials: false },
  // Tune for low-latency position updates
  pingInterval: 5000,
  pingTimeout: 10000,
  // Prefer WebSocket over polling for lower latency
  transports: ['websocket', 'polling'],
});

// Trust proxy: configurable so direct-exposure deployments aren't
// vulnerable to X-Forwarded-For spoofing while reverse-proxy deployments
// still get accurate client IPs. Default false in config.example.js —
// users behind a proxy must opt in. See config.example.js for details.
//
// `?? false` here protects users on older config.js files who haven't
// added this setting yet — they default to the secure choice.
app.set('trust proxy', config.trustProxy ?? false);
app.set('io', io);
require('./lib/live-announce').setIo(io);
// Phone listener count (v0.33.249+): tell admin pages when it changes.
require('./lib/listeners').start((count) => io.emit('listenersChanged', { count }));

// ============================================================
// Security headers via helmet
// ============================================================
// Helmet sets a sensible baseline of security headers:
//   - X-Content-Type-Options: nosniff   (prevents MIME-sniffing attacks)
//   - X-Frame-Options: SAMEORIGIN       (prevents clickjacking)
//   - Strict-Transport-Security         (when on HTTPS, forces future visits to be HTTPS)
//   - Referrer-Policy: no-referrer      (don't leak admin URLs to third parties)
//   - X-DNS-Prefetch-Control: off
//
// We disable contentSecurityPolicy because the viewer page renders
// user-authored templates that legitimately load fonts, images, and inline
// styles from anywhere. A strict CSP would break the whole point of
// custom templates. (We could add a more permissive CSP later, but that's
// a tuning exercise — for now, no CSP is safer than a wrong CSP.)
//
// crossOriginEmbedderPolicy is also off because it interferes with audio
// streaming and external embedded assets that user templates rely on.
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// CORS — other sites (the listen.showpilot.dev web player, a show owner's own
// site) may read the public viewer API. Never with the visitor's cookies: no
// Allow-Credentials, so a page elsewhere can't act with someone's admin or
// viewer session. ShowPilot's own pages are same-origin and don't need CORS;
// the FPP plugin talks to us server-side (showpilot_proxy.php).
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    // Custom response headers we want visible to cross-origin JS (the
    // browser hides non-default response headers from JS unless they
    // are in this list). X-Audio-Source surfaces "cache" vs "fpp" for
    // the viewer audio stream so admins can verify which path is being
    // used at runtime.
    res.header('Access-Control-Expose-Headers', 'X-Audio-Source');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// cookieParser must be installed BEFORE the backup router below, because
// requireAdmin needs req.cookies to verify the session JWT. We don't need
// cookieParser before plugin/viewer routes, but installing it once at
// the top is simpler than re-applying per-route.
app.use(cookieParser());

// Hosted mode (v0.33.278-master.6+). See lib/config-loader.js. These features
// manage the machine, which the host owns, so they answer as if absent.
if (config.hosted) {
  const HOSTED_OFF = [
    '/api/admin/updates',
    '/api/admin/cloudflared',
    '/api/setup/restore-from-backup',
    '/api/admin/tools/announcer/kokoro/install',
  ];
  app.use((req, res, next) => {
    const p = req.path.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/$/, '');
    if (p === '/api/admin/updates/notice') return res.json({ notice: null });
    if (p === '/api/setup/first-boot-status') return res.json({ firstBoot: false });
    if (HOSTED_OFF.some((b) => p === b || p.startsWith(b + '/'))) {
      return res.status(404).json({ error: 'Not available on hosted ShowPilot.' });
    }
    next();
  });
}

// Backup & restore API (v0.25.0+) — mounted BEFORE the global
// express.json() parser below, because backup files (with cover art)
// can run 5-50 MB and the default 1MB limit would reject them with an
// HTML 413 response. The backup router declares its own parser with a
// 100MB limit on its endpoints. Mounting here means we hit that parser
// first; the global parser never sees these requests.
//
// Why isn't the global limit just bigger? Because everywhere else in
// the app a 1MB request is comfortably above any legitimate use, and
// keeping that ceiling is a useful defense against accidental or
// adversarial blob uploads.
// For the icon that starts and stops ShowPilot (Windows and Mac installs).
if (!config.hosted) app.get('/api/local-status', require('./lib/local-status').handler);
const backupRouter = require('./routes/backup');
const adminRouter = require('./routes/admin');
app.use('/api/admin/backup', adminRouter.requireAdmin, backupRouter);
const express2 = require('express');
app.get('/api/setup/first-boot-status', backupRouter.firstBootStatusHandler);
app.post(
  '/api/setup/restore-from-backup',
  express2.json({ limit: '100mb' }),
  backupRouter.restoreFirstBootHandler
);

// The show display's settings hold the owner's own layouts (up to 1.5 MB of
// HTML and CSS together, beta.22): signed in only, then a bigger limit.
app.put('/api/admin/display', adminRouter.requireAdmin, express2.json({ limit: '4mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Simple request logging
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    if (config.logLevel === 'debug' || res.statusCode >= 400) {
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
    } else if (ms > 2000 && !req.longPoll) {
      // Log slow requests regardless of log level — helps diagnose
      // intermittent viewer page load delays (> 2s is never normal)
      console.warn(`[slow-request] ${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
    }
  });
  next();
});

// ============================================================
// Routes
// ============================================================

// Public unauthenticated endpoints (v0.31.0+) — currently just demo-status.
// Lives outside /api/plugin and /api/admin because it has neither bearer-token
// nor cookie auth. Read-only by design.
// GET /api/public/show-info for the ShowPilot app (lib/app-listing.js).
app.use(require('./lib/app-listing').router());
app.use('/api/public', require('./routes/public'));

// FPP plugin endpoints — mounted at /api/plugin for the ShowPilot plugin
app.use('/api/plugin', require('./routes/plugin'));

// Connecting a show player without copying the token (lib/pairing.js).
app.use('/api/pair', require('./lib/pairing').router());
app.use('/api/admin/setup', adminRouter.requireAdmin, require('./lib/setup').adminRouter());
app.use('/api/admin/pairing', adminRouter.requireAdmin, require('./lib/pairing').adminRouter());

// Home Assistant (v0.33.288-beta.22+, lib/integrations.js): status and the
// live viewer page, with keys of its own (Settings → Home Assistant).
app.use('/api/integration', require('./lib/integrations').router());
app.use('/api/admin/virtual', adminRouter.requireAdmin, require('./lib/virtual-show').adminRouter());
app.use('/api/admin/integrations', adminRouter.requireAdmin, require('./lib/integrations').adminRouter());

// Admin API (mount BEFORE /api/viewer to avoid prefix collisions).
// The backup router was already mounted above the global json parser —
// see the comment up there for why the order matters.
app.use('/api/admin', adminRouter);

// Visitors page: recent activity, blocks, spam guard (v0.33.288-beta.1+,
// lib/visitor-guard.js, public/admin/visitors.js).
app.use('/api/admin/visitors', adminRouter.requireAdmin, require('./lib/visitor-guard').router());

// Cloudflare Tunnel admin endpoints (v0.29.0+). Mounted as a sibling of
// /api/admin/backup. Auth applied at the mount point, same pattern as
// backup. See lib/cloudflared.js for the supervisor design — this is a
// child-process implementation rather than the systemd one used by
// ShowPilot-Lite, because main has to work in Docker too.
app.use('/api/admin/cloudflared', adminRouter.requireAdmin, require('./routes/cloudflared'));

// Tools → Audio Normalizer (main v0.33.232 / Lite v0.5.71). Admin-only,
// sibling mount like cloudflared. Upload bodies are streamed to disk by
// the route itself (the global json parser ignores non-JSON bodies).
app.use('/api/admin/tools/normalize', adminRouter.requireAdmin, require('./routes/normalize'));

// Tools → Announcements (beta v0.33.235-beta.1). Same mount pattern; uploads
// are streamed to disk by the route itself.
app.use('/api/admin/tools/announcer', adminRouter.requireAdmin, require('./routes/announcer'));

// In-app updater endpoints (v0.33.0+). Same sibling pattern as backup
// and cloudflared. The router itself handles the Docker/demoMode
// gating internally — it returns 503 with an explanation rather than
// being absent, so the UI can render an informative state.
app.use('/api/admin/updates', adminRouter.requireAdmin, require('./routes/updates'));

// Start background polling for new releases. Best-effort; if it
// errors we just don't update the cached "latest" until the next
// successful poll. Skipped when the updater is unavailable
// (Docker, demoMode) — we still want the UI to show "you're on
// vX.Y.Z" but no need to hit GitHub from those deployments.
const updater = require('./lib/updater');
if (!config.hosted && updater.isUpdaterAvailable()) {
  updater.startBackgroundPolling();
}

// Public viewer API
// Live announcements: the voice for phones listening (lib/live-announce.js).
// Public like the song stream; ids are random and expire with the announcement.
app.get('/api/announce/:id([a-f0-9]{16}).mp3', (req, res) => {
  const f = require('./lib/live-announce').phoneFile(req.params.id);
  if (!f) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=600');
  res.type('audio/mpeg');
  res.sendFile(f);
});
// Show display (v0.33.290-beta.6+, lib/show-display.js): state for the
// full-screen /display page, its QR code and background picture. A key in
// the address when the owner requires one. Not a viewer: nothing here is
// counted or can vote.
{
  const sd = require('./lib/show-display');
  const QRCode = require('qrcode');
  const r = express.Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    const s = sd.settings();
    if (!s.enabled) return res.status(404).json({ error: 'The show display is off.', off: true });
    const screen = sd.screenOf(req, s);
    if (screen === false) return res.status(403).json({ error: 'This screen needs the display link with its key.', needsKey: true });
    req.sdSettings = s;
    req.sdScreen = screen;
    next();
  });
  r.get('/state', (req, res) => res.json(sd.state(req, req.query.since, req.sdScreen)));
  // The owner's own layout (beta.20+), fetched when state's layoutRev changes.
  r.get('/layout', (req, res) => res.json(sd.layout(req.sdScreen)));
  // The playing song's lyric lines (beta.38), fetched when its version changes.
  r.get('/lyrics', (req, res) => { const d = sd.lyricLines(req.query.name); if (!d) return res.status(404).json({ error: 'No lyrics.' }); res.json(d); });
  r.get('/qr.svg', async (req, res) => {
    try {
      const svg = await QRCode.toString(sd.qrTarget(req, require('./lib/db').getConfig()), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } });
      res.type('image/svg+xml').send(svg);
    } catch (e) { res.status(500).end(); }
  });
  r.get('/background', (req, res) => {
    const f = sd.backgroundFile();
    if (!f) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=86400');
    res.sendFile(f);
  });
  app.use('/api/display', r);
}
// Virtual show (lib/virtual-show.js): the lights drawn on a page of their own.
app.use('/api/virtual', require('./lib/virtual-show').publicRouter());
app.use('/api', require('./routes/viewer'));

// ============================================================
// PWA install support (v0.23.0+)
// ============================================================
// Browsers look for /manifest.json (or one referenced via
// <link rel="manifest">) and /sw.js (service worker) at predictable
// paths. We expose: /admin-manifest.json, /viewer-manifest.json,
// /admin-icon, /viewer-icon, /sw.js. The HTML pages reference
// whichever manifest applies.
//
// All routes are gated by per-show config so installs only become
// available when the admin opts in. Admin uses fixed branding;
// viewer is configurable.
//
// IMPORTANT for installability: Android and iOS browsers will
// degrade to "shortcut to webpage" (instead of real PWA install)
// if any of these fail:
//   1. Service worker missing or has no real fetch handler
//   2. Icons can't be fetched as real images (data: URLs are
//      inconsistent across mobile browsers)
//   3. Manifest doesn't have a 192px AND 512px icon entry
// We address all three: SW responds to fetch for start_url, icons
// served as real URLs (not data: URLs even though we STORE them
// as base64 in the DB), and we declare multiple icon sizes even
// though the source image is the same — Android's installability
// check looks for these specific sizes.

// Service worker — minimal but with a real fetch handler. Mobile
// Chrome's installability check requires the SW to actually handle
// fetches for the start_url; an empty handler doesn't qualify.
// We just pass through every request (network-first, no caching),
// which satisfies the criteria without changing actual network behavior.
const PWA_SERVICE_WORKER = `
// SW v2 (v0.33.143): for HTML navigations, force network revalidation
// to defeat browser heuristic caching of the viewer page. Other request
// types (images, JS, CSS) pass through with default cache behavior.
self.addEventListener('install', (event) => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  // For navigation requests (the HTML page itself), force network
  // revalidation. This bypasses any stale browser-cached HTML left
  // over from before v0.33.143's Cache-Control fix landed.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req, { cache: 'reload' }).catch(() => {
      return new Response('Network error', { status: 503 });
    }));
    return;
  }
  // Everything else: pass through with default cache behavior.
  // Real fetch handler is required for PWA installability — Android
  // Chrome won't install pages whose SW lacks a fetch handler.
  event.respondWith(fetch(req).catch(() => {
    return new Response('Network error', { status: 503 });
  }));
});
`;
app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  // Service-Worker-Allowed lets us register an /sw.js with broader
  // scope (root). Without this, /sw.js could only control /sw-scoped
  // requests. We want it to claim the whole origin.
  res.setHeader('Service-Worker-Allowed', '/');
  res.send(PWA_SERVICE_WORKER);
});

// Helper: decode a stored data: URL back into raw image bytes plus
// content type. Returns null if no icon configured. The DB stores
// icons as data: URLs because that's the simplest upload path
// (single column, no separate file storage), but we serve them as
// real URLs because mobile browsers want fetchable image responses
// for installability.
function decodeStoredIcon(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  try {
    return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
  } catch {
    return null;
  }
}

// Serve the configured viewer icon as a real image URL. Mobile
// browsers that wouldn't accept data: URLs in manifest icons see
// this as a normal image response and accept it.
//
// When the user has uploaded an icon (stored as data: URL in DB),
// we decode and serve the bytes with the correct Content-Type.
// When no icon is configured, fall back to the bundled SVG monogram —
// served directly as image/svg+xml rather than redirecting to a
// favicon.ico that may or may not exist. SVG is a valid format for
// PWA manifest icons in modern browsers (Chrome 87+, Safari 17+).
// PWA fallback icon — bundled SVG monogram, loaded once at startup.
// Read from disk synchronously here (only happens at module load) so
// the route handler doesn't pay per-request file I/O. Buffer is held
// in memory; tiny (under 1KB).
const fs = require('fs');
const FALLBACK_ICON_SVG = (() => {
  try {
    return fs.readFileSync(path.join(__dirname, 'public/favicons/favicon-monogram.svg'));
  } catch {
    // If the file ever goes missing, return a tiny inline SVG so the
    // route doesn't break. Better to serve a generic icon than 404.
    // This is the simplified ShowPilot mark — same shape as the favicon
    // file, so the fallback looks identical to the normal path.
    return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><g transform="translate(16 16) scale(0.30)"><rect x="-5" y="-46" width="10" height="10" rx="2" fill="#F4B942"/><rect x="36" y="-5" width="10" height="10" rx="2" fill="#F4B942"/><rect x="-5" y="36" width="10" height="10" rx="2" fill="#F4B942"/><rect x="-46" y="-5" width="10" height="10" rx="2" fill="#F4B942"/><rect x="22" y="-32" width="8" height="8" rx="2" fill="#E94B7B"/><rect x="-30" y="-32" width="8" height="8" rx="2" fill="#E94B7B"/><rect x="22" y="24" width="8" height="8" rx="2" fill="#E94B7B"/><rect x="-30" y="24" width="8" height="8" rx="2" fill="#E94B7B"/><polygon points="-14,-18 -14,18 18,0" fill="#F4B942"/></g></svg>');
  }
})();

app.get('/viewer-icon', (req, res) => {
  const { getConfig } = require('./lib/db');
  const cfg = getConfig();
  const decoded = decodeStoredIcon(cfg.pwa_viewer_icon);
  if (!decoded) {
    // Serve the bundled SVG fallback directly. No redirect chain —
    // Android's installability check is fussy about icon fetches and
    // a redirect can sometimes confuse it.
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(FALLBACK_ICON_SVG);
  }
  res.setHeader('Content-Type', decoded.mime || 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(decoded.buffer);
});

// Search engines and link previews (lib/seo.js). The share picture is a
// file under data/share-image, served here so Facebook, iMessage and the
// like can fetch it by a plain URL (the ?v= in the page's og:image changes
// with every upload, so it can be cached).
app.get('/share-image', (req, res) => {
  const img = require('./lib/seo').shareImage(require('./lib/db').getConfig());
  if (!img) return res.status(404).send('No share picture set');
  res.setHeader('Content-Type', img.mime || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Facebook's crawler and other sites load this from their own servers.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', req.query.v ? 'public, max-age=86400' : 'no-cache');
  res.sendFile(img.file);
});
app.get('/robots.txt', (req, res) => {
  const seo = require('./lib/seo');
  const cfg = require('./lib/db').getConfig();
  res.type('text/plain');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(seo.robotsTxt(cfg, seo.siteBase(cfg, req)));
});
app.get('/sitemap.xml', (req, res) => {
  const seo = require('./lib/seo');
  const cfg = require('./lib/db').getConfig();
  res.type('application/xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(seo.sitemapXml(cfg, seo.siteBase(cfg, req)));
});

// Admin icon route — admin uses the bundled monogram SVG. Direct
// serving avoids the redirect-to-favicon.ico chain that was failing
// in v0.23.1 when no favicon.ico existed in the public root.
app.get('/admin-icon', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(FALLBACK_ICON_SVG);
});

app.get('/admin-manifest.json', (req, res) => {
  const { getConfig } = require('./lib/db');
  const cfg = getConfig();
  if (cfg.pwa_admin_enabled !== 1) {
    return res.status(404).send('Admin PWA install not enabled');
  }
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-cache');
  // Three icon entries: 192, 512, and any. Android Chrome's
  // installability check specifically looks for a 192x192 AND
  // a 512x512 icon. We declare both sizes pointing at the same
  // SVG (which scales perfectly) — browser uses the SVG for any
  // requested size, scaled losslessly. Type must be image/svg+xml
  // because the route serves SVG bytes; mismatched type causes
  // Android to reject the icon and fail installability.
  res.json({
    // The 'id' field is what browsers use to uniquely identify a PWA
    // for install purposes. Without distinct IDs, two manifests on
    // the same origin clash — the browser treats them as the same app
    // and refuses to install one if the other is already installed.
    // ParkHopper and similar multi-app sites work because each app
    // declares its own ID. The ID can be any string; convention is
    // a path-like value.
    id: '/admin',
    name: 'ShowPilot Admin',
    short_name: 'ShowPilot',
    start_url: '/admin/',
    scope: '/admin/',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/admin-icon', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
      { src: '/admin-icon', sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
      { src: '/admin-icon', sizes: '192x192', type: 'image/svg+xml', purpose: 'maskable' },
      { src: '/admin-icon', sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' },
    ],
  });
});

// Global CSS for viewer pages (v0.33.249+, GitHub #36). Linked by the
// renderer with ?v=<rev>, so it can be cached for a long time.
app.get('/viewer-global.css', (req, res) => {
  const cfg = require('./lib/db').getConfig();
  res.type('text/css');
  res.set('X-Content-Type-Options', 'nosniff');
  if (cfg.viewer_global_css_enabled === 0) { res.set('Cache-Control', 'no-store'); return res.send(''); }
  res.set('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.send(cfg.viewer_global_css || '');
});

// The badge designer's CSS (v0.33.291-beta.26, lib/badge-look.js), linked with
// ?v=<rev> like the global CSS.
app.get('/viewer-badges.css', (req, res) => {
  const cfg = require('./lib/db').getConfig();
  const look = require('./lib/badge-look');
  res.type('text/css');
  res.set('X-Content-Type-Options', 'nosniff');
  // Only the current version may be kept: a page asking for one that was just
  // replaced must not store the new one under the old address.
  res.set('Cache-Control', req.query.v && req.query.v === look.rev(cfg) ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.send(look.css(cfg));
});

app.get('/viewer-manifest.json', (req, res) => {
  const { getConfig } = require('./lib/db');
  const cfg = getConfig();
  if (cfg.pwa_viewer_enabled !== 1) {
    return res.status(404).send('Viewer PWA install not enabled');
  }
  const name = (cfg.pwa_viewer_name && cfg.pwa_viewer_name.trim())
    || cfg.show_name
    || 'Light Show';
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-cache');
  // Icon type must match what /viewer-icon actually serves.
  // - User uploaded an icon (data: URL): we extract the MIME from
  //   the data URL prefix; usually image/png, sometimes image/jpeg.
  // - No upload: we serve the SVG fallback as image/svg+xml.
  // Mismatch between manifest 'type' and actual Content-Type causes
  // Android Chrome to reject the icon and fail installability.
  let iconType = 'image/svg+xml';
  if (cfg.pwa_viewer_icon && cfg.pwa_viewer_icon.startsWith('data:')) {
    const m = cfg.pwa_viewer_icon.match(/^data:([^;]+);/);
    if (m) iconType = m[1];
  }
  res.json({
    // See admin manifest for the rationale on the 'id' field — it's
    // what lets the browser distinguish admin and viewer as separate
    // installable apps even though they share an origin.
    id: '/viewer',
    name,
    short_name: name.length > 12 ? name.slice(0, 12) : name,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/viewer-icon', sizes: '192x192', type: iconType, purpose: 'any' },
      { src: '/viewer-icon', sizes: '512x512', type: iconType, purpose: 'any' },
      { src: '/viewer-icon', sizes: '192x192', type: iconType, purpose: 'maskable' },
      { src: '/viewer-icon', sizes: '512x512', type: iconType, purpose: 'maskable' },
    ],
  });
});

// Viewer page at root — renders the active template through the RF-compatible renderer.
// Also serves /admin-preview (below) with req.spAdminPreview set.
async function serveViewerPage(req, res) {
  try {
    const { renderTemplate, getActiveTemplate } = require('./lib/viewer-renderer');
    const { db, getConfig, getNowPlaying, getNextUp } = require('./lib/db');
    const { logVisit } = require('./lib/visit-tracking');

    // Whole-page blocks (lib/visitor-guard.js, v0.33.288-beta.1+). Also notes
    // the page load on the admin Visitors page (once per visitor per 10 min).
    if (!req.query.preview) {
      const guard = require('./lib/visitor-guard');
      if (guard.pageBlocked(req, { log: true })) {
        res.set('Cache-Control', 'no-store');
        return res.status(403).type('html').send(guard.BLOCKED_PAGE);
      }
    }

    // Log this visit for analytics (skips bots and preview-mode requests).
    // Sets of_vid cookie on first visit.
    if (!req.spAdminPreview) logVisit(req, res, db, '/');

    // Preview mode: render against a specific template's draft_html (or html
    // if no draft). Used by the visual designer's live preview iframe.
    let tpl;
    if (req.query.preview) {
      const id = parseInt(req.query.preview, 10);
      if (Number.isFinite(id)) {
        const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
        if (row) tpl = { ...row, html: row.draft_html || row.html };
      }
    }
    if (!tpl) tpl = getActiveTemplate();
    // Admin preview (beta.21+, GitHub #127): only at /admin-preview (signed-in
    // admins, checked by that route). Shows the template marked for admin
    // preview (its latest edits, like the editor's preview) with a bar saying
    // so; with none marked, the live page with a bar saying that.
    let adminPreview = null;
    if (req.spAdminPreview) {
      const pvId = Number(getConfig().admin_preview_template_id) || 0;
      const row = pvId ? db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(pvId) : null;
      if (row && !row.is_active) {
        adminPreview = { name: row.name, liveName: tpl ? tpl.name : '' };
        tpl = { ...row, html: row.draft_html || row.html };
      } else {
        adminPreview = { none: true, liveName: tpl ? tpl.name : '' };
      }
    }
    if (!tpl) {
      return res.status(500).send('<h1>No active viewer template</h1><p>Set one in admin.</p>');
    }

    const cfg = getConfig();
    const nowPlaying = getNowPlaying();

    const sequences = db.prepare(`
      SELECT id, name, display_name, artist, category, extra_categories, image_url, badge, extra_badges,
             duration_seconds, votable, jukeboxable,
             last_played_at, plays_since_hidden, cooldown_minutes, cooldown, cooldown_cleared_at
      FROM sequences
      WHERE visible = 1 AND active = 1 AND is_psa = 0
      ORDER BY display_order, display_name
    `).all();

    const { bustSequenceCovers } = require('./lib/cover-art');
    const songBadges = require('./lib/song-tags').badgeFields(cfg);
    // Category view: drop disabled categories, group into category order.
    // Cooldown (v0.33.258): cooling-down songs are left out, or kept and
    // marked when the show keeps them on the page (same as /api/state). It
    // comes first: it goes by the song's main category, and the category view
    // may list a song under others too.
    const sequencesBusted = bustSequenceCovers(
      require('./lib/categories').applyCategoryView(require('./lib/cooldown').applyToList(sequences, cfg), cfg)
        .map(({ cooldown_minutes, cooldown, cooldown_cleared_at, extra_badges, extra_categories, ...rest }) => ({
          ...rest, ...songBadges({ badge: rest.badge, extra_badges }, rest.image_url),
          ...(cooldown && typeof cooldown === 'object' ? { cooldown } : {}),
        })));

    const voteCounts = db.prepare(`
      SELECT sequence_name, COUNT(*) AS count FROM votes
      WHERE round_id = ? GROUP BY sequence_name
    `).all(cfg.current_voting_round);

    // Race tap counts — only queried when race mode is active (cheap short-circuit)
    const raceTapCounts = cfg.viewer_control_mode === 'RACE'
      ? require('./lib/db').getRaceTapCounts()
      : [];

    const queue = db.prepare(`
      SELECT sequence_name, requested_at FROM jukebox_queue
      WHERE played = 0 ORDER BY requested_at ASC
    `).all();

    // Detect admin login so the viewer can render a small "Admin" pill
    // that takes logged-in admins back to the admin dashboard. Failing
    // verification (no cookie, expired, tampered) just leaves isAdmin
    // false — the pill silently doesn't render. The same flag turns off the
    // page's GPS prompt (signed-in admins skip the GPS check). Doesn't clear
    // a bad cookie; that's the admin auth path's job.
    const isAdmin = require('./lib/admin-session').isAdminRequest(req);

    // Now-playing timer (v0.32.9+) — same convention as /api/state. Look
    // up the now-playing sequence's duration directly so PSAs / hidden /
    // cooldown sequences also get a working timer. The renderer turns
    // this into the m:ss text inside the <span data-showpilot-timer>;
    // rf-compat takes over after page load.
    let nowPlayingStartedAtIso = null;
    let nowPlayingDurationSeconds = null;
    if (nowPlaying.sequence_name && nowPlaying.started_at) {
      nowPlayingStartedAtIso = nowPlaying.started_at.replace(' ', 'T') + 'Z';
      const npRow = db.prepare(
        `SELECT duration_seconds FROM sequences WHERE name = ? LIMIT 1`
      ).get(nowPlaying.sequence_name);
      if (npRow && npRow.duration_seconds) {
        nowPlayingDurationSeconds = npRow.duration_seconds;
      }
    }

    const nextUpName = getNextUp(cfg, nowPlaying.sequence_name || null);
    const { getSequenceLabel } = require('./lib/db');
    const html = renderTemplate(tpl, {
      config: cfg,
      sequences: sequencesBusted,
      voteCounts,
      raceTapCounts,
      queue,
      nowPlaying: nowPlaying.sequence_name,
      nextScheduled: nextUpName,
      // See getSequenceLabel: the playing song is often not in `sequences`.
      nowPlayingLabel: getSequenceLabel(nowPlaying.sequence_name),
      nextScheduledLabel: getSequenceLabel(nextUpName),
      nowPlayingStartedAtIso,
      nowPlayingDurationSeconds,
      isAdmin,
    });

    // Translation: if enabled and viewer's browser prefers a non-English
    // language, translate the rendered HTML before sending. Cache means only
    // the first visitor per language per template version pays the cost.
    // Preview mode skips translation so the designer sees the raw template.
    let finalHtml = html;
    if (!req.query.preview && cfg.translation_enabled === 1) {
      try {
        const { translateHtml, parseAcceptLanguage } = require('./lib/translator');
        const { createHash } = require('crypto');
        const langs = parseAcceptLanguage(req.headers['accept-language']);
        if (langs.length > 0) {
          // Key the cache on the raw template HTML, not the rendered HTML.
          // This gives one cache entry per template per language regardless
          // of mode/state/queue changes — the translated static text is the
          // same no matter what mode the show is in.
          const templateHash = createHash('sha256')
            .update(tpl.html || '')
            .digest('hex').slice(0, 16);
          finalHtml = await translateHtml(html, langs[0], tpl.id, cfg, templateHash);
        }
      } catch (e) {
        console.error('[viewer] translation error (serving original):', e.message);
      }
    }

    if (adminPreview) {
      const { escapeHtml } = require('./lib/viewer-renderer');
      const bar = `<div id="sp-admin-preview" role="status" style="position:fixed;left:12px;bottom:12px;z-index:2147483001;display:flex;gap:10px;align-items:center;max-width:calc(100vw - 96px);box-sizing:border-box;padding:8px 10px 8px 14px;border-radius:10px;background:#6d28d9;color:#fff;font:600 13px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35)">`
        + (adminPreview.none
          ? `<span>No page is set for admin preview, so this is the live page “${escapeHtml(adminPreview.liveName)}”.</span>`
          : `<span>Admin preview: “${escapeHtml(adminPreview.name)}”. Only signed-in admins can open this address; visitors see “${escapeHtml(adminPreview.liveName)}”.</span>`)
        + `<a href="/admin/?section=viewer" style="color:#fff;text-decoration:underline;white-space:nowrap">Change</a>`
        + `<button type="button" aria-label="Hide" onclick="this.parentNode.remove()" style="background:none;border:0;color:#fff;font-size:18px;line-height:1;cursor:pointer;padding:0 4px;min-height:0">×</button></div>`;
      finalHtml = finalHtml.includes('</body>') ? finalHtml.replace('</body>', bar + '</body>') : finalHtml + bar;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // The viewer page is dynamic per-request (current sequences, vote counts,
    // now-playing). Without explicit cache headers, browsers apply heuristic
    // caching based on Last-Modified — often hours. That meant deploys took
    // hours to reach existing visitors even after the server was patched.
    // \`no-cache\` tells the browser it MAY cache but MUST revalidate every
    // time, which gives the network round-trip back. Combined with the SW's
    // network-first passthrough, every page load reflects the current server
    // state without permanently caching.
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');

    // Source-obfuscation deterrent. Wraps the rendered HTML in a stub that:
    //   (1) Looks like nothing-to-see-here in view-source
    //   (2) Decodes and replaces the document body via JS at runtime
    //   (3) Disables Ctrl+U / Ctrl+Shift+I shortcuts and the right-click menu
    //
    // This is a DETERRENT, not real protection. Anyone with DevTools open
    // can see the live DOM, and the encoded payload is recoverable from
    // the network tab. The goal is just to discourage casual snooping —
    // someone hitting Ctrl+U expecting easy template theft sees a joke
    // page instead of the real source.
    //
    // Disabled by default. Admin toggles in Settings → Interaction Safeguards
    // (or whichever section). Skipped automatically for the preview iframe so
    // the visual designer keeps working.
    // Search and link-preview tags (lib/seo.js): description, Open Graph
    // (Facebook, iMessage, Discord…), structured data for Google. Added after
    // translation so they're never sent to the translator; the template's
    // own tags win.
    if (!req.query.preview) {
      try {
        const seo = require('./lib/seo');
        finalHtml = seo.injectHead(finalHtml, cfg, seo.siteBase(cfg, req));
      } catch (e) {
        console.error('[viewer] search/preview tags error (serving without):', e.message);
      }
    }

    if (cfg.viewer_source_obfuscate === 1 && !req.query.preview) {
      const seo = require('./lib/seo');
      res.send(buildObfuscationStub(finalHtml, seo.stubHead(finalHtml), seo.stubAbout(finalHtml, cfg)));
    } else {
      res.send(finalHtml);
    }
  } catch (err) {
    console.error('Error rendering viewer page:', err);
    // Don't leak err.message to the public-facing viewer — error messages
    // can contain template paths, regex internals, or other implementation
    // details. Server admin sees the full error in stdout; viewer sees a
    // generic page. The "request ID" doesn't actually reference anything
    // we log (we don't generate IDs) but gives the user something useful
    // to mention if they report it.
    res.status(500).send(
      '<!doctype html><html><head><title>Error</title>' +
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>body{font-family:system-ui,sans-serif;text-align:center;padding:3rem 1rem;color:#333}' +
      'h1{font-size:1.5rem;margin-bottom:0.5rem}p{color:#666;max-width:480px;margin:0.5rem auto}</style>' +
      '</head><body>' +
      '<h1>Sorry — we hit an error rendering this page.</h1>' +
      '<p>The show server logged the details. Please try again in a moment.</p>' +
      '</body></html>'
    );
  }
}
app.get('/', serveViewerPage);
// Show display (v0.33.290-beta.6+): the page itself; it asks /api/display/state
// whether it's on and whether its key is right.
app.get('/display', (req, res) => {
  // Shown in a frame on another site (beta.91, GitHub #157): only when the
  // owner turned it on and listed the sites. This page only; every other
  // page keeps X-Frame-Options: SAMEORIGIN.
  try {
    const fh = require('./lib/show-display').frameHeaders();
    if (fh) { res.removeHeader('X-Frame-Options'); res.set('Content-Security-Policy', fh.csp); }
  } catch (_) { /* keep the default */ }
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  res.sendFile(path.join(__dirname, 'public', 'display.html'));
});
// Virtual show: the page itself; /api/virtual/state decides who may watch.
app.get('/virtual', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  res.sendFile(path.join(__dirname, 'public', 'virtual.html'));
});
// Admin preview (v0.33.288-beta.21+, GitHub #127): its own address, only for
// signed-in admins; anyone else goes to the normal page. The show's normal
// address always shows the live template, admins included.
app.get('/admin-preview', (req, res) => {
  if (!require('./lib/admin-session').isAdminRequest(req)) return res.redirect(302, '/');
  req.spAdminPreview = true;
  res.set('X-Robots-Tag', 'noindex');
  return serveViewerPage(req, res);
});

// Stub HTML used when viewer_source_obfuscate is enabled. html is the
// rendered page, sent scrambled (lib/page-stub.js); runtime JS decodes it and
// replaces the document. The loading screen only shows when that takes over
// a second. headTags and about come from lib/seo.js: the real
// page's title, search and link-preview tags, and its title + description
// for the loading screen. Sites that build link previews (Facebook…) and
// many crawlers don't run JavaScript, so this stub is all they ever see.
function buildObfuscationStub(html, headTags, about) {
  const stub = require('./lib/page-stub'), scrambled = stub.scramble(html);
  const encoded = scrambled ? '' : Buffer.from(html, 'utf8').toString('base64');
  const esc = require('./lib/seo').escAttr;
  const head = headTags || '<title>Light Show</title>';
  const aboutHtml = about
    ? `<h1 class="of-stub-title">${esc(about.title)}</h1>\n<p class="of-stub-desc">${esc(about.description)}</p>\n`
    : '';
  // Strategy: parse the decoded HTML using DOMParser, then swap the live
  // documentElement with the parsed one. This reliably replaces the entire
  // page including <head> and <body>. document.write() doesn't work mid-parse;
  // setting innerHTML doesn't run <script> tags. So we swap, then walk every
  // <script> in the new tree and clone it — cloned scripts DO execute on
  // insertion, which gives us full template script execution in document order.
  return `<!DOCTYPE html>
<html lang="en">
<head>
<!--
   ┌──────────────────────────────────────────────────────────────────┐
   │                                                                  │
   │   👋  Hey there, friend. Looking for the source code?            │
   │                                                                  │
   │   This light show's viewer page was built with love (and         │
   │   in some cases, paid for from a creator). Copying it without    │
   │   asking would be uncool. If you like the look, reach out to     │
   │   the show owner and ask — most folks are happy to share or      │
   │   point you to the original creator.                             │
   │                                                                  │
   │   The actual page renders just fine in your browser. This        │
   │   message is just here when you peek at the source. ✌️          │
   │                                                                  │
   └──────────────────────────────────────────────────────────────────┘
-->
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${head}
${stub.hints(html)}
<style>
  html,body{margin:0;padding:0;background:#0a0e27;color:#fff;font-family:system-ui,sans-serif;}
  .of-stub-loading{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:1rem;padding:1.5rem;box-sizing:border-box;text-align:center;opacity:0;animation:ofStubShow 0.3s 1s forwards;}
  @keyframes ofStubShow{to{opacity:1;}}
  .of-stub-title{margin:0;font-size:1.4rem;font-weight:600;}
  .of-stub-desc{margin:0;max-width:32rem;font-size:0.9rem;opacity:0.7;line-height:1.4;}
  .of-stub-loading .pulse{width:48px;height:48px;border-radius:50%;background:#dc2626;animation:ofStubPulse 1.2s ease-in-out infinite;}
  @keyframes ofStubPulse{0%,100%{transform:scale(0.85);opacity:0.6;}50%{transform:scale(1.1);opacity:1;}}
</style>
</head>
<body>
<div class="of-stub-loading">${aboutHtml}<div class="pulse"></div><div>Loading show…</div></div>
<script>
(function(){
  var p='${scrambled ? scrambled.text : encoded}', spKey='${scrambled ? scrambled.key : ''}';
  function swapDocument() {
    try {
      var html;
      if (spKey) html = (${stub.DECODE})(p, spKey);
      else {
        var bin = atob(p);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        html = new TextDecoder('utf-8').decode(bytes);
      }

      // Parse the decoded HTML into a fresh document tree, then swap our live
      // <html> element with the parsed one. After this, the visible document
      // IS the new content — but DOMParser-created <script> tags don't auto-
      // execute, so we have to clone them to trigger execution.
      var parser = new DOMParser();
      var newDoc = parser.parseFromString(html, 'text/html');
      document.replaceChild(
        document.importNode(newDoc.documentElement, true),
        document.documentElement
      );

      // Walk every script in the now-live tree and replace each one with a
      // freshly-created equivalent. Cloned scripts execute on insertion,
      // which gives us the same behavior as if the server had sent the page
      // directly. Inline scripts run synchronously in DOM order; external
      // scripts (with src) after them, in order.
      var scriptList = [];
      var scripts = document.getElementsByTagName('script');
      for (var i = 0; i < scripts.length; i++) scriptList.push(scripts[i]);
      for (var j = 0; j < scriptList.length; j++) {
        var oldScript = scriptList[j];
        var newScript = document.createElement('script');
        for (var k = 0; k < oldScript.attributes.length; k++) {
          var attr = oldScript.attributes[k];
          newScript.setAttribute(attr.name, attr.value);
        }
        if (oldScript.textContent) newScript.textContent = oldScript.textContent;
        // Files run in the page's order, like on a normal page. Otherwise the
        // one that's in first runs first, and the player could miss the live
        // connection's script, for as long as the page is open.
        if (newScript.src && !oldScript.hasAttribute('async')) newScript.async = false;
        oldScript.parentNode.replaceChild(newScript, oldScript);
      }

      // Reattach casual deterrents to the new live document.
      document.addEventListener('keydown', function(e){
        if (e.ctrlKey && (e.key === 'u' || e.key === 'U')) { e.preventDefault(); return false; }
        if (e.ctrlKey && e.shiftKey && (e.key === 'i' || e.key === 'I' || e.key === 'j' || e.key === 'J')) { e.preventDefault(); return false; }
        if (e.key === 'F12') { e.preventDefault(); return false; }
      }, true);
      document.addEventListener('contextmenu', function(e){ e.preventDefault(); return false; }, true);
    } catch (e) {
      console.error('Document swap failed:', e);
      document.body.innerHTML = '<div style="padding:2rem;text-align:center;font-family:system-ui;color:#fff;background:#0a0e27;min-height:100vh;"><h2>Show is loading…</h2><p>If this page does not load in a few seconds, please refresh.</p></div>';
    }
  }

  // Run after DOMContentLoaded so the stub body has finished parsing — gives
  // us a stable starting document to swap from. If DOM is already ready
  // (some browsers fire faster), run immediately.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', swapDocument);
  } else {
    swapDocument();
  }
})();
</script>
</body>
</html>`;
}

// Static assets (CSS, JS, any future viewer assets)
// The viewer page's own scripts carry a version (?v=) that changes with the
// file, so phones and a CDN such as Cloudflare can keep them (v0.33.291-beta.4)
// instead of fetching about 600 KB from the show's own internet connection for
// every new visitor.
app.get('/rf-compat.js', require('./lib/min-script').middleware);
app.use('/', express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/^(rf-compat|viewer|sp-mic)\.js$/.test(path.basename(file)) && path.dirname(file) === path.join(__dirname, 'public') && res.req.query.v) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  },
}));

// Serve cached cover art images
// Serve cached cover art images.
// We use cache-busting via mtime in the URL (?v=<mtime>) — see lib/cover-art.js
// `bustCoverUrl()`. Long maxAge is fine because the URL changes with the file.
app.use('/covers', require('./lib/cover-small').middleware);   // ?w=240, for the song list
app.use('/covers', express.static(path.join(__dirname, 'data', 'covers'), {
  maxAge: '7d',
  etag: true,
  lastModified: true,
  setHeaders: (res) => {
    // Force revalidation when no cache buster present so stale URLs don't
    // hold on forever (e.g. cached <img src=/covers/24.jpg> with no ?v=).
    res.setHeader('Cache-Control', 'public, max-age=604800, must-revalidate');
  },
}));

// Images for the viewer page's Help & FAQ (lib/help-faq.js). File names are
// unique per upload, so they can be cached.
app.use('/help-images', express.static(path.join(__dirname, 'data', 'help-images'), { maxAge: '7d' }));

// Admin static files (under /admin)
// v0.33.208 briefly shipped the new layout as a separate /admin/new.html; it
// is now the same admin page restyled (v0.33.209), so old links land there.
app.get('/admin/new.html', (req, res) => res.redirect(301, '/admin/'));
app.use('/admin', express.static(path.join(__dirname, 'public/admin')));

// SPA fallback for admin
app.get('/admin/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/admin/index.html'));
});

// Custom Triggers (v0.33.288-beta.9+, lib/custom-triggers.js): /<code>
// opens the normal viewer page as /?trigger=<code> (beta.11+); the player
// script (rf-compat.js) then sends the press from the browser and shows a
// toast, so link previews only ever see the viewer page. Registered after
// every real page and static file, so a trigger never hides one; unknown
// codes fall through to the normal 404.
app.get('/:code', (req, res, next) => {
  const ct = require('./lib/custom-triggers');
  if (!ct.CODE_RE.test(req.params.code)) return next();
  const r = ct.byCode(req.params.code);
  if (!r) return next();
  if (require('./lib/visitor-guard').pageBlocked(req)) return next();
  res.set('Cache-Control', 'no-store');
  res.redirect(302, '/?trigger=' + encodeURIComponent(r.code));
});

// Health check, for Docker, uptime monitors and the like. /health answers while
// ShowPilot runs; /health?player=1 also needs the show player to be connected,
// and answers 503 when it isn't (v0.33.288-beta.22+).
app.get('/health', (req, res) => {
  // Pull current version from package.json so we don't have to edit two
  // places on every release.
  const pkg = require('./package.json');
  if (req.query.player === undefined) return res.json({ ok: true, version: pkg.version });
  const connected = require('./lib/integrations').playerConnected(require('./lib/db').getConfig());
  res.status(connected ? 200 : 503).json({ ok: connected, version: pkg.version, showPlayerConnected: connected });
});

// Anything nothing above answered. Keep this last.
app.use(require('./lib/not-found').handler);

// Final error handler (v0.33.291+). Without this, Express's default handler
// returns a full stack trace — including absolute file paths — to the client
// whenever anything throws or a body parser rejects (e.g. malformed JSON to a
// public endpoint like /api/admin/login). That's an unauthenticated info leak
// regardless of NODE_ENV. Log the detail server-side; send the client only a
// generic message. Must have four args so Express treats it as error-handling.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[error]', req.method, req.originalUrl, err && (err.stack || err.message));
  else console.warn('[error]', req.method, req.originalUrl, err && err.message);
  const msg = status === 413 ? 'Request too large'
    : status === 400 ? 'Bad request'
    : status >= 500 ? 'Server error'
    : (err && err.expose && err.message) ? err.message : 'Request failed';
  if (/^\/api(\/|$)/i.test(req.path)) return res.status(status).json({ error: msg });
  res.status(status).type('text/plain').send(msg);
});

// ============================================================
// Socket.IO
// ============================================================

io.on('connection', socket => {
  // Viewers can emit 'subscribe' to confirm they want updates (noop for now)
  socket.on('subscribe', () => socket.emit('subscribed'));

  // NTP-style time sync via Socket.io — much more accurate than HTTP /api/time
  // because it bypasses Cloudflare's HTTP processing overhead and has lower,
  // more consistent latency. Viewer sends {t1} and we echo back {t1, t2, t3}
  // immediately. Viewer computes: offset = ((t2-t1) + (t3-t4)) / 2
  socket.on('timesync', (msg) => {
    const t2 = Date.now();
    socket.emit('timesync', { t1: msg.t1, t2, t3: Date.now() });
  });
});

// ============================================================
// Background tasks
// ============================================================

setInterval(cleanupStaleViewers, 60 * 1000);

// Scheduled template switches (v0.33.231+): catch up on anything missed, then check every 20 s.
require('./lib/template-schedule').start(io);

setInterval(() => {
  const { getActiveViewerCount } = require('./lib/db');
  io.emit('viewerCount', { count: getActiveViewerCount() });
}, 5 * 1000);

// ============================================================
// Boot
// ============================================================

require('./lib/cover-small').warm();
server.listen(config.port, config.host, () => {
  console.log(`ShowPilot listening on http://${config.host}:${config.port}`);
  console.log(`Plugin endpoint: http://${config.host}:${config.port}/api/plugin`);
  console.log(`Viewer page:     http://${config.host}:${config.port}/`);
  console.log(`Admin:           http://${config.host}:${config.port}/admin/`);

  // Windows install: tell the launcher this version started, so it keeps it.
  if (process.env.SHOWPILOT_LAUNCHER === '1') {
    const record = () => require('./lib/windows-update').recordResult(require('./lib/db'));
    record();
    process.on('message', (m) => { if (m && m.type === 'update-result') record(); });
    if (process.send) process.send({ type: 'ready' });
  }

  // Start audio position relay — connects to daemon WebSocket on FPP Pi
  // and fans FPP's live playback position to all viewer phones via Socket.io.
  // Phones use this to keep their audio in sync with the show speakers.
  try {
    const { getConfig } = require('./lib/db');
    require('./lib/audio-position-relay').start(io, getConfig);
    // Hosted only: the plugin dials in for live position (no-op otherwise).
    require('./lib/plugin-link').attach(server, getConfig);
  } catch (err) {
    console.error('[audio-position-relay] failed to start:', err.message);
  }

  try {
    if (!config.hosted) require('./lib/cloudflared').autoStartIfConfigured();
  } catch (err) {
    console.error('[cloudflared] auto-start failed:', err.message);
  }

  // Anonymous daily install count (see lib/install-count.js for exactly what's sent).
  try { require('./lib/install-count').start(); } catch (err) { /* never block startup */ }
  // ShowPilot app listing heartbeat (only does anything when the owner turned it on).
  try { require('./lib/app-listing').start(); } catch (err) { /* never block startup */ }
  // Miles or kilometres: look up the show's country if it isn't known yet.
  try { require('./lib/small-audio').start(); } catch (err) { /* never block startup */ }
  try { require('./lib/units').start(); } catch (err) { /* never block startup */ }
});

// Clean shutdown: tell the cloudflared supervisor to stop respawning
// and kill its child process before we exit. We hook SIGTERM/SIGINT
// because adding a listener overrides Node's default exit behavior,
// so we have to explicitly exit ourselves.
//
// PM2 reload sends SIGINT; systemd stop sends SIGTERM. Both flow
// through here. The exit hook is a belt-and-suspenders for unexpected
// process.exit() calls elsewhere (e.g. backup-restore's clean-exit
// path) — synchronous-only, can't await.
//
// If we don't clean up, a SIGKILL'd cloudflared child gets reparented
// to init and keeps running — an orphaned tunnel pointing at nothing.
function gracefulExit(signal, code) {
  try {
    require('./lib/cloudflared').shutdownHook();
  } catch {}
  // Give the SIGTERM we just sent to cloudflared a moment to land,
  // then exit. 2s is enough for cloudflared to receive and act on the signal.
  setTimeout(() => process.exit(code), 2000).unref();
}
process.on('SIGTERM', () => gracefulExit('SIGTERM', 0));
process.on('SIGINT',  () => gracefulExit('SIGINT',  0));
// Windows has no SIGTERM: the launcher asks instead, and if the launcher
// itself is gone, don't stay behind holding the port.
if (process.env.SHOWPILOT_LAUNCHER === '1') {
  process.on('message', (m) => { if (m && m.type === 'shutdown') gracefulExit('shutdown', 0); });
  process.on('disconnect', () => gracefulExit('disconnect', 0));
}
// Synchronous-only on 'exit' — can't delay or do anything async here.
// shutdownHook is async-shaped but its only effect (kill -TERM) is sync.
process.on('exit', () => {
  try {
    require('./lib/cloudflared').shutdownHook();
  } catch {}
});
