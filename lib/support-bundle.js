// ============================================================
// Send to support (v0.33.287-master.15+; beta since 0.33.288-beta.17)
// ============================================================
// Settings → Debug → Send to support. Builds one text report on this
// server, cleans it, shows it to the owner (Preview) and, when they press
// Send, posts it with their message (and email, if they give one) to the
// ShowPilot support inbox (SUPPORT_URL, logs.showpilot.dev). Nothing is sent
// any other time.
//
// What's in it: versions (ShowPilot, Node, OS, show player), how ShowPilot
// runs (Docker or not), the update channel, a summary of viewers' problems
// and refused requests/votes (lib/viewer-problems.js, master.19), the
// settings that affect behaviour, and the server log (last LOG_LINES lines).
//
// What's taken out (scrub): the show token, JWT secret and any Bearer value
// (as in the downloaded log); every setting whose name is about a password,
// token, secret, key, location, IP address, host, address, name or page
// text; IP addresses (v4 and v6); web addresses' hosts (https://[host]/path);
// this server's own hostnames; email addresses; the show's name; latitude
// and longitude values; JWTs and other long token-like strings.
// ============================================================
'use strict';
const https = require('https');
const http = require('http');
const os = require('os');
const fs = require('fs');

const SUPPORT_URL = process.env.SHOWPILOT_SUPPORT_URL || 'https://logs.showpilot.dev/api/support';
const LOG_LINES = 2500;
const MAX_BUNDLE_CHARS = 1900000;   // under the inbox's 2 MB cap
const MAX_SETTING_CHARS = 120;

// Settings left out entirely (matched against the column name).
// master.16: also location codes, coordinates and town/city/zip settings
// (location_code, show_country_coords, app_listing_town were in the first
// reports).
const DROP_SETTING = /pass|hash|token|secret|key|cookie|jwt|session|lat(itude)?$|lng$|longitude|coord|town|city|zip|postal|location_code|_code$|_ips?$|blocked_ips|host|address|email|url|domain|name|html|css|icon|heading|text|words|install_id|race_winner|webhook|smtp|tunnel/i;

// Text replacements, in order. Each is [pattern, replacement].
const PATTERNS = [
  // JWTs (three base64url parts) and Bearer values.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[token]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[hidden]'],
  // key=value / "key": "value" where the key names a secret.
  [/((?:password|passwd|pass|token|secret|api[_-]?key|apikey|auth|cookie|session|jwt)["']?\s*[:=]\s*["']?)[^\s"'&,;}]{3,}/gi, '$1[hidden]'],
  // Link keys: the Show Display's and the Virtual Show's ("key":"…", ?key=…).
  [/(\bkey["']?\s*[:=]\s*["']?)[A-Za-z0-9_-]{6,}/gi, '$1[hidden]'],
  // Web addresses: keep the scheme and path, hide the host.
  [/\b(https?|wss?):\/\/[^\s/"'<>?#]+/gi, '$1://[host]'],
  // Email addresses.
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]'],
  // IPv4 (with an optional :port).
  [/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, '[ip]'],
  // IPv6: three or more hex groups with colons, or a :: form. Times
  // (12:34:56) have only two colons and plain digits, so they stay.
  [/(?<![\w:])(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}(?![\w:])/gi, '[ip]'],
  [/(?<![\w:])(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?(?![\w:])/gi, '[ip]'],
  // Latitude / longitude values, and "36.09,-93.74"-style coordinate pairs.
  [/\b((?:lat|lng|lon|latitude|longitude)["']?\s*[:=]\s*["']?)-?\d{1,3}\.\d+/gi, '$1[hidden]'],
  [/(?<![\d.])-?\d{1,2}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,}(?![\d.])/g, '[location]'],
  // Other long token-like strings: 32+ letters/digits with no spaces and at
  // least 5 digits (song file names rarely have that many; tokens do).
  [/\b(?=(?:[A-Za-z_-]*\d){5})[A-Za-z0-9_-]{32,}\b/g, '[id]'],
];

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// extra: exact strings to hide wherever they appear (secrets, the show's
// name, this server's hostnames).
function scrub(text, extra = []) {
  let out = String(text || '');
  try { out = require('./server-log').redact(out); } catch (e) { /* not installed (tests) */ }
  const words = [...new Set(extra.filter((v) => typeof v === 'string' && v.trim().length >= 4).map((v) => v.trim()))]
    .sort((a, b) => b.length - a.length);
  for (const w of words) out = out.replace(new RegExp(escapeRe(w), 'gi'), '[hidden]');
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

function settingsLines(cfg) {
  const lines = [];
  for (const k of Object.keys(cfg || {}).sort()) {
    if (DROP_SETTING.test(k)) continue;
    let v = cfg[k];
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'object') v = JSON.stringify(v);
    v = String(v).replace(/\s+/g, ' ');
    if (v.length > MAX_SETTING_CHARS) v = v.slice(0, MAX_SETTING_CHARS) + '…';
    lines.push(`${k}: ${v}`);
  }
  return lines;
}

function inDocker() {
  try { if (fs.existsSync('/.dockerenv')) return true; } catch (e) { /* ignore */ }
  try { return /docker|containerd|kubepods/.test(fs.readFileSync('/proc/1/cgroup', 'utf8')); } catch (e) { return false; }
}

// hosts: the hostnames the admin is reached by (hidden too).
function build({ hosts = [] } = {}) {
  const db = require('./db');
  const config = require('./config-loader');
  const sl = require('./server-log');
  const cfg = db.getConfig() || {};
  const pkg = require('../package.json');
  const keyOf = (j) => { try { return JSON.parse(j || '{}').key; } catch (e) { return ''; } };
  const extra = [config.showToken, config.jwtSecret, cfg.show_name, cfg.pwa_viewer_name, cfg.plugin_fpp_host, keyOf(cfg.display_settings), keyOf(cfg.virtual_settings), ...hosts];
  const head = [
    'ShowPilot support report',
    `ShowPilot: ${pkg.version} (update channel: ${cfg.update_channel === 'master' ? 'Master' : 'Stable'})`,
    `Node: ${process.version} on ${process.platform}/${process.arch}; ${os.type()} ${os.release()}; ${inDocker() ? 'Docker' : 'not Docker'}`,
    `Memory: ${Math.round(os.totalmem() / 1048576)} MB total, ${Math.round(os.freemem() / 1048576)} MB free; ShowPilot up ${Math.round(process.uptime() / 60)} min`,
    `Server time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown'}${cfg.show_timezone ? `, show time zone: ${cfg.show_timezone}` : ''}`,
    `Show player: ${cfg.plugin_version ? (/^\d/.test(cfg.plugin_version) ? 'v' : '') + cfg.plugin_version : 'unknown'}, last seen ${cfg.plugin_last_seen_at || 'never'} (UTC)`,
    `Show player positions: ${(() => { try { const i = require('./plugin-clock').info(); return i ? `stamped with the player's read time (clock difference + quickest trip ${i.minDiffMs} ms, quickest round trip ${i.minRttMs === null ? 'unknown' : i.minRttMs + ' ms'}, ${i.samples} reports in the last minute; ${i.trustsPlayerClock ? 'the player\'s clock agrees with this server\'s, so its read times are used as they are' : 'the player\'s clock is off, so the middle of the possible range is used'})` : 'stamped on arrival (no read times from the player)'; } catch (e) { return 'unknown'; } })()}`,
    `Made: ${new Date().toISOString()}. Times in the log are UTC.`,
  ];
  const settings = settingsLines(cfg);
  let log = '';
  try { log = sl.recent(LOG_LINES).join('\n'); } catch (e) { log = '(the server log isn\'t available)'; }
  let viewers = '';
  try { viewers = require('./viewer-problems').summaryText(24); } catch (e) { viewers = '(not available)'; }
  let listeners = '';
  try { listeners = require('./listen-reports').summaryText(); } catch (e) { listeners = '(not available)'; }
  let virtual = '';
  try { virtual = require('./virtual-show').supportText(); } catch (e) { virtual = '(not available)'; }
  let text = [...head, '', '== Viewers (last 24 hours) ==', viewers, '', "== Listeners' sync (last 30 minutes) ==", listeners, '', '== Virtual Show ==', virtual, '', '== Settings ==', ...settings, '', `== Server log (last ${LOG_LINES} lines) ==`, log, ''].join('\n');
  text = scrub(text, extra);
  if (text.length > MAX_BUNDLE_CHARS) text = '[…older log lines left out to keep the report small…]\n' + text.slice(-MAX_BUNDLE_CHARS);
  return text;
}

function postJson(urlStr, body, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('bad support address')); }
    const data = Buffer.from(JSON.stringify(body));
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'User-Agent': 'ShowPilot support' },
      timeout: timeoutMs,
    }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (buf.length < 65536) buf += c; });
      res.on('end', () => {
        let j = null; try { j = JSON.parse(buf); } catch (e) { /* not JSON */ }
        if (res.statusCode >= 200 && res.statusCode < 300 && j && j.ok) return resolve(j);
        reject(new Error((j && j.error) || `the support inbox answered HTTP ${res.statusCode}`));
      });
    });
    req.on('timeout', () => req.destroy(new Error('the support inbox didn\'t answer')));
    req.on('error', reject);
    req.end(data);
  });
}

async function send({ message, email, hosts = [] }) {
  const pkg = require('../package.json');
  const bundle = build({ hosts });
  const r = await postJson(SUPPORT_URL, {
    product: 'showpilot', version: pkg.version,
    email: String(email || '').trim().slice(0, 254),
    message: String(message || '').trim().slice(0, 4000),
    bundle,
  });
  console.log(`[support] report ${r.ref} sent to ShowPilot support`);
  return { ref: r.ref };
}

module.exports = { inDocker, build, send, scrub, settingsLines, SUPPORT_URL };
