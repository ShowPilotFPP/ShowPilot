'use strict';
// ============================================================
// Stats tab: "Export all stats" (a .zip of CSV files)
// ============================================================
// Read-only. Everything takes the Stats tab's From/To range as two UTC
// timestamps ('YYYY-MM-DD HH:MM:SS', start inclusive, end exclusive; null =
// open), the same range the song table uses (routes/admin.js
// statsDateClause).
//
// A viewer is the ID ShowPilot gives each phone's browser (viewer_token).
// Only its first 8 characters ever leave this file: no IPs, nothing else.
//
// A night runs from DAY_START_HOUR (4 AM) to 4 AM in the show's time zone,
// so requests after midnight count toward the evening they belong to.
//
// "Played" for a request means the show really played it: a play_history
// row from that request (source 'request', same song, within a few seconds
// of the request's played_at). Requests that expired unplayed are also
// marked played = 1 in jukebox_queue, so that flag alone over-counts.
// A vote counts as played when the next song that played from votes after
// it was the song voted for (the round's winner).
// ============================================================

const { db } = require('./db');
const { wallTime, showTimezone } = require('./template-schedule');
const NIGHT_START = require('./page-stats').DAY_START_HOUR;

const REQUEST_PLAYED = `(q.played = 1 AND q.played_at IS NOT NULL AND EXISTS (
  SELECT 1 FROM play_history p WHERE p.source = 'request' AND p.sequence_name = q.sequence_name
    AND p.played_at BETWEEN datetime(q.played_at, '-5 seconds') AND datetime(q.played_at, '+5 seconds')))`;
const VOTE_WON = `((SELECT p.sequence_name FROM play_history p WHERE p.source = 'vote' AND p.played_at > v.voted_at
  ORDER BY p.played_at, p.id LIMIT 1) = v.sequence_name)`;

const pad = (n) => String(n).padStart(2, '0');
const utcMs = (sql) => Date.parse(String(sql).replace(' ', 'T') + 'Z');
const shortId = (t) => String(t || '').slice(0, 8);

// 'YYYY-MM-DD HH:MM:SS' (UTC) -> the same in the show's time zone.
function localTime(sql, tz) {
  if (!sql) return '';
  const ms = utcMs(sql);
  if (!Number.isFinite(ms)) return '';
  const w = wallTime(ms, tz);
  return `${w.y}-${pad(w.mo)}-${pad(w.d)} ${pad(w.h)}:${pad(w.mi)}:${pad(w.s)}`;
}
// The night a UTC timestamp belongs to, as 'YYYY-MM-DD' (the evening's date).
function nightOf(sql, tz) {
  const ms = utcMs(sql);
  if (!Number.isFinite(ms)) return '';
  const w = wallTime(ms, tz);
  if (w.h >= NIGHT_START) return `${w.y}-${pad(w.mo)}-${pad(w.d)}`;
  const d = new Date(Date.UTC(w.y, w.mo - 1, w.d - 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function rangeSql(col, range) {
  let clause = '';
  const params = [];
  if (range && range.start) { clause += ` AND ${col} >= ?`; params.push(range.start); }
  if (range && range.end) { clause += ` AND ${col} < ?`; params.push(range.end); }
  return { clause, params };
}
function songNames() {
  const map = new Map();
  for (const s of db.prepare(`SELECT name, display_name, artist FROM sequences`).all()) {
    map.set(s.name, { title: s.display_name || s.name, artist: s.artist || '' });
  }
  return map;
}

// Every request, vote and play in the range (oldest first).
function requestRows(range) {
  const { clause, params } = rangeSql('q.requested_at', range);
  return db.prepare(`
    SELECT q.viewer_token AS token, q.sequence_name AS song, q.requested_at AS at, q.played_at,
           ${REQUEST_PLAYED} AS played
    FROM jukebox_queue q WHERE q.by_admin = 0${clause} ORDER BY q.requested_at, q.id
  `).all(...params);
}
function voteRows(range) {
  const { clause, params } = rangeSql('v.voted_at', range);
  return db.prepare(`
    SELECT v.viewer_token AS token, v.sequence_name AS song, v.voted_at AS at, v.kind, ${VOTE_WON} AS won
    FROM vote_log v WHERE 1=1${clause} ORDER BY v.voted_at, v.id
  `).all(...params);
}
function playRows(range) {
  const { clause, params } = rangeSql('played_at', range);
  return db.prepare(`
    SELECT sequence_name AS song, played_at AS at, source FROM play_history WHERE 1=1${clause} ORDER BY played_at, id
  `).all(...params);
}
const sqlText = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const waitMin = (r) => (r.played ? Math.max(0, (utcMs(r.played_at) - utcMs(r.at)) / 60000) : null);

// One row per viewer who requested or voted in the range.
function viewers(range, tz = showTimezone(), data) {
  const names = songNames();
  const { requests, votes } = data || { requests: requestRows(range), votes: voteRows(range) };
  const by = new Map();
  const get = (token) => {
    let v = by.get(token);
    if (!v) by.set(token, v = { viewer: shortId(token), requests: 0, votes: 0, requestsPlayed: 0, votesPlayed: 0, nights: new Set(), first: null, last: null, songs: new Map() });
    return v;
  };
  const touch = (v, r) => {
    v.nights.add(nightOf(r.at, tz));
    if (!v.first || r.at < v.first) v.first = r.at;
    if (!v.last || r.at > v.last) v.last = r.at;
    const s = v.songs.get(r.song) || { n: 0, last: '' };
    s.n++; if (r.at > s.last) s.last = r.at;
    v.songs.set(r.song, s);
  };
  for (const r of requests) {
    if (!r.token) continue;
    const v = get(r.token);
    v.requests++; if (r.played) v.requestsPlayed++;
    touch(v, r);
  }
  for (const r of votes) {
    if (!r.token) continue;
    const v = get(r.token);
    v.votes++; if (r.won) v.votesPlayed++;
    touch(v, r);
  }
  const rows = Array.from(by.values()).map((v) => {
    // Their most picked song; a tie goes to the one picked most recently.
    let top = null;
    for (const [song, s] of v.songs) if (!top || s.n > top.n || (s.n === top.n && s.last > top.last)) top = { song, ...s };
    const info = names.get(top.song) || { title: top.song, artist: '' };
    return {
      viewer: v.viewer,
      requests: v.requests,
      votes: v.votes,
      played: v.requestsPlayed + v.votesPlayed,
      requestsPlayed: v.requestsPlayed,
      votesPlayed: v.votesPlayed,
      nights: v.nights.size,
      first: v.first,
      last: v.last,
      topSong: info.title,
      topSongCount: top.n,
    };
  });
  rows.sort((a, b) => (b.requests + b.votes) - (a.requests + a.votes) || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  return rows;
}

// One row per night with any activity in the range, newest first.
function nights(range, tz = showTimezone(), data) {
  const { requests, votes, plays } = data || { requests: requestRows(range), votes: voteRows(range), plays: playRows(range) };
  const { clause, params } = rangeSql('visited_at', range);
  const visits = db.prepare(`
    SELECT visited_at AS at, COALESCE(visitor_id, ip || ua_hash) AS who FROM viewer_visits
    WHERE confirmed IS NOT 0${clause}
  `).all(...params);
  const by = new Map();
  const get = (night) => {
    let n = by.get(night);
    if (!n) by.set(night, n = { night, visitors: new Set(), visits: 0, requests: 0, votes: 0, viewers: new Set(), requestsPlayed: 0, votesPlayed: 0, plays: 0, waits: [] });
    return n;
  };
  for (const v of visits) { const n = get(nightOf(v.at, tz)); n.visits++; if (v.who) n.visitors.add(v.who); }
  for (const r of requests) {
    const n = get(nightOf(r.at, tz));
    n.requests++;
    if (r.token) n.viewers.add(r.token);
    if (r.played) { n.requestsPlayed++; n.waits.push(waitMin(r)); }
  }
  for (const r of votes) {
    const n = get(nightOf(r.at, tz));
    n.votes++;
    if (r.token) n.viewers.add(r.token);
    if (r.won) n.votesPlayed++;
  }
  for (const p of plays) get(nightOf(p.at, tz)).plays++;
  const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
  return Array.from(by.values()).map((n) => ({
    night: n.night,
    visitors: n.visitors.size,
    visits: n.visits,
    requests: n.requests,
    votes: n.votes,
    viewers: n.viewers.size,
    requestsPlayed: n.requestsPlayed,
    votesPlayed: n.votesPlayed,
    plays: n.plays,
    avgWaitMin: avg(n.waits),
  })).sort((a, b) => (a.night < b.night ? 1 : a.night > b.night ? -1 : 0));
}

// One row per viewer and per night (viewers.csv and nights.csv).
function viewersAndNights(range, tz = showTimezone(), data) {
  data = data || { requests: requestRows(range), votes: voteRows(range), plays: playRows(range) };
  const v = viewers(range, tz, data);
  const n = nights(range, tz, data);
  const waits = data.requests.filter((r) => r.played).map(waitMin);
  let busiest = null;
  for (const x of n) if (x.requests + x.votes > 0 && (!busiest || x.requests + x.votes > busiest.requests + busiest.votes)) busiest = x;
  return {
    viewers: v,
    nights: n,
    summary: {
      viewers: v.length,
      requests: data.requests.length,
      votes: data.votes.length,
      avgWaitMin: waits.length ? Math.round((waits.reduce((x, y) => x + y, 0) / waits.length) * 10) / 10 : null,
      busiestNight: busiest ? { night: busiest.night, requests: busiest.requests, votes: busiest.votes } : null,
      activeNights: n.filter((x) => x.requests + x.votes > 0).length,
    },
    timezone: tz,
  };
}

// ---- CSV and zip ----

// Excel-friendly CSV: UTF-8 BOM, CRLF, quoted when needed, and text that
// starts like a formula (= + - @) gets a leading apostrophe.
function csv(header, rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
// files: [{ name, data: string|Buffer }] -> a zip (deflated) as one Buffer.
function zip(files, when = new Date()) {
  const zlib = require('zlib');
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const packed = zlib.deflateRawSync(data);
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    parts.push(h, name, packed);
    central.push(c, name);
    offset += h.length + name.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

// The "Export all stats" files. songs/audience/listeners come from the
// same code as the Stats tab (passed in by routes/admin.js), so the numbers
// match the page.
function exportFiles({ range, from, to, songs, audience, listeners, outcomes, visits, tz = showTimezone() }) {
  const names = songNames();
  const title = (s) => (names.get(s) || { title: s }).title;
  const artist = (s) => (names.get(s) || { artist: '' }).artist;
  const data = { requests: requestRows(range), votes: voteRows(range), plays: playRows(range) };
  const vn = viewersAndNights(range, tz, data);
  const files = [];
  files.push({ name: 'songs.csv', data: csv(
    ['Sequence', 'Artist', 'Plays', 'From votes', 'From requests', 'Votes received', 'Requests received', 'Last played'],
    songs.rows.map((r) => [r.display_name, r.artist, r.total_played, r.votes_played, r.requests_played, r.votes_received, r.requests_received, localTime(r.last_played_at, tz)])) });
  files.push({ name: 'viewers.csv', data: csv(
    ['Viewer', 'Requests', 'Votes', 'Played', 'Requests played', 'Votes played', 'Nights', 'First seen', 'Last seen', 'Top song', 'Times picked'],
    vn.viewers.map((v) => [v.viewer, v.requests, v.votes, v.played, v.requestsPlayed, v.votesPlayed, v.nights, localTime(v.first, tz), localTime(v.last, tz), v.topSong, v.topSongCount])) });
  files.push({ name: 'nights.csv', data: csv(
    ['Night', 'Unique visitors', 'Visits', 'Requests', 'Votes', 'Viewers taking part', 'Requests played', 'Votes played', 'Songs played', 'Average wait (min)'],
    vn.nights.slice().reverse().map((n) => [n.night, n.visitors, n.visits, n.requests, n.votes, n.viewers, n.requestsPlayed, n.votesPlayed, n.plays, n.avgWaitMin])) });
  if (audience) {
    files.push({ name: 'audience.csv', data: csv(
      [audience.view === 'typical' ? 'Time of night' : 'Time slot', 'Unique visitors', 'Visits', 'Requests', 'Votes'],
      (audience.series || []).map((b) => [b.bucket, b.uniques, b.visits, b.requests, b.votes])) });
    const s = audience.summary || {};
    files.push({ name: 'summary.csv', data: csv(
      ['Period', 'Unique visitors', 'Visits', 'Requests', 'Votes'],
      [['Today', s.today], [`${audience.from} to ${audience.to}` + (audience.showHours ? ` (${audience.showHours.from}-${audience.showHours.to} only)` : ''), s.range], ['All time', s.allTime]]
        .filter(([, x]) => x).map(([label, x]) => [label, x.uniques, x.visits, x.requests, x.votes])) });
  }
  if (listeners) {
    files.push({ name: 'phone-listeners.csv', data: csv(['Day', 'Most at once', 'Phones'], listeners.slice().reverse().map((d) => [d.day, d.peak, d.unique])) });
  }
  if (outcomes) {
    const rows = [];
    for (const [what, p] of [['Requests', outcomes.requests], ['Votes', outcomes.votes]]) {
      if (!p.tried) continue;
      rows.push([what, 'Went through', p.ok]);
      for (const r of p.reasons) rows.push([what, r.label, r.n]);
    }
    files.push({ name: 'went-through.csv', data: csv(['Kind', 'What happened', 'Times'], rows) });
  }
  if (visits && visits.length) {
    files.push({ name: 'listening.csv', data: csv(['Night', 'Phone', 'System', 'Browser', 'Browser version', 'Started', 'Stopped', 'Minutes', 'Seconds until sound'],
      visits.map((v) => [v.night, v.model, v.system, v.browser, v.version, localTime(sqlText(v.started_ms), tz), localTime(sqlText(v.ended_ms), tz),
        Math.round((v.ended_ms - v.started_ms) / 6000) / 10, v.wait_ms === null ? null : Math.round(v.wait_ms / 100) / 10])) });
  }
  files.push({ name: 'requests.csv', data: csv(
    ['Requested at', 'Night', 'Sequence', 'Artist', 'Viewer', 'Played', 'Played at', 'Wait (min)'],
    data.requests.map((r) => [localTime(r.at, tz), nightOf(r.at, tz), title(r.song), artist(r.song), shortId(r.token), r.played ? 'yes' : 'no',
      r.played ? localTime(r.played_at, tz) : '', r.played ? Math.round(waitMin(r) * 10) / 10 : null])) });
  files.push({ name: 'votes.csv', data: csv(
    ['Voted at', 'Night', 'Sequence', 'Artist', 'Viewer', 'Kind', 'Won'],
    data.votes.map((r) => [localTime(r.at, tz), nightOf(r.at, tz), title(r.song), artist(r.song), shortId(r.token), r.kind, r.won ? 'yes' : 'no'])) });
  files.push({ name: 'plays.csv', data: csv(
    ['Played at', 'Night', 'Sequence', 'Artist', 'Source'],
    data.plays.map((p) => [localTime(p.at, tz), nightOf(p.at, tz), title(p.song), artist(p.song), p.source])) });
  const readme = [
    'ShowPilot stats',
    `Dates: ${from} to ${to}`,
    `Times are in the show's time zone (${tz}). A night runs from ${NIGHT_START} AM to ${NIGHT_START} AM, so activity after midnight counts toward the evening before.`,
    `Made: ${localTime(new Date().toISOString().slice(0, 19).replace('T', ' '), tz)}`,
    '',
    'songs.csv            The song table on the Stats tab.',
    'viewers.csv          One row per viewer who requested or voted. Viewer is the first 8 characters of the ID ShowPilot gives each phone\'s browser.',
    'nights.csv           One row per night: visitors, requests, votes and the average wait from request to play.',
    audience ? `audience.csv         The visitor charts (${audience.view === 'typical' ? 'typical night' : 'night by night'}, ${audience.bucketStep || 'auto'} buckets${audience.showHours ? `, ${audience.showHours.from}-${audience.showHours.to} only` : ''}).` : '',
    audience ? 'summary.csv          The Today / Range / All time boxes.' : '',
    listeners ? 'phone-listeners.csv  Listen on Phone, per day.' : '',
    outcomes ? 'went-through.csv     How many requests and votes went through, and why the others didn\'t.' : '',
    visits && visits.length ? 'listening.csv        Every time a phone listened: when, how long, the phone and browser, and how long sound took.' : '',
    'requests.csv         Every request.',
    'votes.csv            Every vote.',
    'plays.csv            Every song played, and why (request, vote, schedule).',
    '',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\r\n');
  files.unshift({ name: 'README.txt', data: '﻿' + readme });
  return files;
}

module.exports = { viewers, nights, viewersAndNights, exportFiles, zip, csv, crc32, nightOf, localTime };
