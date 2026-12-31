'use strict';
// ============================================================
// Sending show files to a ShowPilot that can't reach this network
// (0.14.51+, ShowPilot v0.33.291-beta.10+)
// ============================================================
// ShowPilot's Virtual Show copies the xLights layout and the sequences from
// the show player. A ShowPilot on a rented server can't connect to a home
// network, so this connects OUT to <Server URL>/api/plugin/files (a WebSocket,
// with the show token) and ShowPilot asks for a file over that.
//
// - Only while ShowPilot says it can't get here itself (target() is null
//   otherwise, and nothing is ever opened).
// - Only the files listed in allowed() below, and only reading them.
// - Slowly: IDLE_RATE, and BUSY_RATE while a song plays, for everything
//   together, so the show's own traffic always fits.
//
// ShowPilot → us:  {t:'get', id, path, from}   start (from: bytes it has)
//                  {t:'more', id, n}           it can take n more bytes
//                  {t:'stop', id}
// us → ShowPilot:  {t:'head', id, status, size}   size of the whole file, or null
//                  binary: id (4 bytes, little-endian), then the next bytes
//                  {t:'end', id} | {t:'fail', id}
//
// The FPP plugin (showpilot_carry.js) and other show players use this same
// file; change them together. The server side is lib/player-files.js.
// ============================================================
const http = require('http');

// 0.14.52: fast while nothing plays (a home network or a fast line can take
// it), and the same 1 MB a second as ShowPilot's own copying while a song plays.
const IDLE_RATE = 32 * 1024 * 1024;  // bytes a second
const BUSY_RATE = 1024 * 1024;
const MAX_AT_ONCE = 12;
const PIECE = 16 * 1024;

const PRIVATE = /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/;

// The whole list of what ShowPilot may ask for.
function allowed(path) {
  if (typeof path !== 'string' || path.length > 1000 || !/^\/[\x21-\x7e]*$/.test(path) || /[?#\\]/.test(path)) return false;
  if (['/api/files/Sequences', '/api/configfile/virtualdisplaymap', '/api/configfile/virtdisplay.json', '/api/fppd/multiSyncSystems'].includes(path)) return true;
  const m = path.match(/^(?:\/proxy\/([\d.]+))?\/api\/file\/(Sequences|virtualdisplay_assets)\/([^/]+)$/);
  if (!m || (m[1] && (!PRIVATE.test(m[1]) || m[2] !== 'Sequences'))) return false;
  let name;
  try { name = decodeURIComponent(m[3]); } catch (_) { return false; }
  if (!name || name === '.' || name === '..' || /[\\/\u0000-\u001f\u007f]/.test(name)) return false;
  return m[2] !== 'Sequences' || /\.fseq$/i.test(name);
}

// WebSocket: the ws package's. base: this machine's own API. target():
// { url, token }, or null while ShowPilot doesn't need this. busy(): a song
// is playing. close() ends it for good.
function createCarrier({ WebSocket, base, target, busy, log }) {
  let sock = null, timer = null, delay = 2000, closed = false;
  const jobs = new Map();            // id → { req, res, credit, waiting, skip }
  let nextAt = 0;                    // when the next piece may go, for the pace

  const send = (o) => { try { sock.send(JSON.stringify(o)); } catch (_) {} };
  const drop = (id) => { const j = jobs.get(id); if (!j) return; jobs.delete(id); clearTimeout(j.timer); try { j.req.destroy(); } catch (_) {} };
  const same = (t) => { const now = target(); return !!now && now.url === t.url && now.token === t.token; };

  function get(m) {
    const id = m.id, from = Number.isSafeInteger(m.from) && m.from > 0 ? m.from : 0;
    if (!Number.isInteger(id) || id < 0 || id > 0xffffffff || jobs.has(id)) return;
    if (!allowed(m.path)) return send({ t: 'head', id, status: 403, size: null });
    if (jobs.size >= MAX_AT_ONCE) return send({ t: 'fail', id });
    const j = { credit: 0, buf: [], size: 0, ended: false, skip: 0, timer: null };
    jobs.set(id, j);
    const fail = () => { if (jobs.get(id) !== j) return; drop(id); send({ t: 'fail', id }); };
    j.req = http.get(base + m.path, { timeout: 30000, headers: { 'Accept-Encoding': 'identity', ...(from ? { Range: `bytes=${from}-` } : {}) } }, (res) => {
      j.res = res;
      const len = Number(res.headers['content-length']), known = Number.isFinite(len) && res.headers['content-length'] !== undefined;
      let size = known ? len : null, status = res.statusCode;
      if (status === 206) { const r = /\/(\d+)$/.exec(res.headers['content-range'] || ''); size = r ? Number(r[1]) : null; status = 200; }
      else j.skip = from;            // it starts from the top: leave out what ShowPilot has
      send({ t: 'head', id, status, size });
      if (status !== 200) { drop(id); return; }
      res.on('data', (b) => {
        if (jobs.get(id) !== j) return;
        if (j.skip) { const n = Math.min(j.skip, b.length); j.skip -= n; b = b.subarray(n); }
        if (!b.length) return;
        j.buf.push(b); j.size += b.length;
        if (j.size >= 4 * PIECE) res.pause();
        pump(id, j);
      });
      res.on('end', () => { j.ended = true; pump(id, j); });
      res.on('aborted', fail); res.on('error', fail);
    });
    j.req.on('timeout', () => { if (!j.size) fail(); });   // with bytes waiting here, it's ShowPilot that's slow
     j.req.on('error', fail);
  }

  function pump(id, j) {
    if (jobs.get(id) !== j || j.timer) return;
    if (!j.size) { if (j.ended) { jobs.delete(id); send({ t: 'end', id }); } else if (j.res) j.res.resume(); return; }
    if (j.credit <= 0) return;
    const now = Date.now();
    // One clock for all files together. A piece books the time it takes.
    const wait = Math.max(0, nextAt - now), n = Math.min(PIECE, j.credit, j.size);
    nextAt = Math.max(now, nextAt) + n / (busy() ? BUSY_RATE : IDLE_RATE) * 1000;
    j.timer = setTimeout(() => {
      j.timer = null;
      if (jobs.get(id) !== j || !sock || sock.readyState !== 1) return;
      const all = j.buf.length === 1 ? j.buf[0] : Buffer.concat(j.buf), head = Buffer.alloc(4);
      head.writeUInt32LE(id);
      j.buf = all.length > n ? [all.subarray(n)] : []; j.size -= n; j.credit -= n;
      sock.send(Buffer.concat([head, all.subarray(0, n)]), (e) => { if (!e) pump(id, j); });
      if (j.size < 2 * PIECE && !j.ended) j.res.resume();
    }, wait);
  }

  const later = (ms) => { clearTimeout(timer); if (!closed) timer = setTimeout(connect, ms); };
  function connect() {
    const t = closed ? null : target();
    if (!t) return later(5000);
    let s;
    try { s = new WebSocket(t.url.replace(/^http/i, 'ws') + '/api/plugin/files', { headers: { Authorization: `Bearer ${t.token}` }, handshakeTimeout: 10000, maxPayload: 16 * 1024, perMessageDeflate: false }); }
    catch (e) { log(`Show files: ${e.message}`); return later(30000); }
    sock = s;
    let opened = false, heard = Date.now(), watch = null;
    s.on('open', () => {
      opened = true; delay = 2000; heard = Date.now();
      log('ShowPilot can\'t reach this network, so show files it asks for go out from here');
      watch = setInterval(() => { if (!same(t) || Date.now() - heard > 90000) s.terminate(); }, 5000);
    });
    s.on('ping', () => { heard = Date.now(); });   // ShowPilot's, every 20 s
    s.on('message', (data, binary) => {
      heard = Date.now();
      if (binary) return;
      // Whatever goes wrong in here ends this connection, never the program
      // it's part of: that one keeps the show's sound in time.
      try {
        const m = JSON.parse(data.toString()), j = m && jobs.get(m.id);
        if (!m) return;
        if (m.t === 'get') get(m);
        else if (m.t === 'more') { if (j && Number.isSafeInteger(m.n) && m.n > 0) { j.credit += m.n; pump(m.id, j); } }
        else if (m.t === 'stop') drop(m.id);
      } catch (e) { log(`Show files: ${e.message}`); s.terminate(); }
    });
    s.on('unexpected-response', (req, res) => {
      // 401 wrong token, 403 not needed (any more), 404 an older ShowPilot.
      if (res.statusCode !== 403) log(`Show files: ShowPilot refused the connection (HTTP ${res.statusCode})`);
      delay = [401, 404].includes(res.statusCode) ? 300000 : 30000;
      req.destroy(); s.terminate();
    });
    s.on('error', () => {});
    s.on('close', () => {
      clearInterval(watch);
      for (const id of [...jobs.keys()]) drop(id);
      if (sock === s) sock = null;
      later(opened ? 1000 : delay);
      if (!opened) delay = Math.min(delay * 2, 60000);
    });
  }
  connect();
  return { connected: () => !!sock && sock.readyState === 1, close() { closed = true; clearTimeout(timer); if (sock) sock.terminate(); } };
}

module.exports = { createCarrier, allowed };
