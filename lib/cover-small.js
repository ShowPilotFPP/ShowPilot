// ============================================================
// Small covers for the song list (/covers/<file>?...&w=240)
// ============================================================
// Covers are 500 to 600 pixels wide, and the list shows them about 50 wide:
// a phone fetched ten times what it could show. The list asks for w=240 (80
// pixels on the sharpest phones); a page that shows them bigger swaps the
// full cover back in (rf-compat.js, "small covers").
//
// Made with ffmpeg the first time one is wanted, one at a time, and kept in
// data/cover-small (a cache: not in backups, safe to delete). Whatever goes
// wrong, the full cover is sent instead.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const WIDTH = 240;
const MAX_WAIT_MS = 1500;       // then the full cover, this once
const covers = () => require('./cover-art').coverDir();
const dir = () => path.join(covers(), '..', 'cover-small');

const making = new Map();       // file name -> Promise<path or null>
const cant = new Map();         // file name -> { mtimeMs, until }
let line = Promise.resolve();   // one ffmpeg at a time

// Only JPEGs: a PNG or SVG may be see-through, and small already.
function isJpeg(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); const b = Buffer.alloc(3); fs.readSync(fd, b, 0, 3, 0); return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff; }
  catch (_) { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function run(from, to) {
  return new Promise((ok) => {
    const p = spawn(require('./ffmpeg-path').FFMPEG, ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-i', from, '-frames:v', '1',
      '-vf', `scale='min(${WIDTH},iw)':-2:flags=lanczos`, '-pix_fmt', 'yuvj420p', '-q:v', '4', '-f', 'mjpeg', to], { stdio: 'ignore', windowsHide: true });
    const t = setTimeout(() => p.kill('SIGKILL'), 15000);
    p.on('error', () => { clearTimeout(t); ok(false); });
    p.on('close', (code) => { clearTimeout(t); ok(code === 0); });
  });
}
async function make(name, from, st, to) {
  const part = to + '.part';
  try {
    fs.mkdirSync(dir(), { recursive: true });
    if (isJpeg(from) && await run(from, part) && fs.statSync(part).size < st.size * 0.8) {
      for (const f of fs.readdirSync(dir())) if (f.startsWith(name + '.') && !f.endsWith('.part')) fs.rmSync(path.join(dir(), f), { force: true });
      fs.renameSync(part, to);
      return to;
    }
  } catch (_) { /* the full one, then */ }
  try { fs.rmSync(part, { force: true }); } catch (_) { /* never made */ }
  cant.set(name, { mtimeMs: st.mtimeMs, until: Date.now() + 3600e3 });
  return null;
}
// → the small copy's path; null when there isn't one (yet).
async function get(name, wait = MAX_WAIT_MS) {
  if (!/^[\w-]+\.jpe?g$/i.test(name)) return null;
  const from = path.join(covers(), name);
  let st; try { st = fs.statSync(from); } catch (_) { return null; }
  const to = path.join(dir(), name + '.' + Math.floor(st.mtimeMs) + '.jpg');
  if (fs.existsSync(to)) return to;
  const no = cant.get(name);
  if (no && no.mtimeMs === st.mtimeMs && Date.now() < no.until) return null;
  if (!making.has(name)) {
    const p = line = line.then(() => make(name, from, st, to));
    making.set(name, p); p.finally(() => making.delete(name));
  }
  let t; const late = new Promise((ok) => { t = setTimeout(() => ok(undefined), wait); });
  const got = await Promise.race([making.get(name), late]); clearTimeout(t);
  return got === undefined ? undefined : got;
}

// app.use('/covers', middleware) before the full covers.
async function middleware(req, res, next) {
  if (String(req.query.w) !== String(WIDTH)) return next();
  try {
    const file = await get(path.basename(req.path));
    if (file) { res.set('Cache-Control', 'public, max-age=604800, must-revalidate'); return res.sendFile(file, { dotfiles: 'allow' }); }
    // Still being made: this answer mustn't be kept under the small one's address.
    if (file === undefined) { const full = path.join(covers(), path.basename(req.path)); res.set('Cache-Control', 'no-store'); return res.sendFile(full, { cacheControl: false, dotfiles: 'allow' }); }
  } catch (_) { /* the full one */ }
  next();
}

// Ready before anyone asks: a while after the start, and quietly.
function warm(delayMs = 20000) {
  setTimeout(async () => {
    try { for (const n of fs.readdirSync(covers())) { await get(n, 20000); await new Promise((r) => setTimeout(r, 100)); } } catch (_) { /* on demand, then */ }
  }, delayMs).unref();
}

// The address the song list uses. Only for covers kept here, with a version.
const smallUrl = (url) => (/^\/covers\/[\w-]+\.jpe?g\?v=\d+$/i.test(String(url || '')) ? url + '&w=' + WIDTH : url);

module.exports = { middleware, warm, smallUrl, WIDTH };
