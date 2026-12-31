// ============================================================
// Connecting a show player without copying anything
// ============================================================
// The ShowPilot plugin needs two things: this ShowPilot's address and the
// show token. Two ways to get them there:
//
//  1. Find and approve. The plugin looks for ShowPilot on the local network
//     (GET /api/pair/hello), asks to connect (POST /api/pair/request) and
//     shows a 4-digit number. The admin page shows the same number and the
//     owner presses Approve. The plugin, asking every couple of seconds
//     (POST /api/pair/status), then receives the show token, once.
//  2. Type a code. The admin page makes an 8-character code (good for 10
//     minutes, one use) and the owner types it into the plugin
//     (POST /api/pair/code).
//
// Why it's safe to answer these without a login:
//  - Finding and asking work from the local network only. Anything that came
//    through a tunnel or proxy, or from a public address, is refused.
//  - A request gives nothing until a signed-in admin approves it, and only
//    whoever made it (it holds a secret) can collect the token.
//  - A code is one of 850 billion; five wrong tries cancel it.
// Everything is in memory: a restart forgets it, and the owner starts over.
// ============================================================
'use strict';
const crypto = require('crypto');
const express = require('express');
const config = require('./config-loader');
const { getConfig } = require('./db');
const { isPrivateIp, norm } = require('./client-ip');

const TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 5;
const MAX_WRONG = 5;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no I, L, O, 0 or 1

const requests = new Map();   // id -> { id, secret, number, name, ip, version, createdAt, state }
let code = null;              // { value, expiresAt, wrong, usedBy }

const now = () => Date.now();
const off = () => !!(config.hosted || config.demoMode);
const same = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
const text = (v, max) => String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);

function tidy() {
  for (const [id, r] of requests) if (now() - r.createdAt > TTL_MS) requests.delete(id);
  if (code && now() > code.expiresAt) code = null;
}

const FORWARDED = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'via'];
const peer = (req) => norm(req.socket && req.socket.remoteAddress);
const local = (req) => isPrivateIp(peer(req)) && !FORWARDED.some((h) => req.headers[h]);

// A few a minute from one address is plenty for a person pressing buttons.
const hits = new Map();
function tooMany(req, kind, max) {
  const minute = Math.floor(now() / 60000), key = kind + '|' + peer(req);
  if (hits.size > 5000) hits.clear();
  const h = hits.get(key);
  if (!h || h.minute !== minute) { hits.set(key, { minute, n: 1 }); return false; }
  return ++h.n > max;
}

function router() {
  const r = express.Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (off()) return res.status(404).json({ error: 'Not available on this ShowPilot.' });
    tidy();
    next();
  });
  const localOnly = (req, res, next) => local(req) ? next()
    : res.status(403).json({ error: 'This only works on the same network as ShowPilot. Use a setup code instead.', code: 'not_local' });

  r.get('/hello', localOnly, (req, res) => {
    res.json({ product: 'showpilot', pairing: 1, name: text(getConfig().show_name, 80), version: require('../package.json').version });
  });

  r.post('/request', localOnly, (req, res) => {
    if (tooMany(req, 'request', 10)) return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
    const ip = peer(req), name = text(req.body && req.body.name, 60) || 'Show player';
    // Asking again replaces the same player's earlier request.
    for (const [id, x] of requests) if (x.state === 'waiting' && x.ip === ip && x.name === name) requests.delete(id);
    if ([...requests.values()].filter((x) => x.state === 'waiting').length >= MAX_PENDING) {
      return res.status(429).json({ error: 'Too many show players are waiting. Answer them on ShowPilot’s admin page first.' });
    }
    const x = { id: crypto.randomBytes(9).toString('base64url'), secret: crypto.randomBytes(24).toString('base64url'),
      number: String(crypto.randomInt(1000, 10000)), name, ip, version: text(req.body && req.body.version, 30), createdAt: now(), state: 'waiting' };
    requests.set(x.id, x);
    res.json({ id: x.id, secret: x.secret, number: x.number, expiresInSec: TTL_MS / 1000 });
  });

  r.post('/status', localOnly, (req, res) => {
    const x = requests.get(String((req.body && req.body.id) || ''));
    if (!x || !same(x.secret, (req.body && req.body.secret) || '')) return res.json({ state: 'gone' });
    if (x.state === 'approved') { x.state = 'connected'; return res.json({ state: 'approved', showToken: config.showToken }); }
    res.json({ state: x.state === 'connected' ? 'gone' : x.state });
  });

  // Also from outside the local network (a ShowPilot on a rented server).
  r.post('/code', (req, res) => {
    if (tooMany(req, 'code', 20)) return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
    const typed = String((req.body && req.body.code) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code || code.usedBy) return res.status(404).json({ error: 'There’s no setup code waiting. Make a new one on ShowPilot’s admin page.', code: 'no_code' });
    if (!same(code.value, typed)) {
      if (++code.wrong >= MAX_WRONG) { code = null; return res.status(403).json({ error: 'Too many wrong tries, so that code was cancelled. Make a new one on ShowPilot’s admin page.', code: 'cancelled' }); }
      return res.status(403).json({ error: 'That code isn’t right. Check it and try again.', code: 'wrong' });
    }
    code.usedBy = text(req.body && req.body.name, 60) || 'Show player';
    res.json({ state: 'approved', showToken: config.showToken });
  });
  return r;
}

const publicView = (x) => ({ id: x.id, number: x.number, name: x.name, ip: x.ip, version: x.version, state: x.state, secondsLeft: Math.max(0, Math.round((x.createdAt + TTL_MS - now()) / 1000)) });
function adminStatus() {
  tidy();
  return { available: !off(), requests: [...requests.values()].map(publicView),
    code: code && { value: code.value.slice(0, 4) + '-' + code.value.slice(4), usedBy: code.usedBy, secondsLeft: Math.max(0, Math.round((code.expiresAt - now()) / 1000)) } };
}

// Mounted behind requireAdmin.
function adminRouter() {
  const r = express.Router();
  r.use((req, res, next) => (off() ? res.status(404).json({ error: 'Not available on this ShowPilot.' }) : next()));
  r.get('/', (req, res) => res.json(adminStatus()));
  r.post('/requests/:id/:answer(approve|deny)', (req, res) => {
    tidy();
    const x = requests.get(req.params.id);
    if (!x || x.state !== 'waiting') return res.status(404).json({ error: 'That request is no longer waiting. Ask again from the show player.' });
    x.state = req.params.answer === 'approve' ? 'approved' : 'denied';
    console.log(`[pairing] ${x.name} (${x.ip}) ${x.state}`);
    res.json(adminStatus());
  });
  r.post('/code', (req, res) => {
    const pick = () => LETTERS[crypto.randomInt(LETTERS.length)];
    code = { value: Array.from({ length: 8 }, pick).join(''), expiresAt: now() + TTL_MS, wrong: 0, usedBy: null };
    res.json(adminStatus());
  });
  r.delete('/code', (req, res) => { code = null; res.json(adminStatus()); });
  return r;
}

module.exports = { router, adminRouter };
