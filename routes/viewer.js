// ============================================================
// ShowPilot — Viewer API
// Public endpoints consumed by the viewer page (browser).
// Enforces all viewer-side safeguards configured in admin.
// ============================================================

const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const config = require('../lib/config-loader');
const { getNextStartAt } = require('../lib/next-start');
const { db, hot, getConfig, getNowPlaying, getActiveViewerCount, getSequenceByName, getSequenceLabel, listDisplayMode, castTiebreakVote, logVote, logVoteChange, getNextUp,
        addRaceTap, getRaceTapCounts, resetRaceTaps, getRaceLeader, setBaselineNext , updateConfig } = require('../lib/db');
const { bustCoverUrl } = require('../lib/cover-art');
const categories = require('../lib/categories');
const { progressBarConfig } = require('../lib/progress-bar');
const { launcherColors } = require('../lib/launcher-style');
const visitorMessages = require('../lib/visitor-messages');
const showButtons = require('../lib/show-buttons');

// The visitor ID: a signed cookie since v0.33.288-beta.1 (lib/viewer-token.js).
const viewerToken = require('../lib/viewer-token');
const visitorGuard = require('../lib/visitor-guard');
function ensureViewerToken(req, res) {
  return viewerToken.ensure(req, res);
}

// A signed-in admin's phone works like any other, but nothing it does counts
// in the stats (lib/admin-viewers.js).
function countsAsViewer(req) {
  return !require('../lib/admin-viewers').isAdminBrowser(req);
}

// ---- Viewer problems (lib/viewer-problems.js; from master.19, beta.17) ----
// Requests and votes turned down are counted by reason (the message the
// viewer was shown), for Settings → Debug and Send to support.
router.use(['/vote', '/jukebox/add'], (req, res, next) => {
  if (req.method !== 'POST') return next();
  const json = res.json.bind(res);
  res.json = (body) => {
    const action = req.path === '/vote' ? 'vote' : 'request';
    // Counts for Stats → "Requests and votes that went through" (lib/pick-outcomes.js).
    if (countsAsViewer(req)) try { require('../lib/pick-outcomes').recordAnswer(action, res.statusCode, body, req.get('user-agent')); } catch (_) { /* never block the answer */ }
    try {
      if (res.statusCode >= 400 && body && body.error) {
        require('../lib/viewer-problems').recordRefusal(action, body.error, req.get('user-agent'));
      }
    } catch (_) { /* never block the answer */ }
    return json(body);
  };
  next();
});
// The page couldn't get the phone's location, so it didn't send the vote or
// request at all; count it (lib/pick-outcomes.js). Body: { action }.
router.post('/pick-blocked', (req, res) => {
  res.status(204).end();
  try {
    const cfg = getConfig();
    const action = cfg.viewer_control_mode === 'VOTING' ? 'vote' : cfg.viewer_control_mode === 'JUKEBOX' ? 'request' : null;
    if (!action || (req.body || {}).action !== action || !gpsCheckApplies(req, cfg) || !countsAsViewer(req)) return;
    require('../lib/pick-outcomes').recordNoLocation(action, viewerToken.peek(req), req.get('user-agent'));
  } catch (e) { /* ignore */ }
});
// Listen on Phone: sound started, or the location check turned the phone away
// before the player opened (lib/listen-visits.js). Body: { event, waitMs,
// phone }. 'phone' comes when Listen is tapped: the make and model, where
// the phone tells.
router.post('/listen-event', (req, res) => {
  res.status(204).end();
  try {
    const id = viewerToken.peek(req);
    const b = req.body || {};
    if (!id || getConfig().audio_enabled === 0 || !countsAsViewer(req)) return;
    const visits = require('../lib/listen-visits');
    if (b.event === 'phone') visits.phone(id, req.get('user-agent'), b.phone);
    else if (b.event === 'sound') visits.sound(id, b.waitMs);
    else if (b.event === 'blocked') visits.blocked(id, req.get('user-agent'));
  } catch (e) { /* ignore */ }
});
// Listeners' sync reports (lib/listen-reports.js, beta.18): the web player
// and the ShowPilot apps (1.0.6+) send their timing every ~10 s while playing.
router.post('/listen-report', (req, res) => {
  res.status(204).end();
  try {
    const d = (req.body || {}).driftMs;
    require('../lib/listen-visits').report(viewerToken.peek(req), typeof d === 'number' ? d : null);
  } catch (e) { /* ignore */ }
  try {
    require('../lib/listen-reports').record(req.body, {
      userAgent: req.get('user-agent'),
      expected: (song) => {
        const np = getNowPlaying();
        if (!np || !np.sequence_name) return null;
        const seq = getSequenceByName(np.sequence_name);
        const names = [np.sequence_name, seq && seq.display_name].filter(Boolean).map((n) => String(n).toLowerCase());
        if (song && !names.includes(String(song).toLowerCase())) return null;
        const lp = require('./plugin').getLivePosition();
        if (lp && lp.sequence === np.sequence_name) return lp.position + (Date.now() - lp.updatedAt) / 1000;
        if (!np.started_at) return null;
        return (Date.now() - new Date(np.started_at.replace(' ', 'T') + 'Z').getTime()) / 1000;
      },
    });
  } catch (e) { /* ignore */ }
});
// Problems a listener ran into: the ShowPilot app (1.0.4+) reports them here.
router.post('/viewer-problem', (req, res) => {
  res.status(204).end();
  try {
    const b = req.body || {};
    require('../lib/viewer-problems').recordProblem(
      { kind: b.kind, song: b.song, detail: b.detail, hidden: b.hidden },
      { userAgent: req.get('user-agent'), viewerKey: viewerToken.peek(req) || null },
    );
  } catch (e) { /* ignore */ }
});

function hashIp(ip) {
  return crypto.createHash('sha256').update(ip || '').digest('hex').substring(0, 16);
}

// The visitor's real IP (lib/client-ip.js): proxy headers are only believed
// from this machine / the LAN (cloudflared, a local proxy) or with trustProxy.
function getClientIp(req) {
  return require('../lib/client-ip').clientIp(req);
}

// True if the client is on the same private LAN as FPP. Used to decide
// whether we can hand them a 192.168.x.x daemon URL or whether they need
// to go through our public proxy.
//
// Considered "same LAN" if:
//   - FPP host is a private/local IP (RFC 1918 / loopback / link-local), AND
//   - the client IP is also a private/local IP.
// Public-internet visitors get the proxy fallback only.
function isPrivateIp(ip) {
  if (!ip) return false;
  // Strip IPv6-mapped IPv4 prefix
  const v = ip.replace(/^::ffff:/, '');
  if (v === '127.0.0.1' || v === '::1' || v === 'localhost') return true;
  if (v.startsWith('10.')) return true;
  if (v.startsWith('192.168.')) return true;
  if (v.startsWith('169.254.')) return true; // link-local
  // 172.16.0.0 – 172.31.255.255
  const m = v.match(/^172\.(\d+)\./);
  if (m) {
    const second = parseInt(m[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function distanceMiles(lat1, lng1, lat2, lng2) {
  const R = 3958.7613;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Blocks and the spam guard (lib/visitor-guard.js) replaced the old exact-match
// blocked_ips check in v0.33.288-beta.1; that list still counts there.
const GUARD_ACTION = { '/vote': 'vote', '/tiebreak-vote': 'tiebreak', '/race/tap': 'race', '/jukebox/add': 'request' };

function isSequenceHidden(seq, cfg) {
  if (!cfg.hide_sequence_after_played || cfg.hide_sequence_after_played === 0) return false;
  if (!seq.last_played_at) return false;
  return seq.plays_since_hidden < cfg.hide_sequence_after_played;
}

// Cooldown check (v0.29.2+; tiered with songs or minutes since v0.33.258,
// see lib/cooldown.js). Returns null when the song can be picked, otherwise
// { unit, left, until? }. Purely query-time: it stops being true once
// enough songs have played or enough time has passed.
function sequenceCooldown(seq, cfg) {
  return require('../lib/cooldown').status(seq, cfg || getConfig());
}
// Rejection for a vote / request on a cooling-down song.
function cooldownRejection(st) {
  const cd = require('../lib/cooldown');
  return {
    error: cd.message(st),
    cooldown: { unit: st.unit, left: st.left, text: cd.describe(st) },
    cooldown_until: st.until || null,
  };
}

// The GPS check applies to this request: it's turned on, and the caller isn't
// a signed-in admin with "Signed-in admins skip location checks" on. That lets
// the show owner test requests and votes from anywhere (inside the house, away
// from home) by signing in to the admin on the same phone. The access code
// still applies to everyone.
function gpsCheckApplies(req, cfg) {
  return !!cfg.check_viewer_present && cfg.viewer_present_mode === 'GPS'
    && !require('../lib/admin-session').skipsLocationChecks(req, cfg);
}

function viewerPresenceCheck(req, cfg) {
  // GPS check (can be skipped for signed-in admins, see gpsCheckApplies)
  if (gpsCheckApplies(req, cfg)) {
    if (!cfg.show_latitude || !cfg.show_longitude) {
      return { ok: false, error: 'Show location not configured on server' };
    }
    const lat = parseFloat(req.body?.viewerLat ?? req.query?.lat);
    const lng = parseFloat(req.body?.viewerLng ?? req.query?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { ok: false, error: 'Location required to vote/request. Please allow location access.' };
    }
    const dist = distanceMiles(cfg.show_latitude, cfg.show_longitude, lat, lng);
    if (dist > cfg.check_radius_miles) {
      return { ok: false, error: `You must be within ${require('../lib/units').formatMiles(cfg.check_radius_miles, cfg)} of the show to interact.` };
    }
  }
  // Location code check (v0.33.24+)
  if (cfg.location_code_enabled) {
    const submitted = (req.body?.locationCode ?? '').toString().trim();
    const expected  = (cfg.location_code ?? '').toString().trim();
    // If the admin enabled the feature but left the code blank, let everything
    // through — same "misconfigured = open" convention as the GPS gate.
    if (expected && submitted !== expected) {
      return { ok: false, error: 'Invalid or missing access code.', invalidLocationCode: true };
    }
  }
  return { ok: true };
}

function runSafeguards(req, res, requiredMode) {
  const cfg = getConfig();
  if (cfg.viewer_control_mode === 'LISTEN') {
    res.status(400).json({ error: 'Requests and voting are closed for now. You can still listen along!', listenOnly: true });
    return null;
  }
  if (cfg.viewer_control_mode !== requiredMode) {
    res.status(400).json({ error: `${requiredMode.toLowerCase()} is not currently enabled` });
    return null;
  }
  const presence = viewerPresenceCheck(req, cfg);
  if (!presence.ok) {
    const status = presence.invalidLocationCode ? 403 : 403;
    res.status(status).json({ error: presence.error, invalidLocationCode: !!presence.invalidLocationCode });
    return null;
  }
  if (!visitorGuard.check(req, res, GUARD_ACTION[req.path] || 'vote')) return null;
  return cfg;
}

// GET /api/time
// ============================================================
// Lightweight time endpoint for NTP-style clock sync. The viewer
// calls this in bursts of 3-5 to estimate clock skew between phone
// and server with ~10-20ms accuracy. The implementation is deliberately
// minimal — no auth, no DB, no logging — to minimize server-side
// processing latency, which would otherwise corrupt the round-trip
// time measurement and skew the offset calculation.
//
// Why this matters: phones' Date.now() can be off from real time by
// hundreds of ms or more, especially after waking from sleep, and
// each phone is off by a different amount. Without accurate clock
// sync, two phones aligning to "FPP position + elapsed since update"
// drift apart because they each compute "elapsed" using their own
// (wrong) clocks. With this endpoint, both phones derive an accurate
// server-time reference and align to the same target.
router.get('/time', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ t: Date.now() });
});

// Numbers for the "Top Songs" and "Tonight's Stats" blocks (v0.33.265).
// Song names and counts only — nothing about who picked what.
router.get('/page-stats', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(require('../lib/page-stats').get());
});

router.get('/state', (req, res) => {
  // Per visitor (each queue entry's `mine`), so no cache in between may keep it.
  res.set('Cache-Control', 'no-store');
  // A whole-page block (lib/visitor-guard.js): the page polls this every few
  // seconds, sees `blocked` and goes dark straight away, without a reload.
  if (visitorGuard.pageBlocked(req)) return res.status(403).json({ error: visitorGuard.BLOCKED_MSG, blocked: true });
  // Nearly all of the answer is the same for everyone, so it's built once and
  // shared until the data changes, or for STATE_KEEP_MS (cooldowns and button
  // waits count down) (v0.33.291-beta.3). Only the caller's own bits are added
  // here. Each queue entry says whether it's the caller's own request (`mine`,
  // for the remove button); the token itself never leaves the server. The
  // cookie is only read here, never created: a phone without one has no
  // requests.
  const shared = hot('state', sharedState, STATE_KEEP_MS);
  const callerToken = viewerToken.peek(req);
  const queue = callerToken && shared.tokens.has(callerToken)
    ? JSON.stringify(shared.queue.map(({ viewer_token, ...rest }) => ({ ...rest, mine: viewer_token === callerToken })))
    : shared.queueJson;
  const own = JSON.stringify({
    // v0.33.206: server clock, for the viewer page's clock-offset estimate
    // ({NOW_PLAYING_TIMER} and the progress bar).
    serverNowMs: Date.now(),
    activeViewers: viewersNow(),
    // false for a signed-in admin when admins skip location checks, so their
    // page doesn't ask for location
    requiresLocation: gpsCheckApplies(req, shared.cfg),
  });
  // The page sends the `rev` it already has; when the common part is still the
  // same it gets only the few bits above and the queue (v0.33.291-beta.4). The
  // song list is most of the answer and rarely changes. Without `rev` (older
  // pages, custom templates) the answer is always complete.
  const rest = req.query.rev === shared.rev ? '"unchanged":true}' : shared.json.slice(1);
  const body = Buffer.from(`${own.slice(0, -1)},"rev":"${shared.rev}","queue":${queue},${rest}`);
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
});

const STATE_KEEP_MS = 250;

let viewers = { at: 0, n: 0 };
function viewersNow() {
  const now = Date.now();
  if (now - viewers.at >= STATE_KEEP_MS) viewers = { at: now, n: getActiveViewerCount() };
  return viewers.n;
}

// The part of GET /api/state that's the same for every visitor.
function sharedState() {
  const cfg = getConfig();
  const nowPlaying = getNowPlaying();

  const allSequences = db.prepare(`
    SELECT id, name, display_name, artist, category, extra_categories, image_url, badge, extra_badges,
           duration_seconds, votable, jukeboxable,
           last_played_at, plays_since_hidden, cooldown_minutes, cooldown, cooldown_cleared_at
    FROM sequences
    WHERE visible = 1 AND active = 1 AND is_psa = 0
    ORDER BY display_order, display_name
  `).all();

  const { bustSequenceCovers } = require('../lib/cover-art');
  const songBadges = require('../lib/song-tags').badgeFields(cfg);
  // Filter sequences the viewer shouldn't see right now:
  //   1. count-based hide rule (hide_sequence_after_played) — pre-existing
  //   2. per-sequence cooldown (v0.29.2+) — sequence in cooldown drops out
  //      of the response entirely so user-authored viewer templates don't
  //      need to know about cooldown. They just render whatever's in the
  //      list. When the cooldown expires, the sequence reappears on the
  //      next poll.
  // Both rules can apply independently — a sequence can be hidden by
  // either or both.
  //
  // cooldown_minutes is used internally by the cooldown filter but isn't
  // needed by the viewer client. Strip it so we don't ship configuration
  // state to anonymous users. last_played_at and plays_since_hidden
  // were already exposed to viewers pre-v0.29.2 and we keep them for
  // backward compat with custom templates.
  //   3. disabled categories — applyCategoryView drops them and
  //      groups the remainder into category order for header rendering.
  //   4. cooldown (v0.33.258): with "keep cooling-down songs on the page"
  //      they stay, carrying { cooldown: { unit, left, text } } so the page
  //      can mark them; otherwise they drop out as before.
  const sequences = bustSequenceCovers(
    // Cooldown first: it goes by the main category, and the category view may
    // list a song under its others too.
    categories.applyCategoryView(require('../lib/cooldown').applyToList(
      allSequences.filter(s => !isSequenceHidden(s, cfg)), cfg), cfg)
      .map(({ cooldown_minutes, cooldown, cooldown_cleared_at, extra_badges, extra_categories, ...rest }) => ({
          ...rest, ...songBadges({ badge: rest.badge, extra_badges }, rest.image_url),
          ...(cooldown && typeof cooldown === 'object' ? { cooldown } : {}),
        }))
  );

  const voteCounts = db.prepare(`
    SELECT sequence_name, COUNT(*) AS count FROM votes WHERE round_id = ? GROUP BY sequence_name
  `).all(cfg.current_voting_round);
  

  // Queue: all unplayed entries, ordered by request time. This now includes
  // entries currently handed off to the plugin (handed_off_at IS NOT NULL,
  // played=0). The currently-playing viewer request will be the first such
  // entry; everything after it is genuinely "queued behind."
  const queueAll = db.prepare(`
    SELECT id, sequence_name, requested_at, handed_off_at, viewer_token FROM jukebox_queue
    WHERE played = 0 ORDER BY requested_at ASC, id ASC
  `).all();

  // Filter out the currently-playing entry from the queue display: only the
  // request handed to the show player, not other waiting requests for the
  // same song (a second visitor's copy plays later and stays listed).
  const nowPlayingName = nowPlaying.sequence_name || null;
  const queue = queueAll
    .filter(q => !(q.sequence_name === nowPlayingName && q.handed_off_at));

  const nextUp = getNextUp(cfg, nowPlayingName);

  // Now-playing timer support (v0.32.9+):
  // The {NOW_PLAYING_TIMER} placeholder in viewer templates needs two
  // pieces of info to render a countdown: when the song started and how
  // long the song is. started_at is stored as UTC text in SQLite
  // ("YYYY-MM-DD HH:MM:SS" with no zone marker); convert to ISO with
  // explicit Z so the client's Date parser treats it as UTC. We look up
  // duration with a direct query rather than searching `allSequences`
  // because the now-playing track might be a PSA, hidden, or in cooldown
  // — all of which are filtered out of allSequences. The timer should
  // still tick for those.
  let nowPlayingStartedAtIso = null;
  let nowPlayingDurationSeconds = null;
  if (nowPlaying.sequence_name && nowPlaying.started_at) {
    nowPlayingStartedAtIso = nowPlaying.started_at.replace(' ', 'T') + 'Z';
    const npRow = db.prepare(
      `SELECT duration_seconds FROM sequences WHERE name = ? LIMIT 1`
    ).get(nowPlaying.sequence_name);
    if (npRow && npRow.duration_seconds) {
      nowPlayingDurationSeconds = npRow.duration_seconds;
    }
  }

  // Display names/cover for the labels, looked up directly — see
  // getSequenceLabel (the playing song is usually not in `sequences`).
  const npLabel = getSequenceLabel(nowPlaying.sequence_name);
  const nextLabel = getSequenceLabel(nextUp);

  const json = JSON.stringify({
    showName: cfg.show_name,
    viewerControlMode: cfg.viewer_control_mode,
    // Song list layout to show: the mode itself, or in Listen Only the last
    // active mode's layout (v0.33.249+).
    listDisplayMode: listDisplayMode(cfg),
    nowPlaying: nowPlaying.sequence_name || null,
    nowPlayingDisplayName: npLabel.displayName,
    nowPlayingArtist: nowPlaying.sequence_name ? (npLabel.artist || '') : '',
    nowPlayingImageUrl: npLabel.imageUrl ? bustCoverUrl(npLabel.imageUrl) : null,
    nextScheduledDisplayName: nextLabel.displayName,
    nextScheduledImageUrl: nextLabel.imageUrl ? bustCoverUrl(nextLabel.imageUrl) : null,
    nextScheduledArtist: nextUp ? (nextLabel.artist || '') : '',
    nowPlayingStartedAtIso,
    nowPlayingDurationSeconds,
    // v0.33.206: the progress bar settings, so admin changes reach open pages
    // without a reload.
    progressBar: progressBarConfig(cfg),
    launcherColors: launcherColors(cfg), // v0.33.249: Listen-on-Phone button colors
    messages: visitorMessages.viewerState(cfg, nowPlaying), // v0.33.250: visitor message box
    showButtons: showButtons.viewerState(cfg, nowPlaying), // v0.33.278-master.12: {SHOW_BUTTONS}
    nextScheduled: nextUp,
    sequences,
    // Category headers: rf-compat emits a header row whenever
    // `category` changes between consecutive sequences (list arrives pre-grouped).
    categoryHeaders: categories.headersEnabled(cfg),
    uncategorizedLabel: categories.uncategorizedLabel(cfg),
    badgeRev: require('../lib/badge-look').rev(cfg), // badge designer: its CSS version, '' = off
    voteCounts,
    requiresLocationCode: cfg.location_code_enabled === 1,
    // Vote shifting (v0.32.6+): mirror of bootstrap allowVoteChange so an
    // admin toggling this mid-show propagates to viewers without a reload.
    allowVoteChange: cfg.allow_vote_change === 1,
    // Current voting round id. Viewers track this so they can detect a
    // round change (server advanced past their last vote) and clear
    // their local hasVoted flag. This is the "last-write-wins" backup
    // for the voteReset socket event, which can be missed when mobile
    // devices background-suspend or briefly drop network. Without it,
    // "You've already voted" persists across rounds until manual refresh.
    currentVotingRound: cfg.current_voting_round,
    // Visitors can remove their own waiting requests right now: the setting
    // is on and the show is taking requests (not Listen Only).
    viewerCancel: viewerCancelOpen(cfg),
    // Tiebreak state (v0.24.0+) — viewers use this to render the
    // tiebreak banner when reconnecting mid-tiebreak (e.g. someone
    // opened the page after the tiebreakStarted socket event already
    // fired). Empty/false when no tiebreak active.
    tiebreak: cfg.tiebreak_active === 1 ? {
      candidates: (cfg.tiebreak_candidates || '').split(',').map(s => s.trim()).filter(Boolean),
      // Absolute deadline timestamp (ISO server time). Viewer computes
      // remaining = deadline - now using its server-time offset from
      // burst clock sync, so the displayed countdown is accurate
      // regardless of network/render lag.
      deadlineAtIso: cfg.tiebreak_deadline_at,
      startedAtIso: cfg.tiebreak_started_at,
    } : null,
    // Race mode state (v0.33.155+)
    race: cfg.viewer_control_mode === 'RACE' ? {
      active: cfg.race_active === 1,
      endsAt: cfg.race_ends_at || null,
      winner: cfg.race_winner || null,
      targetTaps: cfg.race_target_taps || 0,
      tapCounts: getRaceTapCounts(),
    } : null,
  });
  return {
    cfg, json, queue,
    rev: crypto.createHash('sha1').update(json).digest('hex').slice(0, 12),
    tokens: new Set(queue.map(q => q.viewer_token).filter(Boolean)),
    queueJson: JSON.stringify(queue.map(({ viewer_token, ...rest }) => ({ ...rest, mine: false }))),
  };
}

// POST /api/message (v0.33.250+, lib/visitor-messages.js)
// A visitor's message to the show owner. Body: { message, name?, locationCode?,
// viewerLat?, viewerLng? }. Same IP block list and access code / GPS checks as
// voting and requests (when those are on); the module applies the on/off and
// show-hours setting, rate limits and the word filter. Messages are never
// shown on any public page.
router.post('/message', (req, res) => {
  const cfg = getConfig();
  const ip = getClientIp(req);
  if (cfg.visitor_messages_enabled !== 1) return res.status(400).json({ error: 'Messages are closed right now.', reason: 'closed' });
  const presence = viewerPresenceCheck(req, cfg);
  if (!presence.ok) {
    return res.status(403).json({ error: presence.error, invalidLocationCode: !!presence.invalidLocationCode, reason: 'location' });
  }
  if (!visitorGuard.check(req, res, 'message')) return;
  const token = ensureViewerToken(req, res);
  const body = req.body || {};
  let result;
  try {
    result = visitorMessages.submit(cfg, getNowPlaying(), {
      text: typeof body.message === 'string' ? body.message : '',
      name: typeof body.name === 'string' ? body.name : '',
      viewerToken: token,
      ip,
      allowPublic: body.public === true, // "show my message on this page" (message wall)
    });
  } catch (e) {
    console.error('[messages] submit failed:', e && e.message);
    return res.status(500).json({ error: 'Could not send your message. Please try again.', reason: 'failed' });
  }
  if (!result.ok) {
    if (result.retryAfterSeconds) res.set('Retry-After', String(result.retryAfterSeconds));
    return res.status(result.status).json({ error: result.error, reason: result.reason, retryAfterSeconds: result.retryAfterSeconds });
  }
  // No socket broadcast: there's no admin-only room, and the count is
  // private. Admin pages pick it up from /api/admin/stats (polled every 5 s).
  res.json({ ok: true, onWall: !!result.onWall, needsApproval: !!result.needsApproval });
});

// POST /api/show-button (v0.33.278-master.12+, lib/show-buttons.js)
// A visitor pressed one of the show buttons. Body: { id, locationCode?,
// viewerLat?, viewerLng? }. Same IP block list and access code / GPS checks
// as voting and requests (when those are on); the module checks the button's
// cooldown, the visitor's gap between presses and a show-wide cap, then
// queues it for the plugin. Every open page gets the new cooldown at once.
router.post('/show-button', (req, res) => {
  const cfg = getConfig();
  if (cfg.show_buttons_enabled !== 1) return res.status(400).json({ error: 'The show buttons are off right now.', closed: true });
  const presence = viewerPresenceCheck(req, cfg);
  if (!presence.ok) return res.status(403).json({ error: presence.error, invalidLocationCode: !!presence.invalidLocationCode });
  if (!visitorGuard.check(req, res, 'button')) return;
  const token = ensureViewerToken(req, res);
  const np = getNowPlaying();
  const r = showButtons.press((req.body || {}).id, cfg, np, { viewer: showButtons.viewerHash(token, '') });
  if (!r.ok) {
    if (r.waitMs) res.set('Retry-After', String(Math.ceil(r.waitMs / 1000)));
    return res.status(r.status || 400).json({ error: r.error, waitMs: r.waitMs || 0, viewerWait: !!r.viewerWait, closed: !!r.closed });
  }
  const io = req.app.get('io');
  if (io) io.emit('showButtonsUpdate', showButtons.viewerState(cfg, np));
  res.json({ ok: true });
});

// POST /api/trigger (v0.33.288-beta.9+, lib/custom-triggers.js)
// Sent by the viewer page's player script (rf-compat.js) after /<code>
// redirected to /?trigger=<code>, or by a template calling ShowPilotTrigger(). Body: { code,
// viewerLat?, viewerLng? }. Same IP block list and GPS check as voting (when
// on; the page asks for location if needed). The access code isn't asked:
// scanning a QR code on the display already shows the visitor is there.
router.post('/trigger', (req, res) => {
  const ct = require('../lib/custom-triggers');
  const cfg = getConfig();
  if (cfg.custom_triggers_enabled !== 1) return res.status(400).json({ error: 'This one isn’t active right now.', closed: true });
  if (gpsCheckApplies(req, cfg)) {
    const presence = viewerPresenceCheck(req, Object.assign({}, cfg, { location_code_enabled: 0 }));
    if (!presence.ok) {
      const lat = parseFloat(req.body?.viewerLat);
      return res.status(403).json({ error: presence.error, needLocation: !Number.isFinite(lat) });
    }
  }
  if (!visitorGuard.check(req, res, 'trigger')) return;
  const token = ensureViewerToken(req, res);
  const r = ct.fire((req.body || {}).code, cfg, getNowPlaying(), { viewer: ct.viewerHash(token) });
  if (!r.ok) {
    if (r.waitMs) res.set('Retry-After', String(Math.ceil(r.waitMs / 1000)));
    return res.status(r.status || 400).json({ error: r.error, waitMs: r.waitMs || 0, closed: !!r.closed, name: r.name || '', icon: r.icon || '' });
  }
  res.json({ ok: true, message: r.message, name: r.name, icon: r.icon });
});

// ---- Lyrics (v0.33.290-beta.1+, lib/lyrics.js) ----
// What's playing and where the show is in it, for the lyrics sheet. posMs is
// the show's position (FPP's live report when fresh, else the song's start
// time) at serverNowMs. version changes when the song's lyrics are edited.
router.get('/lyrics/now', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (visitorGuard.pageBlocked(req)) return res.status(403).json({ blocked: true });
  const lyrics = require('../lib/lyrics');
  const cfg = getConfig();
  if (!lyrics.enabled(cfg)) return res.json({ enabled: false });
  const now = Date.now();
  const np = getNowPlaying();
  const name = np && np.sequence_name;
  if (!name || cfg.viewer_control_mode === 'OFF') return res.json({ enabled: true, sequence: null, serverNowMs: now });
  const data = lyrics.linesFor(name);
  if (!data) return res.json({ enabled: true, sequence: name, has: false, serverNowMs: now });
  let posMs = null;
  try {
    const lp = require('./plugin').getLivePosition();
    if (lp && lp.sequence === name && now - lp.updatedAt < 5000) posMs = lp.position * 1000 + (now - lp.updatedAt);
  } catch (_) {}
  if (posMs == null && np.started_at) posMs = now - new Date(np.started_at.replace(' ', 'T') + 'Z').getTime();
  const seq = getSequenceByName(name);
  res.json({
    enabled: true, sequence: name, has: true,
    displayName: (seq && seq.display_name) || name, artist: (seq && seq.artist) || '',
    posMs: posMs == null ? null : Math.max(0, Math.round(posMs)),
    serverNowMs: now, version: data.version,
  });
});
router.get('/lyrics/song', (req, res) => {
  if (visitorGuard.pageBlocked(req)) return res.status(403).json({ blocked: true });
  const lyrics = require('../lib/lyrics');
  if (!lyrics.enabled()) return res.status(404).json({ error: 'Lyrics are off.' });
  const data = lyrics.linesFor(String(req.query.name || ''));
  if (!data) return res.status(404).json({ error: 'No lyrics for that song.' });
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ sequence: String(req.query.name), version: data.version, lines: data.lines });
});

router.post('/heartbeat', (req, res) => {
  const token = ensureViewerToken(req, res);
  const ip = getClientIp(req);
  const ipHash = hashIp(ip);
  const ua = (req.headers['user-agent'] || '').substring(0, 255);

  // An admin's browser (e.g. a viewer tab left open) isn't a viewer.
  if (!countsAsViewer(req)) return res.json({ ok: true, token, vt: viewerToken.signed(token) });

  // The page's script is running, so its page load was a real visit.
  require('../lib/visit-tracking').confirmVisit(req, db);

  db.prepare(`
    INSERT INTO active_viewers (viewer_token, last_seen, ip_hash, user_agent)
    VALUES (?, CURRENT_TIMESTAMP, ?, ?)
    ON CONFLICT(viewer_token) DO UPDATE SET
      last_seen = CURRENT_TIMESTAMP,
      ip_hash = excluded.ip_hash
  `).run(token, ipHash, ua);

  // `vt` is the signed cookie value; the page keeps a copy in localStorage
  // and sends it back as X-SP-Viewer if the cookie is ever cleared.
  res.json({ ok: true, token, vt: viewerToken.signed(token) });
});

router.post('/vote', (req, res) => {
  const cfg = runSafeguards(req, res, 'VOTING');
  if (!cfg) return;

  const { sequenceName } = req.body || {};
  if (!sequenceName) return res.status(400).json({ error: 'Missing sequenceName' });

  const seq = getSequenceByName(sequenceName);
  if (!seq) return res.status(404).json({ error: 'Unknown sequence' });
  if (!seq.votable || seq.is_psa || seq.active === 0) return res.status(400).json({ error: 'Sequence is not votable' });
  if (categories.isSongDisabled(seq, cfg)) {
    return res.status(400).json({ error: 'That sequence is not available right now.' });
  }
  if (isSequenceHidden(seq, cfg)) {
    return res.status(400).json({ error: 'That sequence was recently played. Try another.' });
  }
  const cooldownV = sequenceCooldown(seq, cfg);
  if (cooldownV) return res.status(400).json(cooldownRejection(cooldownV));

  // Repeat blockers (v0.31.1+): block votes for the currently-playing song
  // or the one already winning the round (which would otherwise be next up).
  // For the "next up" case in voting, the highest-vote sequence is what
  // gets handed to FPP — checking the top of the tally matches /state.
  const npV = getNowPlaying();
  if (cfg.block_vote_currently_playing && npV.sequence_name === seq.name) {
    return res.status(409).json({ error: 'That song is playing right now. Try another.' });
  }
  if (cfg.block_vote_next_up) {
    const top = db.prepare(`
      SELECT sequence_name FROM votes
      WHERE round_id = ?
      GROUP BY sequence_name
      ORDER BY COUNT(*) DESC
      LIMIT 1
    `).get(cfg.current_voting_round);
    const nextUp = top ? top.sequence_name : (npV.next_sequence_name || null);
    if (nextUp && nextUp === seq.name) {
      return res.status(409).json({ error: 'That song is already up next. Try another.' });
    }
  }

  const token = ensureViewerToken(req, res);

  // Vote shifting (v0.32.6+):
  // When prevent_multiple_votes=1 AND allow_vote_change=1, a second vote in
  // the same round REPLACES the user's prior vote. Same effective limit (one
  // vote per viewer per round), just lets them change their mind. We track
  // whether this was an insert or a shift so the client can show appropriate
  // feedback ("Vote changed!" vs. "Vote cast!"), and so we don't double-count
  // for PSA interaction tracking — a shift is still ONE interaction.
  let shifted = false;
  let sameVote = false;
  if (cfg.prevent_multiple_votes) {
    const prior = db.prepare(
      `SELECT id, sequence_name FROM votes WHERE viewer_token = ? AND round_id = ? LIMIT 1`
    ).get(token, cfg.current_voting_round);
    if (prior) {
      if (!cfg.allow_vote_change) {
        return res.status(409).json({ error: 'You have already voted this round' });
      }
      // Vote-change is on. If the user clicked the same song they already
      // voted for, treat as a no-op (don't churn the row, don't emit a
      // misleading "vote changed" signal). Otherwise atomically swap.
      if (prior.sequence_name === seq.name) {
        sameVote = true;
      } else {
        // Atomic delete-then-insert in a transaction so concurrent voteUpdate
        // emissions never see "user has zero votes mid-shift."
        const swap = db.transaction(() => {
          db.prepare(`DELETE FROM votes WHERE id = ?`).run(prior.id);
          db.prepare(`
            INSERT INTO votes (sequence_id, sequence_name, viewer_token, round_id)
            VALUES (?, ?, ?, ?)
          `).run(seq.id, seq.name, token, cfg.current_voting_round);
          if (countsAsViewer(req)) logVoteChange(token, cfg.current_voting_round, seq.name);
        });
        try {
          swap();
        } catch (e) {
          if (String(e.message).includes('UNIQUE')) {
            // Shouldn't happen — we just deleted the conflicting row in the
            // same txn — but handle defensively.
            return res.status(409).json({ error: 'Vote conflict, please retry' });
          }
          throw e;
        }
        shifted = true;
      }
    }
  }

  if (!shifted && !sameVote) {
    try {
      db.prepare(`
        INSERT INTO votes (sequence_id, sequence_name, viewer_token, round_id)
        VALUES (?, ?, ?, ?)
      `).run(seq.id, seq.name, token, cfg.current_voting_round);
      if (countsAsViewer(req)) logVote(token, cfg.current_voting_round, seq.name);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'You have already voted this round' });
      }
      throw e;
    }
  }

  // Diagnostic logging — emitted at info level so it shows up in pm2 logs.
  // Helps debug "votes always show 0" reports by confirming what was written.
  // Counts include all rounds for this token+sequence so we can spot if a
  // vote went into the wrong round_id (e.g. round was advanced unexpectedly).
  try {
    const totalForRound = db.prepare(
      `SELECT COUNT(*) AS n FROM votes WHERE round_id = ?`
    ).get(cfg.current_voting_round).n;
    const totalForSeq = db.prepare(
      `SELECT COUNT(*) AS n FROM votes WHERE sequence_name = ? AND round_id = ?`
    ).get(seq.name, cfg.current_voting_round).n;
    const action = sameVote ? 'same' : (shifted ? 'shift' : 'insert');
    console.log(`[vote:${action}] seq="${seq.name}" round=${cfg.current_voting_round} token=${(token||'').slice(0,8)} → seq_total=${totalForSeq} round_total=${totalForRound}`);
  } catch (e) {
    console.warn('[vote] diagnostic logging failed:', e.message);
  }

  // Don't double-count for PSA on a shift — it's the same user changing their
  // mind, not a new interaction. Same-vote no-op also doesn't count.
  if (!shifted && !sameVote) {
    db.prepare(`UPDATE config SET interactions_since_last_psa = interactions_since_last_psa + 1 WHERE id = 1`).run();
  }

  const io = req.app.get('io');
  if (io) {
    const counts = db.prepare(
      `SELECT sequence_name, COUNT(*) AS count FROM votes WHERE round_id = ? GROUP BY sequence_name`
    ).all(cfg.current_voting_round);
    io.emit('voteUpdate', { counts });
  }

  res.json({ ok: true, shifted, sameVote });
});

// ============================================================
// POST /api/tiebreak-vote
// ============================================================
// Casts a vote during an active tiebreak. Separate from /vote because
// the validation is different (must be a candidate; main-round voters
// allowed; uses tiebreak_votes table) and because the success response
// triggers a different toast on the client. Body: { sequenceName }.
router.post('/tiebreak-vote', (req, res) => {
  const cfg = runSafeguards(req, res, 'VOTING');
  if (!cfg) return;

  if (cfg.tiebreak_active !== 1) {
    return res.status(400).json({ error: 'No tiebreak in progress' });
  }
  const candidates = (cfg.tiebreak_candidates || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const { sequenceName } = req.body || {};
  if (!sequenceName) return res.status(400).json({ error: 'Missing sequenceName' });
  if (!candidates.includes(sequenceName)) {
    return res.status(400).json({ error: 'That sequence is not a tiebreak candidate' });
  }

  const seq = getSequenceByName(sequenceName);
  if (!seq) return res.status(404).json({ error: 'Unknown sequence' });

  const token = ensureViewerToken(req, res);
  const result = castTiebreakVote(token, sequenceName, cfg.current_voting_round, candidates, countsAsViewer(req));
  if (result === 'duplicate') {
    return res.status(409).json({ error: 'You have already voted in this tiebreak' });
  }
  if (result === 'invalid_candidate') {
    return res.status(400).json({ error: 'Invalid tiebreak candidate' });
  }

  // Diagnostic logging — mirror the main /vote endpoint.
  try {
    const totalForRound = db.prepare(
      `SELECT COUNT(*) AS n FROM tiebreak_votes WHERE round_id = ?`
    ).get(cfg.current_voting_round).n;
    console.log(`[tiebreak-vote] seq="${seq.name}" round=${cfg.current_voting_round} token=${(token||'').slice(0,8)} → tiebreak_round_total=${totalForRound}`);
  } catch (e) {
    console.warn('[tiebreak-vote] diagnostic logging failed:', e.message);
  }

  // Broadcast updated tiebreak vote tallies so connected viewers see
  // the count tick up. Combined with main-round counts on the client
  // side for the final score display.
  const io = req.app.get('io');
  if (io) {
    const tbCounts = db.prepare(
      `SELECT sequence_name, COUNT(*) AS count FROM tiebreak_votes WHERE round_id = ? GROUP BY sequence_name`
    ).all(cfg.current_voting_round);
    io.emit('tiebreakVoteUpdate', { counts: tbCounts });
  }

  res.json({ ok: true });
});

// ============================================================
// Race mode tap (v0.33.155+)
// POST /api/race/tap  { sequenceName }
// No uniqueness restriction — one viewer can tap many times.
// ============================================================

// Race timer handle. One global per process — only one race can be active.
let _raceTimerHandle = null;

function clearRaceTimer() {
  if (_raceTimerHandle) {
    clearTimeout(_raceTimerHandle);
    _raceTimerHandle = null;
  }
}

// Called when a winner is decided (timer expiry or target hit).
// Writes the winner to config, emits raceWinner socket event,
// disables tap buttons client-side.
function resolveRace(io, winnerName, winnerDisplayName, winnerArtist, tapCount) {
  clearRaceTimer();
  db.prepare(`UPDATE config SET race_active = 0, race_winner = ? WHERE id = 1`).run(winnerName);
  if (io) {
    io.emit('raceWinner', {
      sequenceName: winnerName,
      displayName:  winnerDisplayName,
      artist:       winnerArtist || '',
      tapCount,
    });
  }
}

// Start a new race: reset taps, write config timestamps, set race_active=1.
// Called by admin reset-race endpoint and automatically on mode switch to RACE.
function startRace(cfg) {
  clearRaceTimer();
  resetRaceTaps();
  const now = new Date();
  let endsAt = null;
  if (!cfg.race_end_on_sequence_end && cfg.race_duration_seconds > 0) {
    endsAt = new Date(now.getTime() + cfg.race_duration_seconds * 1000).toISOString();
  }
  db.prepare(`
    UPDATE config SET
      race_active = 1,
      race_started_at = ?,
      race_ends_at = ?,
      race_winner = NULL
    WHERE id = 1
  `).run(now.toISOString(), endsAt);
  return endsAt;
}

router.post('/race/tap', (req, res) => {
  const cfg = runSafeguards(req, res, 'RACE');
  if (!cfg) return;

  // If a winner is already decided (race ended, waiting for song change), reject taps
  if (cfg.race_winner || !cfg.race_active) {
    return res.status(400).json({ error: 'Race is not active' });
  }

  const { sequenceName } = req.body || {};
  if (!sequenceName) return res.status(400).json({ error: 'sequenceName required' });

  const seq = getSequenceByName(sequenceName);
  if (!seq || !seq.visible || seq.active === 0) return res.status(404).json({ error: 'Sequence not found' });
  if (categories.isSongDisabled(seq, cfg)) {
    return res.status(404).json({ error: 'Sequence not found' });
  }

  const viewerToken = ensureViewerToken(req, res);
  addRaceTap(sequenceName, viewerToken);

  const counts = getRaceTapCounts();
  const io = req.app.get('io');

  // Compute bars: highest tap count is 100%, others scale from that
  const maxTaps = counts.length > 0 ? counts[0].count : 1;
  const bars = {};
  counts.forEach(r => { bars[r.sequence_name] = Math.round((r.count / maxTaps) * 100); });

  if (io) {
    io.emit('raceTapUpdate', { counts, bars, leadingSequence: counts[0]?.sequence_name || null });
  }

  // Check target-taps win condition
  const targetTaps = cfg.race_target_taps || 0;
  if (targetTaps > 0) {
    const leader = counts[0];
    if (leader && leader.count >= targetTaps) {
      const winSeq = getSequenceByName(leader.sequence_name);
      resolveRace(io, leader.sequence_name, winSeq?.display_name || leader.sequence_name, winSeq?.artist || '', leader.count);
      return res.json({ ok: true, winner: leader.sequence_name });
    }
  }

  res.json({ ok: true });
});

// POST /api/race/start  (admin only via viewer route guard would be wrong — see admin route)
// POST /api/race/reset  (admin-only; see routes/admin.js)

router.post('/jukebox/add', (req, res) => {
  const cfg = runSafeguards(req, res, 'JUKEBOX');
  if (!cfg) return;

  const { sequenceName } = req.body || {};
  if (!sequenceName) return res.status(400).json({ error: 'Missing sequenceName' });

  const seq = getSequenceByName(sequenceName);
  if (!seq) return res.status(404).json({ error: 'Unknown sequence' });
  if (!seq.jukeboxable || seq.is_psa || seq.active === 0) {
    return res.status(400).json({ error: 'Sequence is not available via jukebox' });
  }
  if (categories.isSongDisabled(seq, cfg)) {
    return res.status(400).json({ error: 'That sequence is not available right now.' });
  }
  if (isSequenceHidden(seq, cfg)) {
    return res.status(400).json({ error: 'That sequence was recently played. Try another.' });
  }
  // Cooldown check (v0.29.2+). The viewer UI already hides cooled-down
  // sequences, but a stale page or a direct API caller could still try
  // to request one — reject server-side too.
  const cooldownJ = sequenceCooldown(seq, cfg);
  if (cooldownJ) return res.status(400).json(cooldownRejection(cooldownJ));

  // Repeat blockers (v0.31.1+): don't let viewers queue the song that's
  // currently playing or the one already lined up next. "Next up" mirrors
  // the same priority order /state computes — first in the jukebox queue
  // if there is one, otherwise FPP's scheduled next.
  const np = getNowPlaying();
  if (cfg.block_request_currently_playing && np.sequence_name === seq.name) {
    return res.status(409).json({ error: 'That song is playing right now. Try another.' });
  }
  if (cfg.block_request_next_up) {
    const firstQueued = db.prepare(
      `SELECT sequence_name FROM jukebox_queue
       WHERE played = 0 AND sequence_name != COALESCE(?, '')
       ORDER BY requested_at ASC, id ASC LIMIT 1`
    ).get(np.sequence_name || null);
    const nextUp = firstQueued ? firstQueued.sequence_name : (np.next_sequence_name || null);
    if (nextUp && nextUp === seq.name) {
      return res.status(409).json({ error: 'That song is already up next. Try another.' });
    }
  }

  const token = ensureViewerToken(req, res);

  // queueSize, sequence-request-limit and prevent-multiple-requests count
  // every request that hasn't played yet. ShowPilot hands requests to the
  // show player as soon as it asks (often seconds after the tap), and they
  // then wait in its queue; counting only the ones not yet handed over
  // (before v0.33.249) let the queue grow past its limit and let a viewer
  // request again while their first song was still waiting (GitHub #37).

  if (cfg.jukebox_queue_depth > 0) {
    const queueSize = db.prepare(
      `SELECT COUNT(*) AS n FROM jukebox_queue WHERE played = 0`
    ).get().n;
    if (queueSize >= cfg.jukebox_queue_depth) {
      return res.status(409).json({ error: 'The queue is full. Try again later.' });
    }
  }

  if (cfg.jukebox_sequence_request_limit > 0) {
    const seqCount = db.prepare(
      `SELECT COUNT(*) AS n FROM jukebox_queue
       WHERE played = 0 AND sequence_name = ?`
    ).get(seq.name).n;
    if (seqCount >= cfg.jukebox_sequence_request_limit) {
      return res.status(409).json({
        error: `That sequence has been requested the maximum number of times. Try another.`,
        sequenceLimit: true,
      });
    }
  }

  if (cfg.prevent_multiple_requests) {
    const limit = Math.max(1, parseInt(cfg.viewer_request_limit, 10) || 1);
    const existing = db.prepare(
      `SELECT COUNT(*) AS n FROM jukebox_queue
       WHERE viewer_token = ? AND played = 0`
    ).get(token).n;
    if (existing >= limit) {
      const noun = limit === 1 ? 'request' : 'requests';
      return res.status(409).json({
        error: `You already have ${existing} ${noun} in the queue. This show limits each viewer to ${limit} ${noun} at a time — please wait until your current ${noun} ${limit === 1 ? 'plays' : 'play'} before requesting another.`,
        viewerLimit: true,
      });
    }
  }

  // Check emptiness BEFORE the insert so we know if this is the first song
  // added to an otherwise-idle queue (the "clean queue" case).
  const queueWasEmpty = db.prepare(
    `SELECT COUNT(*) AS n FROM jukebox_queue WHERE played = 0`
  ).get().n === 0;

  db.prepare(`
    INSERT INTO jukebox_queue (sequence_id, sequence_name, viewer_token, by_admin)
    VALUES (?, ?, ?, ?)
  `).run(seq.id, seq.name, token, countsAsViewer(req) ? 0 : 1);

  db.prepare(`UPDATE config SET interactions_since_last_psa = interactions_since_last_psa + 1 WHERE id = 1`).run();

  // Snapshot the main-playlist return point as the jukebox baseline so
  // "Up Next" shows the correct song while the jukebox queue plays through.
  const npNow = getNowPlaying();
  if (cfg.interrupt_schedule) {
    // Interrupt mode: FPP resumes the currently-playing song after the queue
    // drains, so the currently-playing song IS the return point.
    // Always overwrite (no queueWasEmpty guard) so a stale baseline from a
    // prior non-interrupt session never silently shows the wrong song.
    if (npNow.sequence_name) setBaselineNext(npNow.sequence_name);
  } else if (queueWasEmpty) {
    // Non-interrupt mode: jukebox songs play AFTER the current song finishes,
    // so the return point is the next main-playlist song (Song B), not the
    // currently-playing one (Song A, which will have already played).
    // Only set once per session (when the queue was idle) — subsequent adds
    // should not move the return point.
    const npState = db.prepare(
      'SELECT next_sequence_name FROM now_playing WHERE id = 1'
    ).get();
    if (npState && npState.next_sequence_name) {
      setBaselineNext(npState.next_sequence_name);
    }
  }

  const io = req.app.get('io');
  if (io) {
    io.emit('queueUpdated');
    // Push the new "Up Next" immediately so viewers don't wait for the next
    // state poll to see the queue entry appear in the up-next section.
    const np = getNowPlaying();
    const nextUp = getNextUp(cfg, np ? np.sequence_name : null);
    if (nextUp) io.emit('nextScheduled', { sequenceName: nextUp });
  }

  res.json({ ok: true });
});

// ============================================================
// POST /api/jukebox/cancel   { queueId }
// A visitor removes one of their own requests (setting "Let visitors remove
// their own requests", config.jukebox_viewer_cancel). Allowed while the
// request waits in ShowPilot; once it has been handed to the show player
// (handed_off_at set) it is already in the show player's queue and will
// play, so it's locked. Ownership is the viewer cookie /jukebox/add stamped
// on the row.
//
// A tap can arrive just as the show player asks for the next request. The
// DELETE repeats every condition (owner, unplayed, not handed off), so
// whichever of the two the server handles first wins: either the request is
// removed and never handed out, or it was handed out and the visitor is told
// it's on its way. It can't be both, and it can't be neither.
//
// The location checks (GPS / access code) don't apply: the visitor already
// passed them to make the request, and the cookie proves it's theirs.
// ============================================================
function viewerCancelOpen(cfg) {
  return cfg.jukebox_viewer_cancel === 1 && cfg.viewer_control_mode === 'JUKEBOX';
}

// At most CANCEL_LIMIT removals per visitor per minute. Far more than a
// person taking back their own requests; it only stops a script looping
// request + remove, which would otherwise never hit the request limits.
const CANCEL_LIMIT = 20;
const CANCEL_WINDOW_MS = 60_000;
const recentCancels = new Map(); // viewer token → ms of their removals in the window

router.post('/jukebox/cancel', (req, res) => {
  const cfg = getConfig();
  if (cfg.jukebox_viewer_cancel !== 1) {
    return res.status(403).json({ error: 'Removing requests is turned off for this show.', cancelOff: true });
  }
  if (cfg.viewer_control_mode === 'LISTEN') {
    return res.status(400).json({ error: 'Requests are closed for now, so they can\'t be removed.', listenOnly: true });
  }
  if (cfg.viewer_control_mode !== 'JUKEBOX') {
    return res.status(400).json({ error: 'Requests are closed for now, so they can\'t be removed.' });
  }
  if (!visitorGuard.check(req, res, 'cancel')) return;

  const id = parseInt((req.body || {}).queueId, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Missing queueId' });
  const token = viewerToken.peek(req);
  const now = Date.now();
  const recent = token ? (recentCancels.get(token) || []).filter(t => now - t < CANCEL_WINDOW_MS) : [];
  if (recent.length >= CANCEL_LIMIT) {
    return res.status(429).json({ error: 'You\'re removing requests very quickly. Please wait a minute and try again.', tooMany: true });
  }

  const result = db.transaction(() => {
    const row = db.prepare(
      `SELECT id, sequence_name, viewer_token, requested_at, played, handed_off_at FROM jukebox_queue WHERE id = ?`
    ).get(id);
    if (!row || row.played) return { status: 404, error: 'That request is no longer in the queue.', gone: true };
    if (!token || row.viewer_token !== token) return { status: 403, error: 'You can only remove your own requests.', notYours: true };
    if (row.handed_off_at) return { status: 409, error: 'Too late to remove it: that song is already on its way to the show.', locked: true };

    const del = db.prepare(`
      DELETE FROM jukebox_queue
      WHERE id = ? AND viewer_token = ? AND played = 0 AND handed_off_at IS NULL
    `).run(id, token);
    if (del.changes === 0) return { status: 409, error: 'Too late to remove it: that song is already on its way to the show.', locked: true };

    // PSA count ("every N interactions"): a request that's taken back wasn't
    // really an interaction, like a vote that's only changed. Give its count
    // back, unless a PSA has started since the request was made (the count
    // was reset then, so this request is no longer part of it).
    const psaSince = db.prepare(`
      SELECT 1 FROM play_history ph JOIN sequences s ON s.name = ph.sequence_name
      WHERE s.is_psa = 1 AND ph.played_at >= ? LIMIT 1
    `).get(row.requested_at);
    if (!psaSince) {
      db.prepare(`UPDATE config SET interactions_since_last_psa = MAX(0, interactions_since_last_psa - 1) WHERE id = 1`).run();
    }

    // /jukebox/add saved the show's return point for "Up Next". With no
    // request left, and no request or PSA playing right now, nothing is going
    // to interrupt the show, so drop it (in interrupt mode it's the song
    // that's playing now, which would otherwise show as up next).
    const left = db.prepare(`SELECT COUNT(*) AS n FROM jukebox_queue WHERE played = 0`).get().n;
    if (left === 0) {
      const last = db.prepare(`SELECT source FROM play_history ORDER BY id DESC LIMIT 1`).get();
      if (!last || (last.source !== 'request' && last.source !== 'psa')) setBaselineNext(null);
    }
    return { status: 200, sequenceName: row.sequence_name };
  })();

  if (result.status !== 200) {
    const { status, ...body } = result;
    return res.status(status).json(body);
  }
  recent.push(now);
  recentCancels.set(token, recent);
  if (recentCancels.size > 500) for (const [k, ts] of recentCancels) if (!ts.some(t => now - t < CANCEL_WINDOW_MS)) recentCancels.delete(k);
  console.log(`[queue] visitor removed their request "${result.sequenceName}" token=${token.slice(0, 8)}`);

  const io = req.app.get('io');
  if (io) {
    io.emit('queueUpdated');
    const np = getNowPlaying();
    const nextUp = getNextUp(cfg, np ? np.sequence_name : null);
    if (nextUp) io.emit('nextScheduled', { sequenceName: nextUp });
  }
  res.json({ ok: true, removed: result.sequenceName });
});

// ============================================================
// AUDIO STREAMING
//
// Provides on-demand audio playback for viewers. The ShowPilot server proxies
// audio bytes from FPP's `/api/media/<file>` endpoint — viewers don't need
// direct network reach to FPP.
//
// Two endpoints:
//   GET /api/now-playing-audio        → metadata: which file, where in playback
//   GET /api/audio-stream/:sequence   → the actual audio bytes (proxied from FPP)
// ============================================================

// Page visuals endpoint — polled by viewer page (independent of audio player)
// so admin can toggle page snow / decoration live without anyone needing to
// open the audio player. Cheap: just one config read.
router.get('/visual-config', (req, res) => {
  // Never kept by a cache in between, even one told to cache everything: these
  // answers change by the second and can depend on who's asking.
  res.set('Cache-Control', 'no-store');
  const cfg = getConfig();
  // Audio gate: this endpoint controls whether the launcher BUTTON is visible.
  // It does NOT do location verification — that happens via the dedicated
  // location-verify flow when the user actually taps to listen. This means
  // the button is visible whenever the show is running; tapping it triggers
  // a fresh location check, which is the real copyright safeguard.
  //
  // (Legacy callers that DO pass lat/lng — like the now-playing-audio endpoint
  // and the in-player periodic re-checks — still get a location-aware result.)
  let audioGateBlocked = false;
  let audioGateReason = '';
  if (cfg.viewer_control_mode === 'OFF') {
    audioGateBlocked = true;
    audioGateReason = 'Show is offline.';
  } else if (req.query.gateCheck === 'mode') {
    // Page-level visibility check — only care about control mode here.
    // Location enforcement is the click-time + in-player concern.
  } else if (cfg.audio_gate_enabled === 1 && cfg.show_latitude && cfg.show_longitude
             && !require('../lib/admin-session').skipsLocationChecks(req, cfg)) {
    // (signed-in admins can skip the audio distance limit: admin_skip_location)
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    if (!isFinite(lat) || !isFinite(lng)) {
      audioGateBlocked = true;
      audioGateReason = 'Audio requires location access.';
    } else {
      const dist = distanceMiles(cfg.show_latitude, cfg.show_longitude, lat, lng);
      if (dist > (cfg.audio_gate_radius_miles || 0.5)) {
        audioGateBlocked = true;
        audioGateReason = 'Audio is only available to listeners present at the show.';
      }
    }
  }
  // showNotPlaying is a separate, NON-sticky signal. The audio gate latches
  // on refresh (see applyAudioGateState) because gate state implies "you
  // can't listen here at all" — but show-not-playing should toggle freely
  // as FPP starts/stops between songs without forcing viewers to refresh.
  //
  // Threshold rationale: the plugin POSTs /api/plugin/position every ~1s
  // while a sequence is playing, and that handler bumps now_playing.last_updated.
  // 10s = ~10 missed position reports before we say "not playing" — comfortable
  // margin against transient network blips while still going stale within
  // seconds when FPP idles, the plugin hangs, or the network partitions.
  // (When FPP cleanly transitions to idle, the plugin POSTs /playing with an
  // empty sequence, which sets sequence_name = NULL and trips the first
  // branch below — instant, doesn't wait for the threshold.)
  let showNotPlaying = false;
  const np = getNowPlaying();
  if (!np || !np.sequence_name) {
    showNotPlaying = true;
  } else {
    // SQLite CURRENT_TIMESTAMP is UTC. last_updated is stored as 'YYYY-MM-DD HH:MM:SS'
    // (no TZ suffix). Adding 'Z' makes Date.parse treat it as UTC, matching how
    // it was written.
    const lastMs = Date.parse(np.last_updated + 'Z');
    if (!isFinite(lastMs) || (Date.now() - lastMs) > 10_000) {
      showNotPlaying = true;
    }
  }

  res.json({
    pageSnowEnabled: cfg.page_snow_enabled === 1 || cfg.page_effect === 'snow',
    pageEffect: cfg.page_effect || (cfg.page_snow_enabled === 1 ? 'snow' : 'none'),
    pageEffectColor: cfg.page_effect_color || '',
    pageEffectIntensity: cfg.page_effect_intensity || 'medium',
    playerDecoration: cfg.player_decoration || 'none',
    playerDecorationAnimated: cfg.player_decoration_animated !== 0,
    playerCustomColor: cfg.player_custom_color || '',
    audioGateBlocked,
    audioGateReason,
    showNotPlaying,
  });
});

// Look up a sequence's cached audio hash and return it as a `?v=` cache
// buster for its stream URL. Without this, the browser may serve stale
// bytes from its HTTP cache when the underlying file changes (e.g. the
// plugin re-syncs after we fix a format bug). The /api/audio-stream/<seq>
// URL itself doesn't change when bytes change — so we add ?v=<hash-prefix>.
// When the hash changes, the URL changes, browser fetches fresh.
//
// Returns '' when the file isn't cached (FPP-proxy path) — there's no hash
// to anchor to. The route ignores unknown query params, so adding ?v=...
// is always safe.
//
// v0.33.286-master.1: a song normalized on the show player (FPP 10.3+
// File Manager → Normalize, which stores a volume change instead of
// rewriting the file) also gets &g=<dB>. The web player turns the decoded
// song up or down by that much, so phones match the speakers; the bytes
// served don't change. The gain is part of the URL, so a new gain is a new
// cache entry in the player. Only for the cached file (the one the show
// player measured); the FPP-proxy fallback gets none.
function audioVersionParam(sequenceName) {
  // The audio file itself can come or go without the database changing.
  return hot('ver:' + sequenceName, () => readAudioVersion(sequenceName), 1000);
}
function readAudioVersion(sequenceName) {
  try {
    const audioCache = require('../lib/audio-cache');
    // Look up via sequence name (resolves to sequence's audio_hash if
    // set, falls back to media_name for legacy installs).
    const cached = audioCache.getCachedFileForSequence(sequenceName);
    if (cached && cached.hash) {
      let p = '?v=' + cached.hash.slice(0, 8);
      const row = db.prepare(`SELECT audio_gain_db FROM sequences WHERE name = ? COLLATE NOCASE`).get(sequenceName);
      const g = row ? Number(row.audio_gain_db) : NaN;
      if (row && row.audio_gain_db != null && Number.isFinite(g) && Math.abs(g) >= 0.05) {
        p += '&g=' + (Math.round(Math.max(-30, Math.min(20, g)) * 100) / 100);
      }
      return p;
    }
  } catch (_) {
    // Non-fatal — proceed without cache busting.
  }
  return '';
}

// Debug sync report (?debug=1 on the viewer page): a device sends its sync
// readout every few seconds and it's written to the show's log as one line,
// so several devices can be compared side by side without their consoles.
// One line per device every 2 s at most; numbers only, label trimmed.
const lastSyncReport = new Map();
router.post('/sync-report', (req, res) => {
  res.status(204).end();
  const tok = viewerToken.peek(req);
  if (!tok) return;
  const now = Date.now();
  if (now - (lastSyncReport.get(tok) || 0) < 2000) return;
  lastSyncReport.set(tok, now);
  if (lastSyncReport.size > 500) for (const [k, t] of lastSyncReport) if (now - t > 60000) lastSyncReport.delete(k);
  const b = req.body || {};
  const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '?');
  const label = String(b.device || 'device').replace(/[^\w #.-]/g, '').slice(0, 32);
  const track = String(b.track || '').replace(/[\r\n]/g, ' ').slice(0, 60);
  console.log(`[sync] ${label.padEnd(20)} drift ${n(b.drift)}ms  clock ${n(b.clock)}ms  rtt ${b.rtt == null ? 'n/a' : n(b.rtt) + 'ms'}  timing ${String(b.timing || '?').replace(/[^\w ()-]/g, '').slice(0, 20)}  stale ${n(b.stale)}ms  late-by ${n(b.propagation)}ms  speed ${n(b.speed, 2)}%  outDelay ${b.outDelay == null ? 'n/a' : n(b.outDelay) + 'ms'}  pos ${n(b.fppPos, 2)}/${n(b.audioPos, 2)}s  ${track}`);
});

// The next song's details, so the web player can start it the moment FPP does
// (gapless) instead of asking first. Same fields as for the current song.
function nextSongInfo(seq) {
  return {
    sequenceName: seq.name,
    displayName: seq.display_name || seq.name,
    artist: seq.artist || '',
    imageUrl: bustCoverUrl(seq.image_url) || null,
    durationSec: seq.duration_seconds || null,
    mediaName: seq.media_name,
  };
}

// Lightweight metadata endpoint — viewer page polls this to know what to play
// Lookups every listening phone needs once a second, shared until the data
// changes (lib/hot-cache.js).
const songNamed = (name) => hot('song:' + name, () => getSequenceByName(name));
const nextAfter = (name) => hot('next:' + name, () => getNextUp(getConfig(), name));

router.get('/now-playing-audio', (req, res) => {
  res.set('Cache-Control', 'no-store');
  // A whole-page block (lib/visitor-guard.js) also stops the audio.
  if (visitorGuard.pageBlocked(req)) return res.status(403).json({ playing: false, error: visitorGuard.BLOCKED_MSG, blocked: true });
  const np = hot('np', getNowPlaying);
  const cfg = getConfig();

  // Master audio kill-switch. When admin has disabled audio entirely
  // (e.g. they use a separate phone-audio service / Icecast / FM and don't want ShowPilot
  // hosting audio at all), respond with a stable shape that signals
  // the viewer to hide the launcher and skip polling. We bypass the
  // gate logic below — there's nothing to gate.
  if (cfg.audio_enabled === 0) {
    return res.json({ playing: false, audioDisabled: true });
  }

  // ?peek=1: quick start asks what's playing before anyone taps Listen. It
  // isn't listening. While who may listen has to be decided first (distance
  // limit, most phones at once) it only gets the time and the position, which
  // every page gets over the live connection anyway; the rest waits for the tap.
  const peek = req.query.peek !== undefined;
  if (peek && cfg.audio_quick_start !== 1) return res.json({ ask: true });
  if (peek && (cfg.max_listeners > 0 || cfg.audio_gate_enabled === 1)) {
    let live = null;
    try { live = require('../lib/audio-position-relay').getLiveFpp(); } catch (_) {}
    const fresh = live && live.playing && live.filename && Date.now() - live.receivedAt < 3000;
    return res.json({ ask: true, smallAudio: cfg.audio_small === 1, serverNowMs: Date.now(),
      ...(fresh ? { live: { playing: true, filename: live.filename, positionSec: live.positionSec, serverTimestamp: live.serverTs || live.receivedAt } } : {}) });
  }

  // Listener count (v0.33.249+): a phone with its player open polls here
  // about once a second, so each poll counts it as listening (lib/listeners).
  {
    const tok = viewerToken.peek(req);
    if (tok && !peek && countsAsViewer(req)) {
      // Settings → Most phones listening at once (v0.33.291-beta.3+): when
      // it's full, a new phone waits its turn (it keeps asking and joins when
      // there's room) and nobody already listening is touched. `playing` is
      // false, so players that don't know listenersFull stay quiet too.
      if (cfg.max_listeners > 0 && cfg.viewer_control_mode !== 'OFF' && !require('../lib/listeners').hasRoom(tok, cfg.max_listeners)) {
        return res.json({ playing: false, listenersFull: true, playerDecoration: cfg.player_decoration || 'none', playerDecorationAnimated: cfg.player_decoration_animated !== 0, playerCustomColor: cfg.player_custom_color || '' });
      }
      require('../lib/listeners').touch(tok);
      const json = res.json.bind(res);
      res.json = (body) => {
        try {
          const blocked = !!(body && body.audioGateBlocked);
          require('../lib/listen-visits').touch(tok, req.get('user-agent'), { playing: !!(body && body.playing && body.hasAudio) && !blocked, blocked: blocked && cfg.viewer_control_mode !== 'OFF' });
        } catch (_) { /* never block the answer */ }
        return json(body);
      };
    }
  }

  // Audio distance gating — used for copyright compliance to prevent listeners
  // who aren't actually present at the show from streaming the audio.
  // Viewer page passes ?lat=&lng= when geolocation is available. If the gate
  // is enabled and we have a valid location for the viewer, check radius.
  // If the gate is enabled but the viewer hasn't shared location, block too —
  // we can't verify they're in range.
  let audioGateBlocked = false;
  let audioGateReason = '';
  if (cfg.viewer_control_mode === 'OFF') {
    audioGateBlocked = true;
    audioGateReason = 'Show is offline.';
  } else if (cfg.audio_gate_enabled === 1 && !require('../lib/admin-session').skipsLocationChecks(req, cfg)) {
    // (signed-in admins can skip the audio distance limit: admin_skip_location)
    if (!cfg.show_latitude || !cfg.show_longitude) {
      // Admin enabled gate but didn't set show coords — fail open (otherwise
      // they'd lock everyone out and not realize why).
    } else {
      const lat = parseFloat(req.query.lat);
      const lng = parseFloat(req.query.lng);
      if (!isFinite(lat) || !isFinite(lng)) {
        audioGateBlocked = true;
        audioGateReason = 'Audio playback requires location access. Please enable location sharing for this page and refresh.';
      } else {
        const dist = distanceMiles(cfg.show_latitude, cfg.show_longitude, lat, lng);
        if (dist > (cfg.audio_gate_radius_miles || 0.5)) {
          audioGateBlocked = true;
          audioGateReason = `Audio is only available to listeners present at the show.`;
        }
      }
    }
  }

  // Live announcement for players that poll (the phone apps); see
  // lib/live-announce.js phoneState(). Absent when there's none.
  let liveAnnounce;
  try { liveAnnounce = require('../lib/live-announce').phoneState() || undefined; } catch (_) {}
  // Visual settings that always apply regardless of playback state
  const visualConfig = {
    // Quicker and smaller music for phones, only while they're on.
    ...(cfg.audio_quick_start === 1 ? { quickStart: true } : {}),
    ...(cfg.audio_small === 1 ? { smallAudio: true } : {}),
    liveAnnounce,
    pageSnowEnabled: cfg.page_snow_enabled === 1 || cfg.page_effect === 'snow',
    pageEffect: cfg.page_effect || (cfg.page_snow_enabled === 1 ? 'snow' : 'none'),
    pageEffectColor: cfg.page_effect_color || '',
    pageEffectIntensity: cfg.page_effect_intensity || 'medium',
    playerDecoration: cfg.player_decoration || 'none',
    playerDecorationAnimated: cfg.player_decoration_animated !== 0,
    playerCustomColor: cfg.player_custom_color || '',
    audioGateBlocked,
    audioGateReason,
  };
  // v0.33.205: real-time override from FPP's own live messages (via the
  // position relay). The listener updates now_playing on a ~1s poll, so a
  // song change or Stop/Next used to reach viewers 1-3s late, clipping the
  // start of songs. While the live state is fresh (< 3s), trust it.
  // Read-only: this changes only what this endpoint answers.
  let liveOverride = null; // { seq, elapsedSec }
  let livePeek;            // for ?peek=1: the same reading the live connection sends
  try {
    const { getLiveFpp } = require('../lib/audio-position-relay');
    const live = getLiveFpp && getLiveFpp();
    if (live && Date.now() - live.receivedAt < 3000) {
      if (!live.playing) {
        return res.json({ playing: false, liveStopped: true, ...visualConfig });
      }
      if (peek && live.filename) livePeek = { playing: true, filename: live.filename, positionSec: live.positionSec, serverTimestamp: live.serverTs || live.receivedAt };
      if (live.filename) {
        const npSeq = np && np.sequence_name ? songNamed(np.sequence_name) : null;
        if (!npSeq || (npSeq.media_name || '').toLowerCase() !== live.filename.toLowerCase()) {
          const liveSeq = hot('media:' + live.filename, () => db.prepare(
            'SELECT * FROM sequences WHERE media_name = ? COLLATE NOCASE LIMIT 1'
          ).get(live.filename));
          if (liveSeq) {
            const ageSec = Math.max(0, (Date.now() - (live.serverTs || live.receivedAt)) / 1000);
            liveOverride = { seq: liveSeq, elapsedSec: live.positionSec + Math.min(ageSec, 3) };
          }
        }
      }
    }
  } catch (_) {
    // Relay unavailable — fall back to the listener-reported state.
  }

  if (!liveOverride && (!np || !np.sequence_name)) {
    return res.json({ playing: false, ...visualConfig });
  }
  const seq = liveOverride ? liveOverride.seq : songNamed(np.sequence_name);
  if (!seq || !seq.media_name) {
    // No audio for this sequence: still send its name, artist and cover so
    // the phone player shows the right song instead of the last one's art
    // (or a broken image) (v0.33.249+).
    // Also the next song with audio, so players can download it during this
    // sequence (a gap or lights-only sequence between songs). Without it the
    // next song was only fetched once it had started, and listeners missed
    // its first seconds.
    const silentName = liveOverride ? seq.name : np.sequence_name;
    let nextScheduled = null;
    let nextStreamUrl = null;
    let nextSong = null;
    try {
      const nextName = nextAfter(silentName);
      const nextSeq = nextName ? songNamed(nextName) : null;
      if (nextSeq && nextSeq.media_name && nextSeq.name !== silentName) {
        nextScheduled = nextSeq.name;
        nextStreamUrl = `/api/audio-stream/${encodeURIComponent(nextSeq.name)}${audioVersionParam(nextSeq.name)}`;
        nextSong = nextSongInfo(nextSeq);
      }
    } catch (_) {
      // Non-fatal — the player just loads the next song when it starts.
    }
    return res.json({
      playing: true, hasAudio: false,
      sequenceName: silentName,
      displayName: (seq && seq.display_name) || silentName,
      artist: (seq && seq.artist) || '',
      imageUrl: (seq && bustCoverUrl(seq.image_url)) || null,
      nextScheduled,
      nextStreamUrl,
      nextSong,
      nextStartsAtMs: nextScheduled ? getNextStartAt(nextScheduled) : null,
      ...visualConfig,
    });
  }

  // How long has this song been playing? Used to seek the listener forward.
  const startedAtMs = liveOverride
    ? Date.now() - liveOverride.elapsedSec * 1000
    : (np.started_at ? new Date(np.started_at.replace(' ', 'T') + 'Z').getTime() : null);
  const elapsedSec = startedAtMs ? Math.max(0, (Date.now() - startedAtMs) / 1000) : 0;
  const npSequenceName = liveOverride ? seq.name : np.sequence_name;
  const npStartedAt = liveOverride ? new Date(startedAtMs).toISOString().replace('T', ' ').slice(0, 19) : np.started_at;

  const versionParam = audioVersionParam(seq.name);

  // v0.33.226: the song after this one, so the player can download and
  // decode it mid-song instead of at the song change (the gap listeners
  // heard). Same URL shape as streamUrl — including ?v= — so it shares the
  // browser/Cloudflare cache entry and the player's buffer cache key. A
  // wrong guess (e.g. a vote leader that changes) only costs a download.
  let nextScheduled = null;
  let nextStreamUrl = null;
  let nextSong = null;
  try {
    const nextName = nextAfter(npSequenceName);
    const nextSeq = nextName ? songNamed(nextName) : null;
    if (nextSeq && nextSeq.media_name && nextSeq.name !== seq.name) {
      nextScheduled = nextSeq.name;
      nextStreamUrl = `/api/audio-stream/${encodeURIComponent(nextSeq.name)}${audioVersionParam(nextSeq.name)}`;
      nextSong = nextSongInfo(nextSeq);
    }
  } catch (_) {
    // Non-fatal — the player just loads the next song when it starts.
  }

  res.json({
    playing: true,
    hasAudio: true,
    sequenceName: npSequenceName,
    displayName: seq.display_name || npSequenceName,
    artist: seq.artist || '',
    imageUrl: bustCoverUrl(seq.image_url) || null,
    durationSec: seq.duration_seconds || null,
    elapsedSec: Math.round(elapsedSec * 10) / 10,
    startedAt: npStartedAt,
    // Timestamp-anchored sync — Web Audio API uses these for sample-precise scheduling
    trackStartedAtMs: startedAtMs,
    serverNowMs: Date.now(),
    // Live position from FPP's reported playback. If the plugin is
    // sending /api/plugin/position updates, this reflects FPP's actual
    // hardware audio output position within the last ~500ms. Viewers
    // use this as an authoritative anchor instead of extrapolating from
    // trackStartedAtMs (which has whatever offset was baked in at
    // track-change time, drifting from FPP's true position over the
    // course of a track). Null if no live position has been reported
    // since server startup or the reported sequence doesn't match.
    livePosition: (() => {
      try {
        const { getLivePosition } = require('./plugin');
        const lp = getLivePosition && getLivePosition();
        if (lp && lp.sequence === npSequenceName) {
          // sequence (beta.19): the web player only uses the live position
          // when it's labelled with the song it's playing; without it, it
          // fell back to started_at, which with an FPP plugin over the
          // internet was about half a second late.
          return {
            sequence: lp.sequence,
            position: lp.position,
            updatedAt: lp.updatedAt,
          };
        }
      } catch (e) {
        // If the require fails for any reason, just omit live position.
      }
      return null;
    })(),
    // Audio is served via the ShowPilot proxy, which fetches bytes from
    // FPP's built-in /api/file/Music/<name> endpoint. Same-origin path always
    // works; the public URL is for cellular/external listeners hitting through
    // the public domain.
    streamUrl: `/api/audio-stream/${encodeURIComponent(seq.name)}${versionParam}`,
    nextScheduled,
    nextStreamUrl,
    nextSong,
    // Server time when the next song starts, from FPP's playlist (plugin
    // v0.14.30+); null when unknown. Players start it on time with this.
    nextStartsAtMs: nextScheduled ? getNextStartAt(nextScheduled) : null,
    publicStreamUrl: cfg.public_base_url
      ? `${String(cfg.public_base_url).replace(/\/+$/, '')}/api/audio-stream/${encodeURIComponent(seq.name)}${versionParam}`
      : '',
    // Language variants available for this sequence. Empty array means only
    // the default track exists and the language picker should stay hidden.
    // When two or more entries exist (e.g. ['default','es']), rf-compat shows
    // a language toggle in the player bar so viewers can switch.
    languages: (() => {
      try {
        const audioCache = require('../lib/audio-cache');
        return hot('langs:' + seq.name, () => audioCache.getLanguagesForSequence(seq.name), 1000);
      } catch (_) { return []; }
    })(),
    // Relay URL — try this first for live sync. Falls back to streamUrl if relay
    // is not active (503 response). Relay is same-origin only (LAN/local listeners);
    // external listeners use publicStreamUrl which goes through the cache path.
    // Raw filename on FPP (e.g. "08 - Bloody Mary.mp3"). Used by the
    // client to match incoming fppSyncPoint events, which carry the
    // filename not the sequence name.
    mediaName: seq.media_name,
    relayUrl: `/api/audio-relay/${encodeURIComponent(seq.name)}`,
    relayActive: (() => {
      try {
        const a = require('../lib/audio-relay').getActiveSequence();
        // Also true if FPP host is configured — viewer will use fallback daemon proxy
        const cfg = getConfig();
        return !!(a && a.toLowerCase() === seq.name.toLowerCase()) ||
               !!(cfg.plugin_fpp_host && seq.media_name);
      } catch(_) { return false; }
    })(),
    // Per-show sync offset in milliseconds. Positive = play audio LATER
    // (compensates for audio arriving too early — the typical case after
    // the cache change, since cache delivery is faster than the previous
    // FPP-proxy path). Negative = play EARLIER. Set in admin Settings.
    audioSyncOffsetMs: cfg.audio_sync_offset_ms || 0,
    ...(livePeek ? { live: livePeek } : {}),
    // Visual settings (snow, decoration, custom color) — always present
    ...visualConfig,
  });
});

// Audio proxy — checks the local audio cache first (populated by the plugin
// during sync). Falls back to proxying from FPP if not cached. Supports
// HTTP Range requests so browsers can seek/resume.
// ============================================================
// GET /api/audio-relay/:sequence
// ============================================================
// Primary: shared relay — one daemon connection fanned to all viewers
// simultaneously. All viewers get the same bytes at the same moment = sync.
// Fallback: per-viewer daemon proxy if shared relay isn't active yet.
router.head('/audio-relay/:sequence', (req, res) => {
  const cfg = getConfig();
  if (cfg.audio_enabled === 0 || !cfg.plugin_fpp_host) return res.status(503).end();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).end();
});

router.get('/audio-relay/:sequence', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const cfg = getConfig();
  if (cfg.audio_enabled === 0) return res.status(404).send('Audio is disabled.');
  if (!cfg.plugin_fpp_host) return res.status(503).json({ error: 'no_fpp_host' });

  const reqName = String(req.params.sequence || '');
  let seq = getSequenceByName(reqName);
  if (!seq) seq = db.prepare(`SELECT * FROM sequences WHERE LOWER(name) = LOWER(?) LIMIT 1`).get(reqName);
  if (!seq || !seq.media_name) return res.status(404).send('Sequence not found');

  // Try shared relay first — all viewers get identical bytes = automatic sync
  const { addListener, getActiveSequence } = require('../lib/audio-relay');
  const activeSeq = getActiveSequence();
  if (activeSeq && activeSeq.toLowerCase() === seq.name.toLowerCase()) {
    const added = addListener(seq.name, res);
    if (added) return;
  }

  // Fallback: direct per-viewer daemon connection.
  // Less ideal for sync but better than silence.
  const http = require('http');
  const daemonReq = http.get({
    hostname: cfg.plugin_fpp_host,
    port: cfg.audio_daemon_port || 8090,
    path: `/audio/${encodeURIComponent(seq.media_name)}`,
  }, (daemonRes) => {
    if (daemonRes.statusCode !== 200) {
      if (!res.headersSent) res.status(daemonRes.statusCode).send('Daemon error');
      return;
    }
    res.setHeader('Content-Type', daemonRes.headers['content-type'] || 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Audio-Source', 'daemon-direct');
    res.status(200);
    daemonRes.pipe(res);
    res.on('close', () => daemonRes.destroy());
  });

  daemonReq.on('error', (err) => {
    console.error('[audio-relay] fallback daemon error:', err.message);
    if (!res.headersSent) res.status(503).json({ error: 'daemon_unreachable' });
  });

  daemonReq.setTimeout(5000, () => {
    daemonReq.destroy();
    if (!res.headersSent) res.status(503).json({ error: 'daemon_timeout' });
  });
});

router.get('/audio-stream/:sequence', async (req, res) => {
  if (visitorGuard.pageBlocked(req)) return res.status(403).end();
  // Master audio kill-switch — admin disabled audio entirely. Bail before
  // any cache lookup or FPP proxy work. 404 (not 403) so the browser
  // treats this the same as a missing file rather than a permission
  // problem; viewer-side launcher is already hidden at this point.
  const cfg = getConfig();
  if (cfg.audio_enabled === 0) {
    return res.status(404).send('Audio is disabled for this show.');
  }

  // Case-insensitive lookup in case viewer page or admin renamed the sequence
  // with different casing than what we have in DB.
  // Fixed pieces (?fix=1, quick start) are asked for as "<name>.sp.mp3",
  // ".sp.ogg" or ".sp.webm": a CDN in front of the show only keeps what looks
  // like a file.
  const reqName = String(req.params.sequence || '').replace(req.query.fix === '1' ? /\.sp\.(mp3|ogg|webm)$/ : /$^/, '');
  let seq = getSequenceByName(reqName);
  if (!seq) {
    seq = db.prepare(`SELECT * FROM sequences WHERE LOWER(name) = LOWER(?) LIMIT 1`).get(reqName);
  }
  if (!seq || !seq.media_name) {
    return res.status(404).send('Audio not available for this sequence');
  }

  // ============================================================
  // CACHE-FIRST PATH (v0.19.0+)
  // ============================================================
  // If the plugin has uploaded this audio file via the audio-cache
  // sync, serve it directly from local disk. This is the fast path:
  // no FPP round trip, no SD-card thrash, scales to many concurrent
  // viewers because OS page cache handles repeated reads natively.
  //
  // Express's res.sendFile() handles Range requests, content-type,
  // ETags, etc. for free. Falls through to the proxy path below
  // only if the cache lookup misses — preserves backward compat
  // with installs that haven't upgraded their plugin yet.
  try {
    const audioCache = require('../lib/audio-cache');
    // Accept ?lang=XX for multi-language audio variants. 'default' and
    // absent both resolve to the primary track. Unknown languages fall
    // back to the default track automatically inside getCachedFileForSequence.
    const requestedLang = req.query.lang ? String(req.query.lang).toLowerCase().slice(0, 10) : 'default';
    const cachedFile = audioCache.getCachedFileForSequence(seq.name, requestedLang);
    if (cachedFile) {
      // Aggressive caching for cellular listeners. Audio file bytes are
      // immutable — same hash, same content. Cloudflare or other edge
      // caches can serve this aggressively.
      // With the file's own ?v= in the address the answer never changes: a
      // phone that hears the song again doesn't download it again.
      const sameFile = String(req.query.v || '').length >= 8 && String(cachedFile.hash).startsWith(String(req.query.v));
      res.setHeader('Cache-Control', sameFile ? 'public, max-age=2592000, immutable' : 'public, max-age=3600, s-maxage=86400');
      // Set the correct MIME type from what the plugin uploaded. Critical
      // for non-MP3 audio (M4A from extracted video, OGG, FLAC, etc.) —
      // browsers can decode any of these via Web Audio API but ONLY if
      // the Content-Type matches the actual bytes. Without this, the
      // cache file is stored as <hash>.bin and Express's content-type
      // sniffing would label it application/octet-stream, which makes
      // the browser refuse to play it as audio.
      res.setHeader('Content-Type', cachedFile.mimeType);
      // Diagnostic header so admins can verify cache vs FPP-proxy paths
      // in browser dev tools without server log access. Visible under
      // the Network tab → click request → Response Headers.
      res.setHeader('X-Audio-Source', 'cache');
      // Tell the viewer which language is actually being served — useful
      // when a fallback to 'default' occurred (requested lang wasn't found).
      res.setHeader('X-Audio-Language', cachedFile.language || 'default');
      // v0.33.279: ?from=<sec> sends only the rest of the song from just
      // before that point (MP3 only), so a phone joining mid-song doesn't
      // download and decode the whole file first. X-Audio-Start-Sec says
      // exactly where the slice starts; the player puts it there. See
      // lib/mp3-tail.js. Anything else (other formats, from near 0) gets the
      // whole file, with X-Audio-Start-Sec: 0 when `from` was asked.
      // Smaller songs and quick start (lib/small-audio.js, test). A player
      // that can play Opus asks with ?fmt=opus and gets the smaller copy when
      // there is one, else the song as always. ?for=<sec> with ?from= asks for
      // one piece: X-Audio-End-Sec says where it ends (absent = the song's
      // end), X-Audio-Total-Sec how long the song is.
      // ?fmt=webm: the same copy in WebM, for older Safari.
      const webm = req.query.fmt === 'webm', wantsSmall = webm || req.query.fmt === 'opus';
      const small = wantsSmall ? require('../lib/small-audio').fileFor(cachedFile.hash) : null;
      // Without a copy (yet), the answer to this address will change.
      if (wantsSmall && !small) res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
      if (small || (req.query.from !== undefined && req.query.for !== undefined)) {
        const from = Math.max(0, Number(req.query.from) || 0), len = Math.max(0, Math.min(3600, Number(req.query.for) || 0));
        // ?fix=1: `for` counts from `from` itself, not from where the cut really
        // is (an MP3 piece starts up to 1.5 s earlier), so the pieces of a song
        // are the same for every phone and always reach into the next one.
        const fixed = req.query.fix === '1' && len > 0;
        const cutTo = (make) => { const p = make(len); return fixed && p && p.startSec < from && p.endSec !== null ? make(from + len - p.startSec) : p; };
        const say = (p) => {
          res.setHeader('Access-Control-Expose-Headers', 'X-Audio-Start-Sec, X-Audio-End-Sec, X-Audio-Total-Sec, X-Audio-Skip-Sec');
          res.setHeader('X-Audio-Start-Sec', String(p.startSec)); res.setHeader('X-Audio-Total-Sec', String(p.totalSec));
          if (p.endSec !== null) res.setHeader('X-Audio-End-Sec', String(p.endSec));
        };
        if (small) {
          const op = require('../lib/opus-pieces'), idx = op.getIndex(small);
          if (idx) {
            const p = cutTo((l) => op.piece(idx, from, l, webm));
            say(p); res.setHeader('Content-Type', webm ? 'audio/webm; codecs=opus' : 'audio/ogg; codecs=opus');
            res.setHeader('X-Audio-Skip-Sec', String(p.skipSec));
            return res.end(p.body);
          }
        } else if (/mpeg|mp3/i.test(String(cachedFile.mimeType || ''))) {
          const p = cutTo((l) => require('../lib/mp3-tail').planPiece(cachedFile.path, from, l));
          if (p) {
            const fh = await require('fs').promises.open(cachedFile.path, 'r');
            try {
              const h = p.headerEnd - p.headerStart, body = Buffer.alloc(h + p.sliceEnd - p.sliceStart);
              await fh.read(body, 0, h, p.headerStart); await fh.read(body, h, p.sliceEnd - p.sliceStart, p.sliceStart);
              say(p); return res.end(body);
            } finally { await fh.close(); }
          }
        }
      }
      if (req.query.from !== undefined) {
        res.setHeader('Access-Control-Expose-Headers', 'X-Audio-Start-Sec');
        const from = Number(req.query.from);
        const plan = Number.isFinite(from) && /mpeg|mp3/i.test(String(cachedFile.mimeType || ''))
          ? require('../lib/mp3-tail').planTail(cachedFile.path, from)
          : null;
        if (!plan) {
          res.setHeader('X-Audio-Start-Sec', '0');
        } else {
          res.setHeader('X-Audio-Start-Sec', String(plan.startSec));
          res.setHeader('Content-Length', String(plan.headerEnd + (plan.size - plan.sliceStart)));
          const fsMod = require('fs');
          const send = (start, end, next) => {
            if (end !== undefined && end < start) return next();
            const rs = fsMod.createReadStream(cachedFile.path, end === undefined ? { start } : { start, end });
            rs.on('error', (err) => {
              console.error('[audio-stream] tail read failed:', err.message);
              res.destroy(err);
            });
            rs.on('end', next);
            rs.pipe(res, { end: false });
          };
          return send(0, plan.headerEnd - 1, () => send(plan.sliceStart, undefined, () => res.end()));
        }
      }
      // sendFile handles Range/304/Accept-Ranges automatically. Browser
      // gets sample-precise seeking exactly as it would from FPP.
      return res.sendFile(cachedFile.path, (err) => {
        if (err && !res.headersSent) {
          // Local file disappeared between lookup and send — extremely
          // rare race condition. Return 502 rather than retry; viewer's
          // audio scheduler will retry on the next sync cycle.
          console.error('[audio-stream] cache file send failed:', err.message);
          res.setHeader('Cache-Control', 'no-store');
          res.status(502).send('Cached audio file unavailable');
        }
      });
    }
  } catch (e) {
    // Cache subsystem error — fall through to FPP proxy. This is the
    // backstop that keeps audio working even if the cache breaks.
    if (!res.headersSent) res.removeHeader('Cache-Control');
    console.warn('[audio-stream] cache lookup failed, falling back to FPP proxy:', e.message);
  }

  // ============================================================
  // FPP PROXY FALLBACK
  // ============================================================
  // No cache hit. Hit FPP directly. This is what every audio request
  // did before v0.19.0; it stays as the fallback for fresh installs
  // before the plugin has uploaded files, plugin downgrades, or any
  // case where cache is empty.
  //
  // Log cache miss so admins can spot unexpected fallbacks (e.g. the
  // plugin failed to upload some sequences, or a sequence got renamed
  // since the last sync). Once steady-state, this should rarely fire.
  console.warn(
    '[audio-stream] cache miss for "' + seq.media_name + '" — falling back to FPP proxy'
  );
  // Diagnostic header for the same reason as the cache-hit one above —
  // browser dev tools can show cache vs proxy at a glance.
  res.setHeader('X-Audio-Source', 'fpp');

  // Need FPP host from plugin status
  const fppHost = cfg.plugin_fpp_host;
  if (!fppHost) {
    return res.status(503).send('Audio streaming unavailable — plugin has not connected yet');
  }

  // Defense-in-depth SSRF check: even though plugin/heartbeat validates the
  // fppHost on capture, we re-check here to refuse forwarding to anything
  // that isn't a private LAN address. This handles two edge cases:
  // (1) Old DB rows from before the heartbeat validator was added.
  // (2) An attacker who somehow wrote a public IP into the config row
  //     bypassing the plugin route. The proxy itself must not be a
  //     trusting endpoint.
  if (!/^(10\.|192\.168\.|169\.254\.)/.test(fppHost) &&
      !/^172\.(1[6-9]|2\d|3[01])\./.test(fppHost)) {
    console.warn(`[audio-stream] refusing non-private fppHost: ${fppHost}`);
    return res.status(503).send('Audio streaming unavailable — invalid upstream configuration');
  }
  // Block cloud metadata endpoint specifically
  if (fppHost === '169.254.169.254') {
    return res.status(503).send('Audio streaming unavailable — invalid upstream configuration');
  }

  // Validate the media filename — refuse anything containing path traversal
  // characters before constructing the upstream URL. encodeURIComponent
  // doesn't actually defend here because FPP would decode the percent-
  // encoded `..` back to `..` on its end.
  if (/[\\/]/.test(seq.media_name) || seq.media_name.includes('..')) {
    return res.status(400).send('Invalid media filename');
  }

  // Build upstream URL. FPP serves audio file BYTES at /api/file/Music/<file>.
  // (/api/media/<file>/meta is the tag-reading endpoint — not the bytes.)
  // Settings → FPP plugin, "only the audio port" (beta.18): the plugin's audio
  // service has the same files, with ranges.
  const upstreamUrl = cfg.fpp_web_off === 1
    ? `http://${fppHost}:${cfg.audio_daemon_port || 8090}/audio/${encodeURIComponent(seq.media_name)}`
    : `http://${fppHost}/api/file/Music/${encodeURIComponent(seq.media_name)}`;

  try {
    // Forward Range header so the browser can seek
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;

    const upstream = await fetch(upstreamUrl, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).send('Show player returned ' + upstream.status);
    }

    // Mirror the relevant headers from FPP (excluding cache-control — we set our own)
    res.status(upstream.status);
    ['content-length', 'content-range', 'accept-ranges'].forEach(h => {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    });
    // FPP returns `application/binary` for music files which makes some browsers
    // treat the response as opaque and disables seeking. Force audio/mpeg.
    const upstreamCt = (upstream.headers.get('content-type') || '').toLowerCase();
    if (upstreamCt.startsWith('audio/')) {
      res.setHeader('Content-Type', upstreamCt);
    } else {
      res.setHeader('Content-Type', 'audio/mpeg');
    }
    // Always advertise Accept-Ranges so browsers know they can seek
    if (!upstream.headers.get('accept-ranges')) res.setHeader('Accept-Ranges', 'bytes');
    // Aggressive caching so Cloudflare can edge-serve subsequent requests for
    // external listeners. Audio files don't change after they're recorded.
    // 1 hour at edge + revalidation buys huge bandwidth + latency wins for
    // cellular listeners while keeping a path to invalidate if needed.
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');

    // Stream the body through — Node 18+ supports response.body as ReadableStream
    if (upstream.body) {
      const reader = upstream.body.getReader();
      res.on('close', () => reader.cancel().catch(() => {}));
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(Buffer.from(value))) {
          await new Promise(resolve => res.once('drain', resolve));
        }
      }
      res.end();
    } else {
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.end(buf);
    }
  } catch (err) {
    console.error('[audio-stream] proxy error:', err.message);
    if (!res.headersSent) res.status(502).send('Could not reach the show player: ' + err.message);
  }
});

module.exports = router;
// Attach race helpers directly on the router object so admin.js can
// destructure them via require('./viewer'). Module caching means this
// is safe — the same object is returned every time.
router.startRace = startRace;
router.clearRaceTimer = clearRaceTimer;

// What happens when the viewer mode changes (v0.33.231+, moved here from the
// admin route so the scheduler can do exactly the same): tell open pages,
// start a race when switching to Race mode (with timer-based resolution),
// and clear any race when switching away.
function applyModeEffects(io, mode, opts = {}) {
  if (io && opts.announce !== false) io.emit('viewerModeChanged', { mode });
  if (mode === 'RACE') {
    const endsAt = startRace(getConfig());
    if (io) io.emit('raceStarted', { endsAt });
    if (endsAt) {
      const ms = new Date(endsAt).getTime() - Date.now();
      if (ms > 0) {
        _raceTimerHandle = setTimeout(() => {
          _raceTimerHandle = null;
          const latestCfg = getConfig();
          if (latestCfg.race_active && !latestCfg.race_winner) {
            const leader = getRaceLeader();
            if (leader) {
              const seq = db.prepare(`SELECT display_name, artist FROM sequences WHERE name = ? LIMIT 1`).get(leader.sequence_name);
              resolveRace(io, leader.sequence_name, seq?.display_name || leader.sequence_name, seq?.artist || '', leader.count);
            } else {
              db.prepare(`UPDATE config SET race_active = 0 WHERE id = 1`).run();
              if (io) io.emit('raceEnded', { noWinner: true });
            }
          }
        }, Math.max(ms, 0));
      }
    }
  } else {
    clearRaceTimer();
    db.prepare(`UPDATE config SET race_active = 0, race_winner = NULL, race_started_at = NULL, race_ends_at = NULL WHERE id = 1`).run();
  }
}
// Set the viewer mode the same way the admin does (remembering the last
// active mode for "Turn On"), then apply its effects.
function setViewerMode(io, mode, opts = {}) {
  const cfg = getConfig();
  const updates = { viewer_control_mode: mode };
  const { RESTORABLE_MODES } = require('../lib/db');
  if (RESTORABLE_MODES.includes(mode)) updates.last_active_mode = mode;
  else if (RESTORABLE_MODES.includes(cfg.viewer_control_mode)) updates.last_active_mode = cfg.viewer_control_mode;
  updateConfig(updates);
  applyModeEffects(io, mode, opts);
}
router.applyModeEffects = applyModeEffects;
router.setViewerMode = setViewerMode;
router.resolveRace = resolveRace;
// Expose timer handle so admin.js can store setTimeout handles here
// and clearRaceTimer() can cancel them correctly via the shared variable.
Object.defineProperty(router, '_raceTimerHandle', {
  get: () => _raceTimerHandle,
  set: (v) => { _raceTimerHandle = v; },
  configurable: true,
});
