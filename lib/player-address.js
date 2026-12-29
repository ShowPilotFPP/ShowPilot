// ============================================================
// Where is the show player on this network? (v0.33.291-beta.5+)
//
// ShowPilot connects back to the show player for the live song position, the
// Virtual Show, effect names and more. Its address used to be only where its
// heartbeats came from. When the plugin's ShowPilot Server URL is the show's
// public address (a Cloudflare Tunnel or other proxy), they come from the
// proxy instead, so ShowPilot never learned it, or learned the wrong one.
//
// The plugin says its own address too: `lanAddress` (0.14.49), or all of them
// in `lanAddresses` (0.14.50), because an FPP is often on two networks, the
// home one and the show's own, and this server may reach only one. It's only
// used after something that really is a show player has answered there, and only a
// private IPv4 address is ever asked. What decides:
//
//   1. heartbeats come from a private address and no other is claimed: that one
//   2. they differ: the one they come from if a show player answers there
//      (an FPP with two networks), else the claimed one if one answers there
//   3. neither answers: a private address they come from, as before
//
// Answers are kept for a while so heartbeats don't cause a check each time.
// lastTry() says how the latest check went, for the admin pages.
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

// The JSON there, or null; `why` gets a word on what went wrong: 'refused',
// 'timeout', 'unreachable' or the HTTP status.
function getJson(ip, port, path, why) {
  return new Promise((resolve) => {
    const t = target(ip, port);
    if (!t) { why.push('timeout'); return resolve(null); }
    const req = http.get({ hostname: t.host, port: t.port, path, timeout: 3000 }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; if (s.length > 1024 * 1024) req.destroy(); });
      res.on('end', () => { if (res.statusCode !== 200) why.push(String(res.statusCode)); try { resolve(res.statusCode === 200 ? JSON.parse(s) : null); } catch { resolve(null); } });
    });
    let late = false;
    req.on('timeout', () => { late = true; req.destroy(); });
    req.on('error', (e) => { why.push(late || e.code === 'ETIMEDOUT' ? 'timeout' : e.code === 'ECONNREFUSED' ? 'refused' : 'unreachable'); resolve(null); });
    req.on('close', () => { if (late) why.push('timeout'); resolve(null); });
  });
}

// The plugin's audio daemon, or FPP's own status (the daemon may be off).
// seen.web says whether FPP's web server answered too (beta.13): the Virtual
// Show copies the layout and sequences from there, and a firewall may let
// ShowPilot through to the audio port only.
async function isShowPlayer(ip, daemonPort, why = [], seen = {}) {
  const off = (() => { try { return require('./db').getConfig().fpp_web_off === 1; } catch (_) { return false; } })();   // only the audio port (beta.18)
  const [daemon, fpp] = await Promise.all([
    getJson(ip, daemonPort || 8090, '/health', why),
    off ? null : getJson(ip, 80, '/api/system/status', why),
  ]);
  seen.web = !!(fpp && ('fppd' in fpp || 'mode_name' in fpp));
  return !!(daemon && daemon.ok === true && 'wsClients' in daemon) || seen.web;
}

const answers = new Map();   // "source|claimed" → { ip, at }
const asking = new Set();
let tried = null;             // the latest check: { key, results: [{ address, result }] }
let told = [];                // the addresses the latest heartbeat gave

// For the admin pages: where the show player says it is, and what happened
// there: 'found', 'none' (it gave no usable address), 'checking', 'refused' (a
// computer answers, but not a show player), 'login' (FPP asks for its password
// and the audio daemon isn't running) or 'timeout' (nothing there). With
// several addresses, the one that got furthest. web: false when it was found
// but FPP's web server didn't answer (only the audio port is open).
const FURTHEST = ['found', 'login', 'refused', 'timeout'];
function lastTry() {
  const address = told[0] || '';
  if (!address) return { address, result: 'none', addresses: [] };
  if (!tried || tried.key !== told.join(',')) return { address, result: 'checking', addresses: told };
  const best = [...tried.results].sort((a, b) => FURTHEST.indexOf(a.result) - FURTHEST.indexOf(b.result) || (b.web === true) - (a.web === true))[0];
  return { ...best, addresses: told };
}
function wordFor(why) {
  if (why.includes('401') || why.includes('403')) return 'login';
  return why.length && why.every((w) => w === 'timeout' || w === 'unreachable') ? 'timeout' : 'refused';
}

// The address to use for a heartbeat, or null when it isn't known (yet). When
// it has to be checked first, onFound(ip) is called once that's done.
function addressFor({ source, claimed, daemonPort }, onFound, now = Date.now()) {
  const from = isPrivateLanIp(source) ? source : null;
  const says = [...new Set((Array.isArray(claimed) ? claimed : [claimed]).slice(0, 16).filter(isPrivateLanIp))].slice(0, 8);
  told = says;
  // Nothing said, or only what the heartbeat's own address shows already.
  // That one is used, but still checked (beta.12): a heartbeat getting here
  // doesn't mean this server can get there. A show player on its own VLAN
  // often may call out but not be called (the firewall lets only answers
  // back in), and then the plugin has to carry the files and the live
  // position (lib/player-files.js), which only happens when lastTry() says
  // nothing answered.
  if (!says.some((ip) => ip !== from)) {
    if (from && says.length) checkOwn(from, says, daemonPort, now);
    return from;
  }
  const key = `${from || ''}|${says.join(',')}`;
  const known = answers.get(key);
  if (known && now - known.at < (known.ip ? FOUND_MS : MISSED_MS)) return known.ip || from;
  if (!asking.has(key)) {
    asking.add(key);
    (async () => {
      const results = await Promise.all(says.map(async (ip) => {
        const why = [], seen = {};
        const there = await isShowPlayer(ip, daemonPort, why, seen);
        return { address: ip, result: there ? 'found' : wordFor(why), web: seen.web, why };
      }));
      tried = { key: says.join(','), results: results.map(({ why, ...r }) => r) };
      const first = results.find((r) => r.result === 'found');
      const fromAnswers = from && (results.some((r) => r.address === from && r.result === 'found') || (!says.includes(from) && await isShowPlayer(from, daemonPort)));
      const ip = fromAnswers ? from : first ? first.address : null;
      if (!ip) console.log(`[plugin] The show player says it is at ${says.join(' and ')}, but ShowPilot can't reach it there (${results.map((r) => r.why.join(', ') || 'no show player answered').join('; ')})`);
      else if (!results.some((r) => r.address === ip && r.web)) noWeb(ip);
      if (answers.size > 50) answers.clear();
      answers.set(key, { ip, at: Date.now() });
      if (ip) onFound(ip);
    })().catch(() => {}).finally(() => asking.delete(key));
  }
  // Being checked again: keep what was right until the new answer is in.
  return known && known.ip ? known.ip : null;
}

// The heartbeat's own address, checked now and then for lastTry().
const own = new Map();   // ip → { at, found }
function checkOwn(ip, says, daemonPort, now) {
  const key = 'own|' + ip;
  const known = own.get(ip);
  if (known && now - known.at < (known.found ? FOUND_MS : MISSED_MS)) {
    if (!tried || tried.key !== says.join(',')) tried = { key: says.join(','), results: [known.result] };
    return;
  }
  if (asking.has(key)) return;
  asking.add(key);
  (async () => {
    const why = [], seen = {};
    const there = await isShowPlayer(ip, daemonPort, why, seen);
    const result = { address: ip, result: there ? 'found' : wordFor(why), web: seen.web };
    if (there && !seen.web) noWeb(ip);
    if (!there) console.log(`[plugin] The show player's heartbeats come from ${ip}, but ShowPilot can't connect back to it there (${why.join(', ') || 'no show player answered'}); the plugin will send what's needed itself`);
    if (own.size > 50) own.clear();
    own.set(ip, { at: Date.now(), found: there, result });
    if (told.join(',') === says.join(',')) tried = { key: says.join(','), results: [result] };
  })().catch(() => {}).finally(() => asking.delete(key));
}

// Logged once per address until it answers again.
const quiet = new Set();
function noWeb(ip) {
  if (quiet.has(ip)) return;
  if (quiet.size > 50) quiet.clear();
  quiet.add(ip);
  console.log(`[plugin] ShowPilot reaches the show player at ${ip} on its audio port, but not FPP's web server there (port 80); the plugin will send the Virtual Show's files itself`);
}

module.exports = { addressFor, lastTry, isPrivateLanIp, target };
