// ============================================================
// News from ShowPilot — short messages for the admin Dashboard of every
// ShowPilot that has the feature (0.33.290-beta.89+, its lib/news.js).
//
//   GET  /news.json                 public: the messages showing now, newest first
// Admin (adminRouter, mounted by server.js behind sign-in):
//   GET  /api/admin/news            every message, and how many installs can see one
//   POST /api/admin/news/save       { id?, title, text, linkLabel, linkUrl, platforms, until }
//   POST /api/admin/news/end        { id }   stop showing it
//   POST /api/admin/news/delete     { id }
//
// Installs only read /news.json. Requests for it aren't logged or counted.
// Messages are plain text; the link must be https://. Editing keeps the id,
// so people who dismissed a message don't see it again.
// ============================================================
'use strict';
const crypto = require('crypto');
const express = require('express');

const PLATFORMS = ['windows', 'macos', 'linux', 'docker'];
const MAX = { title: 100, text: 800, label: 40, url: 300 };

function clean(v, max, lines) {
  let s = String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim();
  if (lines) s = s.replace(/\n{3,}/g, '\n\n');
  return s.slice(0, max);
}

// reach(platforms) -> installs that can show a message (server.js knows the versions)
function createNews(db, reach) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS news (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    text       TEXT NOT NULL,
    link_label TEXT,
    link_url   TEXT,
    platforms  TEXT,              -- comma list; NULL = everyone
    until      TEXT,              -- last day (YYYY-MM-DD, UTC); NULL = until ended
    posted_at  INTEGER NOT NULL,
    ended_at   INTEGER
  )`);
  const all = db.prepare('SELECT * FROM news ORDER BY posted_at DESC, rowid DESC LIMIT 200');
  const one = db.prepare('SELECT * FROM news WHERE id = ?');
  const today = () => new Date().toISOString().slice(0, 10);
  const showing = (r) => !r.ended_at && (!r.until || today() <= r.until);
  const plats = (r) => (r.platforms ? r.platforms.split(',') : []);

  const router = express.Router();
  router.get('/news.json', (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ messages: all.all().filter(showing).slice(0, 20).map((r) => ({
      id: r.id, title: r.title, text: r.text,
      ...(r.link_url ? { link: { label: r.link_label || 'Read more', url: r.link_url } } : {}),
      ...(r.platforms ? { platforms: plats(r) } : {}), ...(r.until ? { until: r.until } : {}),
    })) });
  });

  const adminRouter = express.Router();
  const json = express.json({ limit: '8kb' });
  const list = () => ({
    reach: { all: reach([]), ...Object.fromEntries(PLATFORMS.map((p) => [p, reach([p])])) },
    messages: all.all().map((r) => ({ id: r.id, title: r.title, text: r.text, linkLabel: r.link_label || '', linkUrl: r.link_url || '',
      platforms: plats(r), until: r.until || '', postedAt: r.posted_at, endedAt: r.ended_at || null, showing: showing(r) })),
  });
  adminRouter.get('/news', (req, res) => res.set('Cache-Control', 'no-store').json(list()));

  adminRouter.post('/news/save', json, (req, res) => {
    const b = req.body || {};
    const title = clean(b.title, MAX.title), text = clean(b.text, MAX.text, true);
    if (!title || !text) return res.status(400).json({ error: 'A title and a message are needed.' });
    let url = clean(b.linkUrl, MAX.url), label = clean(b.linkLabel, MAX.label);
    if (url) {
      let u = null; try { u = new URL(url); } catch { /* checked below */ }
      if (!u || u.protocol !== 'https:' || u.username || u.password) return res.status(400).json({ error: 'The link must start with https://' });
      url = u.href;
    } else label = '';
    const until = clean(b.until, 10);
    if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || !Number.isFinite(Date.parse(until)) || until < today())) return res.status(400).json({ error: 'The last day must be today or later.' });
    const p = (Array.isArray(b.platforms) ? b.platforms : []).filter((x) => PLATFORMS.includes(x));
    const v = [title, text, label || null, url || null, p.length && p.length < PLATFORMS.length ? p.join(',') : null, until || null];
    if (b.id) {
      if (!one.get(String(b.id))) return res.status(404).json({ error: 'That message is gone.' });
      db.prepare('UPDATE news SET title = ?, text = ?, link_label = ?, link_url = ?, platforms = ?, until = ? WHERE id = ?').run(...v, String(b.id));
    } else {
      db.prepare('INSERT INTO news (title, text, link_label, link_url, platforms, until, id, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(...v, today() + '-' + crypto.randomBytes(4).toString('hex'), Math.floor(Date.now() / 1000));
    }
    res.json(list());
  });
  adminRouter.post('/news/end', json, (req, res) => {
    db.prepare('UPDATE news SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(Math.floor(Date.now() / 1000), String((req.body || {}).id || ''));
    res.json(list());
  });
  adminRouter.post('/news/delete', json, (req, res) => {
    db.prepare('DELETE FROM news WHERE id = ?').run(String((req.body || {}).id || ''));
    res.json(list());
  });
  return { router, adminRouter };
}

module.exports = { createNews };
