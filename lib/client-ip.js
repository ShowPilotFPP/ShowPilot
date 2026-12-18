// ShowPilot — the visitor's real IP address, and IP / CIDR matching
// (v0.33.288-beta.1+).
//
// Behind a Cloudflare tunnel (cloudflared) or a reverse proxy, every request
// reaches ShowPilot from the proxy itself, and the visitor's real address is
// in a header. Headers can be typed by anyone, so they're only believed when
// the request came straight from this machine or the local network (where
// cloudflared or the proxy runs), or when config.trustProxy is set. A request
// from the open internet uses its own connection address, whatever its
// headers say.
//
// Order when trusted: CF-Connecting-IP (Cloudflare), X-Real-IP, then the
// first X-Forwarded-For entry.
//
// No dependencies, so any module can use it.

const net = require('net');

function norm(ip) {
  let v = String(ip || '').trim();
  if (v.startsWith('[') && v.includes(']')) v = v.slice(1, v.indexOf(']'));
  if (/^::ffff:/i.test(v) && net.isIPv4(v.slice(7))) v = v.slice(7);
  return v;
}

function isPrivateIp(ip) {
  const v = norm(ip).toLowerCase();
  if (!v) return false;
  if (v === 'localhost' || v === '::1') return true;
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    if (a === 127 || a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
    return false;
  }
  if (net.isIPv6(v)) return /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
  return false;
}

function trustProxy() {
  try { return !!require('./config-loader').trustProxy; } catch (_) { return false; }
}

function header(req, name) {
  const v = req.headers && req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function clientIp(req) {
  if (!req) return '';
  const peer = norm((req.socket && req.socket.remoteAddress) || (req.connection && req.connection.remoteAddress) || req.ip || '');
  if (isPrivateIp(peer) || trustProxy()) {
    const cf = norm(header(req, 'cf-connecting-ip'));
    if (net.isIP(cf)) return cf;
    const real = norm(header(req, 'x-real-ip'));
    if (net.isIP(real)) return real;
    const xff = header(req, 'x-forwarded-for');
    if (xff) {
      const first = norm(String(xff).split(',')[0]);
      if (net.isIP(first)) return first;
    }
  }
  return peer;
}

// ---- matching ----------------------------------------------------------

function v4ToBig(ip) {
  return ip.split('.').reduce((n, p) => (n << 8n) + BigInt(Number(p)), 0n);
}
function v6ToBig(ip) {
  let v = ip.toLowerCase();
  // An embedded IPv4 tail (::ffff:1.2.3.4) becomes two hextets.
  const m = v.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const n = Number(v4ToBig(m[1]));
    v = v.slice(0, -m[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16);
  }
  const [head, tail] = v.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const parts = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  if (parts.length !== 8) return null;
  return parts.reduce((n, p) => (n << 16n) + BigInt(parseInt(p || '0', 16)), 0n);
}

// "1.2.3.4", "1.2.3.0/24", "2001:db8::/32" or "2001:db8::1". Returns null
// for anything that isn't one of those.
function parseRule(rule) {
  const s = String(rule || '').trim();
  if (!s) return null;
  const [addrRaw, bitsRaw] = s.split('/');
  const addr = norm(addrRaw);
  const fam = net.isIP(addr);
  if (!fam) return null;
  const max = fam === 4 ? 32 : 128;
  let bits = max;
  if (bitsRaw !== undefined) {
    if (!/^\d{1,3}$/.test(bitsRaw)) return null;
    bits = Number(bitsRaw);
    if (bits > max) return null;
  }
  const big = fam === 4 ? v4ToBig(addr) : v6ToBig(addr);
  if (big === null) return null;
  const mask = bits === 0 ? 0n : (((1n << BigInt(bits)) - 1n) << BigInt(max - bits));
  return { fam, bits, net: big & mask, mask, text: bits === max ? addr : addr + '/' + bits };
}

function ipMatches(ip, rule) {
  const r = typeof rule === 'string' ? parseRule(rule) : rule;
  const a = norm(ip);
  if (!r || !a) return false;
  const fam = net.isIP(a);
  if (fam !== r.fam) return false;
  const big = fam === 4 ? v4ToBig(a) : v6ToBig(a);
  return big !== null && (big & r.mask) === r.net;
}

module.exports = { clientIp, isPrivateIp, parseRule, ipMatches, norm };
