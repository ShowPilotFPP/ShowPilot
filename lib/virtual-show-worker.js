'use strict';
// ============================================================
// Virtual show: the heavy work, off the main thread
// ============================================================
// One job per worker (lib/virtual-show.js starts it and waits):
//
//   { job: 'layout', url, out }
//     Downloads the virtual display map xLights uploads to the show player
//     (a text file: one line per pixel, "x,y,z,channel,channelsPerPixel,
//     colours,size") and writes it as compact JSON.
//
//   { job: 'song', url, others, layout, heads, out, bytesPerSec }
//     Downloads one .fseq (others: the same sequence on the show's other FPPs,
//     for channels the show player's file doesn't have), keeps only the channels the layout's pixels use,
//     and writes them as gzipped two-second pieces the page can fetch one by
//     one. The .fseq itself is deleted straight after.
//     heads: the moving heads' settings (lib/virtual-show.js, sanitizeHeads).
//     Such a prop's channels aren't lights but motors and a color wheel, so
//     they're turned into what the page draws: its first pixel is the color of
//     the beam, the next two are the pan and tilt angles (16 bits each).
//
// Downloads are paced, so pulling files never competes with a running show.
// ============================================================
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');

const MAX_MODEL_NODES = 25000;   // a bigger video matrix is far too many pixels for phones
const MAX_NODES = 80000;         // all props together; the biggest are left out until the rest fits
const HEAVY_NODES = 20000;       // props over this change on every other frame (unless the song has few
                                 // to begin with) and in 32 shades a color, not 64: the pictures of a
                                 // matrix are most of what every viewer downloads
const MAX_CHANNELS = 8_000_000;
const PIECE_SECONDS = 2;

const progress = (stage, pct) => parentPort.postMessage({ progress: { stage, pct } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(url, file, bytesPerSec, maxBytes) {
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (r.status === 404) throw new Error('NOT_FOUND');
  if (!r.ok) throw new Error('The show player answered ' + r.status + '.');
  const total = Number(r.headers.get('content-length')) || 0;
  if (total > maxBytes) throw new Error('That file is too big.');
  const fd = fs.openSync(file, 'w');
  const t0 = Date.now();
  let got = 0, last = 0;
  try {
    for await (const part of r.body) {
      const b = Buffer.from(part);
      fs.writeSync(fd, b);
      got += b.length;
      if (got > maxBytes) throw new Error('That file is too big.');
      if (total && Date.now() - last > 400) { last = Date.now(); progress('Downloading', Math.round(got / total * 100)); }
      if (bytesPerSec) {
        const ahead = got / bytesPerSec * 1000 - (Date.now() - t0);
        if (ahead > 20) await sleep(ahead);
      }
    }
  } finally { fs.closeSync(fd); }
  if (total && got !== total) throw new Error('The download was cut short.');
}

// ---- layout ----------------------------------------------------------------

function parseMap(text) {
  const models = [];
  let cur = null, size = null;
  let i = 0;
  while (i < text.length) {
    let e = text.indexOf('\n', i);
    if (e < 0) e = text.length;
    const line = text.slice(i, e).trim();
    i = e + 1;
    if (!line) continue;
    if (line[0] === '#') {
      const m = line.match(/^# Model: '(.*)', (\d+) nodes/);
      if (m) { cur = { name: m[1].slice(0, 120), colors: 'RGB', per: 3, px: 2, count: 0, xyz: [], ch: [] }; models.push(cur); }
      continue;
    }
    const p = line.split(',');
    if (!size) { size = [Number(p[0]) || 1000, Number(p[1]) || 600]; continue; }
    if (p.length < 6) continue;
    if (!cur) { cur = { name: 'Lights', colors: 'RGB', per: 3, px: 2, count: 0, xyz: [], ch: [] }; models.push(cur); }
    cur.count++;
    if (cur.count > MAX_MODEL_NODES) { cur.big = true; cur.xyz = []; cur.ch = []; continue; }
    const x = Number(p[0]), y = Number(p[1]), z = Number(p[2]), ch = Number(p[3]);
    if (![x, y, z, ch].every(Number.isFinite) || ch < 0) continue;
    cur.xyz.push(x, y, z);
    cur.ch.push(ch);
    cur.per = Math.max(1, Math.min(4, Number(p[4]) || 3));
    cur.colors = String(p[5] || 'RGB').replace(/[^A-Za-z]/g, '').slice(0, 8) || 'RGB';
    cur.px = Math.max(1, Math.min(200, Number(p[6]) || 2));
  }
  const kept = models.filter((m) => m.big || m.ch.length);
  let n = 0;
  for (const m of kept) if (!m.big) n += m.ch.length;
  for (const m of kept.filter((q) => !q.big && q.ch.length > 2000).sort((a, b) => b.ch.length - a.ch.length)) {
    if (n <= MAX_NODES) break;
    n -= m.ch.length; m.big = true; m.xyz = []; m.ch = [];
  }
  if (!n) throw new Error('The layout file has no pixels in it.');
  if (n > MAX_NODES) throw new Error(`This layout has ${n} pixels; the virtual show can draw up to ${MAX_NODES}.`);
  // Same channels in the same order = songs converted earlier still fit.
  const h = crypto.createHash('sha1');
  for (const m of kept) if (!m.big) h.update(m.colors + m.per + ':' + m.ch.join(',') + ';');
  return { size, nodes: n, rev: h.digest('hex').slice(0, 12), models: kept };
}

async function layoutJob(d) {
  const tmp = d.out + '.download';
  try {
    if (d.file) fs.copyFileSync(d.file, tmp); else await download(d.url, tmp, 0, 300e6);
    const out = parseMap(fs.readFileSync(tmp, 'utf8'));
    fs.writeFileSync(d.out + '.tmp', JSON.stringify(out));
    fs.renameSync(d.out + '.tmp', d.out);
    return { nodes: out.nodes, models: out.models.length, rev: out.rev };
  } finally { fs.rmSync(tmp, { force: true }); }
}

// ---- songs -----------------------------------------------------------------

// Where each pixel's red, green and blue come from, as offsets in one frame.
function channelPicks(layout, fromFile) {
  const picks = new Int32Array(layout.nodes * 4).fill(-1);   // r, g, b, white
  let n = 0;
  for (const m of layout.models) {
    if (m.big) continue;
    const c = m.colors.toUpperCase();
    for (const ch of m.ch) {
      const at = (k) => fromFile(ch + k);
      const o = n++ * 4;
      if (m.per >= 3 && /^[RGBW]{3,4}$/.test(c)) {
        for (let k = 0; k < c.length && k < m.per; k++) picks[o + 'RGBW'.indexOf(c[k])] = at(k);
      } else if (m.per >= 3) { for (let k = 0; k < 3; k++) picks[o + k] = at(k); }
      else if (c === 'RED') picks[o] = at(0);
      else if (c === 'GREEN') picks[o + 1] = at(0);
      else if (c === 'BLUE') picks[o + 2] = at(0);
      else picks[o + 3] = at(0);
    }
  }
  return picks;
}

// ---- moving heads ----
// The way xLights' own preview turns channels into a beam: an angle is the
// channel's share of the motor's range plus its zero, and a motor turns no
// faster than its limit.
function headReader(cfg, first, count, find, stepMs) {
  const at = (n) => (n >= 1 && n <= count ? find(first + n - 1) : -1);
  const val = (row, i) => (i >= 0 ? row[i] : 0);
  const motor = (m) => {
    const c = at(m.c), f = at(m.f), most = m.slew > 0 ? m.slew * stepMs / 1000 : Infinity; let now = null;
    return (row) => { const to = m.zero + (m.rev ? 1 : -1) * m.range * (val(row, c) * 256 + val(row, f)) / 65535; now = now === null ? to : now + Math.max(-most, Math.min(most, to - now)); return now; };
  };
  const pan = motor(cfg.pan), tilt = motor(cfg.tilt), K = cfg.color, ch = (K.ch || []).map(at), dim = at(cfg.dimmer), wheelDim = at(K.dimmer || 0), shut = at(cfg.shutter.c);
  // The wheel: with a color at 0 each one runs up from its value, with one at
  // 255 down to it, otherwise the nearest counts.
  const wheel = new Array(256).fill([255, 255, 255]);
  if (K.type === 'wheel' && K.slots.length) {
    const up = K.slots.some((s) => s[0] === 0), down = !up && K.slots.some((s) => s[0] === 255);
    for (let v = 0; v < 256; v++) { let best = null, d = 1e9; for (const s of K.slots) { const q = up ? v - s[0] : down ? s[0] - v : Math.abs(v - s[0]); if (q >= 0 && q < d) { d = q; best = s; } } wheel[v] = best ? best[1] : [0, 0, 0]; }
  }
  const color = (row) => {
    if (K.type === 'wheel') { const w = wheel[val(row, ch[0])], f = wheelDim >= 0 ? row[wheelDim] / 255 : 1; return w.map((v) => v * f); }
    if (K.type === 'none' || ch.every((c) => c < 0)) return [255, 255, 255];
    const w = val(row, ch[3]); if (w) return [w, w, w];
    const c = [val(row, ch[0]), val(row, ch[1]), val(row, ch[2])]; return K.type === 'cmy' ? c.map((v) => 255 - v) : c;
  };
  const open = (row) => { if (shut < 0) return true; const v = row[shut], s = cfg.shutter; return s.closed ? !s.closed.some(([a, b]) => v >= a && v <= b) : s.open >= 0 ? v >= s.open : v <= -s.open; };
  // Its channels may not be in any FPP's file: then there's no beam.
  let here = 0; for (let n = 1; n <= count; n++) if (at(n) >= 0) here++;
  const turn = (a) => Math.round((((a % 360) + 360) % 360) / 360 * 65535);
  return {
    here: here > 0,
    write(row, out, o) {
      out.fill(0, o, o + count * 3);
      const p = turn(pan(row) + cfg.orient), t = turn(tilt(row)), lit = here > 0 && (cfg.dimmer < 1 || dim >= 0) && open(row) ? (dim >= 0 ? row[dim] / 255 : 1) : 0;
      color(row).forEach((v, k) => { out[o + k] = Math.round(v * lit) & 0xfc; });
      out[o + 3] = p >> 8; out[o + 4] = p & 255; out[o + 6] = t >> 8; out[o + 7] = t & 255;
    },
  };
}

// read(at, length) gives bytes of the file, or null when it can't.
function readHeader(read) {
  const b = read(0, 32);
  if (!b || b.length < 28) throw new Error('Not a sequence file.');
  const magic = b.toString('latin1', 0, 4);
  if (magic !== 'PSEQ' && magic !== 'FSEQ') throw new Error('Not a sequence file.');
  const h = { data: b.readUInt16LE(4), major: b[7], channels: b.readUInt32LE(10), frames: b.readUInt32LE(14), step: 0, comp: 0, blocks: [], ranges: null };
  if (h.major === 1) h.step = b.readUInt16LE(18);
  else if (h.major === 2) {
    if (b.length < 32) throw new Error('Not a sequence file.');
    h.step = b[18];
    h.comp = b[20] & 0x0f;
    const nBlocks = b[21] | ((b[20] & 0xf0) << 4);
    const t = read(32, h.data - 32), rAt = nBlocks * 8;
    let nRanges = b[22];
    if (!t || t.length !== h.data - 32 || t.length < rAt + nRanges * 6) throw new Error('The sequence file is damaged.');
    let off = h.data;
    for (let i = 0; i < nBlocks; i++) {
      const len = t.readUInt32LE(i * 8 + 4);
      if (len) h.blocks.push({ off, len });
      off += len;
    }
    if (nRanges) {
      const list = (buf, at, n) => Array.from({ length: n }, (_, i) => [buf.readUIntLE(at + i * 6, 3), buf.readUIntLE(at + i * 6 + 3, 3)]);
      const sum = (l) => l.reduce((a, x) => a + x[1], 0);
      let l = list(t, rAt, nRanges);
      // One byte counts the ranges. Past 255, files before 2.3 kept only the
      // low byte of the count; 2.3 puts the whole list in an "SR" block after
      // the lights and points to it from the header.
      const end = b.readUInt16LE(8) - 32, all = (end - rAt) / 6;
      if (Number.isInteger(all) && all > nRanges && end <= t.length && (all & 255) === nRanges) { const m = list(t, rAt, all); if (sum(m) === h.channels) l = m; }
      for (let at = end; at > 0 && at + 4 <= t.length;) {
        const len = t.readUInt16LE(at), code = t.toString('latin1', at + 2, at + 4);
        if (len < 4) break;
        if (code === 'ED' && at + 18 <= t.length && t.toString('latin1', at + 4, at + 6) === 'SR') {
          const n = t.readUInt32LE(at + 14), sr = n % 6 === 0 && n < 6e6 ? read(Number(t.readBigUInt64LE(at + 6)), n) : null;
          if (sr && sr.length === n) l = list(sr, 0, n / 6); else h.more = true;   // there are more than are listed here
        }
        at += len;
      }
      h.ranges = [];
      let at = 0;
      for (const [start, len] of l) { h.ranges.push({ start, len, at }); at += len; }
      h.channels = at;
    }
  } else throw new Error('This sequence file version is not supported.');
  if (!h.step || !h.frames || !h.channels || h.channels > MAX_CHANNELS) throw new Error('The sequence file is damaged or too big.');
  return h;
}
function fileHeader(file) {
  const fd = fs.openSync(file, 'r');
  try { return readHeader((at, n) => { const b = Buffer.alloc(n); return b.subarray(0, fs.readSync(fd, b, 0, n, at)); }); } finally { fs.closeSync(fd); }
}
// Only the start of a file on an FPP: enough to know which channels it has.
async function peek(url) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await fetch(url, { redirect: 'error', signal: stop.signal });
    if (r.status === 404) throw new Error('NOT_FOUND');
    if (!r.ok) throw new Error('The show player answered ' + r.status + '.');
    let b = Buffer.alloc(0);
    for await (const part of r.body) { b = Buffer.concat([b, part]); if (b.length >= 32 && b.length >= b.readUInt16LE(4)) break; }
    return readHeader((at, n) => (at + n <= b.length ? b.subarray(at, at + n) : at ? null : b));
  } finally { clearTimeout(t); stop.abort(); }
}
// Where a channel is in one frame of the file; -1 when it isn't in there.
function inFile(h, ch) {
  if (!h.ranges) return ch < h.channels ? ch : -1;
  const s = h.sorted || (h.sorted = [...h.ranges].sort((a, b) => a.start - b.start));
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid].start <= ch) lo = mid + 1; else hi = mid; }
  const r = s[lo - 1];
  return r && ch < r.start + r.len ? r.at + ch - r.start : -1;
}

// The uncompressed frames, in order, in pieces of any size.
async function* parts(file, h) {
  if (h.comp === 0) { yield* fs.createReadStream(file, { start: h.data, highWaterMark: 1 << 20 }); return; }
  for (const bl of h.blocks) {
    const src = fs.createReadStream(file, { start: bl.off, end: bl.off + bl.len - 1, highWaterMark: 1 << 18 });
    if (h.comp === 2) yield* src.pipe(zlib.createInflate());
    else if (h.comp === 1) {
      if (zlib.createZstdDecompress) yield* src.pipe(zlib.createZstdDecompress());
      else {   // Node 18–22.14
        const { Decompress } = require('./vendor-fzstd');
        let got = [];
        const d = new Decompress((b) => got.push(Buffer.from(b)));
        for await (const b of src) { d.push(new Uint8Array(b)); yield* got; got = []; }
      }
    } else throw new Error('This sequence file uses a compression that is not supported.');
  }
}
// next(row, at) copies the file's next frame into row; false at the end.
function frameReader(file, h) {
  const it = parts(file, h);
  let b = null, i = 0;
  return async (row, at) => {
    for (let n = 0; n < h.channels;) {
      while (!b || i >= b.length) { const x = await it.next(); if (x.done) return false; b = x.value; i = 0; }
      const k = Math.min(b.length - i, h.channels - n);
      b.copy(row, at + n, i, i + k); n += k; i += k;
    }
    return true;
  };
}

// The channels the layout's pixels use, each once.
function channelsOf(layout) {
  const s = new Set();
  for (const m of layout.models) if (!m.big) for (const ch of m.ch) for (let k = 0; k < Math.min(m.per, m.per >= 3 ? 4 : 1); k++) s.add(ch + k);
  return s;
}

// files: [{ file, h }], the same sequence with different channels. A channel
// comes from the first file that has it.
async function convert(files, layout, out, heads) {
  const h = { ...files[0].h, channels: 0 };
  for (const f of files) { f.at = h.channels; h.channels += f.h.channels; }
  if (h.channels > MAX_CHANNELS) throw new Error('The sequence file is damaged or too big.');
  const find = (ch) => { for (const f of files) { const o = inFile(f.h, ch); if (o >= 0) return f.at + o; } return -1; };
  const picks = channelPicks(layout, find);
  let found = 0;
  for (const p of picks) if (p >= 0) found++;
  if (!found) throw new Error('None of the layout’s lights are in this sequence file.');
  const missing = layout.models.filter((m) => !m.big && m.ch.every((ch) => find(ch) < 0)).map((m) => m.name).slice(0, 500);

  const skip = h.step < 25 ? Math.ceil(25 / h.step) : 1;   // at most 40 pictures a second
  const stepMs = h.step * skip;
  const perPiece = Math.max(1, Math.round(PIECE_SECONDS * 1000 / stepMs));
  const bytes = layout.nodes * 3;
  const row = Buffer.alloc(h.channels);
  const heavy = [], movers = [];
  { let o = 0; for (const m of layout.models) { if (m.big) continue; const n = m.ch.length, cfg = heads && n >= 3 && Object.prototype.hasOwnProperty.call(heads.heads, m.name) ? heads.heads[m.name] : null;
    if (cfg) movers.push([o, headReader(cfg, m.ch.reduce((a, b) => Math.min(a, b)), n, find, stepMs)]); else if (n > HEAVY_NODES) heavy.push([o, o + n * 3]); o += n * 3; } }
  let frame = 0, kept = 0;
  let piece = Buffer.alloc(perPiece * bytes);
  let prev = Buffer.alloc(bytes), cur = Buffer.alloc(bytes);
  let inPiece = 0;
  const pieces = [0];
  let written = 0;
  const ofd = fs.openSync(out + '.bin.tmp', 'w');

  const flush = () => {
    if (!inPiece) return;
    const z = zlib.gzipSync(piece.subarray(0, inPiece * bytes), { level: 6 });
    fs.writeSync(ofd, z);
    written += z.length;
    pieces.push(written);
    inPiece = 0;
  };
  const takeRow = () => {
    if (frame % skip === 0) {
      for (let n = 0, o = 0, p = 0; n < layout.nodes; n++, o += 3, p += 4) {
        const w = picks[p + 3] >= 0 ? row[picks[p + 3]] : 0;
        for (let k = 0; k < 3; k++) {
          const v = (picks[p + k] >= 0 ? row[picks[p + k]] : 0) + w;
          // Six bits a colour: looks the same, a good deal smaller.
          cur[o + k] = (v > 255 ? 255 : v) & 0xfc;
        }
      }
      for (const [o, head] of movers) head.write(row, cur, o);
      for (const [a, b] of heavy) { if (stepMs < 40 && (inPiece & 1)) prev.copy(cur, a, a, b); else for (let i = a; i < b; i++) cur[i] &= 0xf8; }
      // Each piece starts with a whole picture; the rest are changes only.
      const at = inPiece * bytes;
      if (inPiece === 0) cur.copy(piece, at);
      else for (let i = 0; i < bytes; i++) piece[at + i] = cur[i] ^ prev[i];
      const t = prev; prev = cur; cur = t;
      kept++;
      if (++inPiece === perPiece) flush();
    }
    frame++;
    if (frame % 400 === 0) progress('Converting', Math.round(frame / h.frames * 100));
  };
  try {
    const readers = files.map((f) => frameReader(f.file, f.h));
    read: while (frame < h.frames) {
      for (let i = 0; i < files.length; i++) if (!await readers[i](row, files[i].at)) break read;
      takeRow();
    }
    flush();
  } finally { fs.closeSync(ofd); }
  if (frame < h.frames) { fs.rmSync(out + '.bin.tmp', { force: true }); throw new Error('The sequence file is cut short.'); }
  const meta = { rev: crypto.randomBytes(5).toString('hex'), layoutRev: layout.rev, heads: heads ? heads.rev : '', beams: movers.filter((m) => m[1].here).length, turned: movers.map((m) => m[0] / 3), nodes: layout.nodes, stepMs, frames: kept, perPiece, pieces, bytes: written, seconds: Math.round(kept * stepMs / 1000), missing };
  fs.renameSync(out + '.bin.tmp', out + '.bin');
  fs.writeFileSync(out + '.json.tmp', JSON.stringify(meta));
  fs.renameSync(out + '.json.tmp', out + '.json');
  return { bytes: written, seconds: meta.seconds };
}

// xLights' "sparse" uploads give each FPP only the channels it runs itself, so
// the show player's file may have few of the lights or none. What it lacks is
// taken from the show's other FPPs, and only from the ones that have some.
async function songJob(d) {
  const layout = JSON.parse(fs.readFileSync(d.layout, 'utf8'));
  const need = channelsOf(layout), files = [], temps = [];
  const has = (h) => { let n = 0; for (const ch of need) if (inFile(h, ch) >= 0) n++; return n; };
  const take = async (url) => {
    const tmp = `${d.out}.fseq${temps.length}.tmp`; temps.push(tmp);
    await download(url, tmp, d.bytesPerSec, 2e9);
    const h = fileHeader(tmp);
    if (files.length && (h.step !== files[0].h.step || h.frames !== files[0].h.frames)) return;
    files.push({ file: tmp, h });
    for (const ch of need) if (inFile(h, ch) >= 0) need.delete(ch);
  };
  try {
    const first = d.others.length ? await peek(d.url) : null;
    if (!first || first.more || has(first)) await take(d.url);
    if (need.size && d.others.length) {
      const found = (await Promise.all(d.others.map(async (urls) => {
        for (const url of urls) { try { return { url, h: await peek(url) }; } catch (_) { /* another address, or not there */ } }
        return null;
      }))).filter((o) => o && o.h.step === first.step && o.h.frames === first.frames);   // another version of the song wouldn't fit
      while (need.size && found.length) {
        for (const o of found) o.n = has(o.h);
        found.sort((a, b) => b.n - a.n || (b.h.more ? 1 : 0) - (a.h.more ? 1 : 0));
        const o = found.shift();
        if (!o.n && !o.h.more) break;
        try { await take(o.url); } catch (_) { /* do without this one */ }
      }
    }
    if (!files.length) throw new Error('None of the layout’s lights are in this sequence file.');
    progress('Converting', 0);
    let heads = null; try { heads = JSON.parse(fs.readFileSync(d.heads, 'utf8')); } catch (_) {}     // most shows have none
    return await convert(files, layout, d.out, heads);
  } finally { for (const t of [...temps, d.out + '.bin.tmp']) fs.rmSync(t, { force: true }); }
}

(workerData.job === 'layout' ? layoutJob(workerData) : songJob(workerData))
  .then((result) => parentPort.postMessage({ result }))
  .catch((e) => {
    const msg = String(e && e.message || e);
    const cause = e && e.cause && e.cause.code;
    parentPort.postMessage({ error: cause || /fetch failed|aborted/i.test(msg) ? 'Could not reach the show player.' : msg });
  });
