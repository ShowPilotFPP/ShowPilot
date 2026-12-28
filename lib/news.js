// ============================================================
// ShowPilot — News from ShowPilot (v0.33.290-beta.89+)
// ============================================================
// Short messages from the people who make ShowPilot, shown on the admin
// Dashboard. One way: this server reads a small public file, and nothing
// about the show is sent. Which messages apply (platform, dates, version)
// is worked out here.
//
// They're written in the install counter's admin page (tools/install-counter,
// news.js), which serves /news.json, newest first:
//   { "messages": [ { "id", "title", "text",             plain text
//       "link": { "label", "url": "https://…" },
//       "until": "2027-02-01", "from": …,                days, inclusive (UTC)
//       "platforms": ["docker"],                         windows | macos | linux | docker
//       "minVersion": …, "maxVersion": … } ] }           inclusive
// The first message that applies and hasn't been dismissed is shown.
//
// No setting to turn it off (maintainer's decision); each message can be
// dismissed. Never in demo mode or on a hosted ShowPilot. Admin only; viewers
// never see it.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const config = require('./config-loader');

const NEWS_URL = config.newsUrl || 'https://installs.showpilot.dev/news.json';   // newsUrl: testing
const FRESH_MS = 5 * 60 * 1000;       // only asked while someone has the admin open
const RETRY_MS = 5 * 60 * 1000;       // after a failed read
const MAX_BYTES = 64 * 1024;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

let cache = [];
let nextAt = 0;
let loading = null;

function download() {
  return new Promise((resolve, reject) => {
    const req = (NEWS_URL.startsWith('http:') ? require('http') : https).get(NEWS_URL, { timeout: 8000, headers: { 'User-Agent': 'ShowPilot' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { buf += d; if (buf.length > MAX_BYTES) req.destroy(new Error('too large')); });
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

const line = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

// Only what the page shows, checked; null when the message isn't usable.
function clean(m) {
  if (!m || typeof m !== 'object' || !/^[a-z0-9-]{1,60}$/.test(String(m.id || ''))) return null;
  const title = line(m.title, 100), text = line(m.text, 800);
  if (!title || !text) return null;
  let link = null;
  if (m.link && typeof m.link === 'object') {
    try {
      const u = new URL(String(m.link.url));
      if (u.protocol === 'https:' && !u.username && !u.password) link = { label: line(m.link.label, 40) || 'Read more', url: u.href };
    } catch (e) { /* no link */ }
  }
  return {
    id: m.id, title, text, link,
    from: DAY_RE.test(m.from) ? m.from : null, until: DAY_RE.test(m.until) ? m.until : null,
    platforms: Array.isArray(m.platforms) && m.platforms.length ? m.platforms.map(String) : null,
    minVersion: line(m.minVersion, 40) || null, maxVersion: line(m.maxVersion, 40) || null,
  };
}

function applies(m, { today, version, platform }) {
  const cmp = require('./updater').compareVersions;
  if (m.from && today < m.from) return false;
  if (m.until && today > m.until) return false;
  if (m.platforms && !m.platforms.includes(platform)) return false;
  if (m.minVersion && cmp(version, m.minVersion) < 0) return false;
  if (m.maxVersion && cmp(version, m.maxVersion) > 0) return false;
  return true;
}

function list(json) {
  return (json && Array.isArray(json.messages) ? json.messages : []).slice(0, 50).map(clean).filter(Boolean);
}

async function refresh() {
  if (process.env.NODE_ENV === 'test') {   // test servers never reach the internet
    try { cache = list(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'test-news.json'), 'utf8'))); } catch (e) { cache = []; }
    return;
  }
  if (Date.now() < nextAt) return;
  if (!loading) {
    loading = download()
      .then((j) => { cache = list(j); nextAt = Date.now() + FRESH_MS; })
      .catch(() => { nextAt = Date.now() + RETRY_MS; })   // keep what we had; an offline show is normal
      .finally(() => { loading = null; });
  }
  await loading;
}

function enabled() {
  return !config.demoMode && !config.hosted;
}

// Every message that applies to this install, in the file's order.
async function current() {
  if (!enabled()) return [];
  await refresh();
  const where = {
    today: new Date().toISOString().slice(0, 10),
    version: require('../package.json').version,
    platform: require('./install-count').platform(),
  };
  return cache.filter((m) => applies(m, where)).map(({ id, title, text, link }) => ({ id, title, text, link }));
}

module.exports = { current, clean, applies };
