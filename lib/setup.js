// ============================================================
// Setup wizard (public/admin/setup.js): what's done and what's left
// ============================================================
// GET  /api/admin/setup            everything the wizard shows, live
// PUT  /api/admin/setup            { state: 'open' | 'later' | 'done', step }
// POST /api/admin/setup/account    { username, password, currentPassword }
// POST /api/admin/setup/address    { url }  saves the public web address and
//                                  checks that this ShowPilot answers there
// POST /api/admin/setup/find-fpp   { host }  looks for FPP on the home network;
//                                  { check: [addresses] } asks only those
// GET  /api/admin/setup/qr?home=1  QR code for the home-network address
//
// The wizard opens by itself only on a brand-new ShowPilot: nothing was ever
// decided about it, no show player has connected, there are no songs and no
// web address. So existing shows never see it after an update; they can start
// it from the F1 help's Getting started page or the FPP plugin page.
// ============================================================
'use strict';
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const QRCode = require('qrcode');
const config = require('./config-loader');
const finder = require('./fpp-finder');
const { db, getConfig, updateConfig, getUserById, getUserByUsername, updateUser, setUserPassword } = require('./db');

const DEFAULT_NAME = 'My Light Show';
const STEPS = 7;
// Lets the address check know it reached this ShowPilot and not another site.
const PROOF = crypto.randomBytes(16).toString('hex');

const one = (sql, ...a) => db.prepare(sql).get(...a);
const inDocker = () => !!process.env.SHOWPILOT_DOCKER || require('fs').existsSync('/.dockerenv');

function readState(cfg) {
  const m = /^(open|later|done)(?::(\d))?$/.exec(cfg.setup_state || '');
  return { state: m ? m[1] : '', step: m && m[2] ? Math.min(STEPS, Math.max(1, Number(m[2]))) : 1 };
}

// This computer's own addresses on the home network, most likely one first.
function homeUrls() {
  if (inDocker()) return [];   // only the container's own, which phones can't reach
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (finder.virtualAdapter(name)) continue;
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) out.push('http://' + a.address + ':' + config.port);
  }
  return out.sort((a, b) => Number(/\/\/192\.168\./.test(b)) - Number(/\/\/192\.168\./.test(a)));
}

function status(user, since) {
  const cfg = getConfig();
  const st = readState(cfg);
  const seen = cfg.plugin_last_seen_at ? Date.parse(cfg.plugin_last_seen_at) : NaN;
  const songs = one('SELECT COUNT(*) AS n FROM sequences WHERE active = 1').n;
  const publicUrl = String(cfg.public_base_url || '').trim();
  const fresh = !st.state && !cfg.plugin_last_seen_at && !songs && !publicUrl;
  const from = new Date(Number(since) || Date.now()).toISOString().slice(0, 19).replace('T', ' ');
  return {
    open: !config.hosted && !config.demoMode && (fresh || st.state === 'open'),
    unfinished: !config.hosted && !config.demoMode && st.state === 'later',
    step: st.step,
    account: { username: user.username, needsPassword: !!user.must_change_password },
    showName: cfg.show_name === DEFAULT_NAME ? '' : cfg.show_name || '',
    player: { everSeen: !!cfg.plugin_last_seen_at, online: Number.isFinite(seen) && Date.now() - seen < 60000 },
    songs, publicUrl, homeUrls: homeUrls(), mode: cfg.viewer_control_mode || 'OFF',
    // Since the last step was opened. Signed-in admins aren't counted as viewers.
    phoneOpened: !!one('SELECT 1 AS y FROM active_viewers WHERE last_seen >= ? LIMIT 1', from),
    picked: !!(one('SELECT 1 AS y FROM votes WHERE voted_at >= ? LIMIT 1', from) || one('SELECT 1 AS y FROM jukebox_queue WHERE requested_at >= ? LIMIT 1', from)),
  };
}

function cleanUrl(v) {
  let s = String(v || '').trim();
  if (s && !/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u; try { u = new URL(s); } catch (_) { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !u.hostname) return null;
  return (u.origin + u.pathname).replace(/\/(admin\/?)?$/, '');
}

// Reaches out to the address the way a visitor would. It can fail while the
// address is fine (some routers don't let a network reach itself from
// outside), so a failure is reported as "couldn't check", with the reason.
async function checkAddress(url) {
  try {
    const r = await fetch(url + '/api/public/setup-check', { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'ShowPilot-Setup' } });
    const j = await r.json().catch(() => null);
    if (j && j.showpilot === PROOF) return { works: true };
    return { works: false, reason: j && j.showpilot ? 'A different ShowPilot answers at that address.' : r.ok || r.status === 404 ? 'Something else answers at that address, not this ShowPilot.' : 'That address answered with an error (' + r.status + ').' };
  } catch (e) {
    const c = e && e.cause && e.cause.code;
    return { works: false, reason: c === 'ENOTFOUND' ? 'That address doesn’t exist yet. New ones can take a few minutes.' : e.name === 'TimeoutError' ? 'No answer from that address.' : 'ShowPilot couldn’t open that address from here.' };
  }
}

// Mounted behind requireAdmin.
function adminRouter() {
  const r = express.Router();
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  r.get('/', (req, res) => res.json(status(req.user, req.query.since)));

  r.put('/', (req, res) => {
    const { state, step } = req.body || {};
    if (!['open', 'later', 'done'].includes(state)) return res.status(400).json({ error: 'Invalid state' });
    const n = Number(step);
    updateConfig({ setup_state: state + (Number.isInteger(n) && n >= 1 && n <= STEPS ? ':' + n : '') });
    res.json({ ok: true });
  });

  r.post('/account', async (req, res) => {
    const username = String((req.body && req.body.username) || '').trim();
    const password = String((req.body && req.body.password) || '');
    if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(username)) return res.status(400).json({ error: 'Use 2 to 32 letters, numbers, dots, dashes or underscores for the username.' });
    if (password.length < 8) return res.status(400).json({ error: 'Use at least 8 characters for the password.' });
    if (password.toLowerCase() === username.toLowerCase()) return res.status(400).json({ error: 'The password can’t be the same as the username.' });
    const user = getUserById(req.user.id);
    // The very first sign-in just used the default password. Any other time,
    // an unlocked screen isn't enough to take over the account.
    if (!user.must_change_password && !(await bcrypt.compare(String(req.body.currentPassword || ''), user.password_hash))) {
      return res.status(403).json({ error: 'Your current password isn’t right.', code: 'current' });
    }
    const taken = getUserByUsername(username);
    if (taken && taken.id !== user.id) return res.status(409).json({ error: 'Someone already has that username.' });
    const hash = await bcrypt.hash(password, 10);
    db.transaction(() => { updateUser(user.id, { username }); setUserPassword(user.id, hash, false); })();
    res.json({ ok: true, username });
  });

  r.post('/address', async (req, res) => {
    const url = cleanUrl(req.body && req.body.url);
    if (!url) return res.status(400).json({ error: 'That doesn’t look like a web address. It should be like https://lights.example.com' });
    updateConfig({ public_base_url: url });
    res.json({ url, ...(await checkAddress(url)) });
  });

  r.post('/find-fpp', async (req, res) => {
    if (config.hosted || config.demoMode) return res.json({ found: [], why: 'off' });   // not on anyone's home network
    const { host, check } = req.body || {};
    if (Array.isArray(check)) return res.json({ found: await finder.check(check) });
    // The wizard says where it looked, or why it had nowhere to look (beta.38).
    const looked = finder.networks(String(host || ''));
    res.json({ found: await finder.find(String(host || '')), looked, why: looked.length ? '' : finder.inDocker() ? 'docker' : 'none' });
  });

  r.get('/qr', async (req, res) => {
    const list = homeUrls(), own = cleanUrl(req.query.at);
    // Only addresses on the home network: this never makes codes for other sites.
    const url = own && /^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+(:\d+)?$/.test(own) ? own : list[0];
    if (!url) return res.status(404).json({ error: 'No home-network address found' });
    res.type('image/svg+xml').send((await QRCode.toString(url, { type: 'svg', margin: 2 })).replace(/(<svg[^>]*)\s+width="[^"]*"\s+height="[^"]*"/, '$1'));
  });
  return r;
}

module.exports = { adminRouter, status, PROOF, cleanUrl, homeUrls };
