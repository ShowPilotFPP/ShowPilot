// showpilot.dev — static site under pm2 (replaces nginx on 8080).
// Serves SITE_ROOT (default /var/www/showpilot-marketing): files, folders with
// index.html, /convert -> convert.html, 5-minute caching, like the old nginx
// config. Run: PORT=8080 pm2 start server.js --name showpilot-marketing
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.env.SITE_ROOT || '/var/www/showpilot-marketing';
const PORT = Number(process.env.PORT || 8080);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const ALIASES = { '/convert': '/convert.html' };
function send(res, code, body, type) { res.writeHead(code, { 'Content-Type': type || 'text/plain; charset=utf-8' }); res.end(body); }
http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  let u; try { u = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad request'); }
  if (ALIASES[u]) u = ALIASES[u];
  const file = path.normalize(path.join(ROOT, u));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return send(res, 404, 'Not found');
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) {
      if (!u.endsWith('/')) { res.writeHead(301, { Location: u + '/' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '') }); return res.end(); }
      return serve(path.join(file, 'index.html'));
    }
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    serve(file);
  });
  function serve(f) {
    fs.stat(f, (e, st) => {
      if (e || !st.isFile()) return send(res, 404, 'Not found');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size, 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(f).pipe(res);
    });
  }
}).listen(PORT, () => console.log('showpilot.dev site on :' + PORT + ' from ' + ROOT));
