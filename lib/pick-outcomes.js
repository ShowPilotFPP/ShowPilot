'use strict';
// ============================================================
// Pick outcomes: how many requests and votes went through, and why the
// others didn't (Stats → "Requests and votes that went through")
// ============================================================
// Counts only: how many, of which kind, in which 15 minutes. No viewer, no
// phone, no song. One row per slot + action + reason, so the table stays
// small however busy the show is, and is kept for good like the other stats.
//
// Counted from the answers of /api/vote and /api/jukebox/add
// (routes/viewer.js), plus POST /api/pick-blocked: when the page can't get
// the phone's location it never sends the request, so it says so there.
//
// Not counted: tapping the song you already voted for, moving a vote (the
// first one counted), tiebreak votes and race taps.
//
// (lib/viewer-problems.js keeps the last 7 days of refusals with the phone
// type and exact wording, for Settings → Debug and Send to support.)
// ============================================================
const { db } = require('./db');

const SLOT = 900; // seconds; every time zone starts its day on a quarter hour
const OK = 'ok';

// reason -> what the owner reads, and what they can do about it.
const REASONS = {
  'in-app': { label: 'Opened in Facebook, Instagram or another app', tip: 'Those apps won’t share the phone’s location. Ask people to open your page in Safari or Chrome.' },
  'no-location': { label: 'Phone didn’t share its location', tip: 'Blocked, turned off or not found in time. The page tells the visitor how to turn it on.' },
  'too-far': { label: 'Too far from the show', tip: 'If people at your show are turned away, raise the distance in Settings › Interaction Safeguards.' },
  'code': { label: 'Wrong or missing access code', tip: 'Make sure the code is easy to find at your show.' },
  'queue-full': { label: 'Queue was full', tip: 'A bigger queue lets more in, but they wait longer. Settings › Jukebox.' },
  'song-queued': { label: 'Song was already in the queue', tip: '' },
  'viewer-limit': { label: 'Visitor already had a request waiting', tip: 'You choose how many each visitor can have in Settings › Jukebox.' },
  'already-voted': { label: 'Already voted this round', tip: 'You can let people change their vote in Settings › Voting.' },
  'playing': { label: 'Song was playing right then', tip: '' },
  'next-up': { label: 'Song was already up next', tip: '' },
  'cooldown': { label: 'Song was played recently', tip: 'A shorter cooldown brings songs back sooner.' },
  'closed': { label: 'Requests or voting were closed', tip: 'Usually a page left open after the mode changed.' },
  'unavailable': { label: 'Song wasn’t available', tip: '' },
  'blocked': { label: 'Visitor is blocked', tip: 'See the Visitors page.' },
  'setup': { label: 'Your show’s location isn’t set', tip: 'The location check is on without a location, so everyone is turned away. Set it in Settings › Interaction Safeguards.' },
  'other': { label: 'Something else', tip: '' },
};

db.exec(`
CREATE TABLE IF NOT EXISTS pick_outcomes (
  slot   INTEGER NOT NULL,   -- start of the 15 minutes, Unix seconds
  action TEXT NOT NULL,      -- 'request' or 'vote'
  reason TEXT NOT NULL,      -- 'ok', or why not (REASONS)
  n      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slot, action, reason)
) WITHOUT ROWID;
`);
const bump = db.prepare(`
  INSERT INTO pick_outcomes (slot, action, reason, n) VALUES (?, ?, ?, 1)
  ON CONFLICT(slot, action, reason) DO UPDATE SET n = n + 1
`);

const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|Line\/|Snapchat|TikTok/i; // same list as rf-compat.js

// The reason behind a refusal, from the answer the viewer got.
function reasonFor(body, userAgent) {
  const b = body || {};
  const e = String(b.error || '');
  if (b.blocked) return 'blocked';
  if (b.listenOnly || /not currently enabled/i.test(e)) return 'closed';
  if (b.invalidLocationCode) return 'code';
  if (/^Location required/i.test(e)) return IN_APP.test(String(userAgent || '')) ? 'in-app' : 'no-location';
  if (/^You must be within/i.test(e)) return 'too-far';
  if (/^Show location not configured/i.test(e)) return 'setup';
  if (b.sequenceLimit) return 'song-queued';
  if (b.viewerLimit) return 'viewer-limit';
  if (/queue is full/i.test(e)) return 'queue-full';
  if (/already voted/i.test(e)) return 'already-voted';
  if (/playing right now/i.test(e)) return 'playing';
  if (/already up next/i.test(e)) return 'next-up';
  if (b.cooldown || /recently played/i.test(e)) return 'cooldown';
  if (/not available|not votable|unknown sequence/i.test(e)) return 'unavailable';
  return 'other';
}

function add(action, reason) {
  bump.run(Math.floor(Date.now() / 1000 / SLOT) * SLOT, action === 'vote' ? 'vote' : 'request', reason);
}

// An answer from /api/vote or /api/jukebox/add.
function recordAnswer(action, status, body, userAgent) {
  if (status >= 400) return add(action, reasonFor(body, userAgent));
  if (body && (body.shifted || body.sameVote)) return;
  add(action, OK);
}

// The page couldn't get a location, so it sent nothing. At most 30 an hour
// from one viewer and 3,000 in all, as nothing else checks these.
const perViewer = new Map();
let hour = 0;
let total = 0;
function recordNoLocation(action, viewerId, userAgent) {
  const h = Math.floor(Date.now() / 3600e3);
  if (h !== hour) { hour = h; total = 0; perViewer.clear(); }
  if (!viewerId || total >= 3000) return false;
  const mine = perViewer.get(viewerId) || 0;
  if (mine >= 30) return false;
  perViewer.set(viewerId, mine + 1);
  total++;
  add(action, IN_APP.test(String(userAgent || '')) ? 'in-app' : 'no-location');
  return true;
}

// range: { start, end } as UTC 'YYYY-MM-DD HH:MM:SS' (either may be null),
// like lib/stats-extra.js.
function summary(range) {
  const sec = (s) => Math.floor(Date.parse(String(s).replace(' ', 'T') + 'Z') / 1000);
  let where = '1=1';
  const params = [];
  if (range && range.start) { where += ' AND slot >= ?'; params.push(sec(range.start)); }
  if (range && range.end) { where += ' AND slot < ?'; params.push(sec(range.end)); }
  const rows = db.prepare(`SELECT action, reason, SUM(n) AS n FROM pick_outcomes WHERE ${where} GROUP BY action, reason`).all(...params);
  const first = db.prepare(`SELECT MIN(slot) AS t FROM pick_outcomes`).get().t;
  const part = (action) => {
    const mine = rows.filter((r) => r.action === action);
    const tried = mine.reduce((t, r) => t + r.n, 0);
    const ok = (mine.find((r) => r.reason === OK) || { n: 0 }).n;
    return {
      tried, ok, refused: tried - ok,
      reasons: mine.filter((r) => r.reason !== OK).sort((a, b) => b.n - a.n)
        .map((r) => ({ reason: r.reason, n: r.n, ...(REASONS[r.reason] || REASONS.other) })),
    };
  };
  return { requests: part('request'), votes: part('vote'), since: first ? new Date(first * 1000).toISOString() : null };
}

function reset(action) {
  if (action) db.prepare(`DELETE FROM pick_outcomes WHERE action = ?`).run(action);
  else db.prepare(`DELETE FROM pick_outcomes`).run();
}

module.exports = { recordAnswer, recordNoLocation, summary, reset, reasonFor, REASONS };
