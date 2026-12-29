// ============================================================
// ShowPilot — Plugin API
// Endpoints that the ShowPilot FPP plugin calls.
// Auth: Authorization: Bearer <showToken>
//
// Endpoints:
//   GET  /api/plugin/state            — one call, returns everything FPP needs to act
//   POST /api/plugin/playing          — FPP reports what's playing now (track-change edge)
//   POST /api/plugin/position         — FPP reports live playback position (every ~500ms)
//   POST /api/plugin/next             — FPP reports what's scheduled next
//   POST /api/plugin/heartbeat        — keepalive + plugin version sync
//   POST /api/plugin/sync-sequences   — plugin pushes the full sequence list
//   GET  /api/plugin/health           — plugin status visibility
// ============================================================

const express = require('express');
const router = express.Router();
const config = require('../lib/config-loader');
const {
  getConfig,
  updateConfig,
  setNowPlaying,
  setNextScheduled,
  setBaselineNext,
  getHighestVotedSequence,
  detectVoteTie,
  getTiebreakLeader,
  clearVotesForRound,
  clearTiebreakState,
  popNextQueuedRequest,
  advanceVotingRound,
  db,
} = require('../lib/db');

// Live playback position from FPP. Updated by POST /api/plugin/position
// roughly twice per second. In-memory only — no need to persist; if the
// server restarts, the next plugin tick refreshes it.
//
// Shape: { sequence: 'Ghostbusters', position: 14.27, updatedAt: 1234567890123 }
// updatedAt is server-side Date.now() at receipt — used by viewers to
// extrapolate "where IS the track now" by adding (now - updatedAt) to
// position. Network latency between plugin and server gets baked into
// updatedAt; this is fine because both ends of the calculation use
// server-side timestamps so they cancel.
let livePosition = null;

// Exported so other modules (routes/viewer.js) can read latest position.
function getLivePosition() {
  return livePosition;
}

// Seconds left in the playing song, or null if unknown. Uses the live
// position the plugin reports (~2x/sec) when it's fresh and for the same
// song, else the song's start time; both need the synced song length.
const RACE_SONG_END_WINDOW_S = 5;
function secondsLeftInSong() {
  try {
    const np = db.prepare(`SELECT sequence_name, started_at FROM now_playing WHERE id = 1`).get();
    if (!np || !np.sequence_name) return null;
    const seq = db.prepare(`SELECT duration_seconds FROM sequences WHERE name = ? COLLATE NOCASE`).get(np.sequence_name);
    if (!seq || !(seq.duration_seconds > 0)) return null;
    const now = Date.now();
    const lp = livePosition;
    if (lp && lp.sequence.toLowerCase() === np.sequence_name.toLowerCase() && now - lp.updatedAt < 10000) {
      return seq.duration_seconds - (lp.position + (now - lp.updatedAt) / 1000);
    }
    if (np.started_at) {
      const startedMs = new Date(np.started_at + 'Z').getTime();
      if (isFinite(startedMs)) return seq.duration_seconds - (now - startedMs) / 1000;
    }
  } catch (e) {
    console.warn('[race] could not work out time left in the song:', e.message);
  }
  return null;
}

// Constant-time compare so the bearer check can't be probed byte-by-byte with
// response timing (v0.33.291+). Same pattern as lib/plugin-link.js.
const crypto = require('crypto');
function tokensMatch(given, want) {
  // Hash both sides first so the compare is constant-time even across
  // different lengths (a raw length check would leak the token's length via
  // timing). The digests are always 32 bytes.
  if (!want) return false;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(String(want)).digest();
  return crypto.timingSafeEqual(a, b);
}

// Bearer token auth
function requireBearerToken(req, res, next) {
  const auth = req.header('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : null;

  if (!token || !tokensMatch(token, config.showToken)) {
    return res.status(401).json({ error: 'Invalid or missing bearer token' });
  }
  next();
}

router.use(requireBearerToken);

// ============================================================
// Private IP validation for fppHost
// ============================================================
// We capture FPP's source IP from the heartbeat and use it as the upstream
// for our audio proxy. To prevent that proxy from being weaponized into an
// SSRF (e.g. if someone compromises the showToken AND can spoof X-
// Forwarded-For), we validate the source IP looks like a private LAN
// address. Public IPs are rejected outright — there is no legitimate
// scenario where FPP and ShowPilot are running on different sides of the
// public internet.
//
// We accept:
//   - RFC1918 ranges: 10.x, 172.16-31.x, 192.168.x
//   - Link-local: 169.254.x (rare but legitimate auto-config)
//   - Loopback: handled separately as null (means same-host install)
//
// We REJECT:
//   - Public IPv4 ranges
//   - 169.254.169.254 specifically (cloud metadata service — common SSRF target)
//   - IPv6 except loopback (no LAN IPv6 use case for FPP today)
const { isPrivateLanIp, addressFor } = require('../lib/player-address');

// ---- PSA counter handling (patched) ----
// The PSA counter is zeroed when a PSA actually STARTS playing (see /playing),
// not when /state hands it to the plugin. If the plugin never plays it, we
// give up after PSA_GIVE_UP_MS so a stuck PSA can't block voting forever.
const PSA_GIVE_UP_MS = 5 * 60 * 1000;
let psaHandout = null; // { name, since } — PSA given to the plugin, not yet confirmed playing

function resetPsaCounter(mode) {
  const col = mode === 'sequences' ? 'sequences_since_last_psa' : 'interactions_since_last_psa';
  db.prepare(`UPDATE config SET ${col} = 0 WHERE id = 1`).run();
}

// Track plugin heartbeats and sync — hydrated from config on startup,
// re-saved to config whenever values change so restarts don't lose state.
const pluginStatus = (() => {
  const cfg = getConfig();
  return {
    lastSeen: cfg.plugin_last_seen_at || null,
    version: cfg.plugin_version || null,
    lastSyncAt: cfg.plugin_last_sync_at || null,
    lastSyncPlaylist: cfg.plugin_last_sync_playlist || null,
    lastSyncCount: cfg.plugin_last_sync_count || 0,
    lastSyncDuplicates: (() => { try { return JSON.parse(cfg.plugin_last_sync_duplicates || '[]'); } catch (e) { return []; } })(),
    fppHost: cfg.plugin_fpp_host || null,
  };
})();

// Playlist patches, added to every full /state answer (see below).
function addPlaylistPatches(response, cfg) {
  // Playlist patches (v0.33.152+): when cooldown_suppress_fpp_playlist is
  // enabled, sequences in cooldown are disabled in FPP's playlist JSON so
  // FPP skips them in normal rotation. Off by default -- opt-in only, since
  // not all operators want ShowPilot reaching into their FPP playlist.
  // Requires plugin v0.13.40+.
  if (cfg.cooldown_suppress_fpp_playlist === 1) {
    // v0.33.258: tiered cooldowns in songs or minutes (lib/cooldown.js).
    // A songs-based cooldown has no end time, so reenableAt is a generous
    // estimate (10 minutes per song still to play); the patch is resent on
    // every poll and turns into enabled:true as soon as the cooldown ends.
    const cdLib = require('../lib/cooldown');
    const cooldownCandidates = db.prepare(`
      SELECT name, category, last_played_at, plays_since_hidden, cooldown_minutes, cooldown, cooldown_cleared_at
      FROM sequences
      WHERE last_played_at IS NOT NULL
    `).all();
    const catMap = cdLib.categoryMap(cfg);
    const now = Date.now();
    const patches = [];
    for (const s of cooldownCandidates) {
      if (!(cdLib.effective(s, cfg, catMap) > 0)) continue;
      const st = cdLib.status(s, cfg, catMap, now);
      patches.push({
        sequenceName: s.name,
        enabled: !st,
        reenableAt: st ? (st.until || new Date(now + st.left * 10 * 60_000).toISOString()) : null,
      });
    }
    if (patches.length > 0) response.playlistPatches = patches;
  }
}

// ============================================================
// GET /api/plugin/state
// ============================================================
router.get('/state', (req, res) => {
  const cfg = getConfig();

  // ?peek=1 (v0.33.249+): just the mode, nothing handed out. For a show
  // player that only wants to know the mode (the FPP plugin checks it once a
  // minute); answering those calls with a request used to hand that request
  // out to a caller that never queued it (GitHub #37).
  if (req.query.peek === '1' || req.query.peek === 'true') {
    return res.json({
      mode: cfg.viewer_control_mode === 'LISTEN' ? 'JUKEBOX' : cfg.viewer_control_mode,
      ...(cfg.viewer_control_mode === 'LISTEN' ? { viewerMode: 'LISTEN' } : {}),
      interruptSchedule: cfg.interrupt_schedule === 1,
      managedPsa: cfg.managed_psa_enabled === 1,
      winningVote: null, nextRequest: null, psa: null, peek: true,
    });
  }

  const response = {
    mode: cfg.viewer_control_mode,
    interruptSchedule: cfg.interrupt_schedule === 1,
    managedPsa: cfg.managed_psa_enabled === 1,
    winningVote: null,
    nextRequest: null,
    psa: null,
  };

  // A PSA sent from the PSAs page or the Cockpit is on its way (see
  // lib/psa-now.js): hand out nothing until it starts, so a vote winner or
  // request can't take FPP's single "after the current song" slot from it.
  // Votes and requests wait and play after the PSA.
  if (require('../lib/psa-now').holdsHandouts()) {
    response.psaPending = true;
    addPlaylistPatches(response, cfg);
    return res.json(response);
  }

  // PSA check — if enabled and threshold met, play a PSA instead.
  // Two counting modes (psa_trigger_mode):
  //   'interactions' — count viewer interactions (votes / jukebox requests).
  //                    Counter is interactions_since_last_psa, incremented
  //                    in /vote and /jukebox/add. Only meaningful when
  //                    viewers are actually engaging.
  //   'sequences' —    count FPP sequence transitions (excluding PSAs
  //                    themselves). Counter is sequences_since_last_psa,
  //                    incremented in /playing below. Fires regardless of
  //                    viewer activity — best for schedule-driven shows.
  //
  // OFF-mode rule (v0.30.1+): when viewer_control_mode is OFF, ShowPilot
  // is hands-off — it observes FPP via /playing for the now-playing
  // display but never directs FPP. PSAs are a form of direction (we tell
  // the plugin to play a specific sequence), so they don't fire in OFF
  // mode regardless of trigger mode or threshold. The counters keep
  // incrementing in the background so when viewer mode is re-enabled,
  // PSAs can fire normally without a hard reset.
  // Listen Only (LISTEN) is hands-off for PSAs too: nobody can vote or
  // request, so there is nothing to prompt.
  if (cfg.viewer_control_mode !== 'OFF' && cfg.viewer_control_mode !== 'LISTEN' && cfg.play_psa_enabled && cfg.psa_frequency > 0) {
    const mode = cfg.psa_trigger_mode === 'sequences' ? 'sequences' : 'interactions';
    const counter = mode === 'sequences'
      ? (cfg.sequences_since_last_psa || 0)
      : (cfg.interactions_since_last_psa || 0);

    if (counter >= cfg.psa_frequency) {
      const psa = db.prepare(`
        SELECT name, sort_order FROM sequences
        WHERE is_psa = 1 AND visible = 1 AND active = 1
        ORDER BY COALESCE(last_played_at, '1970-01-01') ASC
        LIMIT 1
      `).get();

      const psaStuck = !!(psa && psaHandout && psaHandout.name === psa.name &&
        (Date.now() - psaHandout.since) > PSA_GIVE_UP_MS);
      if (psaStuck) {
        console.log(`[psa] "${psa.name}" was handed to the plugin ${Math.round((Date.now() - psaHandout.since) / 1000)}s ago but never started; resetting counter and carrying on`);
        resetPsaCounter(mode);
        psaHandout = null;
      } else if (psa) {
        const psaEntry = { sequence: psa.name, playlistIndex: psa.sort_order };
        response.psa = psaEntry;
        // The counter is NOT reset here any more. It is reset in /playing
        // when the PSA really starts, so a PSA the plugin drops or delays
        // doesn't silently lose its place. The plugin already ignores
        // repeats while the PSA is in its pending queue.
        if (!psaHandout || psaHandout.name !== psa.name) {
          psaHandout = { name: psa.name, since: Date.now() };
        }

        // Deliver PSA via the mode-appropriate slot so plugin acts on it
        if (cfg.viewer_control_mode === 'VOTING') response.winningVote = psaEntry;
        else if (cfg.viewer_control_mode === 'JUKEBOX') response.nextRequest = psaEntry;

        // Remember we handed this out as a viewer-driven play (PSA still counts as one)
        rememberHandoff(psa.name, 'psa');

        return res.json(response);
      }
    }
  }

  if (cfg.viewer_control_mode === 'VOTING') {
    // ---- Tiebreak resolution (v0.24.0+) ----
    //
    // Three tiebreak code paths possible here:
    //   (1) Tiebreak ALREADY active and resolves now (clear leader emerged
    //       from tiebreak votes) → return that as the winner.
    //   (2) Tiebreak ALREADY active and timer expired → dump all votes for
    //       the round, clear tiebreak state, return no winner. FPP plays
    //       its scheduled next song.
    //   (3) No tiebreak active and we'd normally pick a winner, but votes
    //       are tied at the top → start tiebreak, return no winner this
    //       poll, and emit a socket event so viewers can show the
    //       tiebreak banner + cast tiebreak votes.
    // If tiebreak feature is disabled (cfg.tiebreak_enabled === 0), we
    // skip all this and use the original first-vote-wins behavior.
    const tiebreakEnabled = cfg.tiebreak_enabled === 1;
    let returnedWinner = false;

    if (tiebreakEnabled && cfg.tiebreak_active === 1 && cfg.tiebreak_deadline_at) {
      const candidates = (cfg.tiebreak_candidates || '')
        .split(',').map(s => s.trim()).filter(Boolean);
      // Use the stored deadline (set when tiebreak started, capped at
      // min(timer-expiry, current-song-end)) rather than re-computing
      // from started_at + duration. This ensures the deadline shown to
      // viewers and the deadline we enforce are the same value, even
      // across server restarts or clock weirdness.
      const deadlineMs = new Date(cfg.tiebreak_deadline_at + 'Z').getTime();
      const nowMs = Date.now();

      if (nowMs >= deadlineMs) {
        // Timer expired. Dump everything.
        clearVotesForRound(cfg.current_voting_round);
        clearTiebreakState();
        // Advance the round — votes are gone, we're moving on. Next
        // round starts fresh.
        require('../lib/db').advanceVotingRound();
        const io = req.app.get('io');
        if (io) {
          io.emit('voteReset');
          io.emit('tiebreakFailed', {
            candidates,
            reason: 'deadline reached without clear winner',
          });
        }
        // Fall through — no winner. Plugin handles this by letting FPP
        // play its scheduled next song.
      } else {
        // Tiebreak still active. Check for resolution.
        const leader = getTiebreakLeader(cfg.current_voting_round, candidates);
        if (leader) {
          response.winningVote = {
            sequence: leader.sequence_name,
            playlistIndex: leader.sort_order,
            votes: leader.vote_count,
          };
          rememberHandoff(leader.sequence_name, 'vote');
          // Resolution will be finalized in /playing when this winner
          // starts playing. Don't clear state yet — viewer banner still
          // shows tiebreak in progress until song actually changes.
          // (Same model as normal voting: round advances on song change.)
          returnedWinner = true;
        }
        // else: still tied within candidates, no winner this poll
      }
    } else if (tiebreakEnabled) {
      // Path 3: no tiebreak active. Check if we'd normally pick a winner
      // but there's a tie at the top.
      const tied = detectVoteTie(cfg.current_voting_round);
      if (tied) {
        // Compute the tiebreak deadline. The configured timer is the
        // worst-case max, but the tie window can never extend PAST the
        // current song's end — otherwise the banner stays up into the
        // next song's playback, which is wrong (next song was either
        // a tiebreak winner or a schedule fill, either way the round
        // moves on at song change).
        //
        // We need: the wall-clock moment the current song will end.
        //   currentSongEndMs = trackStartedAtMs + duration_seconds * 1000
        // If we don't know the duration (plugin hasn't synced sequences,
        // or the sequence row is missing), fall back to the configured
        // timer alone — better to over-extend than to expire instantly.
        const nowMs = Date.now();
        const durationCapMs = (cfg.tiebreak_duration_sec || 60) * 1000;
        const timerDeadlineMs = nowMs + durationCapMs;

        let songEndMs = null;
        try {
          const np = db.prepare(`SELECT sequence_name, started_at FROM now_playing WHERE id = 1`).get();
          if (np && np.sequence_name && np.started_at) {
            const seq = db.prepare(
              `SELECT duration_seconds FROM sequences WHERE name = ? COLLATE NOCASE`
            ).get(np.sequence_name);
            if (seq && seq.duration_seconds && seq.duration_seconds > 0) {
              // started_at is stored as UTC text in SQLite — append 'Z'
              // so JS treats it as UTC, not local.
              const startedMs = new Date(np.started_at + 'Z').getTime();
              if (isFinite(startedMs)) {
                songEndMs = startedMs + (seq.duration_seconds * 1000);
              }
            }
          }
        } catch (e) {
          console.warn('[tiebreak] could not compute song end:', e.message);
        }

        // Take the EARLIER of the two caps. If we have no song end,
        // use the timer alone.
        const deadlineMs = (songEndMs && songEndMs > nowMs)
          ? Math.min(timerDeadlineMs, songEndMs)
          : timerDeadlineMs;
        const deadlineIso = new Date(deadlineMs).toISOString().slice(0, 19).replace('T', ' ');
        const startedAtIso = new Date(nowMs).toISOString().slice(0, 19).replace('T', ' ');

        db.prepare(`
          UPDATE config
          SET tiebreak_active = 1,
              tiebreak_started_at = ?,
              tiebreak_deadline_at = ?,
              tiebreak_candidates = ?
          WHERE id = 1
        `).run(startedAtIso, deadlineIso, tied.join(','));

        const io = req.app.get('io');
        if (io) {
          // Look up display info for each candidate so viewers can render
          // a rich tiebreak banner with names + images.
          const placeholders = tied.map(() => '?').join(',');
          const rows = db.prepare(`
            SELECT name, display_name, artist, image_url
            FROM sequences
            WHERE name IN (${placeholders}) COLLATE NOCASE
          `).all(...tied);
          const candidateInfo = rows.map(r => ({
            sequenceName: r.name,
            displayName: r.display_name || r.name,
            artist: r.artist || '',
            imageUrl: r.image_url || '',
          }));
          // Send absolute deadline (server wall-clock ms) instead of a
          // relative duration. Viewers compute remaining = deadline - now,
          // which is correct regardless of when they receive the event
          // and accounts for any clock skew using the same burst-sync
          // offset they already have.
          io.emit('tiebreakStarted', {
            candidates: candidateInfo,
            deadlineAtMs: deadlineMs,
            startedAtMs: nowMs,
          });
        }
        // No winner returned this poll. Plugin lets FPP play schedule.
      } else {
        // No tie. Fall back to normal winner selection.
        const top = getHighestVotedSequence();
        if (top) {
          response.winningVote = {
            sequence: top.sequence_name,
            playlistIndex: top.sort_order,
            votes: top.vote_count,
          };
          rememberHandoff(top.sequence_name, 'vote');
          returnedWinner = true;
        }
      }
    } else {
      // Tiebreak feature disabled → original behavior (first-vote-wins).
      const top = getHighestVotedSequence();
      if (top) {
        response.winningVote = {
          sequence: top.sequence_name,
          playlistIndex: top.sort_order,
          votes: top.vote_count,
        };
        rememberHandoff(top.sequence_name, 'vote');
        returnedWinner = true;
      }
    }
    // Round advances when the new song starts playing — handled in /playing.
  } else if (cfg.viewer_control_mode === 'JUKEBOX' || cfg.viewer_control_mode === 'LISTEN') {
    // Listen Only (v0.33.249+): no new requests come in, but the ones already
    // queued still play, so nobody loses a song they asked for. The plugin
    // only acts on nextRequest in JUKEBOX mode, so report that while a
    // queued request is being handed over.
    if (cfg.viewer_control_mode === 'LISTEN') response.viewerMode = 'LISTEN';
    // Every request already handed over is still waiting in the show
    // player's own queue, so keep them all fresh. Before, only the oldest
    // was refreshed: with three or more songs handed over, the later ones
    // passed the 5-minute stale cleanup while still waiting their turn and
    // vanished from the queue lists (GitHub #37). If the show player stops
    // asking, they still expire after 5 minutes.
    db.prepare(`UPDATE jukebox_queue SET handed_off_at = CURRENT_TIMESTAMP
                WHERE played = 0 AND handed_off_at IS NOT NULL`).run();
    // One request in flight at a time (v0.33.249+, GitHub #37): while a
    // handed-over request hasn't started, every ask gets that same request
    // again (the plugin ignores repeats), and the next one is handed out only
    // once it plays. Before, each ask handed out the next request, so a call
    // that didn't queue the answer (the plugin's once-a-minute mode check)
    // silently used up a request: it was marked handed over, the plugin never
    // had it, and FPP skipped it.
    const inFlight = db.prepare(`
      SELECT q.sequence_name, q.requested_at, s.sort_order
      FROM jukebox_queue q
      LEFT JOIN sequences s ON s.name = q.sequence_name COLLATE NOCASE
      WHERE q.played = 0 AND q.handed_off_at IS NOT NULL
      ORDER BY q.handoff_order ASC, q.requested_at ASC, q.id ASC LIMIT 1
    `).get();
    const next = inFlight ? null : popNextQueuedRequest();
    if (inFlight) {
      rememberHandoff(inFlight.sequence_name, 'request');
      if (response.viewerMode === 'LISTEN') response.mode = 'JUKEBOX';
      response.nextRequest = {
        sequence: inFlight.sequence_name,
        playlistIndex: inFlight.sort_order,
        queuedAt: inFlight.requested_at,
      };
    } else if (next) {
      response.nextRequest = {
        sequence: next.sequence_name,
        playlistIndex: next.sort_order,
        queuedAt: next.requested_at,
      };
      rememberHandoff(next.sequence_name, 'request');
      console.log(`[queue] handed "${next.sequence_name}" to the show player (requested ${next.requested_at} UTC${next.skip_count ? ', again after it was passed over' : ''})`);
      if (response.viewerMode === 'LISTEN') response.mode = 'JUKEBOX';
      const io = req.app.get('io');
      if (io) io.emit('queueUpdated');
    }
  } else if (cfg.viewer_control_mode === 'RACE') {
    // Race mode: plugin v0.13.58+ handles RACE natively via the raceWinner
    // field. Returns the winner with an interrupt flag when decided; plugin
    // follows FPP schedule while race is running (no raceWinner field).
    //
    // A race that ends with the song ("End race when the current song ends",
    // or a race timer of 0) has no timer to pick a winner. Before
    // v0.33.278-master.10 nothing picked one: the next song change just
    // cleared the taps, so the leader never played. Now, in the song's last
    // few seconds, the leader wins here (same as the timer would), and plays
    // right after the current song — never cutting it off.
    let rc = cfg;
    const raceEndsWithSong = !!cfg.race_end_on_sequence_end || !(cfg.race_duration_seconds > 0);
    if (raceEndsWithSong && cfg.race_active && !cfg.race_winner) {
      const left = secondsLeftInSong();
      if (left !== null && left <= RACE_SONG_END_WINDOW_S) {
        const { getRaceLeader } = require('../lib/db');
        const leader = getRaceLeader();
        if (leader) {
          const seqRow = db.prepare(`SELECT display_name, artist FROM sequences WHERE name = ? LIMIT 1`).get(leader.sequence_name);
          require('./viewer').resolveRace(req.app.get('io'), leader.sequence_name, seqRow?.display_name || leader.sequence_name, seqRow?.artist || '', leader.count);
          console.log(`[race] song ending — "${leader.sequence_name}" wins with ${leader.count} tap${leader.count === 1 ? '' : 's'}`);
          rc = getConfig();
        }
      }
    }
    if (rc.race_winner && !rc.race_active) {
      const winSeq = db.prepare(`SELECT sort_order FROM sequences WHERE name = ? LIMIT 1`).get(rc.race_winner);
      response.raceWinner = {
        sequence:     rc.race_winner,
        playlistIndex: winSeq ? winSeq.sort_order : 0,
        // A race that ends with the song plays its winner next, never mid-song.
        interrupt:    !raceEndsWithSong && cfg.race_interrupt_winner === 1,
      };
      rememberHandoff(rc.race_winner, 'vote');
    }
  }

  // Snapshot the main-playlist "next" at handoff time so the viewer shows the
  // correct return point while the interrupting song plays. Only save on the
  // first handoff — if a second vote/request wins before the main playlist
  // resumes, the original baseline is still where FPP will return to.
  if (response.winningVote || response.nextRequest || response.raceWinner) {
    const npState = db.prepare('SELECT next_sequence_name, baseline_next_sequence_name FROM now_playing WHERE id = 1').get();
    if (npState && !npState.baseline_next_sequence_name && npState.next_sequence_name) {
      setBaselineNext(npState.next_sequence_name);
    }
  }

  addPlaylistPatches(response, cfg);

  res.json(response);
});

// ============================================================
// Handoff tracking — short-lived in-memory map of "we just handed
// this sequence to FPP, so when it starts playing it counts as a
// viewer-driven play, not a schedule fill."
// ============================================================
const pendingHandoffs = new Map(); // sequence_name -> { source, expiresAt }
const HANDOFF_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

function rememberHandoff(sequenceName, source) {
  if (!sequenceName) return;
  pendingHandoffs.set(sequenceName, {
    source,
    expiresAt: Date.now() + HANDOFF_WINDOW_MS,
  });
}

function consumeHandoff(sequenceName) {
  const entry = pendingHandoffs.get(sequenceName);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    pendingHandoffs.delete(sequenceName);
    return null;
  }
  pendingHandoffs.delete(sequenceName);
  return entry.source;
}

// Periodic cleanup of expired handoffs
setInterval(() => {
  const now = Date.now();
  for (const [name, entry] of pendingHandoffs.entries()) {
    if (now > entry.expiresAt) pendingHandoffs.delete(name);
  }
}, 60 * 1000);

// Periodic cleanup of stale queue entries — handed off but never confirmed.
// Anything older than 5 minutes (handed-off) or 2 hours (un-handed) is
// marked played to keep the queue clean across plugin restarts.
setInterval(() => {
  const { cleanupStaleHandoffs, cleanupStaleRequests } = require('../lib/db');
  cleanupStaleHandoffs(300);
  cleanupStaleRequests(120);
}, 60 * 1000);

// ============================================================
// POST /api/plugin/playing
// ============================================================
router.post('/playing', (req, res) => {
  const { sequence, seconds_played, at, rttMs } = req.body || {};
  const name = (sequence || '').trim();

  // Detect if this is a fresh sequence change (different from what was playing)
  // BEFORE setNowPlaying overwrites it. We use this to advance the voting
  // round on ANY song change in voting mode, not just when the winner plays.
  // (See round-close logic below.)
  const previouslyPlaying = db.prepare(`SELECT sequence_name FROM now_playing WHERE id = 1`).get();
  const isSequenceChange = !!name && (!previouslyPlaying || previouslyPlaying.sequence_name !== name);
  // PSAs page / Cockpit "Play now" (lib/psa-now.js): note the PSA starting,
  // or another song starting in its place.
  {
    const psaNow = require('../lib/psa-now');
    psaNow.attach(req.app.get('io'));
    psaNow.onSongStarted(name, isSequenceChange);
  }
  // A song carrying on part-way through right after a PSA is the song the
  // PSA cut into (Play now), not a new song: it doesn't end a voting round
  // or count as a song passing over a waiting request.
  const resumedAfterPsa = isSequenceChange && !!previouslyPlaying && !!previouslyPlaying.sequence_name &&
    typeof seconds_played === 'number' && seconds_played > 2 &&
    (!!(db.prepare(`SELECT is_psa FROM sequences WHERE name = ?`).get(previouslyPlaying.sequence_name) || {}).is_psa
      || require('../lib/psa-now').interruptedBy(previouslyPlaying.sequence_name));

  // When the main playlist resumes at the expected return point, clear the
  // baseline so subsequent "Up Next" display switches back to FPP's live report.
  if (isSequenceChange && name) {
    const npBaseline = db.prepare('SELECT baseline_next_sequence_name FROM now_playing WHERE id = 1').get();
    if (npBaseline && npBaseline.baseline_next_sequence_name === name) {
      setBaselineNext(null);
    }
  }

  // FPP stopped (the plugin reports an empty sequence when idle). Nothing is
  // going to resume, so the return point is meaningless; left in place it
  // pins "Up Next" to that song indefinitely.
  if (!name) {
    setBaselineNext(null);
  }

  // If the plugin reported a playback position, backdate started_at so the
  // audio player knows the song has been playing for that long. This handles
  // the "interrupt-then-resume" case: when FPP plays a request and then comes
  // back to the original song mid-track, seconds_played > 0 and we shouldn't
  // pretend the song just started.
  const playedSec = (typeof seconds_played === 'number' && isFinite(seconds_played) && seconds_played > 0)
    ? seconds_played
    : 0;
  // Plugin 0.14.45+ sends the precise position with its read time (`at`).
  const playingReadAt = at === undefined ? undefined : require('../lib/plugin-clock').readTime(at, rttMs).readAt;
  setNowPlaying(name || null, playedSec, playingReadAt);

  if (name) {
    // Determine source: was this sequence just handed out to the plugin (viewer-driven),
    // or is FPP playing it from the schedule on its own?
    // A request waiting in the show player's queue can start more than 5
    // minutes after it was handed over (the in-memory handoff note expires),
    // so a handed-over queue entry with this name also counts as a request.
    const handoffSource = consumeHandoff(name) || (db.prepare(
      `SELECT 1 FROM jukebox_queue WHERE sequence_name = ? AND played = 0 AND handed_off_at IS NOT NULL LIMIT 1`
    ).get(name) ? 'request' : null);
    const source = handoffSource || 'schedule';
    require('../lib/psa-now').notePlayingSource(name, source);

    db.prepare(`
      INSERT INTO play_history (sequence_name, played_at, source)
      VALUES (?, CURRENT_TIMESTAMP, ?)
    `).run(name, source);

    // If this is a viewer-requested song, mark its queue entry as played now
    // (transitions from handed-off → confirmed-played)
    if (source === 'request') {
      const { markQueueEntryPlayed } = require('../lib/db');
      markQueueEntryPlayed(name);
      const io = req.app.get('io');
      if (io) io.emit('queueUpdated');
    } else if (isSequenceChange && source !== 'psa' && source !== 'trigger' && !resumedAfterPsa) {
      // Another song started while a request was handed over and waiting
      // (one at a time, so it should have been next). Allow one such pass
      // (the request can land one song late), then drop it so a song the
      // show player can't play doesn't hold up everyone else's requests.
      const waiting = db.prepare(`SELECT id, sequence_name, skip_count FROM jukebox_queue
        WHERE played = 0 AND handed_off_at IS NOT NULL`).all();
      for (const w of waiting) {
        if ((w.skip_count || 0) + 1 >= 2) {
          db.prepare(`UPDATE jukebox_queue SET played = 1, played_at = CURRENT_TIMESTAMP, skip_count = skip_count + 1 WHERE id = ?`).run(w.id);
          console.warn(`[queue] "${w.sequence_name}" was handed to the show player but other songs played instead; dropping it from the queue. Check that the show player can play "${w.sequence_name}".`);
        } else {
          db.prepare(`UPDATE jukebox_queue SET skip_count = skip_count + 1 WHERE id = ?`).run(w.id);
          console.warn(`[queue] "${name}" started while "${w.sequence_name}" was handed to the show player and waiting; it gets one more song to start`);
        }
      }
      if (waiting.length) { const io = req.app.get('io'); if (io) io.emit('queueUpdated'); }
    }

    // ---- Voting round close (v0.23.10+) ----
    // The round advances whenever the playing sequence changes while in
    // VOTING mode, regardless of whether the new song was the vote winner
    // or a schedule fill. Earlier (v0.23.7) we only advanced when the
    // winner ACTUALLY played, but that broke when the plugin couldn't
    // queue the winner in time — the round never closed and viewers got
    // "already voted" forever. The cleaner model: each song = one round.
    //
    // If the winner did play, the toast still fires. If not, votes still
    // reset so the next round starts fresh.
    //
    // Diagnostic logging: log every /playing report with mode + change
    // detection + handoff source. Helps debug "round stuck" issues.
    const cfgForRound = getConfig();
    console.log(`[playing] seq="${name}" source=${source} mode=${cfgForRound.viewer_control_mode} isChange=${isSequenceChange}`);

    // A schedule song starting means the interruption is over, so the
    // baseline has served its purpose even if FPP didn't resume exactly on it
    // (manual jump/restart, cooldown skip, schedule change, playlist end).
    // Without this, Voting/Race modes only cleared the baseline when that
    // exact song started, so one missed return pinned "Up Next" to it for
    // good. Jukebox additionally waits for its queue to drain.
    if (isSequenceChange && source === 'schedule') {
      const queueEmpty = !['JUKEBOX', 'LISTEN'].includes(cfgForRound.viewer_control_mode) || db.prepare(
        `SELECT COUNT(*) AS n FROM jukebox_queue WHERE played = 0`
      ).get().n === 0;
      if (queueEmpty) {
        const npBaseline = db.prepare(
          `SELECT baseline_next_sequence_name FROM now_playing WHERE id = 1`
        ).get();
        if (npBaseline && npBaseline.baseline_next_sequence_name &&
            npBaseline.baseline_next_sequence_name !== name) {
          setBaselineNext(null);
        }
      }
    }

    const isVoting = cfgForRound.viewer_control_mode === 'VOTING';
    // A PSA starting doesn't end the voting round: the votes cast so far
    // carry over and the winner plays after the PSA. Before, the PSA counted
    // as the round's song, so the votes were cleared and the winner never
    // played.
    // A song sent by a Custom Trigger (source 'trigger') counts the same way.
    const psaStarting = source === 'psa' || source === 'trigger' ||
      !!(db.prepare(`SELECT is_psa FROM sequences WHERE name = ?`).get(name) || {}).is_psa;
    if (isVoting && isSequenceChange && psaStarting) {
      console.log(`[playing] PSA "${name}" started; voting round ${cfgForRound.current_voting_round} stays open`);
    }
    if (isVoting && resumedAfterPsa) {
      console.log(`[playing] "${name}" carries on after a PSA; voting round ${cfgForRound.current_voting_round} stays open`);
    }
    if (isVoting && isSequenceChange && !psaStarting && !resumedAfterPsa && cfgForRound.reset_votes_after_round) {
      // Determine if this song change is a tiebreak resolution.
      // Tiebreak rules:
      //   - If the winning sequence (by handoff) is a tiebreak candidate
      //     AND tiebreak was active → tiebreak resolved successfully.
      //   - If tiebreak was active but song change happened to something
      //     else (FPP played schedule because winner couldn't queue in
      //     time) → tiebreak failed; emit tiebreakFailed.
      //   - If no tiebreak was active → normal round-end behavior.
      // Either way, the round advances now — song change always ends
      // the round. This makes the tiebreak window naturally cap at
      // current-song-end even if the configured timer is longer.
      let winnerInfo = null;
      const wasTiebreak = cfgForRound.tiebreak_active === 1;
      const tiebreakCandidates = (cfgForRound.tiebreak_candidates || '')
        .split(',').map(s => s.trim()).filter(Boolean);

      if (source === 'vote') {
        const seqRow = db.prepare(`
          SELECT display_name, name, image_url, artist
          FROM sequences WHERE name = ? COLLATE NOCASE
        `).get(name);
        winnerInfo = {
          sequenceName: name,
          displayName: (seqRow && seqRow.display_name) || name,
          artist: (seqRow && seqRow.artist) || '',
          imageUrl: (seqRow && seqRow.image_url) || '',
        };
      }

      // Clear BOTH main-round and tiebreak votes for the closing round.
      clearVotesForRound(cfgForRound.current_voting_round);
      // If a tiebreak was active, clear that state too.
      if (wasTiebreak) clearTiebreakState();
      advanceVotingRound();
      const io = req.app.get('io');
      if (io) {
        io.emit('voteReset');
        if (winnerInfo) {
          // Vote-winning song actually played. Fire the celebratory toast.
          io.emit('votingRoundEnded', winnerInfo);
        } else if (wasTiebreak) {
          // Tiebreak was open but song change happened without a vote
          // winner playing. Either the timer expired (handled in /state)
          // or FPP played its scheduled song before tiebreak could
          // resolve. Tell viewers the tiebreak failed so they can
          // dismiss the banner.
          io.emit('tiebreakFailed', {
            candidates: tiebreakCandidates,
            reason: 'song changed before tiebreak resolved',
          });
        }
      }
    }

    // ---- Race mode: reset taps on every song change (v0.33.155+) ----
    // When the winning song starts (or any song change while in RACE mode),
    // clear all taps and start a fresh race for the new song.
    // This also naturally handles the "prevent taps after race ends" case:
    // resolveRace() sets race_winner and race_active=0; the tap endpoint
    // rejects taps when race_winner is set; on the next song change we
    // re-arm and clear the winner so tapping is allowed again.
    const isRace = cfgForRound.viewer_control_mode === 'RACE';
    if (isRace && isSequenceChange) {
      const { resetRaceTaps } = require('../lib/db');
      const viewerModule = require('./viewer');
      const io = req.app.get('io');
      // Re-arm: start a fresh race for this song
      const freshEndsAt = viewerModule.startRace(cfgForRound);
      if (io) {
        io.emit('raceStarted', { endsAt: freshEndsAt });
        io.emit('raceTapUpdate', { counts: [], bars: {}, leadingSequence: null });
      }
      // Schedule server-side timer for the new race
      if (freshEndsAt) {
        const ms = new Date(freshEndsAt).getTime() - Date.now();
        if (ms > 0) {
          const { getRaceLeader } = require('../lib/db');
          viewerModule._raceTimerHandle = setTimeout(() => {
            viewerModule._raceTimerHandle = null;
            const latestCfg = getConfig();
            if (latestCfg.race_active && !latestCfg.race_winner) {
              const leader = getRaceLeader();
              if (leader) {
                const seqRow = db.prepare(`SELECT display_name, artist FROM sequences WHERE name = ? LIMIT 1`).get(leader.sequence_name);
                viewerModule.resolveRace(io, leader.sequence_name, seqRow?.display_name || leader.sequence_name, seqRow?.artist || '', leader.count);
              } else {
                db.prepare(`UPDATE config SET race_active = 0 WHERE id = 1`).run();
                if (io) io.emit('raceEnded', { noWinner: true });
              }
            }
          }, Math.max(ms, 0));
        }
      }
    }

    // Mark this sequence as played; reset its hidden counter
    // (only update sequences we actually know about — schedule fillers
    // may not be in our pool)
    db.prepare(`
      UPDATE sequences
      SET last_played_at = CURRENT_TIMESTAMP, plays_since_hidden = 0
      WHERE name = ?
    `).run(name);

    // Increment plays_since_hidden on all OTHER sequences (unhides them over time)
    db.prepare(`
      UPDATE sequences
      SET plays_since_hidden = plays_since_hidden + 1
      WHERE name != ? AND last_played_at IS NOT NULL
    `).run(name);

    // Per-sequence cooldown (v0.29.2+): if the sequence that just started
    // has cooldown_minutes > 0, purge any OTHER pending requests for the
    // same sequence so it can't immediately repeat. We delete only entries
    // that haven't been handed off to FPP yet (handed_off_at IS NULL) —
    // an in-flight entry is the one currently playing or about to start
    // and shouldn't be removed. The cooldown timer itself is implicit:
    // last_played_at + cooldown_minutes is checked at request/voting time.
    // v0.33.258: the song's cooldown may come from itself, its category or
    // the show-wide setting (lib/cooldown.js).
    const seq = db.prepare(`SELECT id, category, cooldown_minutes, cooldown, is_psa FROM sequences WHERE name = ?`).get(name);
    const seqCooldown = seq ? require('../lib/cooldown').effective(seq, getConfig()) : 0;
    if (seq && seqCooldown > 0) {
      const purged = db.prepare(`
        DELETE FROM jukebox_queue
        WHERE sequence_id = ? AND played = 0 AND handed_off_at IS NULL
      `).run(seq.id);
      if (purged.changes > 0) {
        console.log(`[cooldown] Purged ${purged.changes} queued copies of "${name}" (cooldown ${seqCooldown})`);
      }
    }

    // Sequence-based PSA counter (v0.30.0+). Increment on every NON-PSA
    // sequence transition. PSAs themselves don't count toward the next
    // PSA — otherwise frequency=1 would loop PSA→PSA forever. We also
    // only increment for sequences ShowPilot knows about (seq is non-null);
    // schedule fillers FPP plays that aren't in our DB don't count. The
    // counter increments regardless of psa_trigger_mode so switching
    // modes doesn't lose history. The threshold check in /state decides
    // whether to consult it.
    if (seq && !seq.is_psa) {
      db.prepare(`UPDATE config SET sequences_since_last_psa = sequences_since_last_psa + 1 WHERE id = 1`).run();
    } else if (seq && seq.is_psa) {
      // A PSA has actually started: reset the counter we count with.
      resetPsaCounter(cfgForRound.psa_trigger_mode === 'sequences' ? 'sequences' : 'interactions');
      psaHandout = null;
    }
  }

  const io = req.app.get('io');
  if (io) io.emit('nowPlaying', { sequenceName: name || null });

  // Relay disabled — audio sync now uses cache delivery + WebSocket position
  // correction via fppPosition events from the daemon. The relay was opening
  // one connection to FPP per song change and streaming bytes that nobody
  // was connecting to, wasting CPU and bandwidth.

  res.json({ ok: true });
});

// ============================================================
// POST /api/plugin/position
// Plugin reports FPP's live playback position. Called every ~500ms
// while audio is playing. Updates in-memory livePosition and pushes
// to all viewer clients via socket.io for near-real-time sync.
//
// This is the new high-cadence position channel. The /playing
// endpoint stays for track-change events (which establish the
// initial anchor for new sequences); /position keeps the position
// fresh during a track. Both can fire — they don't conflict.
//
// Body: { sequence: string, position: number }
// ============================================================
// started_at follows the live position (beta.19): recent implied starts.
let anchorSeq = null;
let anchorImplied = [];
const ANCHOR_SLACK_MS = 120;
const ANCHOR_SLACK_ARRIVAL_MS = 400;
router.post('/position', (req, res) => {
  const { sequence, position, at, rttMs } = req.body || {};
  const name = (sequence || '').trim();
  const pos = (typeof position === 'number' && isFinite(position) && position >= 0)
    ? position : null;

  if (!name || pos === null) {
    return res.status(400).json({ error: 'invalid payload' });
  }

  // Stamp the time the position was READ, in server clock. Viewers
  // extrapolate forward: actualPosition = position + (now - updatedAt) / 1000.
  // Plugins 0.14.43+ send their own read time (`at`) and last round trip, so
  // a slow trip over the internet doesn't make the position stale
  // (lib/plugin-clock.js, beta.17); older ones get the arrival time as before.
  const { readAt, method: readMethod } = require('../lib/plugin-clock').readTime(at, rttMs);
  livePosition = {
    sequence: name,
    position: pos,
    updatedAt: readAt,
  };

  // Bump now_playing.last_updated so the viewer's showNotPlaying gate
  // (in routes/viewer.js#visual-config) sees a fresh heartbeat. Without
  // this, last_updated only advances on sequence CHANGE (via setNowPlaying),
  // which means it goes stale within seconds of a song starting and the
  // viewer flaps to "Show isn't playing." Plugin reports /position every
  // ~1s while a sequence is playing, so this naturally keeps the row
  // fresh and goes stale within seconds when the plugin stops reporting
  // (FPP idle / plugin hung / network partition).
  //
  // Guard with sequence_name match: if the server has already advanced
  // to a new sequence (via /playing) when a stale /position for the old
  // sequence races in, don't overwrite. The mismatched UPDATE is a no-op.
  db.prepare(`
    UPDATE now_playing
    SET last_updated = CURRENT_TIMESTAMP
    WHERE id = 1 AND sequence_name = ?
  `).run(name);

  // Keep started_at on the live position (beta.19). It's set once from the
  // song-change report, which from an FPP plugin carries FPP's whole-second
  // clock and, over the internet, a late arrival: it came out about half a
  // second late, and players that use started_at (the web player whenever
  // the live position wasn't labelled for it) followed that. Each position
  // implies a start time (read time − position); when the median of the
  // last 5 differs from started_at by more than ANCHOR_SLACK_MS, started_at
  // moves to it. Read-time-stamped positions (plugin 0.14.43+) are steady
  // to a few tens of ms; arrival-stamped ones get a wider slack so their
  // jitter doesn't move the anchor (the stable anchor rule in setNowPlaying).
  // A restart of the same song (GitHub #37: a jump back of more than 3 s) is
  // still followed at once, and announced so the progress bar resets.
  const np = db.prepare(`SELECT started_at FROM now_playing WHERE id = 1 AND sequence_name = ?`).get(name);
  if (np && np.started_at) {
    const startedMs = new Date(np.started_at.replace(' ', 'T') + 'Z').getTime();
    const implied = readAt - pos * 1000;
    if (anchorSeq !== name) { anchorSeq = name; anchorImplied = []; }
    anchorImplied.push(implied);
    if (anchorImplied.length > 5) anchorImplied.shift();
    const restarted = isFinite(startedMs) && pos + 3 < (readAt - startedMs) / 1000;
    const sorted = [...anchorImplied].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const slack = readMethod === 'player-clock' ? ANCHOR_SLACK_MS : ANCHOR_SLACK_ARRIVAL_MS;
    if (restarted) anchorImplied = [implied];
    const target = restarted ? implied : median;
    if (isFinite(startedMs) && (restarted || (anchorImplied.length >= 3 && Math.abs(target - startedMs) > slack))) {
      const startedAt = new Date(Math.round(target)).toISOString().replace('T', ' ').replace('Z', '');
      db.prepare(`UPDATE now_playing SET started_at = ? WHERE id = 1 AND sequence_name = ?`).run(startedAt, name);
      if (restarted) {
        const io0 = req.app.get('io');
        if (io0) io0.emit('nowPlaying', { sequenceName: name });
      }
    }
  }

  // Emit to all connected viewers. They'll use this as the freshest
  // anchor for sync — replaces extrapolating from a stale started_at.
  const io = req.app.get('io');
  if (io) {
    io.emit('positionUpdate', {
      sequence: name,
      position: pos,
      updatedAt: livePosition.updatedAt,
    });
  }

  // A PSA sent from the PSAs page / Cockpit rides on this answer until it
  // starts (lib/psa-now.js). Older plugins ignore the field.
  const psaNow = require('../lib/psa-now');
  psaNow.attach(req.app.get('io'));
  const psa = psaNow.forPosition(name);
  if (psa) {
    rememberHandoff(psa.sequence, psa.kind === 'trigger' ? 'trigger' : 'psa');
    return res.json({ ok: true, psaNow: psa });
  }
  res.json({ ok: true });
});

// ============================================================
// POST /api/plugin/next
// ============================================================
router.post('/next', (req, res) => {
  const { sequence, exact, startsInMs, rttMs, returnPoint } = req.body || {};
  const name = (sequence || '').trim();

  // exact: the plugin/Player read this from the live play order (shuffle
  // included), so an empty value is the truth, not "unknown".
  setNextScheduled(name || null, exact === true);
  // returnPoint (plugin v0.14.33+): the show continues with this song once
  // the requests are done. At a graceful schedule changeover the requests
  // play in front of the next playlist, so the song saved when the first
  // request interrupted the old playlist no longer comes back. Empty: the
  // next playlist is random, so nothing knowable is next.
  if (returnPoint === true) setBaselineNext(name || null);
  // When it starts (plugin v0.14.30+), so phones can start it on time.
  require('../lib/next-start').setNextStart(name, startsInMs, rttMs);

  // Interrupt-mode detection: cfg.interrupt_schedule may not be set when the
  // FPP plugin manages its own interrupt flag independently. Instead, detect
  // interrupt mode by observing FPP's behavior: when a jukebox song is playing
  // and FPP reports the last scheduled song as "next," FPP is in interrupt mode
  // and that song is the return point after the queue drains. Update the
  // baseline now so Tier 3 immediately shows the correct song.
  //
  // In non-interrupt mode FPP reports null (end of request playlist) or the
  // main-playlist continuation (Song B), which won't match the last scheduled
  // song (Song A), so the existing baseline is left untouched.
  if (name) {
    const npNow = db.prepare('SELECT sequence_name FROM now_playing WHERE id = 1').get();
    const nowPlayingName = npNow && npNow.sequence_name;
    if (nowPlayingName) {
      const isJukeboxPlaying = db.prepare(`
        SELECT COUNT(*) AS n FROM jukebox_queue
        WHERE sequence_name = ? COLLATE NOCASE
          AND (played = 1 OR handed_off_at IS NOT NULL)
      `).get(nowPlayingName).n > 0;
      if (isJukeboxPlaying) {
        const lastScheduled = db.prepare(`
          SELECT sequence_name FROM play_history
          WHERE source = 'schedule'
          ORDER BY played_at DESC LIMIT 1
        `).get();
        if (lastScheduled && lastScheduled.sequence_name === name) {
          const npBaseline = db.prepare('SELECT baseline_next_sequence_name FROM now_playing WHERE id = 1').get();
          if (!npBaseline || npBaseline.baseline_next_sequence_name !== name) {
            setBaselineNext(name);
          }
        }
      }
    }
  }

  const io = req.app.get('io');
  if (io) {
    // Emit the baseline if set (main-playlist return point), otherwise FPP's
    // live report. The baseline update above runs first so interrupt mode
    // immediately emits the correct return song.
    const npBaseline = db.prepare('SELECT baseline_next_sequence_name FROM now_playing WHERE id = 1').get();
    const emitName = (npBaseline && npBaseline.baseline_next_sequence_name) || name || null;
    io.emit('nextScheduled', { sequenceName: emitName });
  }

  res.json({ ok: true });
});

// ============================================================
// POST /api/plugin/heartbeat
// ============================================================
function savePlayerAddress(ip) {
  if (getConfig().plugin_fpp_host !== ip) {
    console.log(`[plugin] The show player is at ${ip} on this network`);
    updateConfig({ plugin_fpp_host: ip });
  }
  pluginStatus.fppHost = ip;
}
// The last public address a heartbeat came from (warned about once).
let lastRejectedFppHost = null;
router.post('/heartbeat', (req, res) => {
  pluginStatus.lastSeen = new Date().toISOString();
  pluginStatus.version = req.body?.pluginVersion || null;
  // Capture the plugin's source IP — this is FPP's address, used as the
  // upstream for audio proxy streams. We strip ::ffff: prefix from IPv4-mapped
  // IPv6 addresses, and ignore localhost (means ShowPilot is on FPP itself).
  let fppHost = req.ip || req.connection?.remoteAddress || null;
  if (fppHost && fppHost.startsWith('::ffff:')) fppHost = fppHost.slice(7);
  if (fppHost === '::1' || fppHost === '127.0.0.1') fppHost = null;

  // Reject public IPs as fppHost. The audio proxy uses this value as the
  // upstream — if an attacker had a compromised showToken AND could spoof
  // their source IP, an unvalidated value here would allow them to redirect
  // every audio-stream request to any internet host (SSRF). FPP only ever
  // runs on a LAN, so a private-IP-only check is correct. When heartbeats come
  // through a tunnel or proxy, the address the plugin gives (0.14.49+) is used
  // once a show player has answered there (lib/player-address.js, beta.5).
  const source = fppHost;
  const claimed = config.hosted ? [] : [].concat(Array.isArray(req.body?.lanAddresses) ? req.body.lanAddresses : [], req.body?.lanAddress || []);
  fppHost = config.hosted ? null : addressFor({ source, claimed, daemonPort: getConfig().audio_daemon_port }, savePlayerAddress);
  if (!fppHost && source && !isPrivateLanIp(source) && !claimed.some(isPrivateLanIp) && source !== lastRejectedFppHost) {
    // Usually the show player reaches ShowPilot through its public web
    // address (a tunnel or proxy), so every heartbeat comes from a public
    // IP. Say so once per address, not every heartbeat (master.17).
    lastRejectedFppHost = source;
    console.warn(`[plugin] Not saving the show player's address: heartbeats come from a public address (${source}), so it probably reaches ShowPilot through its public web address.`
      + ` ShowPilot keeps the last address on your network it had${getConfig().plugin_fpp_host ? '' : ' (none yet)'}; to have it picked up automatically, update the plugin to 0.14.51 or newer, or point the show player at ShowPilot's address on your network. Shown once until the address changes.`);
  }

  // Persist so server restarts don't lose state. We only update plugin_fpp_host
  // when we have a valid value — otherwise we'd clobber a known-good value
  // every time a malformed heartbeat arrived.
  const updates = {
    plugin_last_seen_at: pluginStatus.lastSeen,
    plugin_version: pluginStatus.version,
    // A show player that checks for its own updates says which version is
    // newest (beta.18+); the Dashboard banner uses it.
    plugin_latest_reported: (typeof req.body?.latestVersion === 'string' && /^\d+\.\d+\.\d+/.test(req.body.latestVersion))
      ? req.body.latestVersion.slice(0, 32) : null,
  };
  if (fppHost) updates.plugin_fpp_host = fppHost;
  updateConfig(updates);
  pluginStatus.fppHost = fppHost || pluginStatus.fppHost;
  // The FPP plugin (0.14.22+) shows a warning in FPP when a newer version is
  // out; tell it which. Other show players check for their own updates.
  const isFppPlugin = pluginStatus.version && !/^player-/i.test(String(pluginStatus.version));
  // Show buttons (v0.33.278-master.12+): tells the plugin whether to ask for
  // button presses (GET /show-buttons) about twice a second. Older plugins
  // ignore it.
  const showButtons = require('../lib/show-buttons').pluginWanted(getConfig());
  // FPP monitor (v0.33.278-master.13+): ask for status snapshots
  // (POST /fpp-status). Older plugins ignore it.
  const fppMonitor = true;
  // Live announcements: a show player that can mix a voice over the show
  // says so with features: ['announce']; while they're on it asks
  // GET /announcements every tick. Players that don't send it never get it.
  const live = require('../lib/live-announce');
  live.noteHeartbeat(req.body || {});
  // A show player that can connect out to us says features: ['files']. While
  // we can't reach it, ask it to: link: true (lib/player-files.js, beta.10).
  const playerFiles = require('../lib/player-files');
  playerFiles.noteHeartbeat(req.body || {});
  const link = playerFiles.wanted();
  const announce = live.pluginWanted();
  res.json(isFppPlugin ? { ok: true, showButtons, fppMonitor, announce, link, ...require('../lib/show-player-update').forPlugin() } : { ok: true, showButtons, fppMonitor, announce, link });
});

// ============================================================
// Live announcements (lib/live-announce.js)
// GET  /api/plugin/announcements           → { announcements: [{ id, durationMs,
//        interrupt, duck, fadeDownMs, fadeUpMs, audio }], stopSeq, announce }
//      Each is handed over once. stopSeq changes when the operator presses
//      Stop (or an interrupting one is ready): stop what's playing.
// GET  /api/plugin/announcements/:id/audio → the WAV (44.1 kHz stereo 16-bit)
// POST /api/plugin/announcements/:id/status { status: playing|done|failed|skipped, error? }
// ============================================================
router.get('/announcements', (req, res) => {
  res.json(require('../lib/live-announce').take());
});
router.get('/announcements/:id/audio', (req, res) => {
  const file = require('../lib/live-announce').audioFile(req.params.id);
  if (!file) return res.status(404).json({ error: 'not found' });
  res.type('audio/wav');
  res.sendFile(file);
});
router.post('/announcements/:id/status', (req, res) => {
  const ok = require('../lib/live-announce').report(req.params.id, req.body || {});
  res.status(ok ? 200 : 404).json({ ok });
});

// ============================================================
// POST /api/plugin/fpp-status (v0.33.278-master.13+, lib/fpp-monitor.js)
// The show player's status snapshot for the FPP page:
//   { status: <FPP /api/system/status>, multisync: <FPP /api/fppd/multiSyncSystems>,
//     disk: {freeBytes, totalBytes}, now: <epoch s>, playlists?: [..], presets?: [..],
//     results?: [{id, ok, message}], source?: 'fpp'|'player', systemName?: 'FPP',
//     remoteStatus?: { '<remote address>': <that remote's /api/system/status> } }  (plugin 0.14.27+)
// Answer: { ok, commands: [{id, action, name?}], nextInSec }.
// ============================================================
router.post('/fpp-status', (req, res) => {
  res.json(require('../lib/fpp-monitor').report(req.body || {}, { pluginVersion: pluginStatus.version }));
});

// ============================================================
// GET /api/plugin/show-buttons (v0.33.278-master.12+, lib/show-buttons.js)
// The plugin takes the button presses waiting for it, oldest first, and runs
// each with FPP's POST /api/command:
//   { presses: [ { id, command: 'Effect Start', args: ['Fog.eseq', '0', ...] } ],
//     showButtons: true|false }
// showButtons false = turned off since the last heartbeat; stop asking.
// Presses not taken within 15 s are dropped, so nothing fires late.
// ============================================================
router.get('/show-buttons', (req, res) => {
  const sb = require('../lib/show-buttons');
  res.json({ presses: sb.take(), showButtons: sb.pluginWanted(getConfig()) });
});

// ============================================================
// POST /api/plugin/sync-sequences
// Plugin pushes the current FPP playlist contents.
// Body: {
//   playlistName: "Remote Falcon Christmas",
//   sequences: [
//     { name: "Wizards_in_Winter", displayName: "Wizards in Winter", durationSeconds: 240 },
//     ...
//   ]
// }
//
// Behavior: upsert sequences by name (marking them active), then mark every
// sequence that isn't in the new list INACTIVE (v0.33.247+). Inactive
// sequences keep their display name, artist, cover, category and toggles but
// never reach viewers, voting, the jukebox or the schedule fallback; when a
// later sync lists the name again (e.g. next season's playlist) it comes back
// active with everything intact. v0.33.236–246 deleted them instead, and
// before that they stayed on the viewer page. An empty list never changes
// anything (a playlist FPP couldn't read is far more likely than an empty show).
//
// audioOnly (v0.33.284-master.9): optional second list, same item shape, of
// songs that play but aren't offered to viewers (the playlist's lead-in and
// lead-out, e.g. an intro). They are stored with audio_only = 1 and kept
// inactive, so viewers never see, vote for or request them, while phones get
// their audio (Listen on Phone looks songs up by name). A name that is also
// in `sequences` is a normal song. The answer's `audioOnly` count tells the
// show player this server takes them; older servers ignore the field and
// don't answer it, so show players only send their audio when it's there.
//
// audioGainDb (v0.33.286-master.1): optional per item, in both lists. The
// volume change (dB) the show player's own Normalize stored for the song's
// audio file (FPP 10.3+ File Manager → Normalize writes it to
// config/media_gain.json; the show player applies it while playing). Show
// players only send it while it still applies to the file (same size as
// when it was measured, like fppd's own check). Stored as
// sequences.audio_gain_db; Listen on Phone applies it so phones match the
// speakers. Missing (older plugins, not normalized) = none. The answer's
// `gains` count says how many songs carry one.
// ============================================================
router.post('/sync-sequences', (req, res) => {
  const { playlistName, sequences } = req.body || {};
  const audioOnlyIn = Array.isArray((req.body || {}).audioOnly) ? req.body.audioOnly : [];

  if (!Array.isArray(sequences)) {
    return res.status(400).json({ error: 'sequences must be an array' });
  }

  // Same limits as fppd (-30..+20 dB); under 0.05 dB is no change.
  const gainOf = (s) => {
    if (!s || s.audioGainDb == null || s.audioGainDb === '') return null;
    const g = Number(s.audioGainDb);
    if (!Number.isFinite(g)) return null;
    const c = Math.max(-30, Math.min(20, g));
    return Math.abs(c) < 0.05 ? null : Math.round(c * 100) / 100;
  };
  let gains = 0;

  // For inserts: display_order starts as sort_order, then lib/sequence-order
  // places new songs (A–Z spot or end of the list, GitHub #112).
  // For updates: only touch sort_order (FPP index) + display_name. display_order is admin-owned.
  const upsert = db.prepare(`
    INSERT INTO sequences (name, display_name, artist, image_url, media_name, duration_seconds, visible, votable, jukeboxable, sort_order, display_order, audio_gain_db)
    VALUES (@name, @display_name, @artist, @image_url, @media_name, @duration_seconds, 1, 1, 1, @sort_order, @sort_order, @audio_gain_db)
    ON CONFLICT(name) DO UPDATE SET
      active = 1,
      duration_seconds = excluded.duration_seconds,
      audio_gain_db = excluded.audio_gain_db,
      sort_order = excluded.sort_order,
      -- media_name comes straight from FPP — always trust the plugin's value
      media_name = excluded.media_name,
      -- display_name is preserved if it was customized — only update if it's still
      -- the default (NULL, empty, or equal to the raw filename name).
      display_name = CASE
        WHEN sequences.display_name IS NULL
             OR sequences.display_name = ''
             OR sequences.display_name = sequences.name
        THEN excluded.display_name
        ELSE sequences.display_name
      END,
      -- artist is the same idea: only fill if not already set
      artist = CASE
        WHEN (sequences.artist IS NULL OR sequences.artist = '')
             AND excluded.artist IS NOT NULL AND excluded.artist != ''
        THEN excluded.artist
        ELSE sequences.artist
      END,
      -- image_url: only set from sync if no image already exists. This protects
      -- manually-uploaded album art from being overwritten by a tag-derived URL.
      image_url = CASE
        WHEN (sequences.image_url IS NULL OR sequences.image_url = '')
             AND excluded.image_url IS NOT NULL AND excluded.image_url != ''
        THEN excluded.image_url
        ELSE sequences.image_url
      END
  `);

  const toDisplayName = (fppName) =>
    String(fppName || '')
      .replace(/[_\-]+/g, ' ')          // underscores and dashes → spaces
      .replace(/\s+/g, ' ')             // collapse whitespace
      .trim();

  // A song listed more than once in the playlist (v0.33.249+) is still one
  // sequence (votes, cooldowns, categories and the viewer list are per name).
  // Its FIRST position is kept, which is also the copy the plugin falls back
  // to when it looks the song up by name; later copies used to overwrite it.
  // The duplicates are reported on the Sequences page.
  let inserted = 0;
  const firstAt = new Map();      // name -> index into duplicates or -1
  const duplicates = [];          // [{ name, positions: [first, ...later] }]
  let renamed = [];
  const tx = db.transaction((items) => {
    // v0.33.256: a song stored under a garbled name ("Idina Menzel â€“ …")
    // that the show player now sends correctly keeps its row (display name,
    // artist, cover, category, history) instead of becoming a new song.
    renamed = require('../lib/mojibake').adoptRenamed(db, [...items, ...audioOnlyIn].map((s) => s && s.name));
    items.forEach((seq, index) => {
      const name = String(seq.name || '').trim();
      if (!name) return;
      const position = Number.isFinite(seq.playlistIndex) ? seq.playlistIndex : (index + 1);
      if (firstAt.has(name)) {
        const d = firstAt.get(name);
        if (d.dup === null) { d.dup = duplicates.length; duplicates.push({ name, positions: [d.position] }); }
        duplicates[d.dup].positions.push(position);
        return;
      }
      firstAt.set(name, { position, dup: null });
      upsert.run({
        name,
        display_name: String(seq.displayName || toDisplayName(name)).trim(),
        artist: String(seq.artist || '').trim() || null,
        image_url: String(seq.imageUrl || '').trim() || null,
        media_name: String(seq.mediaName || '').trim() || null,
        duration_seconds: Number.isFinite(seq.durationSeconds) ? seq.durationSeconds : null,
        sort_order: position,
        audio_gain_db: gainOf(seq),
      });
      if (gainOf(seq) != null) gains++;
      inserted++;
    });
    // Lead-in/lead-out songs: audio for phones only. New rows start inactive;
    // a song that was in the main playlist before is made inactive by the
    // sweep below (which also clears its votes and queued requests).
    for (const seq of audioOnlyIn) {
      const name = String((seq && seq.name) || '').trim();
      if (!name || firstAt.has(name) || audioOnlyNames.has(name)) continue;
      audioOnlyNames.add(name);
      upsertAudioOnly.run({
        name,
        display_name: String(seq.displayName || toDisplayName(name)).trim(),
        media_name: String(seq.mediaName || '').trim() || null,
        duration_seconds: Number.isFinite(seq.durationSeconds) ? seq.durationSeconds : null,
        audio_gain_db: gainOf(seq),
      });
      if (gainOf(seq) != null) gains++;
    }
  });
  // sort_order 0: not a playlist position (viewer requests carry it as a hint).
  const upsertAudioOnly = db.prepare(`
    INSERT INTO sequences (name, display_name, media_name, duration_seconds, visible, votable, jukeboxable, sort_order, display_order, active, audio_only, audio_gain_db)
    VALUES (@name, @display_name, @media_name, @duration_seconds, 1, 1, 1, 0, 0, 0, 1, @audio_gain_db)
    ON CONFLICT(name) DO UPDATE SET
      audio_only = 1,
      audio_gain_db = excluded.audio_gain_db,
      media_name = excluded.media_name,
      duration_seconds = excluded.duration_seconds,
      sort_order = 0,
      display_name = CASE
        WHEN sequences.display_name IS NULL OR sequences.display_name = '' OR sequences.display_name = sequences.name
        THEN excluded.display_name ELSE sequences.display_name END
  `);
  const audioOnlyNames = new Set();
  // Where new songs go in the list (GitHub #112): see lib/sequence-order.js.
  const seqOrder = require('../lib/sequence-order');
  const orderSnap = seqOrder.snapshot(db);
  tx(sequences);
  // A row adopted under its corrected name (mojibake fix) isn't new.
  for (const r of renamed) if (r && r.to) orderSnap.names.add(r.to);
  const placedNew = seqOrder.placeNew(db, orderSnap, [...firstAt.keys()]);
  if (placedNew) console.log(placedNew === 'resorted' ? '[sync] a song title changed; the A-Z list was sorted again'
    : `[sync] new sequence(s) placed ${placedNew === 'alphabetical' ? 'in A-Z order (the list is sorted A-Z)' : 'at the end of the list (custom order kept)'}`);
  // Songs back in the main playlist, or no longer listed at all, stop being
  // audio-only (main songs are re-activated by the upsert above).
  const notAudioOnly = db.prepare(`UPDATE sequences SET audio_only = 0 WHERE id = ?`);
  for (const r of db.prepare(`SELECT id, name FROM sequences WHERE audio_only = 1`).all()) {
    if (!audioOnlyNames.has(r.name)) notAudioOnly.run(r.id);
  }
  if (renamed.length) console.log(`[sync] fixed garbled sequence name${renamed.length === 1 ? '' : 's'}: ${renamed.map((r) => `"${r.from}" -> "${r.to}"`).join(', ')}`);

  // Mark sequences no longer in the playlist inactive (v0.33.247+) — kept
  // with all their customizations, but out of the viewer page, voting and
  // the jukebox. Their pending requests and votes are cleared (the show
  // player can't play them anyway).
  const keep = new Set(sequences.map((s) => String((s && s.name) || '').trim()).filter(Boolean));
  let removed = 0;
  if (keep.size) {
    const stale = db.prepare(`SELECT id, name, media_name, audio_only FROM sequences WHERE active = 1`).all().filter((r) => !keep.has(r.name));
    if (stale.length) {
      const delQueue = db.prepare(`DELETE FROM jukebox_queue WHERE sequence_id = ?`);
      const delVotes = db.prepare(`DELETE FROM votes WHERE sequence_id = ?`);
      const deactivate = db.prepare(`UPDATE sequences SET active = 0 WHERE id = ?`);
      db.transaction(() => {
        for (const r of stale) { delQueue.run(r.id); delVotes.run(r.id); removed += deactivate.run(r.id).changes; }
      })();
      const gone = stale.filter((r) => !r.audio_only);
      if (gone.length) console.log(`[sync] marked ${gone.length} sequence(s) inactive (no longer in the playlist): ${gone.map((r) => r.name).join(', ')}`);
      const moved = stale.filter((r) => r.audio_only);
      if (moved.length) console.log(`[sync] now lead-in/lead-out only (audio for phones, hidden from viewers): ${moved.map((r) => r.name).join(', ')}`);
      removed = gone.length;
    // Cached audio for a media file no ACTIVE sequence uses is dropped; it
    // is fetched again if the sequence returns to the playlist.
    const dropCache = db.prepare(`DELETE FROM audio_cache_files WHERE media_name = ?
      AND NOT EXISTS (SELECT 1 FROM sequences WHERE media_name = ? AND (active = 1 OR audio_only = 1))`);
    for (const r of stale) {
      if (r.media_name) { try { dropCache.run(r.media_name, r.media_name); } catch (e) { console.warn('[sync] cache cleanup:', e.message); } }
    }
    }
  }

  // Track sync metadata + persist so it survives server restarts
  pluginStatus.lastSyncAt = new Date().toISOString();
  pluginStatus.lastSyncPlaylist = playlistName || null;
  pluginStatus.lastSyncCount = inserted;
  pluginStatus.lastSyncDuplicates = duplicates;
  if (duplicates.length) {
    console.log(`[sync] listed more than once (first position kept): ${duplicates.map((d) => `${d.name} @ ${d.positions.join(', ')}`).join('; ')}`);
  }
  updateConfig({
    plugin_last_sync_duplicates: JSON.stringify(duplicates),
    plugin_last_sync_at: pluginStatus.lastSyncAt,
    plugin_last_sync_playlist: pluginStatus.lastSyncPlaylist,
    plugin_last_sync_count: pluginStatus.lastSyncCount,
  });

  const io = req.app.get('io');
  if (io) io.emit('sequencesSynced', { count: inserted, removed, playlistName });

  if (gains) console.log(`[sync] ${gains} song${gains === 1 ? '' : 's'} normalized on the show player — phones get the same volume change`);
  res.json({ ok: true, synced: inserted, removed, audioOnly: audioOnlyNames.size, gains });

  // After responding, kick off auto-cover-fetch for any sequences without art.
  // Runs detached — sync response is already sent. Rate-limited internally.
  setImmediate(async () => {
    try {
      const missing = db.prepare(`
        SELECT id, name, display_name, artist FROM sequences
        WHERE (image_url IS NULL OR image_url = '') AND visible = 1
      `).all();
      if (missing.length === 0) return;

      const { autoFetchCover } = require('../lib/cover-art');
      const update = db.prepare(`UPDATE sequences SET image_url = ? WHERE id = ?`);
      console.log(`[cover-art] Auto-fetching covers for ${missing.length} sequences`);

      for (const seq of missing) {
        try {
          const localPath = await autoFetchCover(seq);
          if (localPath) {
            update.run(localPath, seq.id);
            console.log(`[cover-art] Got cover for ${seq.display_name || seq.name}`);
          }
        } catch (e) {
          console.warn(`[cover-art] Failed for ${seq.name}:`, e.message);
        }
        // Rate limit — MusicBrainz is 1 req/s per UA
        await new Promise(r => setTimeout(r, 1100));
      }
      console.log(`[cover-art] Auto-fetch complete`);
    } catch (e) {
      console.error('[cover-art] Auto-fetch crashed:', e.message);
    }
  });
});

// ============================================================
// POST /api/plugin/viewer-mode
// Body: { mode: "VOTING" | "JUKEBOX" | "RACE" | "OFF" | "ON" }
//
// Special cases:
//   mode = "ON"  — restore viewer control to the last non-OFF mode
//                  (useful for "Turn On" FPP commands that shouldn't
//                  hardcode a voting vs jukebox choice)
//   mode = "OFF" — also stashes the current mode so ON can restore it
//   keepOff: true (beta.24) — with VOTING, JUKEBOX or RACE while viewer
//                  control is Off or Listen Only: get that mode ready for
//                  the next "ON" without turning anything on (a pre-show
//                  intro keeps playing without requests jumping in)
//
// RACE mode activates tap-as-fast-as-you-can competitive voting.
// The race timer and settings are configured in the ShowPilot admin UI;
// this command simply switches the viewer_control_mode to RACE so the
// scheduler can trigger a race at a specific playlist position.
//
// Used by FPP scheduler commands to toggle viewer control at showtime.
// Auth: same Bearer token as other plugin endpoints.
// ============================================================
router.post('/viewer-mode', (req, res) => {
  const { mode: requested } = req.body || {};
  const allowed = ['VOTING', 'JUKEBOX', 'RACE', 'LISTEN', 'OFF', 'ON'];

  if (!requested || !allowed.includes(requested)) {
    return res.status(400).json({
      error: 'mode must be VOTING, JUKEBOX, RACE, LISTEN, OFF, or ON',
    });
  }

  const { updateConfig, RESTORABLE_MODES } = require('../lib/db');
  const cfg = getConfig();
  let newMode;

  if (requested === 'ON') {
    // Restore the last active mode (defaults to VOTING)
    newMode = RESTORABLE_MODES.includes(cfg.last_active_mode) ? cfg.last_active_mode : 'VOTING';
    updateConfig({ viewer_control_mode: newMode });
  } else if (requested === 'OFF' || requested === 'LISTEN') {
    // Stash the current mode (if it's an active one) before switching.
    // LISTEN (Listen Only, v0.33.249+): the page stays up and phone audio
    // works, but votes and requests are closed.
    const updates = { viewer_control_mode: requested };
    if (RESTORABLE_MODES.includes(cfg.viewer_control_mode)) {
      updates.last_active_mode = cfg.viewer_control_mode;
    }
    updateConfig(updates);
    newMode = requested;
  } else if (req.body && req.body.keepOff && (cfg.viewer_control_mode === 'OFF' || cfg.viewer_control_mode === 'LISTEN')) {
    // Ready for later: the next ON brings this mode back; nothing changes now.
    updateConfig({ last_active_mode: requested });
    newMode = cfg.viewer_control_mode;
    return res.json({ ok: true, mode: newMode, requested, ready: requested });
  } else {
    // Explicit VOTING, JUKEBOX, or RACE — also update last_active_mode
    updateConfig({ viewer_control_mode: requested, last_active_mode: requested });
    newMode = requested;
  }

  const io = req.app.get('io');
  if (io) io.emit('viewerModeChanged', { mode: newMode });

  res.json({ ok: true, mode: newMode, requested });
});

// ============================================================
// POST /api/plugin/queue/clear   (v0.33.249+)
// Empties the request queue, exactly like Clear Queue on the admin's Queue
// page (the recently played list is kept). Used by the "ShowPilot - Clear
// Queue" FPP command, e.g. right before turning viewer control on or off.
// Auth: same Bearer token as other plugin endpoints.
// ============================================================
router.post('/queue/clear', (req, res) => {
  const r = db.prepare(`DELETE FROM jukebox_queue WHERE played = 0`).run();
  console.log(`[queue] cleared by FPP command (${r.changes} request${r.changes === 1 ? '' : 's'})`);
  const io = req.app.get('io');
  if (io) io.emit('queueUpdated');
  res.json({ ok: true, cleared: r.changes });
});

// ============================================================
// POST /api/plugin/cooldowns/clear   (v0.33.287-master.6+, GitHub #105)
// Clears every song's cooldown, like Clear all under Cooling down on the
// admin's Queue page; each song cools down again the next time it plays.
// Used by the "ShowPilot - Clear Cooldowns" FPP command, e.g. at the start
// of a show night so last night's last songs can be requested right away.
// Auth: same Bearer token as other plugin endpoints.
// ============================================================
router.post('/cooldowns/clear', (req, res) => {
  const n = require('../lib/cooldown').clearAll(getConfig());
  console.log(`[cooldown] all cleared by FPP command (${n} song${n === 1 ? '' : 's'} were cooling down)`);
  const io = req.app.get('io');
  if (io) { io.emit('sequencesReordered'); io.emit('queueUpdated'); }
  res.json({ ok: true, cleared: n });
});

// ============================================================
// POST /api/plugin/category   (v0.33.249+)
// Body: { name: "Kids Songs", enabled: true | false }
// Switches a category on or off, exactly like the toggle in the admin's
// Categories list (a schedule, if set, still applies while it's on). Used by
// the "ShowPilot - Enable Category" / "Disable Category" FPP commands so a
// show schedule can open or close a category. Name match ignores case.
// GET /api/plugin/categories lists the names (for the plugin's command help).
// Auth: same Bearer token as other plugin endpoints.
// ============================================================
router.post('/category', (req, res) => {
  const { name, enabled } = req.body || {};
  const clean = String(name || '').trim();
  if (!clean) return res.status(400).json({ error: 'name is required' });
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  const cats = require('../lib/categories');
  const result = cats.setCategoryEnabled(clean, enabled);
  if (result.error) {
    const known = cats.listCategories(getConfig()).map((c) => c.name);
    return res.status(404).json({ error: `No category named "${clean}"`, categories: known });
  }
  const hit = cats.listCategories(getConfig()).find((c) => c.name.toLowerCase() === clean.toLowerCase());
  const canonical = hit ? hit.name : clean;
  console.log(`[category] "${canonical}" switched ${enabled ? 'on' : 'off'} by the show player`);
  const io = req.app.get('io');
  if (io) io.emit('sequencesReordered');
  res.json({ ok: true, name: canonical, enabled });
});

// ============================================================
// Play a song next / now by command (v0.33.288-beta.9+, lib/play-song.js)
// POST /api/plugin/play-song { song } | { category }, when: 'next'|'now'
// → { ok, name, title } or { error }. Used by the plugin's "ShowPilot -
// Play Song Next/Now" and "Play Random From Category Next/Now" commands
// (0.14.39+). GET /api/plugin/play-song/options → { songs, categories } for
// their dropdowns.
// ============================================================
router.post('/play-song', (req, res) => {
  const b = req.body || {};
  const r = require('../lib/play-song').play({ song: b.song, category: b.category, when: b.when });
  if (!r.ok) return res.status(r.code || 400).json({ error: r.error });
  console.log(`[play-song] "${r.name}" (${r.when}) asked for by a show player command`);
  res.json(r);
});
router.get('/play-song/options', (req, res) => {
  res.json(require('../lib/play-song').options());
});

router.get('/categories', (req, res) => {
  const cats = require('../lib/categories');
  res.json({ categories: cats.listCategories(getConfig()).map((c) => ({ name: c.name, enabled: c.enabled ? 1 : 0 })) });
});

// ============================================================
// Viewer page switch by command (v0.33.249+, GitHub #36)
// GET  /api/plugin/viewer-pages        -> { pages: [{ name, active }] }
// POST /api/plugin/viewer-page {name}  -> makes that page live
// Used by the "ShowPilot - Set Viewer Page" command in the FPP plugin and
// other show players. Same effect as Activate in the admin: open viewer
// pages switch live. Names match without regard to capitals.
// ============================================================
router.get('/viewer-pages', (req, res) => {
  const rows = db.prepare('SELECT name, is_active FROM viewer_page_templates ORDER BY name COLLATE NOCASE').all();
  res.json({ pages: rows.map((r) => ({ name: r.name, active: r.is_active ? 1 : 0 })) });
});

router.post('/viewer-page', (req, res) => {
  const clean = String((req.body && req.body.name) || '').trim();
  if (!clean) return res.status(400).json({ error: 'name is required' });
  const rows = db.prepare('SELECT id, name, is_active FROM viewer_page_templates').all();
  const hit = rows.find((r) => r.name === clean) || rows.find((r) => r.name.toLowerCase() === clean.toLowerCase());
  if (!hit) return res.status(404).json({ error: `No viewer page named "${clean}"`, pages: rows.map((r) => r.name) });
  if (!hit.is_active) {
    db.transaction(() => {
      db.prepare('UPDATE viewer_page_templates SET is_active = 0').run();
      db.prepare('UPDATE viewer_page_templates SET is_active = 1 WHERE id = ?').run(hit.id);
    })();
    const io = req.app.get('io');
    if (io) io.emit('viewerTemplateChanged', { templateId: hit.id });
    console.log(`[viewer-page] switched to "${hit.name}" by the show player`);
  }
  res.json({ ok: true, name: hit.name, changed: !hit.is_active });
});

// ============================================================
// Show display layout switch by command (v0.33.290-beta.25+)
// GET  /api/plugin/display-layouts       -> { layouts: [{ name, active }] }
//                                           ("Built-in panels" first)
// POST /api/plugin/display-layout {name, screen?} -> shows that layout on the show
//                                           display ("Built-in panels" for the panels;
//                                           screen: a screen's name or "All screens", beta.23)
// GET  /api/plugin/display-screens      -> { screens: ["Main screen", …, "All screens"] }
// Used by the FPP plugin's "ShowPilot - Set Show Display Layout" command and
// other show players. Screens pick it up on their next poll (2 s). Names
// match without regard to capitals.
// ============================================================
const BUILT_IN_PANELS = 'Built-in panels';
router.get('/display-layouts', (req, res) => {
  const s = require('../lib/show-display').settings();
  const code = s.design === 'code';
  res.json({ layouts: [{ name: BUILT_IN_PANELS, active: code ? 0 : 1 }].concat((s.layouts || []).map((l) => ({ name: l.name, active: code && l.id === s.activeLayout ? 1 : 0 }))) });
});
// Which screen (beta.23): blank or "Main screen" is the main screen (and every
// screen set to "Same as the main screen"), "All screens" is every screen,
// or one screen by its name.
const MAIN_SCREEN = 'Main screen', ALL_SCREENS = 'All screens';
router.get('/display-screens', (req, res) => {
  const s = require('../lib/show-display').settings();
  res.json({ screens: [MAIN_SCREEN].concat((s.screens || []).map((x) => x.name), (s.screens || []).length ? [ALL_SCREENS] : []) });
});
router.post('/display-layout', (req, res) => {
  const sd = require('../lib/show-display');
  const clean = String((req.body && req.body.name) || '').trim();
  const scr = String((req.body && req.body.screen) || '').trim();
  if (!clean) return res.status(400).json({ error: 'name is required' });
  const s = sd.settings();
  const names = [BUILT_IN_PANELS].concat((s.layouts || []).map((l) => l.name));
  const list = s.layouts || [];
  const builtIn = clean.toLowerCase() === BUILT_IN_PANELS.toLowerCase() || /^(panels|built-?in)$/i.test(clean);
  const hit = builtIn ? null : (list.find((l) => l.name === clean) || list.find((l) => l.name.toLowerCase() === clean.toLowerCase()));
  if (!builtIn && !hit) return res.status(404).json({ error: `No show display layout named "${clean}"`, layouts: names });
  const screens = s.screens || [];
  const all = scr.toLowerCase() === ALL_SCREENS.toLowerCase();
  const main = !scr || all || scr.toLowerCase() === MAIN_SCREEN.toLowerCase() || /^main$/i.test(scr);
  const one = main && !all ? null : screens.find((x) => x.name === scr) || screens.find((x) => x.name.toLowerCase() === scr.toLowerCase());
  if (!main && !one) return res.status(404).json({ error: `No show display screen named "${scr}"`, screens: [MAIN_SCREEN].concat(screens.map((x) => x.name), screens.length ? [ALL_SCREENS] : []) });
  const put = {};
  if (main) {
    if (builtIn ? s.design !== 'sections' : !(s.design === 'code' && s.activeLayout === hit.id)) Object.assign(put, builtIn ? { design: 'sections' } : { design: 'code', activeLayout: hit.id });
  }
  const want = builtIn ? 'sections' : hit.id;
  const touch = all ? screens : one ? [one] : [];
  // "All screens": every screen shows it (a screen following the main one
  // keeps following it, which shows it too).
  if (touch.some((x) => (x.layout || 'main') !== want && !(all && (x.layout || 'main') === 'main'))) {
    put.screens = screens.map((x) => touch.includes(x) && !(all && (x.layout || 'main') === 'main') ? { ...x, layout: want } : x);
  }
  const changed = Object.keys(put).length > 0;
  const name = builtIn ? BUILT_IN_PANELS : hit.name;
  if (changed) { sd.save(put); console.log(`[show-display] ${all ? 'all screens' : one ? '"' + one.name + '"' : 'the main screen'} switched to "${name}" by the show player`); }
  res.json({ ok: true, name, screen: all ? ALL_SCREENS : one ? one.name : MAIN_SCREEN, changed });
});

// ============================================================
// Show display on/off and when the show counts as on, by command (beta.22)
// GET  /api/plugin/display-state  -> { enabled, onWhen, onWhenChoices }
// POST /api/plugin/display-state {enabled?: bool, onWhen?: 'playing'|'times'|'on'|'off'}
// Used by the FPP plugin's "ShowPilot - Show Display On/Off" and "ShowPilot -
// Set Show Display Mode" commands. Words FPP users type are accepted too:
// "While songs play", "During show times", "Always on", "Always off".
// ============================================================
const ON_WHEN_WORDS = { 'while songs play': 'playing', 'during show times': 'times', 'show times': 'times', 'always on': 'on', 'always off': 'off' };
router.get('/display-state', (req, res) => {
  const sd = require('../lib/show-display');
  const s = sd.settings();
  res.json({ enabled: s.enabled ? 1 : 0, onWhen: s.onWhen || 'playing', onWhenChoices: ['While songs play', 'During show times', 'Always on', 'Always off'] });
});
router.post('/display-state', (req, res) => {
  const sd = require('../lib/show-display');
  const b = req.body || {};
  const put = {};
  if (b.enabled !== undefined) {
    const v = String(b.enabled).trim().toLowerCase();
    if (!['1', '0', 'true', 'false', 'on', 'off', 'yes', 'no'].includes(v)) return res.status(400).json({ error: 'enabled must be on or off' });
    put.enabled = ['1', 'true', 'on', 'yes'].includes(v);
  }
  if (b.onWhen !== undefined) {
    const v = String(b.onWhen).trim().toLowerCase();
    const w = sd.ON_WHEN.includes(v) ? v : ON_WHEN_WORDS[v];
    if (!w) return res.status(400).json({ error: 'onWhen must be one of: While songs play, During show times, Always on, Always off' });
    put.onWhen = w;
  }
  if (!Object.keys(put).length) return res.status(400).json({ error: 'nothing to change: send enabled and/or onWhen' });
  const was = sd.settings();
  const changed = Object.keys(put).some(k => !!was[k] !== !!put[k] || (k === 'onWhen' && (was.onWhen || 'playing') !== put.onWhen));
  if (changed) { sd.save(put); console.log('[show-display] ' + JSON.stringify(put) + ' by the show player'); }
  const s = sd.settings();
  res.json({ ok: true, enabled: s.enabled ? 1 : 0, onWhen: s.onWhen, changed });
});

// ============================================================
// GET /api/plugin/health
// ============================================================
router.get('/health', (req, res) => {
  res.json({
    serverTime: new Date().toISOString(),
    plugin: pluginStatus,
  });
});

// ============================================================
// AUDIO CACHE — see lib/audio-cache.js for full architecture notes.
// ============================================================
// Plugin pushes audio files to ShowPilot during sync so viewer requests
// can be served from local disk instead of proxying through FPP. This
// scales to many concurrent viewers and dramatically improves audio
// start latency by eliminating the cross-network hop.
//
// Three endpoints:
//   GET  /audio-cache/manifest  — list of hashes ShowPilot already has
//   POST /audio-cache/upload    — upload one file, body is raw bytes
//   POST /audio-cache/link      — associate (mediaName → hash) when
//                                 server already had the file from a
//                                 previous sync
// ============================================================

const audioCache = require('../lib/audio-cache');

// Plugin asks: "what hashes do you already have?" so it can upload only
// what's missing. Returns a flat array — the plugin computes the diff
// against its local file list. Cheap to call, idempotent.
//
// audioEnabled is the master server-side switch that tells the plugin
// whether to bother syncing audio at all. When false, the plugin should
// skip the upload phase entirely (don't even compute hashes — saves
// CPU and disk reads on FPP). The plugin's own "Enable audio sync"
// toggle is a local opt-out; the server's "audio_enabled" is global
// and authoritative. If the server says no, the plugin says no.
router.get('/audio-cache/manifest', (req, res) => {
  const cfg = getConfig();
  const audioEnabled = cfg.audio_enabled !== 0;
  if (!audioEnabled) {
    return res.json({
      audioEnabled: false,
      haveHashes: [],
      fileCount: 0,
      totalBytes: 0,
    });
  }
  const haveHashes = audioCache.getCachedHashes();
  const stats = audioCache.getCacheStats();
  res.json({
    audioEnabled: true,
    haveHashes,
    fileCount: stats.fileCount,
    totalBytes: stats.totalBytes,
  });
});

// Plugin uploads a single file. Query string carries the hash and
// mediaName; body is the raw bytes. We use raw body parsing (not JSON,
// not multipart) to keep the plugin side simple — file bytes go in the
// HTTP body verbatim, no encoding overhead.
//
// Why query string for hash/mediaName? Because the audio body can be
// 5+ MB and we don't want to base64 it into JSON (33% size penalty)
// or wrap it in multipart (more code on both sides for marginal benefit).
//
// Size limit is generous (50MB) — typical 4-min MP3 is 4-5MB but FLAC
// or longer mixes could be larger. Headlining limit is express.json's
// 1mb cap which doesn't apply here because we use express.raw().
router.post(
  '/audio-cache/upload',
  // express.raw with high limit, accepts any content-type. We don't
  // require a specific MIME because FPP could be serving MP3, OGG, FLAC,
  // WAV — whatever the user uploaded to FPP's music dir.
  express.raw({ type: '*/*', limit: '50mb' }),
  (req, res) => {
    // Defense in depth — even if an old plugin hasn't been updated to
    // honor the audioEnabled flag from /manifest, refuse the upload.
    // Admin chose to disable audio for a reason; we don't write 5MB
    // files to disk against their wishes.
    const cfg = getConfig();
    if (cfg.audio_enabled === 0) {
      return res.status(403).json({ error: 'Audio is disabled for this show', audioEnabled: false });
    }
    const claimedHash = String(req.query.hash || '').toLowerCase();
    const mediaName = String(req.query.mediaName || '');
    const mimeType = req.query.mimeType ? String(req.query.mimeType) : (req.headers['content-type'] || 'audio/mpeg');

    if (!audioCache.isValidHash(claimedHash)) {
      return res.status(400).json({ error: 'Invalid hash format' });
    }
    if (!mediaName) {
      return res.status(400).json({ error: 'mediaName required' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Empty body — expected raw audio bytes' });
    }

    try {
      audioCache.storeUploadedFile(req.body, claimedHash, mediaName, mimeType);
      // Also stamp the hash onto every sequence row whose media_name
      // matches. This is the v0.24.3+ many-to-one fix: cache lookup
      // now goes sequence → audio_hash → cache row, so a sequence
      // without audio_hash won't find its file even if the cache row
      // exists. Multiple sequences with the same media_name (e.g.
      // "indoor+outdoor" and "outdoor only" variants of the same song)
      // all get the same hash here and share the cache row cleanly.
      try {
        db.prepare(
          `UPDATE sequences SET audio_hash = ? WHERE media_name = ?`
        ).run(claimedHash, mediaName);
      } catch (e) {
        console.warn('[audio-cache/upload] could not stamp audio_hash on sequences:', e.message);
      }
      res.json({ ok: true, hash: claimedHash, sizeBytes: req.body.length });
    } catch (err) {
      // Hash mismatch is the most likely cause — return a structured error
      // so the plugin can decide whether to retry or skip.
      res.status(400).json({ error: err.message });
    }
  }
);

// Plugin says: "I have this mediaName mapped to this hash, and you
// already told me you have the hash, so just link them." Avoids
// re-uploading bytes we already have. Common case: same audio file
// appears in multiple sequences, or sync runs after a no-op restart.
router.post('/audio-cache/link', (req, res) => {
  const cfg = getConfig();
  if (cfg.audio_enabled === 0) {
    return res.status(403).json({ error: 'Audio is disabled for this show', audioEnabled: false });
  }
  const { mediaName, hash } = req.body || {};
  if (!hash || !audioCache.isValidHash(String(hash).toLowerCase())) {
    return res.status(400).json({ error: 'Invalid hash format' });
  }
  if (!mediaName) {
    return res.status(400).json({ error: 'mediaName required' });
  }
  try {
    const lowerHash = String(hash).toLowerCase();
    audioCache.linkMediaNameToHash(String(mediaName), lowerHash);
    // Stamp this hash onto every sequence row matching the media_name —
    // see /audio-cache/upload for the rationale. Defensive update
    // covers the case where two FPP sequences share the same audio
    // filename, AND the case where a sequence's media_name was just
    // renamed (the new name maps to the same bytes as before).
    try {
      db.prepare(
        `UPDATE sequences SET audio_hash = ? WHERE media_name = ?`
      ).run(lowerHash, String(mediaName));
    } catch (e) {
      console.warn('[audio-cache/link] could not stamp audio_hash on sequences:', e.message);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Plugin can ask us to clean up cache entries for media files that no
// longer correspond to any sequence. Useful at end of sync to keep
// the cache from growing forever.
router.post('/audio-cache/prune', (req, res) => {
  const removed = audioCache.pruneOrphanedHashes();
  res.json({ ok: true, removed });
});

module.exports = router;
module.exports.pluginStatus = pluginStatus;
module.exports.getLivePosition = getLivePosition;
