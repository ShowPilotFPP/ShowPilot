'use strict';
// ============================================================
// SSRF guard for admin-supplied URLs (v0.33.291+)
// ============================================================
// A few admin-only features fetch a URL the admin typed (set a cover from a
// web address, pull a Help & FAQ image from one). Without a check, a crafted
// address — or a redirect from one — could point ShowPilot's own fetch at the
// LAN, localhost, or the cloud metadata service (169.254.169.254) and use the
// server as a proxy to probe them. assertPublicUrl() resolves the host and
// refuses anything that isn't a public address, at every redirect hop.
//
// Reuses isPrivateIp() from client-ip.js, which already covers loopback,
// RFC-1918, link-local (169.254.x, so metadata too), CGNAT and IPv6 ULA /
// link-local.
// ============================================================

const dns = require('dns').promises;
const net = require('net');
const { isPrivateIp } = require('./client-ip');

// Throws if the URL isn't http(s), can't be resolved, or resolves to any
// private / loopback / link-local address. Returns the parsed URL on success.
async function assertPublicUrl(urlStr) {
  let u;
  try { u = new URL(String(urlStr)); } catch { throw new Error('that address is not valid.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('the address must be http or https.');
  const host = u.hostname.replace(/^\[/, '').replace(/\]$/, '');
  let addrs;
  if (net.isIP(host)) {
    addrs = [host];
  } else {
    try { addrs = (await dns.lookup(host, { all: true })).map((a) => a.address); }
    catch { throw new Error('that address could not be found.'); }
  }
  if (!addrs.length) throw new Error('that address could not be found.');
  for (const a of addrs) {
    if (isPrivateIp(a)) throw new Error('that address is not allowed.');
  }
  return u;
}

module.exports = { assertPublicUrl };
