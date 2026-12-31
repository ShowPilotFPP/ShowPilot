// Sends public/rf-compat.min.js for /rf-compat.js while it was made from the
// rf-compat.js that's here (tools/build-min.js), and compressed: a show
// without Cloudflare or the like in front sent it as it is before.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const DIR = path.join(__dirname, '..', 'public');
// Line ends don't count: Windows may have changed them.
const fingerprint = (buf) => crypto.createHash('sha256').update(buf.toString('utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

let have = null;   // { key, body, gz, etag }
function load() {
  const src = path.join(DIR, 'rf-compat.js'), min = path.join(DIR, 'rf-compat.min.js');
  const a = fs.statSync(src); let b = null; try { b = fs.statSync(min); } catch (_) { /* not built */ }
  const key = [a.mtimeMs, a.size, b && b.mtimeMs, b && b.size].join();
  if (have && have.key === key) return have;
  let body = fs.readFileSync(src);
  if (b) { const m = fs.readFileSync(min), fp = fingerprint(body); if (m.toString('latin1', 0, 40).startsWith('/* ' + fp + ' */')) body = m; }
  return (have = { key, body, gz: zlib.gzipSync(body, { level: 9 }), etag: '"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 20) + '"' });
}
function middleware(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let f; try { f = load(); } catch (_) { return next(); }
  res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Vary': 'Accept-Encoding', 'ETag': f.etag, 'Cache-Control': req.query.v ? 'public, max-age=86400' : 'public, max-age=0' });
  if (req.fresh) return res.status(304).end();
  const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (gz) res.set('Content-Encoding', 'gzip');
  res.end(gz ? f.gz : f.body);
}
module.exports = { middleware, fingerprint };
