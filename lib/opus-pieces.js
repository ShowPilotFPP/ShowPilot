// ============================================================
// opus-pieces.js — any part of an Ogg Opus song as a file of its own
// ============================================================
// The same idea as mp3-tail.js, for the smaller copies (lib/small-audio.js):
// read the song's 20 ms packets once, then write the ones that are needed
// into a new, complete Ogg file. A decoder needs a moment to warm up after a
// cut, so a piece starts a few packets early and says how much of its
// beginning to drop (the pre-skip every Opus file has). What's left starts at
// an exact song time.
'use strict';
const fs = require('fs');

const RATE = 48000;
const WARM = 8;                 // packets before the cut (160 ms; RFC 7845 asks for 80)
const cache = new Map();        // path -> { mtimeMs, size, index }

const CRC = new Uint32Array(256).map((_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
function crc(buf) { let c = 0; for (let i = 0; i < buf.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ buf[i]) & 255]) >>> 0; return c; }

// Samples (at 48 kHz) in a packet, from its first byte (RFC 6716, 3.1).
function samples(p) {
  const c = p[0] >> 3, n = p[0] & 3;
  const one = c < 12 ? [480, 960, 1920, 2880][c & 3] : c < 16 ? [480, 960][c & 1] : [120, 240, 480, 960][c & 3];
  return one * (n === 0 ? 1 : n < 3 ? 2 : p.length > 1 ? p[1] & 63 : 0);
}

// → { head, packets, at (samples before each packet), total, skip } or null
function buildIndex(buf) {
  let pos = 0, part = [], last = 0; const all = [];
  while (pos + 27 <= buf.length && buf.toString('latin1', pos, pos + 4) === 'OggS') {
    const gran = buf.readBigInt64LE(pos + 6), n = buf[pos + 26]; let o = pos + 27 + n;
    for (let i = 0; i < n; i++) {
      const len = buf[pos + 27 + i];
      part.push(buf.subarray(o, o + len)); o += len;
      if (len < 255) { all.push(part.length === 1 ? part[0] : Buffer.concat(part)); part = []; }
    }
    if (o > buf.length) return null;
    if (gran > 0n) last = Number(gran);
    pos = o;
  }
  const head = all[0];
  if (!head || head.toString('latin1', 0, 8) !== 'OpusHead' || !all[1] || all[1].toString('latin1', 0, 8) !== 'OpusTags') return null;
  const packets = all.slice(2).filter((p) => p.length), at = new Float64Array(packets.length + 1);
  packets.forEach((p, i) => { at[i + 1] = at[i] + samples(p); });
  if (packets.length < 10 || packets.some((p) => samples(p) !== 960)) return null;       // ours always are 20 ms
  const skip = head.readUInt16LE(10), end = last > skip && last <= at[packets.length] ? last : at[packets.length];
  return { head: Buffer.from(head), packets, end, skip, totalSec: (end - skip) / RATE };
}

const TAGS = Buffer.concat([Buffer.from('OpusTags'), Buffer.from([9, 0, 0, 0]), Buffer.from('ShowPilot'), Buffer.alloc(4)]);
function page(packets, gran, seq, flags) {
  const lace = [];
  for (const p of packets) { for (let n = p.length; n >= 255; n -= 255) lace.push(255); lace.push(p.length % 255); }
  const h = Buffer.alloc(27 + lace.length);
  h.write('OggS', 0, 'latin1'); h[5] = flags; h.writeBigInt64LE(BigInt(gran), 6); h.writeUInt32LE(0x53504c54, 14); h.writeUInt32LE(seq, 18);
  h[26] = lace.length; h.set(lace, 27);
  const out = Buffer.concat([h, ...packets]);
  out.writeUInt32LE(crc(out), 22);
  return out;
}
function write(idx, first, end, skip, lastGran) {
  const head = Buffer.from(idx.head); head.writeUInt16LE(skip, 10);
  const pages = [page([head], 0, 0, 2), page([TAGS], 0, 1, 0)];
  let group = [], laces = 0, seq = 2;
  for (let i = first; i < end; i++) {
    const p = idx.packets[i], l = Math.floor(p.length / 255) + 1, isLast = i === end - 1;
    if (group.length && laces + l > 255) { pages.push(page(group, (i - first) * 960, seq++, 0)); group = []; laces = 0; }
    group.push(p); laces += l;
    if (isLast || group.length === 50) { pages.push(page(group, isLast ? lastGran : (i + 1 - first) * 960, seq++, isLast ? 4 : 0)); group = []; laces = 0; }
  }
  return Buffer.concat(pages);
}

// The same packets as WebM, which Safari could decode years before Ogg.
const num = (n, len) => { const b = Buffer.alloc(len); for (let i = len - 1; i >= 0; i--) { b[i] = n % 256; n = Math.floor(n / 256); } return b; };
function el(id, ...body) {
  const d = Buffer.concat(body), l = d.length < 127 ? num(0x80 + d.length, 1) : Buffer.concat([num(0x10 + Math.floor(d.length / 0x1000000), 1), num(d.length % 0x1000000, 3)]);
  return Buffer.concat([Buffer.from(id, 'hex'), l, d]);
}
const f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return b; };
function writeWebm(idx, first, end, skip) {
  const head = Buffer.from(idx.head); head.writeUInt16LE(skip, 10);
  const clusters = [];
  for (let i = first; i < end; i += 50) {           // a second each
    const blocks = [];
    for (let k = i; k < Math.min(end, i + 50); k++) blocks.push(el('a3', Buffer.from([0x81]), num((k - i) * 20, 2), Buffer.from([0x80]), idx.packets[k]));
    clusters.push(el('1f43b675', el('e7', num((i - first) * 20, 4)), ...blocks));
  }
  return Buffer.concat([
    el('1a45dfa3', el('4286', num(1, 1)), el('42f7', num(1, 1)), el('42f2', num(4, 1)), el('42f3', num(8, 1)), el('4282', Buffer.from('webm')), el('4287', num(4, 1)), el('4285', num(2, 1))),
    el('18538067',
      el('1549a966', el('2ad7b1', num(1000000, 3)), el('4489', f64((end - first) * 20)), el('4d80', Buffer.from('ShowPilot')), el('5741', Buffer.from('ShowPilot'))),
      el('1654ae6b', el('ae', el('d7', num(1, 1)), el('73c5', num(1, 1)), el('9c', num(0, 1)), el('83', num(2, 1)), el('86', Buffer.from('A_OPUS')), el('63a2', head),
        el('56aa', num(Math.round(skip * 1e9 / RATE), 4)), el('56bb', num(80000000, 4)), el('e1', el('b5', f64(RATE)), el('9f', num(head[9], 1))))),
      ...clusters),
  ]);
}

function getIndex(path) {
  let st; try { st = fs.statSync(path); } catch (_) { return null; }
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { cache.delete(path); cache.set(path, hit); return hit.index; }
  let index = null; try { index = buildIndex(fs.readFileSync(path)); } catch (_) { /* not one of ours */ }
  cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, index });
  while (cache.size > 8) cache.delete(cache.keys().next().value);
  return index;
}

/**
 * The song from just before fromSec, for at least forSec seconds (all of it
 * when left out), as Ogg or WebM. skipSec: what the decoder has to drop from
 * the beginning, for one that doesn't. → { body, skipSec, startSec, endSec (null = to the end), totalSec }
 */
function piece(idx, fromSec, forSec, webm = false) {
  const n = idx.packets.length;
  // Every 20 ms of the song: a whole sample at 48 as well as at 44.1 kHz, so a
  // piece lies exactly on the one before it.
  const cut = Math.max(0, Math.min(Math.floor((idx.end - idx.skip - 1) / 960), Math.floor(Math.max(0, fromSec) * RATE / 960))) * 960;
  const first = Math.max(0, Math.floor((cut + idx.skip) / 960) - WARM), before = cut + idx.skip - first * 960;
  // WebM counts in whole milliseconds: drop up to one more, and start later by it.
  const more = webm ? (48 - before % 48) % 48 : 0, skip = before + more;
  const startSec = (cut + more) / RATE;
  let end = n;
  if (forSec > 0) end = Math.min(n, Math.ceil(((startSec + forSec) * RATE + idx.skip) / 960));
  const toEnd = end >= n || end * 960 >= idx.end;
  if (toEnd) end = n;
  const body = webm ? writeWebm(idx, first, end, skip) : write(idx, first, end, skip, toEnd ? idx.end - first * 960 : (end - first) * 960);
  return { body, skipSec: skip / RATE, startSec, endSec: toEnd ? null : (end * 960 - idx.skip) / RATE, totalSec: idx.totalSec };
}

module.exports = { getIndex, buildIndex, piece };
