// ============================================================
// Plugin clock (v0.33.288-beta.17)
// ============================================================
// When did the show player actually read the position it just sent?
//
// Positions used to be stamped with the time they ARRIVED here. On the same
// network that's the same moment, but over the internet (a hosted show, or
// an FPP elsewhere) the report can take a few hundred milliseconds, and that
// trip varied report to report, so phones followed a position that was a
// little stale and jumped as faster reports came in.
//
// The plugin (0.14.43+) now sends `at`: its own clock (epoch ms) when it read
// FPP's status, plus `rttMs`, its last round trip to this server. Here:
//
//   diff = arrival - at = (our clock - its clock) + one-way trip
//
// The smallest diff over the last minute is the clock difference plus the
// quickest trip; half the smallest round trip estimates that trip. So
//
//   clock difference ≈ min(diff) - min(rtt) / 2
//   read time (our clock) = at + clock difference
//
// Guards: the result is never later than the arrival, never more than
// MAX_STALE_MS before it (a report that old is treated as arriving now),
// and an `at` that is missing, not a number, or more than a day off is
// ignored (arrival time, as before). A clock step on the player (NTP fixing
// it) shows as diffs far from the window's: the window starts over.
// ============================================================
'use strict';

const WINDOW_MS = 60000;
const MAX_SAMPLES = 120;
const MAX_STALE_MS = 3000;
const STEP_MS = 2000;

let samples = [];  // { recv, diff, rtt }

function reset() { samples = []; }

// Returns { readAt, method } where readAt is in this server's clock (ms).
function readTime(at, rttMs, recv = Date.now()) {
  const a = Number(at);
  if (!Number.isFinite(a) || Math.abs(recv - a) > 86400000) return { readAt: recv, method: 'arrival' };
  const diff = recv - a;
  const rtt = Number(rttMs);
  samples = samples.filter((s) => recv - s.recv <= WINDOW_MS);
  if (samples.length) {
    const minDiff = Math.min(...samples.map((s) => s.diff));
    // The player's clock stepped (or ours did): what we learned no longer holds.
    if (diff < minDiff - STEP_MS || diff > minDiff + STEP_MS * 5) samples = [];
  }
  samples.push({ recv, diff, rtt: Number.isFinite(rtt) && rtt > 0 && rtt < 10000 ? rtt : null });
  if (samples.length > MAX_SAMPLES) samples.shift();

  const minDiff = Math.min(...samples.map((s) => s.diff));
  const rtts = samples.map((s) => s.rtt).filter((v) => v !== null);
  const oneWay = rtts.length ? Math.min(...rtts) / 2 : 0;
  let readAt = a + (minDiff - oneWay);
  if (readAt > recv) readAt = recv;
  if (recv - readAt > MAX_STALE_MS) readAt = recv;
  return { readAt: Math.round(readAt), method: 'player-clock' };
}

function info() {
  if (!samples.length) return null;
  const minDiff = Math.min(...samples.map((s) => s.diff));
  const rtts = samples.map((s) => s.rtt).filter((v) => v !== null);
  return { samples: samples.length, minDiffMs: minDiff, minRttMs: rtts.length ? Math.min(...rtts) : null };
}

module.exports = { readTime, reset, info, _consts: { WINDOW_MS, MAX_STALE_MS, STEP_MS } };
