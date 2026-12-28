'use strict';
// ============================================================
// Listening visits (Stats → Listeners)
// ============================================================
// One row per visit: a phone opened Listen on Phone, listened a while and
// stopped. Kept for good, so a season can be compared with the ones before.
//
// Stored: the night, when the visit started and ended, the phone's make and
// model, system and browser, whether it heard the show, how long sound took, and a
// key that only tells phones apart within one night (a hash of the night and
// the visitor cookie, like listener_seen). No name, IP, network or location.
// Which songs a phone heard is worked out from play_history when asked.
//
// Fed by:
//   touch()   every /api/now-playing-audio poll (every 1 to 5 seconds while
//             the player is open)
//   sound()   POST /api/listen-event {event:'sound', waitMs}: first sound
//   report()  /api/listen-report, every ~10 s while playing (web and apps)
//   phone()   POST /api/listen-event {event:'phone', phone}: what the page
//             could find out about the phone (lib/phone-model.js)
//   blocked() POST /api/listen-event {event:'blocked'}: Listen was tapped but
//             the location check said no, so the player never opened
//
// Signed-in admins are never counted (the routes check, and forget() drops a
// visit whose phone signs in).
//
// A phone that's quiet for up to GAP_MS (screen locked, bad signal) is still
// the same visit. The database is written when a visit starts, when something
// about it changes, and every FLUSH_MS, not on every poll.
//
// A night runs from 4 AM to 4 AM in the show's time zone.
// ============================================================
const crypto = require('crypto');
const { db } = require('./db');
const { wallTime, zonedToUtc, showTimezone } = require('./template-schedule');
const DAY_START = require('./page-stats').DAY_START_HOUR;
const { WINDOW_MS } = require('./listeners');
const { describe } = require('./phone-model');

const GAP_MS = 3 * 60 * 1000;
const FLUSH_MS = 15 * 1000;
const REPORT_FRESH_MS = 25 * 1000;
const IN_TIME_MS = 150;          // closer than this sounds together with the lights
const EDGE_MS = 5000;            // leaving this close to a song's end isn't leaving during it
const MAX_SONG_MS = 15 * 60000;  // a song without a known length lasts until the next one, at most this
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

db.exec(`
CREATE TABLE IF NOT EXISTS listen_visits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  night      TEXT NOT NULL,              -- 'YYYY-MM-DD', the evening's date
  key        TEXT NOT NULL,              -- tells phones apart within the night
  started_ms INTEGER NOT NULL,
  ended_ms   INTEGER NOT NULL,
  device     TEXT NOT NULL,
  app        INTEGER NOT NULL DEFAULT 0, -- 1 = the ShowPilot phone app
  heard      INTEGER NOT NULL DEFAULT 0, -- 1 = sound played
  wait_ms    INTEGER,                    -- opening the player to first sound
  could      INTEGER NOT NULL DEFAULT 0, -- 1 = a song with sound was playing meanwhile
  blocked    INTEGER NOT NULL DEFAULT 0  -- 1 = turned away by the location check
);
CREATE INDEX IF NOT EXISTS idx_listen_visits_night ON listen_visits(night, key);
`);
// Make and model, system and browser (v0.33.290-beta.84, lib/phone-model.js).
// Empty on visits from before that; `device` says the kind of phone for those.
for (const c of ['model', 'system', 'browser', 'browser_version']) {
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('listen_visits') WHERE name = ?`).get(c)) db.exec(`ALTER TABLE listen_visits ADD COLUMN ${c} TEXT`);
}
const insert = db.prepare(`INSERT INTO listen_visits (night, key, started_ms, ended_ms, device, app, model, system, browser, browser_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const saveDevice = db.prepare(`UPDATE listen_visits SET model = ?, system = ?, browser = ?, browser_version = ? WHERE id = ?`);
const save = db.prepare(`UPDATE listen_visits SET ended_ms = ?, heard = ?, wait_ms = ?, could = ?, blocked = ? WHERE id = ?`);
const latest = db.prepare(`SELECT * FROM listen_visits WHERE night = ? AND key = ? AND ended_ms > ? ORDER BY id DESC LIMIT 1`);
const remove = db.prepare(`DELETE FROM listen_visits WHERE id = ?`);

// ---- nights ----
const pad = (n) => String(n).padStart(2, '0');
function shiftDay(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function nightOf(ms, tz = showTimezone()) {
  const w = wallTime(ms, tz);
  const day = `${w.y}-${pad(w.mo)}-${pad(w.d)}`;
  return w.h >= DAY_START ? day : shiftDay(day, -1);
}
function nightStart(day, tz = showTimezone()) {
  const [y, m, d] = day.split('-').map(Number);
  return zonedToUtc(y, m, d, DAY_START, 0, tz);
}
const sqlUtc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const fromSql = (s) => Date.parse(String(s).replace(' ', 'T') + 'Z');

// ---- the kind of phone ----
const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|Line\/|Snapchat|TikTok/i; // same list as rf-compat.js
const IN_APP_NAME = 'inside another app';
function deviceName(ua) {
  const full = require('./viewer-problems').deviceFromUA(ua);
  const app = /^ShowPilot app .*\((iOS|iPhone|iPad|Android)?/.exec(full);
  if (app) return { device: `${app[1] === 'Android' ? 'Android' : app[1] ? 'iPhone' : 'Phone'}, ShowPilot app`, app: 1 };
  const os = full.split(' ')[0];
  if (IN_APP.test(String(ua || ''))) return { device: `${os}, ${IN_APP_NAME}`, app: 0 };
  const browser = full.slice(os.length + 1).replace(/\s+\d+$/, '');
  return { device: browser && browser !== 'browser' ? `${os}, ${browser}` : os, app: 0 };
}

// ---- recording ----
const open = new Map(); // viewer ID -> the visit going on
const told = new Map(); // viewer ID -> { at, hints }: what its page said about the phone
let flushedAt = 0;

function write(v) {
  save.run(v.last, v.heard, v.wait, v.could, v.blocked, v.id);
  v.saved = v.last;
}
function flush(now = Date.now()) {
  flushedAt = now;
  const due = [...open].filter(([, v]) => v.last !== v.saved);
  if (due.length) db.transaction(() => { for (const [, v] of due) write(v); })();
  for (const [k, v] of open) if (now - v.last > GAP_MS) open.delete(k);
  for (const [k, t] of told) if (now - t.at > 10 * 60000) told.delete(k);
}
function visitFor(viewerId, ua, now) {
  let v = open.get(viewerId);
  if (v && now - v.last <= GAP_MS) return v;
  if (v) { write(v); open.delete(viewerId); }
  const night = nightOf(now);
  const key = crypto.createHash('sha256').update('listen:' + night + ':' + viewerId).digest('hex').slice(0, 24);
  // ShowPilot restarted during the visit: go on with the same one.
  const r = latest.get(night, key, now - GAP_MS);
  if (r) v = { id: r.id, started: r.started_ms, device: r.device, heard: r.heard, wait: r.wait_ms, could: r.could, blocked: r.blocked };
  else {
    const d = deviceName(ua);
    const p = describe(ua, told.has(viewerId) ? told.get(viewerId).hints : null);
    v = { id: Number(insert.run(night, key, now, now, d.device, d.app, p.model, p.system, p.browser, p.version).lastInsertRowid), started: now, device: d.device, heard: 0, wait: null, could: 0, blocked: 0 };
  }
  v.last = v.saved = now;
  v.drift = null; v.driftAt = 0;
  open.set(viewerId, v);
  return v;
}

// playing: a song with sound is on for this phone.
function touch(viewerId, ua, { playing = false, blocked = false } = {}) {
  if (!viewerId) return;
  const now = Date.now();
  const v = visitFor(viewerId, ua, now);
  v.last = now;
  if ((playing && !v.could) || (blocked && !v.blocked)) {
    if (playing) v.could = 1;
    if (blocked) v.blocked = 1;
    write(v);
  }
  if (now - flushedAt > FLUSH_MS) flush(now);
}
function sound(viewerId, waitMs) {
  const v = open.get(viewerId);
  if (!v || v.heard) return;
  const w = Number(waitMs);
  v.heard = 1; v.could = 1;
  if (waitMs !== null && waitMs !== undefined && Number.isFinite(w) && w >= 0 && w <= 10 * 60000) v.wait = Math.round(w);
  write(v);
}
function report(viewerId, driftMs) {
  const v = open.get(viewerId);
  if (!v) return;
  sound(viewerId, null);
  v.drift = Number.isFinite(driftMs) ? driftMs : null;
  v.driftAt = Date.now();
}
// What the page found out about the phone: { model, version, ipad }. It can
// come just before the visit's first poll or just after.
function phone(viewerId, ua, hints) {
  if (!viewerId || !hints || typeof hints !== 'object') return;
  if (told.size < 5000) told.set(viewerId, { at: Date.now(), hints: { model: hints.model, version: hints.version, ipad: hints.ipad === true } });
  const v = open.get(viewerId);
  if (!v) return;
  const p = describe(ua, hints);
  saveDevice.run(p.model, p.system, p.browser, p.version, v.id);
}
function blocked(viewerId, ua) {
  if (viewerId) touch(viewerId, ua, { blocked: true });
}
// This phone belongs to an admin: its visit doesn't count.
function forget(viewerId) {
  const v = open.get(viewerId);
  if (!v) return;
  open.delete(viewerId);
  remove.run(v.id);
}

// ---- reading ----
// A visit's phone. Older visits know only "iPhone, Safari".
function deviceOf(r) {
  if (r.model) return { model: r.model, system: r.system || '', browser: r.browser || 'Unknown browser', version: r.browser_version || '' };
  const [os, br] = String(r.device).split(', ');
  return { model: os === 'Android' ? 'Android phone' : os, system: '', browser: br === IN_APP_NAME ? 'Another app' : br || 'Unknown browser', version: '' };
}
// Phones by model and by browser, most first. `missed` tapped Listen and
// never got sound.
function breakdown(heard, missed) {
  const by = (what) => {
    const m = new Map();
    const add = (list, field) => {
      const seen = new Set();
      for (const v of list) {
        const name = deviceOf(v)[what];
        if (seen.has(v.key + name)) continue;
        seen.add(v.key + name);
        const r = m.get(name) || { name, heard: 0, missed: 0 };
        r[field]++; m.set(name, r);
      }
    };
    add(heard, 'heard'); add(missed, 'missed');
    return [...m.values()].sort((a, b) => b.heard + b.missed - a.heard - a.missed || (a.name < b.name ? -1 : 1));
  };
  return { models: by('model').filter((r) => r.heard).sort((a, b) => b.heard - a.heard), browsers: by('browser') };
}
// Songs that started between two times, with when each one ended.
function plays(fromMs, toMs, now) {
  const rows = db.prepare(`
    SELECT p.sequence_name AS name, p.played_at AS at, s.duration_seconds AS len,
           COALESCE(NULLIF(s.display_name, ''), p.sequence_name) AS title
    FROM play_history p LEFT JOIN sequences s ON s.name = p.sequence_name
    WHERE p.played_at >= ? AND p.played_at < ? ORDER BY p.played_at, p.id
  `).all(sqlUtc(fromMs - MAX_SONG_MS), sqlUtc(toMs + MAX_SONG_MS));
  const out = [];
  rows.forEach((r, i) => {
    const from = fromSql(r.at);
    let to = from + (r.len > 0 ? r.len * 1000 : MAX_SONG_MS);
    if (rows[i + 1]) to = Math.min(to, fromSql(rows[i + 1].at));
    if (to <= from || to <= fromMs || from >= toMs) return;
    out.push({ name: r.name, title: r.title, from, to, playing: to > now });
  });
  return out;
}
// Visits of a night; `end` is now for phones still listening.
function visitsOf(where, params, now) {
  flush(now);
  const live = new Map([...open.values()].filter((v) => now - v.last <= WINDOW_MS).map((v) => [v.id, v]));
  return db.prepare(`SELECT * FROM listen_visits WHERE ${where} ORDER BY started_ms, id`).all(...params)
    .map((r) => ({ ...r, live: live.get(r.id) || null, start: r.started_ms, end: live.has(r.id) ? now : r.ended_ms }));
}
// Who was there for each song, who came and who left. Changes `songs`.
function crowd(songs, visits) {
  for (const s of songs) s.there = s.joined = s.left = 0;
  for (const v of visits) {
    // First song that hasn't ended when the visit starts.
    let lo = 0; let hi = songs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (songs[mid].to <= v.start) lo = mid + 1; else hi = mid; }
    for (let i = lo; i < songs.length && songs[i].from <= v.end; i++) {
      const s = songs[i];
      const early = s.from + EDGE_MS;
      const late = s.to - EDGE_MS;
      if (v.start <= early) { if (v.end <= early) continue; s.there++; }
      else if (v.start < late) s.joined++;
      else continue;
      if (!v.live && v.end < late) s.left++;
    }
  }
  return songs;
}
// How many at once, as [minutes since the night began, phones], every 5 minutes.
function curve(visits, t0) {
  if (!visits.length) return [];
  const step = 5 * 60000;
  const first = Math.floor((Math.min(...visits.map((v) => v.start)) - t0) / step);
  const last = Math.ceil((Math.max(...visits.map((v) => v.end)) - t0) / step);
  const out = [];
  for (let i = first; i <= last; i++) {
    // The average over the 5 minutes, so short visits count for their share.
    const a = t0 + i * step; let ms = 0;
    for (const v of visits) ms += Math.max(0, Math.min(v.end, a + step) - Math.max(v.start, a));
    out.push([i * 5, Math.round(ms / step * 10) / 10]);
  }
  return out;
}
function peak(visits) {
  const ev = [];
  for (const v of visits) { ev.push([v.start, 1]); ev.push([v.end, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let n = 0; let best = 0; let at = null;
  for (const [t, d] of ev) { n += d; if (n > best) { best = n; at = t; } }
  return { n: best, at };
}
// Nights from before visits were kept have only the day's totals.
function totals(day) {
  const r = db.prepare(`SELECT COALESCE((SELECT peak FROM listener_daily WHERE day = ?), 0) AS peak,
    (SELECT COUNT(*) FROM listener_seen WHERE day = ?) AS phones`).get(day, day);
  return r.phones || r.peak ? { phones: r.phones, peak: r.peak } : null;
}
const phones = (visits) => new Set(visits.map((v) => v.night + v.key)).size;

// The most at once on each night with visits. A night that's over doesn't
// change, so it's worked out once.
const peaks = new Map();
function nightPeak(day, today) {
  if (day !== today && peaks.has(day)) return peaks.get(day);
  const n = peak(visitsOf('night = ? AND heard = 1', [day], Date.now())).n;
  if (day < today) peaks.set(day, n);
  return n;
}
// Every night with listeners, newest first: phones, and the most at once.
function nights(today = nightOf(Date.now())) {
  const by = new Map([[today, { night: today, phones: 0, peak: 0 }]]);
  const at = (d) => { let r = by.get(d); if (!r) by.set(d, r = { night: d, phones: 0, peak: 0 }); return r; };
  for (const r of db.prepare(`SELECT day, COUNT(*) AS n FROM listener_seen GROUP BY day`).all()) at(r.day).phones = r.n;
  for (const r of db.prepare(`SELECT day, peak FROM listener_daily`).all()) at(r.day).peak = r.peak;
  // Where visits are kept, count the phones that heard the show.
  for (const r of db.prepare(`SELECT night, COUNT(DISTINCT CASE WHEN heard = 1 THEN key END) AS n FROM listen_visits GROUP BY night`).all()) Object.assign(at(r.night), { phones: r.n, peak: nightPeak(r.night, today) });
  return [...by.values()].filter((r) => r.night <= today && (r.night === today || r.phones || r.peak)).sort((a, b) => (a.night < b.night ? 1 : -1));
}

function night(day, against) {
  const now = Date.now();
  const tz = showTimezone();
  const today = nightOf(now, tz);
  if (!DAY_RE.test(day || '') || day > today) day = today;
  const t0 = nightStart(day, tz);
  const t1 = nightStart(shiftDay(day, 1), tz);
  const all = visitsOf('night = ?', [day], now);
  const heard = all.filter((v) => v.heard);
  const start = heard.length ? heard[0].start : t0;
  const end = heard.length ? Math.max(...heard.map((v) => v.end)) : t0;
  const songs = heard.length ? crowd(plays(start, end, now), heard) : [];

  // The night next to it.
  let other = null;
  if (against === 'year' || against === 'week') {
    const d = shiftDay(day, against === 'year' ? -364 : -7); // both keep the weekday
    const ov = visitsOf('night = ? AND heard = 1', [d], now);
    other = { night: d, curve: curve(ov, nightStart(d, tz)), peak: ov.length ? peak(ov).n : null, phones: phones(ov), totals: ov.length ? null : totals(d) };
  }

  // From the page to sound. The apps don't open the page, so they're apart.
  const web = all.filter((v) => !v.app);
  const keys = (list) => new Set(list.map((v) => v.key));
  const got = keys(web.filter((v) => v.heard));
  const tapped = keys(web.filter((v) => v.heard || v.could || v.blocked));
  const missed = web.filter((v) => !v.heard && (v.could || v.blocked) && !got.has(v.key));
  const opened = db.prepare(`SELECT COUNT(DISTINCT COALESCE(visitor_id, ip || ua_hash)) AS n FROM viewer_visits
    WHERE confirmed IS NOT 0 AND visited_at >= ? AND visited_at < ?`).get(sqlUtc(t0), sqlUtc(t1)).n;
  const waits = [0, 0, 0, 0];
  for (const v of heard) if (v.wait_ms !== null) waits[v.wait_ms < 2000 ? 0 : v.wait_ms < 5000 ? 1 : v.wait_ms < 15000 ? 2 : 3]++;

  const live = day !== today ? [] : all.filter((v) => v.live).map((v) => {
    const l = v.live;
    const mine = plays(v.start, now, now).filter((s) => v.heard && s.to > v.start);
    const fresh = now - l.driftAt < REPORT_FRESH_MS && l.drift !== null;
    return {
      id: v.id, ...deviceOf(v), since: v.start, waitMs: v.wait_ms,
      state: !v.heard ? (v.blocked && !v.could ? 'blocked' : v.could ? 'loading' : 'idle') : !fresh ? 'quiet' : Math.abs(l.drift) <= IN_TIME_MS ? 'together' : 'catching-up',
      songs: mine.map((s) => ({ title: s.title, at: Math.max(s.from, v.start), playing: s.playing })),
    };
  });
  const p = peak(heard);
  const t = heard.length ? null : totals(day);
  return {
    night: day, today, nights: nights(today), timezone: tz, now, startMs: t0, tonight: day === today,
    since: db.prepare(`SELECT MIN(night) AS d FROM listen_visits`).get().d,
    phones: phones(heard), peak: p.n, peakAt: p.at, totals: t,
    songs: songs.map((s) => ({ title: s.title, from: s.from, to: Math.min(s.to, now), playing: s.playing, there: s.there, joined: s.joined, left: s.left })),
    other, live,
    funnel: { opened: Math.max(opened, tapped.size), tapped: tapped.size, heard: got.size, app: keys(all.filter((v) => v.app && v.heard)).size,
      missed: keys(missed).size, missedInApp: keys(missed.filter((v) => v.device.endsWith(IN_APP_NAME))).size, missedLocation: keys(missed.filter((v) => v.blocked)).size },
    waits, ...breakdown(heard, missed),
  };
}

// Songs that hold a crowd: span = 'night' (with day), 'month' or 'all'.
function songs(span, day) {
  const now = Date.now();
  const today = nightOf(now);
  if (!DAY_RE.test(day || '') || day > today) day = today;
  const [where, params] = span === 'all' ? ['heard = 1', []]
    : span === 'night' ? ['heard = 1 AND night = ?', [day]] : ['heard = 1 AND night > ?', [shiftDay(today, -30)]];
  const visits = visitsOf(where, params, now);
  if (!visits.length) return [];
  const list = crowd(plays(visits[0].start, Math.max(...visits.map((v) => v.end)), now), visits);
  const by = new Map();
  for (const s of list) {
    if (s.playing || !(s.there + s.joined)) continue;
    const r = by.get(s.name) || { title: s.title, plays: 0, heard: 0, joined: 0, left: 0 };
    r.plays++; r.heard += s.there + s.joined; r.joined += s.joined; r.left += s.left;
    by.set(s.name, r);
  }
  return [...by.values()].map((r) => ({ ...r, stayed: Math.round((1 - r.left / r.heard) * 1000) / 10 }));
}

// For "Export all stats": visits between two times (UTC SQL text, or null).
function exportRows(range) {
  flush();
  let where = 'heard = 1'; const params = [];
  if (range && range.start) { where += ' AND started_ms >= ?'; params.push(fromSql(range.start)); }
  if (range && range.end) { where += ' AND started_ms < ?'; params.push(fromSql(range.end)); }
  return db.prepare(`SELECT night, started_ms, ended_ms, device, wait_ms, model, system, browser, browser_version FROM listen_visits WHERE ${where} ORDER BY started_ms, id`).all(...params).map((r) => ({ ...r, ...deviceOf(r) }));
}

setInterval(() => { try { flush(); } catch (_) { /* tried again next time */ } }, FLUSH_MS).unref();

module.exports = { touch, sound, report, phone, blocked, forget, night, songs, nights, exportRows, flush, deviceName, nightOf };
