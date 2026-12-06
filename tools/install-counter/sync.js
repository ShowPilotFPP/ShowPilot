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
// seen. The token (t) is only for the app; this page ignores it.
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
// ============================================================
'use strict';
const express = require('express');

const LIST_STALE_S = 24 * 3600;   // same as the directory: no check-in for a day → not listed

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

  router.get('/sync', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");

    const site = httpsUrl(req.query.s);
    const show = findShow(site);
    let back = null;
    if (show) {
      const r = httpsUrl(req.query.r);
      back = r && r.origin === site.origin ? r.href : (show.viewer ? show.viewer.href : null);
    }
    const appStore = storeUrl('SHOWPILOT_APP_STORE_URL');
    const playStore = storeUrl('SHOWPILOT_PLAY_STORE_URL');
    const ua = String(req.get('user-agent') || '');
    const isIos = /iPhone|iPad|iPod/.test(ua);
    const isAndroid = /Android/.test(ua);

    const stores = [];
    const apple = appStore && `<a class="btn" href="${esc(appStore)}">Get it on the App Store</a>`;
    const google = playStore && `<a class="btn" href="${esc(playStore)}">Get it on Google Play</a>`;
    if (isAndroid) { if (google) stores.push(google); if (apple) stores.push(apple); }
    else { if (apple) stores.push(apple); if (google) stores.push(google); }

    const showName = show ? esc(show.name) : null;
    res.type('html').send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0f1115">
<title>Sync your car or speaker — ShowPilot</title>
<link rel="icon" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#16181d;--muted:#5d6470;--line:#e3e6eb;--accent:#2563eb}
@media (prefers-color-scheme: dark){:root{--bg:#0f1115;--card:#171a21;--text:#e8eaef;--muted:#9aa2b1;--line:#2a2f3a;--accent:#60a5fa}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px 24px;text-align:center}
.logo{width:56px;height:56px;margin:0 auto 12px;display:block}
h1{font-size:1.35rem;margin:0 0 8px}
p{margin:0 0 16px;color:var(--muted)}
.show{color:var(--text);font-weight:600}
.btn{display:block;margin:10px 0 0;padding:14px 16px;border-radius:12px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}
.btn.quiet{background:transparent;color:var(--accent);border:1px solid var(--line)}
.soon{padding:12px 14px;border:1px dashed var(--line);border-radius:12px;color:var(--muted);font-size:.95rem;margin:0}
.fine{font-size:.8rem;margin:18px 0 0}
</style>
</head><body><main class="card">
<img class="logo" src="/favicon.svg" alt="">
<h1>Sync your car or speaker</h1>
<p>Car stereos and Bluetooth speakers play a little late, so the music can trail the lights. The free <b>ShowPilot app</b> measures that delay in about 10 seconds${showName ? ` and sends it back to <span class="show">${showName}</span>` : ''}.</p>
${stores.length ? stores.join('\n') : '<p class="soon">The ShowPilot app is coming soon to the App Store and Google Play.</p>'}
${back ? `<a class="btn quiet" href="${esc(back)}">Back to ${showName || 'the show'}</a>` : `<p class="fine">Go back to the show's page in your browser and use the timing buttons to set it by ear.</p>`}
${stores.length ? `<p class="fine">Already have the app? Go back to the show and tap the button again${isIos ? ' — it opens the app directly' : ''}.</p>` : ''}
</main></body></html>`);
  });

  return { router };
}

module.exports = { createSync };
