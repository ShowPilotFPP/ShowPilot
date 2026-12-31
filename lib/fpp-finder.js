// ============================================================
// Finds FPP on the home network for the setup wizard (v0.33.291-beta.15+)
//
// FPP only takes a pasted plugin address in developer mode, but ShowPilot's
// plugin is in FPP's own list. So the wizard looks for FPP and links straight
// to the plugin's card there (public/admin/setup.js). It never installs
// anything itself: FPP shows people what a plugin sends before they accept.
//
//   find(host)     asks every address on this computer's networks, and on the
//                  network of the address the admin page is open at (in Docker
//                  that's the only way to know the home network)
//   check(list)    asks only these again: is the plugin installed yet?
//
// Read-only requests, private IPv4 addresses only, redirects not followed.
// ============================================================
'use strict';
const http = require('http');
const os = require('os');
const { isPrivateLanIp, target } = require('./player-address');

const PLUGIN = 'showpilot-plugin';
const MAX_NETWORKS = 4, AT_ONCE = 128, KNOCK_MS = 1500, READ_MS = 5000;
// Adapters that only lead to containers, virtual machines or a VPN. On Windows
// with Hyper-V the real network can be on "vEthernet (its name)", so of those
// only the ones Windows and Docker make for themselves are left out (beta.38).
const SKIP = /^(docker|br-|veth(?!ernet)|tun|tap|utun|wg|tailscale|vmnet|bridge|vEthernet \((Default Switch|WSL|nat\b|Docker|Container|FSE))/i;
const virtualAdapter = (name) => SKIP.test(name);
const inDocker = () => !!process.env.SHOWPILOT_DOCKER || require('fs').existsSync('/.dockerenv');

// { status, body, realm }; status 0 when nothing answers. The short time is
// only for connecting: a busy Pi can take a while to answer.
function get(ip, path) {
  return new Promise((resolve) => {
    const t = target(ip, 80);
    if (!t) return resolve({ status: 0 });
    let done = false;
    const end = (r) => { if (done) return; done = true; clearTimeout(knock); clearTimeout(read); req.destroy(); resolve(r); };
    const req = http.get({ hostname: t.host, port: t.port, path, agent: false, headers: { Accept: 'application/json' } }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; if (s.length > 262144) end({ status: 0 }); });
      res.on('end', () => { let body = null; try { body = JSON.parse(s); } catch { /* not JSON */ } end({ status: res.statusCode, body, realm: String(res.headers['www-authenticate'] || '') }); });
      res.on('error', () => end({ status: 0 }));
    });
    const knock = setTimeout(() => end({ status: 0 }), KNOCK_MS), read = setTimeout(() => end({ status: 0 }), READ_MS);
    req.on('socket', (s) => s.once('connect', () => clearTimeout(knock)));
    req.on('error', () => end({ status: 0 }));
  });
}

const word = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').slice(0, n) : '');

// What's there, or null when it isn't an FPP that takes plugins.
async function look(ip) {
  const info = await get(ip, '/api/system/info');
  if (info.status === 401 && /Falcon Player/i.test(info.realm)) return { address: ip, name: 'FPP', locked: true };
  const b = info.body;
  if (info.status !== 200 || !b || typeof b !== 'object' || !b.HostName || !Number.isFinite(Number(b.majorVersion))) return null;
  const plugins = await get(ip, '/api/plugin');
  if (!Array.isArray(plugins.body)) return null;
  return { address: ip, name: word(b.HostName, 60) || 'FPP', version: word(b.Version, 20).replace(/-.*/, ''), major: Number(b.majorVersion), mode: word(b.Mode, 20), installed: plugins.body.includes(PLUGIN) };
}

function networks(host) {
  const nets = new Set();
  const add = (ip) => { if (isPrivateLanIp(ip) && !ip.startsWith('169.254.')) nets.add(ip.split('.').slice(0, 3).join('.')); };
  // Scenario tests: the pretend FPP's network.
  if (process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_LAN) add(process.env.SHOWPILOT_TEST_LAN.split('=')[0]);
  add(host);
  if (!inDocker()) for (const [name, list] of Object.entries(os.networkInterfaces())) if (!virtualAdapter(name)) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) add(a.address);
  return [...nets].slice(0, MAX_NETWORKS);
}

async function ask(ips) {
  const found = [], todo = [...ips];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, async () => { while (todo.length) { const f = await look(todo.shift()); if (f) found.push(f); } }));
  // The one that plays the show first; remotes only follow it.
  const rank = (f) => (f.mode === 'remote' ? 1 : 0);
  return found.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.address.localeCompare(b.address, 'en', { numeric: true }));
}

let running = null;   // one search at a time, however many tabs ask
function find(host) {
  if (!running) {
    const nets = networks(host);
    running = ask(nets.flatMap((n) => Array.from({ length: 254 }, (_, i) => `${n}.${i + 1}`))).finally(() => { running = null; });
  }
  return running;
}
const check = (list) => ask([...new Set((Array.isArray(list) ? list : []).filter(isPrivateLanIp))].slice(0, 16));

module.exports = { find, check, networks, inDocker, virtualAdapter };
