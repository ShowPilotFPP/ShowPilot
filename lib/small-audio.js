// ============================================================
// Smaller songs for phones
// ============================================================
// Makes an Opus copy of every cached song (lib/audio-cache.js), about a third
// smaller than a usual MP3, for phones that can play it. Off by default
// (config.audio_small). The songs themselves are never touched: the copies
// sit in a folder of their own, data/audio-small/<hash>.v2.ogg, so switching
// it off makes phones get the MP3s again at once, and deleting the folder
// undoes everything. The copies aren't in the update backup; they can always
// be made again.
//
// A copy is used only when it's there and right: as long as the song (within
// 0.1 s), and clearly smaller. Otherwise <hash>.v2.no says why there is none.
// One at a time, at low priority, because a show may be running.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { db, getConfig } = require('./db');
const cacheOf = () => require('./audio-cache');
const ff = require('./ffmpeg-path');

const KBPS = 128;                           // 96 sounded muddled at times in a car
const VERSION = 'v2';                       // a change in how they're made: a new number here, and in OPUS_MADE (rf-compat.js)
                                            // so nobody gets the old ones from a cache
const WORTH = 0.85;                         // not smaller than this part of the song: not worth it
const PAUSE = process.env.NODE_ENV === 'test' ? 10 : 1500;
const isOn = () => { try { const c = getConfig(); return c.audio_small === 1 && c.audio_enabled !== 0; } catch (_) { return false; } };
function dir() { const d = path.join(path.dirname(cacheOf().cacheDir()), 'audio-small'); fs.mkdirSync(d, { recursive: true }); return d; }
const at = (hash, ext) => path.join(dir(), `${hash}.${VERSION}.${ext}`);

// The copy for a cached song, or null.
function fileFor(hash) { if (!isOn() || !cacheOf().isValidHash(hash)) return null; const p = at(hash, 'ogg'); return fs.existsSync(p) ? p : null; }

const songs = () => db.prepare('SELECT hash, MAX(media_name) AS name FROM audio_cache_files GROUP BY hash').all().filter((s) => cacheOf().isValidHash(s.hash) && fs.existsSync(cacheOf().pathForHash(s.hash)));

let busy = false, now = null, child = null, problem = '', timer = null, again = false;
function run(args) {
  return new Promise((ok, no) => {
    const p = child = spawn(ff.FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    try { if (p.pid) os.setPriority(p.pid, 15); } catch (_) { /* then at normal priority */ }
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', no);
    p.on('close', (code) => { child = null; code === 0 ? ok(err) : no(new Error(err.trim().split('\n').pop() || 'ffmpeg stopped (' + code + ')')); });
  });
}
async function lengthOf(file) {
  const mp3 = require('./mp3-tail').lengthSec(file);
  if (mp3) return mp3;
  return new Promise((ok) => {
    const p = spawn(ff.FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { windowsHide: true }); let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.on('error', () => ok(null)); p.on('close', () => ok(parseFloat(out) || null));
  });
}
async function convert(hash) {
  const from = cacheOf().pathForHash(hash), part = at(hash, 'part'), size = fs.statSync(from).size;
  const no = (why) => { try { fs.unlinkSync(part); } catch (_) { /* never made */ } fs.writeFileSync(at(hash, 'no'), why); };
  try {
    await run(['-v', 'error', '-nostdin', '-y', '-threads', '1', '-i', from, '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-ac', '2', '-c:a', 'libopus', '-b:a', KBPS + 'k', '-vbr', 'on', '-frame_duration', '20', '-f', 'ogg', part]);
  } catch (e) {
    if (e.code === 'ENOENT') { problem = 'ffmpeg isn’t installed. ' + ff.installHint(); throw e; }
    if (/unknown encoder|encoder not found/i.test(e.message)) { problem = 'This ffmpeg can’t make Opus files. ' + ff.installHint(); throw e; }
    if (e.message.includes('No space left')) { problem = 'The disk is full.'; try { fs.unlinkSync(part); } catch (_) { /* gone */ } throw e; }
    return no('It couldn’t be converted.');
  }
  problem = '';
  const idx = require('./opus-pieces').buildIndex(fs.readFileSync(part)), want = await lengthOf(from);
  if (!idx) return no('It couldn’t be converted.');
  if (want && Math.abs(idx.totalSec - want) > 0.1) return no('The copy wasn’t as long as the song.');
  if (fs.statSync(part).size > size * WORTH) return no('It’s small already.');
  fs.renameSync(part, at(hash, 'ogg'));
}

// Make what's missing, drop what belongs to no song. Quiet when it's off.
async function work() {
  if (busy) { again = true; return; }
  if (!isOn()) return;
  busy = true;
  try {
    const list = songs(), known = new Set(list.map((s) => s.hash));
    for (const f of fs.readdirSync(dir())) if (!known.has(f.split('.')[0]) || f.split('.')[1] !== VERSION || f.endsWith('.part')) try { fs.unlinkSync(path.join(dir(), f)); } catch (_) { /* next time */ }
    for (const s of list) {
      if (!isOn()) break;
      if (fs.existsSync(at(s.hash, 'ogg')) || fs.existsSync(at(s.hash, 'no')) || !fs.existsSync(cacheOf().pathForHash(s.hash))) continue;
      now = s.name; await convert(s.hash);
      await new Promise((ok) => setTimeout(ok, PAUSE));
    }
  } catch (e) { console.warn('[small-audio]', e.message); } finally { busy = false; now = null; }
  if (again) { again = false; setImmediate(work); }
}
function removeAll() {
  if (child) try { child.kill(); } catch (_) { /* done already */ }
  let n = 0;
  for (const f of fs.readdirSync(dir())) try { fs.unlinkSync(path.join(dir(), f)); if (f.endsWith('.ogg')) n++; } catch (_) { /* in use: gone at the next tidy */ }
  return n;
}
function status() {
  const list = songs(), size = (p) => { try { return fs.statSync(p).size; } catch (_) { return 0; } };
  const out = { on: isOn(), songs: list.length, ready: 0, skipped: [], bytes: 0, before: 0, now, problem };
  for (const s of list) {
    const b = size(at(s.hash, 'ogg'));
    if (b) { out.ready++; out.bytes += b; out.before += size(cacheOf().pathForHash(s.hash)); } else try { out.skipped.push({ name: s.name, why: fs.readFileSync(at(s.hash, 'no'), 'utf8') }); } catch (_) { /* still to do */ }
  }
  return out;
}
function start() { clearInterval(timer); timer = setInterval(work, 60000); timer.unref(); setTimeout(work, 15000).unref(); }
module.exports = { start, work, status, removeAll, fileFor, isOn };
