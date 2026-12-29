'use strict';
// ============================================================
// SSRF guard for admin-supplied URLs (v0.33.291+)
// ============================================================
// A few admin-only features fetch a URL the admin typed (set a cover from a
// web address, pull a Help & FAQ image from one). Without a check, a crafted
// address — or a redirect from one — could point ShowPilot's own fetch at the
// LAN, localhost, or the cloud metadata service (169.254.169.254) and use the
// server as a proxy to probe them.
//
// publicLookup() resolves the host, refuses any private / loopback /
// link-local address, and returns a Node `lookup` function pinned to exactly
// the addresses it validated. Passing that lookup to http.get / https.get
// makes the socket connect to a checked address, so the name can't be rebound
// to the LAN between the check and the request (DNS-rebinding TOCTOU). Follow
// redirects by hand and call publicLookup again for each hop.
//
// Reuses isPrivateIp() from client-ip.js, which already covers loopback,
// RFC-1918, link-local (169.254.x, so metadata too), CGNAT and IPv6 ULA /
// link-local.
// ============================================================

const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');
const { isPrivateIp } = require('./client-ip');

// Resolve + validate the URL's host once, and hand back the parsed URL plus a
// `lookup` that only ever yields those validated addresses. Throws if the URL
// isn't http(s), can't be resolved, or resolves to any private address.
async function publicLookup(urlStr) {
  let u;
  try { u = new URL(String(urlStr)); } catch { throw new Error('that address is not valid.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('the address must be http or https.');
  const host = u.hostname.replace(/^\[/, '').replace(/\]$/, '');
  let addrs;
  if (net.isIP(host)) {
    addrs = [{ address: host, family: net.isIP(host) }];
  } else {
    try { addrs = await dns.lookup(host, { all: true }); }
    catch { throw new Error('that address could not be found.'); }
  }
  if (!addrs.length) throw new Error('that address could not be found.');
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new Error('that address is not allowed.');
  }
  // A Node lookup() that returns only the addresses we just validated, so the
  // actual connection can't resolve the name to something else (rebinding).
  const lookup = (hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    const fam = options && options.family;
    const pick = fam ? addrs.filter((a) => a.family === fam) : addrs;
    const chosen = pick.length ? pick : addrs;
    if (options && options.all) return cb(null, chosen.map((a) => ({ address: a.address, family: a.family })));
    return cb(null, chosen[0].address, chosen[0].family);
  };
  return { url: u, lookup };
}

// Validate only (no pinned connection). Kept for callers that follow redirects
// through their own re-entrant fetch and just need the private-address check.
async function assertPublicUrl(urlStr) {
  return (await publicLookup(urlStr)).url;
}

// Download bytes over http(s) with the host validated AND the connection
// pinned to the validated IP, following redirects by hand (each re-validated
// and re-pinned) and capping total bytes. For admin-supplied image URLs.
// Throws Error on any problem; the message is safe to show the admin.
function fetchImageBytes(urlStr, opts = {}) {
  const maxBytes = opts.maxBytes || 8 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs || 15000;
  const httpsOnly = opts.httpsOnly !== false;
  return new Promise((resolve, reject) => {
    let hops = 0;
    const go = async (current) => {
      if (++hops > 6) return reject(new Error('too many redirects.'));
      let pinned;
      try { pinned = await publicLookup(current); } catch (e) { return reject(e); }
      if (httpsOnly && pinned.url.protocol !== 'https:') return reject(new Error('the address must be https.'));
      const lib = pinned.url.protocol === 'https:' ? https : http;
      const req = lib.get(pinned.url.href, {
        lookup: pinned.lookup,
        timeout: timeoutMs,
        headers: { 'User-Agent': 'ShowPilot', Accept: 'image/*' },
      }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          let next;
          try { next = new URL(res.headers.location, pinned.url).href; } catch { return reject(new Error('bad redirect.')); }
          return go(next);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return reject(new Error('the site answered ' + res.statusCode + '.')); }
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) { reject(new Error('it is bigger than ' + Math.round(maxBytes / 1048576) + ' MB.')); req.destroy(); return; }
          chunks.push(c);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('the site took too long.')));
    };
    go(urlStr).catch(reject);
  });
}

module.exports = { assertPublicUrl, publicLookup, fetchImageBytes };
