'use strict';
// ============================================================
// Page not found
// ============================================================
// Last in line in server.js: whatever no route or file answered. People get a
// page with a way back to the show; the API answers in JSON, and a missing
// picture or script stays a short text. Always status 404. The address that
// was asked for is never shown, so nothing a link carries ends up on the page.
// ============================================================
const DIGITS = {
  4: ['10010', '10010', '10010', '11111', '00010', '00010', '00010'],
  0: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
};
const COLOURS = ['#ff5a4f', '#ffb63d', '#5fd38a', '#58a6ff', '#c58bff'];

// "404" on a small panel of pixels, like a matrix in a yard. One is on the blink.
const PANEL = (() => {
  const cols = 21, rows = 9, lit = new Set(), out = [];
  [4, 0, 4].forEach((d, i) => DIGITS[d].forEach((line, y) => [...line].forEach((c, x) => { if (c === '1') lit.add(`${2 + i * 6 + x},${1 + y}`); })));
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const at = `cx="${x * 10 + 5}" cy="${y * 10 + 5}"`;
    if (!lit.has(`${x},${y}`)) { out.push(`<circle ${at} r="1.5" class="off"/>`); continue; }
    out.push(`<circle ${at} r="3.4" fill="${COLOURS[Math.floor((x + y) / 4) % COLOURS.length]}"${x === 12 && y === 6 ? ' class="bad"' : ` style="animation-delay:${((x + y) * 0.14).toFixed(2)}s"`}/>`);
  }
  return `<svg viewBox="0 0 ${cols * 10} ${rows * 10}" role="img" aria-label="404">${out.join('')}</svg>`;
})();

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(showName) {
  const name = esc(String(showName || '').trim().slice(0, 80));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found${name ? ' · ' + name : ''}</title>
<link rel="icon" href="/viewer-icon">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#0b1020;color:#eef1f8;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center}
main{width:min(460px,100%)}
svg{display:block;width:100%;height:auto;margin:0 0 30px;overflow:visible}
circle{animation:glow 3.6s ease-in-out infinite}
.off{fill:#1f2740;animation:none}
.bad{animation:bad 5s steps(1) infinite}
@keyframes glow{50%{opacity:.6}}
@keyframes bad{0%,58%,64%,70%{opacity:1}55%,61%,67%,76%,100%{opacity:.12}}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 8px}
p{margin:0 0 26px;color:#aab3c9}
a{display:inline-block;max-width:100%;padding:12px 24px;border-radius:10px;background:#ffb63d;color:#231703;font-weight:650;text-decoration:none;overflow-wrap:anywhere}
a:hover{background:#ffc563}
a:focus-visible{outline:3px solid #fff;outline-offset:3px}
@media (prefers-reduced-motion:reduce){circle,.bad{animation:none}}
</style>
</head>
<body>
<main>
${PANEL}
<h1>Page not found</h1>
<p>The link may be old or mistyped.</p>
<a href="/">Go to ${name || 'the show'}</a>
</main>
</body>
</html>`;
}

function handler(req, res) {
  res.status(404).set('Cache-Control', 'no-store');
  if (/^\/api(\/|$)/i.test(req.path)) return res.json({ error: 'Not found.' });
  // Browsers ask for a page with text/html; pictures and scripts don't.
  if (!/text\/html/i.test(req.headers.accept || '') || (req.method !== 'GET' && req.method !== 'HEAD')) return res.type('text/plain').send('Not found');
  let name = '';
  try { name = require('./db').getConfig().show_name; } catch (_) { /* the page works without it */ }
  res.set('X-Robots-Tag', 'noindex').type('html').send(page(name));
}

module.exports = { handler, page };
