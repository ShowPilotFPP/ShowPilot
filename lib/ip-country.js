// ShowPilot — which country an IP address is in (v0.33.290-beta.69+), for the
// flags on the admin Visitors page.
//
// Looked up in a table that ships with ShowPilot (lib/ip-countries.bin, made
// by tools/build-ip-countries.js, which also describes the format), so a
// visitor's address is never sent to anyone and it works offline. It's read
// the first time an admin opens the Visitors page and takes a few MB of memory.
//
// countryOf(ip) → 'US', or '' for a private, unknown or invalid address. It
// can be wrong: a VPN shows the VPN's country, and some networks are
// registered in a different country from their users.

const fs = require('fs');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { isPrivateIp, norm, parseRule } = require('./client-ip');

let table;   // undefined = not read yet, null = couldn't be read

function load() {
  if (table !== undefined) return table;
  try {
    const raw = zlib.brotliDecompressSync(fs.readFileSync(path.join(__dirname, 'ip-countries.bin')));
    const nl = raw.indexOf(10);
    const head = JSON.parse(raw.toString('utf8', 0, nl));
    let at = nl + 1;
    // Four byte columns → one array of 32-bit numbers.
    const col = (n) => {
      const a = new Uint32Array(n);
      for (let i = 0; i < n; i++) a[i] = ((raw[at + i] << 24) | (raw[at + n + i] << 16) | (raw[at + 2 * n + i] << 8) | raw[at + 3 * n + i]) >>> 0;
      at += 4 * n;
      return a;
    };
    const who = (n) => { const a = Uint8Array.from(raw.subarray(at, at + n)); at += n; return a; };
    const v4 = { hi: col(head.n4), lo: null, who: who(head.n4) };
    const v6 = { hi: col(head.n6), lo: col(head.n6), who: who(head.n6) };
    table = { codes: head.codes, v4, v6 };
  } catch (e) {
    table = null;
    console.error('[visitors] country table could not be read, so no flags:', e.message);
  }
  return table;
}

function countryOf(ip) {
  const a = norm(ip);
  const fam = net.isIP(a);
  if (!fam || isPrivateIp(a)) return '';
  const t = load();
  const rule = t && parseRule(a);
  if (!rule) return '';
  const top = fam === 4 ? rule.net : rule.net >> 64n;
  const hi = Number(fam === 4 ? top : top >> 32n);
  const lo = Number(fam === 4 ? 0n : top & 0xffffffffn);
  const r = fam === 4 ? t.v4 : t.v6;
  // The last range that starts at or before the address.
  let from = 0, to = r.hi.length - 1;
  while (from < to) {
    const mid = (from + to + 1) >> 1;
    if (r.hi[mid] < hi || (r.hi[mid] === hi && (!r.lo || r.lo[mid] <= lo))) from = mid;
    else to = mid - 1;
  }
  const c = r.who[from];
  return c ? t.codes[c - 1] : '';
}

module.exports = { countryOf };
