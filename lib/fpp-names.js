'use strict';
// ============================================================
// FPP names for pickers (ShowPilot v0.33.288-beta.20+, GitHub #117)
// ============================================================
// Effects (.eseq), sequences (.fseq, playable as an effect), command presets
// and scripts, read from the show player's FPP API so the Triggers page can
// offer them in a list instead of making the owner type names. Uses the
// address the plugin reports (config.plugin_fpp_host), the same as the Audio
// Normalizer. Never throws: anything it can't read comes back empty, with
// `error` saying why, and the page still lets the owner type a name.
//   GET /api/files/effects | sequences | scripts → { files: [{ name, ... }] }
//   GET /api/configfile/commandPresets.json → { commands: [{ name, ... }] }
// ============================================================

const { getConfig } = require('./db');
const { fppRequest, readAll } = require('./audio-normalizer');

const CACHE_MS = 30_000;
let cache = { at: 0, host: '', data: null };

function fppHost() {
  const h = String((getConfig() || {}).plugin_fpp_host || '').trim();
  return h && /^[A-Za-z0-9.\-:\[\]]+$/.test(h) ? h : null;
}

async function getJson(host, path) {
  const res = await fppRequest(host, 'GET', path, { timeoutMs: 5000 });
  const text = await readAll(res, 2 * 1024 * 1024);
  if (res.statusCode !== 200) throw new Error('HTTP ' + res.statusCode);
  return JSON.parse(text);
}
function fileNames(j) {
  const list = Array.isArray(j) ? j : (j && Array.isArray(j.files) ? j.files : []);
  return list.map(f => (typeof f === 'string' ? f : f && !f.isDirectory ? f.name : null))
    .filter(n => typeof n === 'string' && n).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

async function names(opts) {
  const host = fppHost();
  if (!host) return { effects: [], presets: [], scripts: [], error: 'ShowPilot doesn’t know your show player’s address yet. It appears once the ShowPilot plugin has connected.' };
  if (!(opts && opts.fresh) && cache.data && cache.host === host && Date.now() - cache.at < CACHE_MS) return cache.data;
  const tries = await Promise.allSettled([
    getJson(host, '/api/files/effects'),
    getJson(host, '/api/files/sequences'),
    getJson(host, '/api/configfile/commandPresets.json'),
    getJson(host, '/api/files/scripts'),
  ]);
  const ok = (i) => tries[i].status === 'fulfilled' ? tries[i].value : null;
  const effects = fileNames(ok(0)).filter(n => /\.eseq$/i.test(n)).concat(fileNames(ok(1)).filter(n => /\.fseq$/i.test(n)));
  const pj = ok(2);
  const presets = (pj && Array.isArray(pj.commands) ? pj.commands : [])
    .map(c => c && typeof c.name === 'string' ? c.name : null).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const scripts = fileNames(ok(3));
  const failed = tries.every(t => t.status === 'rejected');
  const data = { effects, presets, scripts, error: failed ? 'Couldn’t read the lists from your show player. You can still type a name.' : '' };
  if (!failed) cache = { at: Date.now(), host, data };
  return data;
}

// Last effect list read (any age), for show-buttons commandFor() to tell a
// bare name's type. Empty until the Triggers page has loaded the lists once.
function cachedEffects() {
  return cache.data && Array.isArray(cache.data.effects) ? cache.data.effects : [];
}

module.exports = { names, cachedEffects };
