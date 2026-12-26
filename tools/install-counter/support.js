// ============================================================
// Support reports ("Send to support" in ShowPilot and the FPP plugin)
// ============================================================
// Lives in the install counter app (same process, same database file),
// served on its own hostname (SUPPORT_HOST, default logs.showpilot.dev; on
// that hostname nothing else answers).
//
//   POST /api/support   { product, version, email?, message, bundle }
//                       -> { ok: true, ref: "SP-XXXXXX" }
//
// The bundle is made and cleaned on the show's own server before it's sent
// (ShowPilot lib/support-bundle.js, the plugin's support.php): tokens,
// passwords, IP addresses, web addresses, the show's name and location are
// taken out there, and the owner can read exactly what will be sent first.
// We store what arrives as it is, with the time and nothing about the
// sender (no IP address). Reports stay until an admin deletes them.
//
// Abuse limits: sizes are capped, at most PER_SENDER_PER_HOUR reports per
// sender (a hash of the Cloudflare client IP, kept in memory only for an
// hour) and GLOBAL_PER_HOUR in total.
//
// A new report can also be announced to the maintainer (support-notify.js).
//
// Admin (adminRouter, mounted by server.js behind sign-in):
//   GET  /api/admin/support               list (no bundles)
//   GET  /api/admin/support/:ref          one report with its bundle (marks it read)
//   GET  /api/admin/support/:ref/download the bundle as a text file
//   POST /api/admin/support/delete        { ref }
// ============================================================
'use strict';
const crypto = require('crypto');
const express = require('express');
const { notify } = require('./support-notify');

const PRODUCTS = { showpilot: 'ShowPilot', 'showpilot-plugin': 'ShowPilot FPP plugin' };
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,5}(-[0-9A-Za-z.]{1,20})?$/;
const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[^\s@<>"]{2,24}$/;
const REF_RE = /^SP-[A-Z2-9]{6}$/;
const MAX_BUNDLE = 2 * 1024 * 1024;   // characters
const MAX_MESSAGE = 4000;
const PER_SENDER_PER_HOUR = 5;
const GLOBAL_PER_HOUR = 120;
const HOUR_MS = 3600 * 1000;

function newRef() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(6);
  let s = 'SP-';
  for (let i = 0; i < 6; i++) s += abc[b[i] % abc.length];
  return s;
}

function clean(v, max) {
  if (typeof v !== 'string') return '';
  // Drop control characters except tab and newline.
  return v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max);
}

function createSupport(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS support_reports (
    ref         TEXT PRIMARY KEY,
    product     TEXT NOT NULL,
    version     TEXT,
    email       TEXT,
    message     TEXT NOT NULL,
    bundle      TEXT NOT NULL,
    bytes       INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    read_at     INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_support_received ON support_reports(received_at);
  `);
  const insert = db.prepare(`INSERT INTO support_reports (ref, product, version, email, message, bundle, bytes, received_at)
    VALUES (@ref, @product, @version, @email, @message, @bundle, @bytes, @now)`);
  const getOne = db.prepare('SELECT * FROM support_reports WHERE ref = ?');
  const markRead = db.prepare('UPDATE support_reports SET read_at = ? WHERE ref = ? AND read_at IS NULL');
  const del = db.prepare('DELETE FROM support_reports WHERE ref = ?');
  const unread = db.prepare('SELECT COUNT(*) AS n FROM support_reports WHERE read_at IS NULL');
  const list = db.prepare(`SELECT ref, product, version, email, substr(message, 1, 300) AS message, bytes, received_at, read_at
    FROM support_reports ORDER BY received_at DESC LIMIT 500`);

  // Rate limits (memory only).
  const senders = new Map();   // sha256(ip) -> [times]
  let recent = [];             // all accepted reports' times
  function allowed(req) {
    const now = Date.now();
    recent = recent.filter((t) => now - t < HOUR_MS);
    if (recent.length >= GLOBAL_PER_HOUR) return false;
    const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
    const k = crypto.createHash('sha256').update('support:' + ip).digest('hex');
    const times = (senders.get(k) || []).filter((t) => now - t < HOUR_MS);
    if (times.length >= PER_SENDER_PER_HOUR) { senders.set(k, times); return false; }
    times.push(now); senders.set(k, times); recent.push(now);
    return true;
  }
  setInterval(() => {
    const now = Date.now();
    for (const [k, t] of senders) if (!t.some((x) => now - x < HOUR_MS)) senders.delete(k);
  }, HOUR_MS).unref();

  const router = express.Router();
  router.post('/api/support', express.json({ limit: '3mb' }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    const b = req.body || {};
    const product = typeof b.product === 'string' && PRODUCTS[b.product] ? b.product : null;
    if (!product) return res.status(400).json({ error: 'unknown product' });
    const version = typeof b.version === 'string' && VERSION_RE.test(b.version) ? b.version : null;
    const message = clean(b.message, MAX_MESSAGE).trim();
    if (!message) return res.status(400).json({ error: 'Please describe the problem.' });
    const email = clean(b.email, 254).trim();
    if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'That email address doesn\'t look right.' });
    if (typeof b.bundle !== 'string' || !b.bundle.trim()) return res.status(400).json({ error: 'missing bundle' });
    if (b.bundle.length > MAX_BUNDLE) return res.status(413).json({ error: 'The report is too large.' });
    if (!allowed(req)) return res.status(429).json({ error: 'Too many reports from here right now. Please try again in an hour.' });
    const bundle = clean(b.bundle, MAX_BUNDLE);
    let ref = newRef();
    for (let i = 0; i < 5 && getOne.get(ref); i++) ref = newRef();
    insert.run({ ref, product, version, email: email || null, message, bundle, bytes: Buffer.byteLength(bundle), now: Math.floor(Date.now() / 1000) });
    console.log(`[support] report ${ref} from ${product} ${version || '?'} (${Buffer.byteLength(bundle)} bytes)`);
    res.json({ ok: true, ref });
    notify({ ref, product: PRODUCTS[product], version: version || '', message: message.slice(0, 300), hasEmail: !!email, unread: unread.get().n });
  });

  const adminRouter = express.Router();
  const json = express.json({ limit: '1kb' });
  const refFrom = (v) => { const r = String(v || '').toUpperCase(); return REF_RE.test(r) ? r : null; };
  const shape = (r) => ({
    ref: r.ref, product: r.product, productName: PRODUCTS[r.product] || r.product, version: r.version, email: r.email,
    message: r.message, bytes: r.bytes, receivedAt: r.received_at, readAt: r.read_at,
  });

  adminRouter.get('/support', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ now: Math.floor(Date.now() / 1000), reports: list.all().map(shape) });
  });
  adminRouter.get('/support/:ref', (req, res) => {
    const ref = refFrom(req.params.ref);
    const r = ref && getOne.get(ref);
    if (!r) return res.status(404).json({ error: 'not found' });
    markRead.run(Math.floor(Date.now() / 1000), ref);
    res.set('Cache-Control', 'no-store').json({ ...shape(r), bundle: r.bundle });
  });
  adminRouter.get('/support/:ref/download', (req, res) => {
    const ref = refFrom(req.params.ref);
    const r = ref && getOne.get(ref);
    if (!r) return res.status(404).type('text').send('Not found');
    const head = [
      `Support report ${r.ref}`,
      `From: ${PRODUCTS[r.product] || r.product} ${r.version || ''}`.trim(),
      `Received: ${new Date(r.received_at * 1000).toISOString()}`,
      `Reply to: ${r.email || '(no email given)'}`,
      '', 'Message:', r.message, '', '-'.repeat(60), '',
    ].join('\n');
    res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="support-${r.ref}.txt"`, 'X-Content-Type-Options': 'nosniff' });
    res.send(head + r.bundle);
  });
  adminRouter.post('/support/delete', json, (req, res) => {
    const ref = refFrom((req.body || {}).ref);
    if (!ref) return res.status(400).json({ error: 'bad ref' });
    res.json({ ok: true, deleted: del.run(ref).changes > 0 });
  });

  return { router, adminRouter };
}

module.exports = { createSupport, PRODUCTS };
