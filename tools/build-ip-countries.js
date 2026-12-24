#!/usr/bin/env node
// Rebuilds lib/ip-countries.bin, the IP address → country table behind the
// flags on the Visitors page (read by lib/ip-country.js). Addresses change
// hands slowly, so refreshing it every few months is plenty.
//
// Source: "user-country" from https://github.com/sapics/ip-location-db
// (public domain, PDDL 1.0). Use the files on its GitHub Releases page; its
// npm packages are deprecated and known to hold wrong data.
//
//   node tools/build-ip-countries.js user-country-ipv4.csv user-country-ipv6.csv
//
// Format, brotli-compressed: a JSON header line {v, built, codes, n4, n6},
// then per family the sorted range starts and one country number per range
// (0 = unknown, else codes[n - 1]). A range runs to the next one's start.
// Starts are stored a byte column at a time (big-endian), which compresses far
// better. IPv6 keeps the top 64 bits, the network half of an address.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { parseRule } = require('../lib/client-ip');

const [f4, f6] = process.argv.slice(2);
if (!f4 || !f6) { console.error('Usage: node tools/build-ip-countries.js <ipv4.csv> <ipv6.csv>'); process.exit(1); }

const codes = [];
const idx = new Map();
function codeNo(c) {
  if (!/^[A-Z]{2}$/.test(c)) return 0;
  if (!idx.has(c)) { codes.push(c); idx.set(c, codes.length); }
  return idx.get(c);
}

function ranges(file, shift) {
  const starts = [], who = [];
  let next = 0n;
  const push = (start, c) => {
    if (starts.length && starts[starts.length - 1] === start) { starts.pop(); who.pop(); }
    if ((who.length ? who[who.length - 1] : -1) === c) return;
    starts.push(start); who.push(c);
  };
  push(0n, 0);
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const [a, b, c] = line.trim().split(',');
    const from = parseRule(a).net >> shift, to = parseRule(b).net >> shift;
    if (from < next) { if (to < next) continue; push(next, codeNo(c)); }
    else { if (from > next) push(next, 0); push(from, codeNo(c)); }
    next = to + 1n;
  }
  push(next, 0);
  return { starts, who };
}

function pack({ starts, who }, bytes) {
  const n = starts.length;
  const out = Buffer.alloc(n * (bytes + 1));
  for (let i = 0; i < n; i++) {
    for (let b = 0; b < bytes; b++) out[b * n + i] = Number((starts[i] >> BigInt(8 * (bytes - 1 - b))) & 255n);
    out[bytes * n + i] = who[i];
  }
  return out;
}

const v4 = ranges(f4, 0n), v6 = ranges(f6, 64n);
if (codes.length > 255) throw new Error('Too many countries for one byte');
const head = { v: 1, built: new Date().toISOString().slice(0, 10), codes, n4: v4.starts.length, n6: v6.starts.length };
const raw = Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), pack(v4, 4), pack(v6, 8)]);
const out = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
fs.writeFileSync(path.join(__dirname, '..', 'lib', 'ip-countries.bin'), out);
console.log(`${head.n4} IPv4 and ${head.n6} IPv6 ranges, ${codes.length} countries, ${raw.length} bytes, ${out.length} compressed`);
