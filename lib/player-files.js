// ============================================================
// ShowPilot — files from a show player we can't reach (v0.33.291-beta.10+)
// ============================================================
// The Virtual Show copies the layout and the sequences from the show player
// (lib/virtual-show.js) by connecting to it. When ShowPilot runs somewhere
// else, such as a rented server, that can't work: a home network's addresses
// only mean something at home. The plugin can reach us, though, so it then
// connects OUT to /api/plugin/files (0.14.51+, its showpilot_carry.js has the
// messages) and carries our requests back.
//
// To the rest of ShowPilot it looks like a show player with an address:
// base() is a web server on this computer only, behind a random path, that
// passes each GET to the plugin and streams the answer. The plugin decides
// which files may be asked for.
//
//   wanted()     the show player checks in, says it can do this, and none of
//                its addresses answered (lib/player-address.js), or one did
//                but only on the audio port, not FPP's web server (beta.13). The heartbeat
//                answer then says link: true. It covers the live song
//                position too (lib/plugin-link.js).
//   A connection that drops is picked up where it was: the next one is asked
//   for the rest of the file.
//
// Not for hosted mode (config.hosted), which has its own link.
// ============================================================
'use strict';
const http = require('http');
const crypto = require('crypto');
const config = require('./config-loader');

const PATH = '/api/plugin/files';
const WINDOW = 512 * 1024;            // the most that's on its way for one file
const GONE_MS = Number(process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_GONE_MS) || 90_000;

let offered = 0;                      // when a heartbeat last said features: ['files']
let sock = null, lostAt = 0;
let server = null, starting = null, at = '';
const secret = crypto.randomBytes(18).toString('hex');
let lastId = 0;
const asks = new Map();               // id → { path, res, got, size, owed, begun }

function noteHeartbeat(body) { offered = Array.isArray(body.features) && body.features.includes('files') ? Date.now() : 0; }

function wanted() {
  if (config.hosted || !offered || Date.now() - offered > 5 * 60_000) return false;
  if (require('./db').getConfig().fpp_web_off === 1) return true;   // only the audio port, by choice (beta.18)
  const t = require('./player-address').lastTry(), r = t.result;
  if (r === 'none') return !String(require('./db').getConfig().plugin_fpp_host || '').trim();
  // Found, but only on the audio port (beta.13): FPP's web server, where the
  // files are, is behind a firewall, so the plugin carries them.
  if (r === 'found') return t.web === false;
  return r === 'timeout' || r === 'refused' || r === 'login';
}
const connected = () => !!sock && sock.readyState === 1;
// Where to copy from, or null. Stays while a dropped connection comes back.
const base = () => (at && wanted() && (connected() || Date.now() - lostAt < GONE_MS) ? at : null);

const tell = (m) => { try { sock.send(JSON.stringify(m)); } catch (_) {} };
function finish(id, ok) {
  const a = asks.get(id);
  if (!a) return;
  asks.delete(id); clearTimeout(a.timer);
  if (ok) a.res.end();
  else if (!a.res.headersSent) { a.res.writeHead(502); a.res.end(); }
  else a.res.destroy();
}
function ask(id, a) { a.owed = 0; a.fresh = false; tell({ t: 'get', id, path: a.path, from: a.got }); more(id, a); }
function more(id, a) { const n = WINDOW - a.owed - a.res.writableLength; if (n >= WINDOW / 4 && connected()) { a.owed += n; tell({ t: 'more', id, n }); } }

function onRequest(req, res) {
  const mine = '/' + secret;
  if (req.method !== 'GET' || !req.url.startsWith(mine + '/')) { res.writeHead(404); return res.end(); }
  if (asks.size >= 40) { res.writeHead(503); return res.end(); }
  const id = lastId = (lastId + 1) >>> 0, a = { path: req.url.slice(mine.length), res, got: 0, size: null, owed: 0, begun: false, timer: null };
  asks.set(id, a);
  res.on('drain', () => { if (asks.get(id) === a) more(id, a); });
  res.on('close', () => { if (asks.get(id) !== a) return; asks.delete(id); clearTimeout(a.timer); if (connected()) tell({ t: 'stop', id }); });
  if (connected()) ask(id, a); else a.timer = setTimeout(() => finish(id, false), GONE_MS);
}
function listen() {
  starting = starting || new Promise((ok, no) => {
    server = http.createServer(onRequest);
    server.on('error', no);
    server.listen(0, '127.0.0.1', () => { at = `http://127.0.0.1:${server.address().port}/${secret}`; server.unref(); ok(); });
  });
  return starting;
}

function onMessage(data, binary) {
  if (binary) {
    if (data.length < 4) return;
    const id = data.readUInt32LE(0), a = asks.get(id), b = data.subarray(4);
    if (!a || !a.fresh) return;
    a.owed -= b.length; a.got += b.length;
    if (a.owed < 0 || (a.size !== null && a.got > a.size)) { tell({ t: 'stop', id }); return finish(id, false); }   // more than was asked for
    a.res.write(b);
    more(id, a);
    return;
  }
  let m; try { m = JSON.parse(data.toString()); } catch (_) { return; }
  const a = m && asks.get(m.id);
  if (!a) return;
  if (m.t === 'head') {
    const size = Number.isSafeInteger(m.size) && m.size >= 0 ? m.size : null;
    if (m.status !== 200) {
      if (a.begun) return finish(m.id, false);
      asks.delete(m.id); a.res.writeHead(m.status === 404 || m.status === 403 || m.status === 401 ? m.status : 502); return a.res.end();
    }
    if (a.begun && size !== a.size) { tell({ t: 'stop', id: m.id }); return finish(m.id, false); }   // it changed in between
    if (!a.begun) { a.begun = true; a.size = size; a.res.writeHead(200, size === null ? {} : { 'Content-Length': size }); }
    a.fresh = true;
  } else if (m.t === 'end') finish(m.id, a.begun && (a.size === null || a.got === a.size));
  else if (m.t === 'fail') finish(m.id, false);
}

// The plugin's connection, already checked for the show token.
async function attach(ws) {
  await listen();
  if (ws.readyState !== 1) return;
  const old = sock;
  sock = ws;
  if (old) { try { old.terminate(); } catch (_) {} }
  console.log('[player-files] the show player sends its files itself (ShowPilot can’t reach it)');
  let alive = true;
  const beat = setInterval(() => {
    if (!alive || !wanted()) return ws.terminate();
    alive = false; try { ws.ping(); } catch (_) {}
  }, 20_000);
  beat.unref();
  ws.on('pong', () => { alive = true; });
  ws.on('message', (d, bin) => { alive = true; if (sock === ws) onMessage(d, bin); });
  ws.on('error', () => {});
  ws.on('close', () => {
    clearInterval(beat);
    if (sock !== ws) return;
    sock = null; lostAt = Date.now();
    for (const [id, a] of asks) { a.fresh = false; clearTimeout(a.timer); a.timer = setTimeout(() => finish(id, false), GONE_MS); }
  });
  for (const [id, a] of asks) { clearTimeout(a.timer); ask(id, a); }
}

module.exports = { PATH, noteHeartbeat, wanted, connected, base, attach };
