'use strict';
// ============================================================
// PSAs on demand: "Play now" / "Play next" (ShowPilot v0.33.287-master.1+ /
// Lite v0.5.141+)
// ============================================================
// The PSAs page and the Cockpit's PSA tiles let the owner send one PSA to
// the show right away, in any viewer mode (Off and Listen Only included,
// because a person pressed the button):
//
//   now  — the show player cuts in at once (FPP: Insert Playlist Immediate)
//          and the interrupted song carries on from where it stopped. If a
//          visitor's request is playing at that moment, the PSA plays right
//          after it instead of cutting the request off.
//   next — the PSA plays when the current song ends (Insert Playlist After
//          Current).
//
// Flow: POST /api/admin/psas/play → request() keeps ONE pending PSA here
// (a new press replaces it). The show player reports its position about
// once a second while a song plays (POST /api/plugin/position); that answer
// carries { psaNow: { id, sequence, playlistIndex, when } } until the PSA
// starts. The show player acts once per id (the answer repeats, so a lost
// reply doesn't lose the PSA). /api/plugin/playing reporting the PSA's name
// marks it started; another song starting first marks it failed.
//
// While a PSA is pending, GET /api/plugin/state hands out nothing (no vote
// winner, request or automatic PSA): FPP keeps only one "play after the
// current song" slot, so a winner inserted later would replace the PSA. The
// votes and requests wait and play after the PSA, as with an automatic one.
//
// Needs a show player that reads psaNow: the FPP plugin 0.14.37+ (or the
// show player version in MIN_PLAYER below). Older ones are refused with a
// clear message instead of silently doing nothing.
//
// Custom Triggers and the plugin's "Play Song" commands (v0.33.288-beta.9+)
// use the same path for ordinary songs: request(name, when, { kind:
// 'trigger' }). Those skip the is-a-PSA check, are recorded in play history
// as source 'trigger', and, like a PSA, keep a voting round open.
// ============================================================

const { db, getConfig } = require('./db');

const MIN_PLUGIN = '0.14.37';   // FPP plugin that reads psaNow
const MIN_PLAYER = '0.14.12';   // show players that report "player-<version>"
const SHOW_ACTIVE_MS = 8000;    // a position report within this = a song is playing
const PICKUP_MS = 20000;        // not picked up by the show player within this = failed
const STARTED_GRACE_MS = 4000;  // another song starting this soon after handing out doesn't count
const MAX_WAIT_MS = { now: 15 * 60 * 1000, next: 30 * 60 * 1000 };

let pending = null;     // { id, name, title, playlistIndex, when, kind, requestedAt, handedAt }
let lastNowStarted = { name: '', at: 0 };   // last Play now item that started (for interruptedBy)
let last = null;        // { id, name, title, when, result: 'started'|'failed'|'cancelled', reason, at }
let lastPosition = { at: 0, name: '' };
let playingSource = { name: '', source: '' };   // where the song playing now came from
let seq = 0;
let io = null;

function attach(ioInstance) { if (ioInstance) io = ioInstance; }
function emit() { if (io) io.emit('psaNow', status()); }

function cmpVer(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}

// Does the connected show player understand psaNow? null = unknown (no
// heartbeat yet) — allowed, the pickup timeout reports a failure.
function playerSupport(cfg) {
  const v = String((cfg && cfg.plugin_version) || '').trim();
  if (!v) return { ok: null };
  const m = /^player-(\d+\.\d+\.\d+)/i.exec(v);
  if (m) return cmpVer(m[1], MIN_PLAYER) >= 0 ? { ok: true } : { ok: false, need: 'your show player ' + MIN_PLAYER };
  const p = /^v?(\d+\.\d+\.\d+)/.exec(v);
  if (!p) return { ok: null };
  return cmpVer(p[1], MIN_PLUGIN) >= 0 ? { ok: true } : { ok: false, need: 'the ShowPilot plugin on FPP ' + MIN_PLUGIN };
}

function showPlaying() {
  return Date.now() - lastPosition.at < SHOW_ACTIVE_MS;
}

function titleOf(row) { return (row && (row.display_name || row.name)) || ''; }

// The PSAs, for the PSAs page and the Cockpit (least recently played first
// is the order "Any PSA" picks from).
function list() {
  return db.prepare(`
    SELECT id, name, display_name, artist, image_url, duration_seconds, visible, active, is_psa, last_played_at
    FROM sequences WHERE is_psa = 1
    ORDER BY display_order, display_name
  `).all();
}

function pickAny() {
  return db.prepare(`
    SELECT * FROM sequences WHERE is_psa = 1 AND active = 1
    ORDER BY COALESCE(last_played_at, '1970-01-01') ASC, display_order ASC
    LIMIT 1
  `).get();
}

// Ask for a PSA. name '' / null = the PSA that has gone longest without
// playing. Returns { ok, error?, status }.
function request(name, when, opts) {
  const kind = opts && opts.kind === 'trigger' ? 'trigger' : 'psa';
  expire();
  if (when !== 'now' && when !== 'next') return { ok: false, code: 400, error: 'Choose Play now or Play next' };
  let row;
  if (name) {
    row = db.prepare(`SELECT * FROM sequences WHERE name = ?`).get(String(name));
    if (!row) return { ok: false, code: 404, error: kind === 'psa' ? 'That PSA no longer exists' : 'There’s no song by that name' };
    if (kind === 'psa' && !row.is_psa) return { ok: false, code: 400, error: '"' + titleOf(row) + '" isn’t marked as a PSA' };
    if (row.active === 0) return { ok: false, code: 409, error: '"' + titleOf(row) + '" isn’t in your show player’s playlist any more. Add it there and sync.' };
  } else {
    row = pickAny();
    if (!row) return { ok: false, code: 409, error: 'No PSAs yet. Mark a sequence as a PSA first.' };
  }
  const sup = playerSupport(getConfig());
  if (sup.ok === false) return { ok: false, code: 409, error: 'This needs ' + sup.need + ' or newer. Update it, then try again.' };
  if (!showPlaying()) return { ok: false, code: 409, error: 'The show isn’t playing right now, so there’s nothing to play it in.' };
  const np = db.prepare(`SELECT sequence_name FROM now_playing WHERE id = 1`).get();
  if (np && np.sequence_name === row.name) return { ok: false, code: 409, error: '"' + titleOf(row) + '" is playing right now' };

  const replaced = pending;
  pending = {
    id: Date.now().toString(36) + '-' + (++seq),
    name: row.name,
    title: titleOf(row),
    playlistIndex: row.sort_order,
    when,
    kind,
    requestedAt: Date.now(),
    handedAt: 0,
  };
  console.log(`[psa] ${when === 'now' ? 'Play now' : 'Play next'}${kind === 'trigger' ? ' (trigger)' : ''}: "${row.name}"` + (replaced ? ` (replaces "${replaced.name}")` : ''));
  emit();
  return { ok: true, status: status() };
}

function cancel() {
  if (!pending) return { ok: true, status: status() };
  const was = pending;
  pending = null;
  last = { id: was.id, name: was.name, title: was.title, when: was.when, result: 'cancelled',
    reason: was.handedAt ? 'Cancelled. It was already sent to your show player, so it may still play.' : 'Cancelled before it was sent.', at: Date.now() };
  console.log(`[psa] cancelled "${was.name}"`);
  emit();
  return { ok: true, status: status() };
}

function fail(reason) {
  if (!pending) return;
  last = { id: pending.id, name: pending.name, title: pending.title, when: pending.when, result: 'failed', reason, at: Date.now() };
  console.warn(`[psa] "${pending.name}" did not play: ${reason}`);
  pending = null;
  emit();
}

function expire() {
  if (!pending) return;
  const now = Date.now();
  if (!pending.handedAt && now - pending.requestedAt > PICKUP_MS) {
    return fail('Your show player didn’t pick it up. Check that the show is playing and the ShowPilot plugin is up to date.');
  }
  if (pending.handedAt && now - pending.handedAt > MAX_WAIT_MS[pending.when]) {
    return fail('It didn’t start. Check that it’s in the playlist your show player takes requests from (the Remote Playlist).');
  }
}

// /api/plugin/position: a song is playing. Returns what to add to the answer.
function forPosition(name) {
  lastPosition = { at: Date.now(), name: String(name || '') };
  expire();
  if (!pending) return null;
  if (!pending.handedAt) { pending.handedAt = Date.now(); emit(); }
  return { id: pending.id, sequence: pending.name, playlistIndex: pending.playlistIndex, when: pending.when, kind: pending.kind || 'psa' };
}

// /api/plugin/playing worked out where the song now playing came from
// ('schedule', 'request', 'vote', 'psa', ...). A show player holds a Play now
// PSA until a request (anything ShowPilot handed out) finishes, so the status
// can say so instead of just "sent".
function notePlayingSource(name, source) {
  playingSource = { name: String(name || ''), source: String(source || '') };
  emit();
}

// /api/plugin/playing reported a song starting (isChange = a different song
// from before). Returns true when it's the pending PSA starting.
function onSongStarted(name, isChange) {
  if (!pending || !name) return false;
  if (String(name).toLowerCase() === pending.name.toLowerCase()) {
    last = { id: pending.id, name: pending.name, title: pending.title, when: pending.when, result: 'started', reason: '', at: Date.now() };
    console.log(`[psa] "${pending.name}" started`);
    if (pending.when === 'now') lastNowStarted = { name: pending.name, at: Date.now() };
    pending = null;
    emit();
    return true;
  }
  if (isChange && pending.handedAt && Date.now() - pending.handedAt > STARTED_GRACE_MS) {
    fail('"' + name + '" started instead. Check that the PSA is in the playlist your show player takes requests from (the Remote Playlist).');
  }
  return false;
}

// The song that just finished was one sent with Play now (PSA or trigger),
// so the song starting part-way through is the one it cut into.
function interruptedBy(name) {
  return !!name && String(name).toLowerCase() === lastNowStarted.name.toLowerCase() && Date.now() - lastNowStarted.at < 60 * 60 * 1000;
}

// /api/plugin/state: hold every handout while a PSA is on its way.
function holdsHandouts() {
  expire();
  return !!pending;
}

function status() {
  return {
    pending: pending ? { id: pending.id, name: pending.name, title: pending.title, when: pending.when, kind: pending.kind || 'psa',
      stage: pending.handedAt ? 'sent' : 'waiting', requestedAt: pending.requestedAt,
      // Play now while a request is playing: it plays right after that song.
      afterRequest: pending.when === 'now' && !!playingSource.source && playingSource.source !== 'schedule'
        && playingSource.name === lastPosition.name } : null,
    last,
    showPlaying: showPlaying(),
    support: playerSupport(getConfig()),
  };
}

// Housekeeping so a stuck PSA reports itself even when nothing calls in.
setInterval(expire, 5000).unref();

module.exports = { attach, request, cancel, forPosition, onSongStarted, notePlayingSource, holdsHandouts, status, list, playerSupport, interruptedBy,
  _reset() { pending = null; last = null; lastNowStarted = { name: '', at: 0 }; lastPosition = { at: 0, name: '' }; playingSource = { name: '', source: '' }; } };
