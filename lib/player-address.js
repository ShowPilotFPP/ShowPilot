// ============================================================
// Where is the show player on this network? (v0.33.291-beta.5+)
//
// ShowPilot connects back to the show player for the live song position, the
// Virtual Show, effect names and more. Its address used to be only where its
// heartbeats came from. When the plugin's ShowPilot Server URL is the show's
// public address (a Cloudflare Tunnel or other proxy), they come from the
// proxy instead, so ShowPilot never learned it, or learned the wrong one.
//
// Plugin 0.14.49+ says its own address too (`lanAddress`). It's only used
// after something that really is a show player has answered there, and only a
// private IPv4 address is ever asked. What decides:
//
//   1. heartbeats come from a private address and no other is claimed: that one
//   2. they differ: the one they come from if a show player answers there
//      (an FPP with two networks), else the claimed one if one answers there
//   3. neither answers: a private address they come from, as before
//
// Answers are kept for a while so heartbeats don't cause a check each time.
// ============================================================

const http = require('http');

const FOUND_MS = 30 * 60 * 1000;
const MISSED_MS = 60 * 1000;

function isPrivateLanIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  // Cloud metadata endpoint — explicitly blocked even though it falls in 169.254.0.0/16
  if (ip === '169.254.169.254') return false;
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m || m.slice(1).some((n) => Number(n) > 255)) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31);
}

// Scenario tests stand in for a show player on the network.
function target(ip, port) {
  if (process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_LAN) {
    const [fake, to] = process.env.SHOWPILOT_TEST_LAN.split('=');
    return ip === fake ? { host: '127.0.0.1', port: Number(to) } : null;
  }
  return { host: ip, port };
}

function getJson(ip, port, path) {
  return new Promise((resolve) => {
    const t = target(ip, port);
    if (!t) return resolve(null);
    const req = http.get({ hostname: t.host, port: t.port, path, timeout: 3000 }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; if (s.length > 1024 * 1024) req.destroy(); });
      res.on('end', () => { try { resolve(res.statusCode === 200 ? JSON.parse(s) : null); } catch { resolve(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.on('close', () => resolve(null));
  });
}

// The plugin's audio daemon, or FPP's own status (the daemon may be off).
async function isShowPlayer(ip, daemonPort) {
  const [daemon, fpp] = await Promise.all([
    getJson(ip, daemonPort || 8090, '/health'),
    getJson(ip, 80, '/api/system/status'),
  ]);
  return !!(daemon && daemon.ok === true && 'wsClients' in daemon) || !!(fpp && ('fppd' in fpp || 'mode_name' in fpp));
}

const answers = new Map();   // "source|claimed" → { ip, at }
const asking = new Set();

// The address to use for a heartbeat, or null when it isn't known (yet). When
// it has to be checked first, onFound(ip) is called once that's done.
function addressFor({ source, claimed, daemonPort }, onFound, now = Date.now()) {
  const from = isPrivateLanIp(source) ? source : null;
  const says = isPrivateLanIp(claimed) ? claimed : null;
  if (!says || says === from) return from;
  const key = `${from || ''}|${says}`;
  const known = answers.get(key);
  if (known && now - known.at < (known.ip ? FOUND_MS : MISSED_MS)) return known.ip || from;
  if (!asking.has(key)) {
    asking.add(key);
    (async () => {
      const ip = from && await isShowPlayer(from, daemonPort) ? from : await isShowPlayer(says, daemonPort) ? says : null;
      if (answers.size > 50) answers.clear();
      answers.set(key, { ip, at: Date.now() });
      if (ip) onFound(ip);
    })().catch(() => {}).finally(() => asking.delete(key));
  }
  // Being checked again: keep what was right until the new answer is in.
  return known && known.ip ? known.ip : null;
}

module.exports = { addressFor, isPrivateLanIp };
