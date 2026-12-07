// ============================================================
// ShowPilot app — sync handoff landing page
// ============================================================
// A show's web player (on iPhone, and on Android after its own beep test
// fails) sends the listener here to have the ShowPilot app measure their
// car or speaker delay:
//
//   GET /sync?t=<token>&s=<show address>&r=<show page to come back to>
//
// With the app installed, iOS (universal link) and Android (verified app
// link) open the app straight from that address and this page is never
// seen. The token (t) is passed on to the app by the "I have the app" button.
// This page is what someone WITHOUT the app sees: what the app is,
// where to get it, and a way back to the show.
//
// The way back (r) is only offered when it is an https:// address on the
// same site as s AND that site is a show listed in the directory, so this
// page can't be used to send people to some other site. Otherwise the
// button goes to the listed show's own page, or there is no button.
//
// Nothing is stored and nothing is logged; the token is only passed along
// to the app. Store links come from SHOWPILOT_APP_STORE_URL and
// SHOWPILOT_PLAY_STORE_URL; until they're set the page says the app is
// coming soon.
//
// The rest of the handoff:
//   POST /api/sync/:token          the app sends its measurement
//   GET  /api/sync/:token?s=<show> the show's page collects it, once
//   GET  /api/shows/lookup?url=    the app checks a show is listed
//   GET  /.well-known/apple-app-site-association   (iOS universal link)
//   GET  /.well-known/assetlinks.json              (Android app link)
//
// Results live in memory for 15 minutes and are handed out once; a restart
// only loses measurements in flight. The app-link files come from
// SHOWPILOT_IOS_APP_IDS ("TEAMID.bundle.id", comma-separated) and
// SHOWPILOT_ANDROID_SHA256 (the Play app signing key's SHA-256, comma-
// separated); each answers 404 until its setting is there.
// ============================================================
'use strict';
const express = require('express');

const LIST_STALE_S = 24 * 3600;   // same as the directory: no check-in for a day → not listed
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const RESULT_TTL_MS = 15 * 60 * 1000;
const MAX_RESULTS = 5000;           // memory cap; new results are refused past it
const MAX_DELAY_MS = 3000;
const ANDROID_PACKAGE = 'com.showpilotfpp.showpilot';
const ROUTE_TYPES = ['bluetooth', 'usb', 'aux', 'android_auto', 'carplay', 'wired', 'speaker', 'airplay', 'hdmi', 'unknown'];

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function httpsUrl(v) {
  if (typeof v !== 'string' || v.length > 600) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password ? u : null;
  } catch (_) { return null; }
}

function num(v, lo, hi) {
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
}

function text(v, max) {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return t ? t.slice(0, max) : null;
}

function storeUrl(name) {
  const u = httpsUrl(process.env[name] || '');
  return u ? u.href : null;
}

function createSync(db) {
  const router = express.Router();
  const listed = db.prepare(`SELECT name, viewer_url, api_base_url FROM shows
    WHERE verified_at > 0 AND last_seen >= ? AND id_hash NOT IN (SELECT id_hash FROM shows_blocked)`);

  // The listed show on the same site as `site`, or null.
  function findShow(site) {
    if (!site) return null;
    const now = Math.floor(Date.now() / 1000);
    for (const row of listed.all(now - LIST_STALE_S)) {
      for (const addr of [row.viewer_url, row.api_base_url]) {
        const u = httpsUrl(addr);
        if (u && u.origin === site.origin) return { name: row.name, viewer: httpsUrl(row.viewer_url) };
      }
    }
    return null;
  }

  // ---- Measurement results, by token ----
  const results = new Map(); // token → { at, data }
  setInterval(() => {
    const cutoff = Date.now() - RESULT_TTL_MS;
    for (const [k, v] of results) if (v.at < cutoff) results.delete(k);
  }, 60 * 1000).unref();

  router.post('/api/sync/:token', express.json({ limit: '2kb' }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = req.params.token;
    if (!TOKEN_RE.test(token)) return res.status(400).json({ error: 'bad token' });
    if (results.has(token)) return res.status(409).json({ error: 'already sent' });
    if (results.size >= MAX_RESULTS) return res.status(503).json({ error: 'busy, try again' });
    const b = req.body || {};
    const site = httpsUrl(b.show);
    const totalMs = num(b.totalMs, 0, MAX_DELAY_MS);
    if (!site) return res.status(400).json({ error: 'show must be an https:// address' });
    if (totalMs === null) return res.status(400).json({ error: 'totalMs must be 0-' + MAX_DELAY_MS });
    const routeType = ROUTE_TYPES.includes(b.routeType) ? b.routeType : 'unknown';
    const data = {
      show: site.origin,
      totalMs: Math.round(totalMs),
      extraMs: num(b.extraMs, -1000, MAX_DELAY_MS),
      osLatencyMs: num(b.osLatencyMs, 0, MAX_DELAY_MS),
      routeName: text(b.routeName, 60),
      routeType,
      platform: b.platform === 'ios' || b.platform === 'android' ? b.platform : null,
      appVersion: text(b.appVersion, 20),
      sweepsUsed: num(b.sweepsUsed, 0, 50),
      spreadMs: num(b.spreadMs, 0, 1000),
      measuredAt: new Date().toISOString(),
    };
    results.set(token, { at: Date.now(), data });
    res.json({ ok: true });
  });

  router.get('/api/sync/:token', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'no-store');
    const token = req.params.token;
    if (!TOKEN_RE.test(token)) return res.status(400).json({ error: 'bad token' });
    const hit = results.get(token);
    if (!hit || hit.at < Date.now() - RESULT_TTL_MS) return res.status(404).json({ pending: true });
    // The page says which show it is; a result for another show isn't handed out.
    const site = httpsUrl(req.query.s);
    if (!site || site.origin !== hit.data.show) return res.status(404).json({ pending: true });
    results.delete(token);
    res.json(hit.data);
  });

  // ---- Is this address a listed show? (for the app) ----
  router.get('/api/shows/lookup', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const site = httpsUrl(req.query.url);
    const show = findShow(site);
    res.json(show ? { listed: true, name: show.name, viewerUrl: show.viewer ? show.viewer.href : null } : { listed: false });
  });

  // ---- App-link files ----
  router.get('/.well-known/apple-app-site-association', (req, res) => {
    const ids = String(process.env.SHOWPILOT_IOS_APP_IDS || '').split(',').map(x => x.trim()).filter(x => /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(x));
    if (!ids.length) return res.status(404).send('Not found');
    const clips = String(process.env.SHOWPILOT_IOS_CLIP_IDS || '').split(',').map(x => x.trim()).filter(x => /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(x));
    const body = { applinks: { details: [{ appIDs: ids, components: [{ '/': '/sync', comment: 'Sync handoff' }, { '/': '/sync/*' }] }] } };
    if (clips.length) body.appclips = { apps: clips };
    res.set('Cache-Control', 'public, max-age=3600');
    res.type('application/json').send(JSON.stringify(body));
  });

  router.get('/.well-known/assetlinks.json', (req, res) => {
    const prints = String(process.env.SHOWPILOT_ANDROID_SHA256 || '').split(',').map(x => x.trim().toUpperCase()).filter(x => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
    if (!prints.length) return res.status(404).send('Not found');
    res.set('Cache-Control', 'public, max-age=3600');
    res.json([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: prints } }]);
  });

  // ---- A listed show's icon, fetched here ----
  // ShowPilot sites send Cross-Origin-Resource-Policy: same-origin (helmet's
  // default), so a browser won't show their /viewer-icon on this page
  // directly. This fetches it server-side for listed shows only, keeps it an
  // hour, and serves it from here. Raster images only (an SVG from another
  // site isn't served from this origin); anything else → 404 and the page
  // keeps ShowPilot's logo.
  const ICON_TYPES = /^image\/(png|jpeg|webp|gif)$/;
  const ICON_MAX = 512 * 1024;
  const icons = new Map(); // origin → { at, type, buf } (buf null = none)
  async function showIcon(origin) {
    const hit = icons.get(origin);
    if (hit && Date.now() - hit.at < 3600 * 1000) return hit;
    let out = { at: Date.now(), type: null, buf: null };
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(origin + '/viewer-icon', { redirect: 'error', signal: ctl.signal, headers: { 'user-agent': 'ShowPilot-sync/1' } });
      clearTimeout(timer);
      const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (r.ok && ICON_TYPES.test(type)) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 0 && buf.length <= ICON_MAX) out = { at: Date.now(), type, buf };
      }
    } catch (_) { /* down or not ShowPilot: no icon */ }
    if (icons.size > 2000) icons.clear();
    icons.set(origin, out);
    return out;
  }
  router.get('/sync/show-icon', async (req, res) => {
    const site = httpsUrl(req.query.s);
    const show = findShow(site);
    if (!show) return res.status(404).send('Not found');
    const icon = await showIcon(site.origin);
    if (!icon.buf) return res.status(404).send('Not found');
    res.set('Content-Type', icon.type);
    res.set('Cache-Control', 'public, max-age=3600');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(icon.buf);
  });

  router.get('/sync', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    res.set('Referrer-Policy', 'no-referrer');
    const site = httpsUrl(req.query.s);
    const show = findShow(site);
    // A listed ShowPilot show's own icon (its /viewer-icon, the installable
    // page's icon, fetched through /sync/show-icon). The page starts with
    // ShowPilot's logo and swaps once the show's icon loads, so a show that's
    // down, has no uploaded icon or isn't ShowPilot keeps ShowPilot's.
    const showIcon = show ? '/sync/show-icon?s=' + encodeURIComponent(site.origin) : null;
    const nonce = require('crypto').randomBytes(16).toString('base64');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'" +
      "; script-src 'nonce-" + nonce + "'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    let back = null;
    if (show) {
      const r = httpsUrl(req.query.r);
      back = r && r.origin === site.origin ? r.href : (show.viewer ? show.viewer.href : null);
    }
    const appStore = storeUrl('SHOWPILOT_APP_STORE_URL');
    const playStore = storeUrl('SHOWPILOT_PLAY_STORE_URL');
    const ua = String(req.get('user-agent') || '');
    const isAndroid = /Android/.test(ua);

    const stores = [];
    const apple = appStore && `<a class="btn" href="${esc(appStore)}">Get it on the App Store</a>`;
    const google = playStore && `<a class="btn" href="${esc(playStore)}">Get it on Google Play</a>`;
    if (isAndroid) { if (google) stores.push(google); if (apple) stores.push(apple); }
    else { if (apple) stores.push(apple); if (google) stores.push(google); }

    // App Clip (iOS): Safari's Smart App Banner naming the Clip shows an
    // App Clip card, so an iPhone without the app can measure without
    // installing anything. The Clip opens with this page's address and goes
    // straight to measuring. Needs SHOWPILOT_IOS_CLIP_IDS (also served in the
    // association file above) and the App Store link (for the app's id).
    let clipBanner = '';
    const clipId = String(process.env.SHOWPILOT_IOS_CLIP_IDS || '').split(',').map(x => x.trim())
      .find(x => /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(x));
    const appId = appStore && (/\/id(\d+)/.exec(appStore) || [])[1];
    if (clipId && appId && !isAndroid) {
      clipBanner = `<meta name="apple-itunes-app" content="app-id=${appId}, app-clip-bundle-id=${esc(clipId.slice(11))}, app-clip-display=card">\n`;
    }

    const showName = show ? esc(show.name) : null;
    // Custom-scheme link into the app, for when the https link didn't open it
    // (app links not set up yet, or a browser that doesn't hand links off).
    const tok = typeof req.query.t === 'string' && TOKEN_RE.test(req.query.t) ? req.query.t : null;
    let appLink = null;
    if (tok && site) {
      const q = new URLSearchParams({ t: tok, s: site.origin });
      if (back) q.set('r', back);
      appLink = 'showpilot://sync?' + q.toString();
    }
    res.type('html').send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0f1115">
${clipBanner}<title>Sync your car or speaker — ShowPilot</title>
<link rel="icon" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#16181d;--muted:#5d6470;--line:#e3e6eb;--accent:#2563eb}
@media (prefers-color-scheme: dark){:root{--bg:#0f1115;--card:#171a21;--text:#e8eaef;--muted:#9aa2b1;--line:#2a2f3a;--accent:#60a5fa}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px 24px;text-align:center}
.logo{width:56px;height:56px;margin:0 auto 12px;display:block}
.logo.show-icon{width:72px;height:72px;border-radius:16px;object-fit:cover}
h1{font-size:1.35rem;margin:0 0 8px}
p{margin:0 0 16px;color:var(--muted)}
.show{color:var(--text);font-weight:600}
.btn{display:block;margin:10px 0 0;padding:14px 16px;border-radius:12px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}
.btn.quiet{background:transparent;color:var(--accent);border:1px solid var(--line)}
.soon{padding:12px 14px;border:1px dashed var(--line);border-radius:12px;color:var(--muted);font-size:.95rem;margin:0}
.fine{font-size:.8rem;margin:18px 0 0}
</style>
</head><body><main class="card">
<img class="logo" id="logo" src="/favicon.svg" alt="">${showIcon ? `
<script nonce="${nonce}">(function(){var i=new Image();i.onload=function(){var l=document.getElementById('logo');l.src=i.src;l.classList.add('show-icon');};i.src=${JSON.stringify(showIcon).replace(/</g, '\\u003c')};})();</script>` : ''}
<h1>Sync your car or speaker</h1>
<p>Car stereos and Bluetooth speakers play a little late, so the music can trail the lights. The free <b>ShowPilot app</b> measures that delay in about 10 seconds${showName ? ` and sends it back to <span class="show">${showName}</span>` : ''}.</p>
${stores.length ? stores.join('\n') : '<p class="soon">The ShowPilot app is coming soon to the App Store and Google Play.</p>'}
${back ? `<a class="btn quiet" href="${esc(back)}">Back to ${showName || 'the show'}</a>` : `<p class="fine">Go back to the show's page in your browser and use the timing buttons to set it by ear.</p>`}
${appLink ? `<a class="btn quiet" href="${esc(appLink)}">I have the app: open it</a>` : ''}
</main></body></html>`);
  });

  return { router };
}

module.exports = { createSync };
