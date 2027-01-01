// ============================================================
// ShowPilot — Remote Falcon Compatibility Layer
//
// Provides the global functions that RF-style templates expect
// to call from inline onclick handlers, mapped to ShowPilot's
// real API. Also handles showing the standard error message divs
// RF templates include (requestSuccessful, alreadyVoted, etc.)
// ============================================================

(function () {
  'use strict';

  const boot = window.__SHOWPILOT__ || {};

  // ---- Viewer problems (v0.33.287-master.19) ----
  // Short, anonymous reports of things that went wrong on this phone, so
  // the show owner sees them in the server log and in Send to support:
  // audio that didn't start, wouldn't load, stopped by itself, stayed out
  // of sync, a failed clock sync, page errors. Kind, song and a short
  // detail only; the server adds the phone type from the browser. At most
  // 3 of the same kind per page, 15 in all.
  const spProblemCounts = {};
  let spProblemTotal = 0;
  function spReportProblem(kind, song, detail) {
    try {
      if (spProblemTotal >= 15) return;
      const n = (spProblemCounts[kind] || 0) + 1;
      if (n > 3) return;
      spProblemCounts[kind] = n;
      spProblemTotal++;
      const body = JSON.stringify({
        kind: String(kind).slice(0, 40),
        song: song ? String(song).slice(0, 120) : '',
        detail: detail ? String(detail).slice(0, 200) : '',
        hidden: document.hidden ? 1 : 0,
      });
      if (navigator.sendBeacon && navigator.sendBeacon('/api/viewer-problem', new Blob([body], { type: 'application/json' }))) return;
      fetch('/api/viewer-problem', { method: 'POST', credentials: 'include', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
    } catch (_) { /* never let reporting break the page */ }
  }
  window.__spReportProblem = spReportProblem;
  // Page errors (a broken custom template, a script that failed). Only the
  // message, file name and line: no page contents.
  window.addEventListener('error', (ev) => {
    if (!ev || !ev.message || ev.message === 'Script error.') return;
    const file = String(ev.filename || '').split('?')[0].split('/').pop() || 'page';
    spReportProblem('page-error', '', ev.message + ' (' + file + ':' + (ev.lineno || 0) + ')');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev && ev.reason;
    const msg = r && (r.message || (typeof r === 'string' ? r : ''));
    if (!msg || /abort|NotAllowedError|play\(\) request was interrupted/i.test(msg)) return;
    spReportProblem('page-error', '', 'unhandled: ' + msg);
  });

  let cachedLocation = null;
  let hasVoted = false;
  // Vote shifting (v0.32.6+): when allowVoteChange is true, a user who has
  // already voted can click another song to switch. Track which song they
  // last voted for so we can no-op a click on the same one and show
  // friendlier feedback ("Vote changed" vs. "Vote cast").
  // allowVoteChange is read from boot first and refreshed on every /api/state.
  let votedFor = null;
  let allowVoteChange = !!boot.allowVoteChange;
  // Last-known voting round id, refreshed on every /api/state response.
  // When this changes (server advanced past our vote), we clear hasVoted
  // so the user can vote in the new round. Backup mechanism for
  // voteReset socket events that may be missed on mobile when the
  // socket dies during backgrounding.
  let lastKnownRoundId = null;
  // Show name as last seen from the server. When this changes, we update
  // document.title — but only if the title currently matches what we last
  // saw, so a template that hard-coded its own <title> isn't stomped on.
  let lastKnownShowName = null;
  // Tiebreak state — separate from main-round vote tracking. A user who
  // voted in the main round can still cast a tiebreak vote; this flag
  // tracks the latter independently.
  let hasTiebreakVoted = false;
  // Active tiebreak metadata. Populated by socket event 'tiebreakStarted'
  // OR by /api/state when reconnecting mid-tiebreak (page reload during
  // a tiebreak window). Null when no tiebreak is in progress.
  let tiebreakState = null; // { candidates: [{sequenceName,...}], deadline_ms }
  let tiebreakCountdownTimer = null;

  // Now-playing timer (v0.32.9+).
  // RF compatibility: implements the {NOW_PLAYING_TIMER} placeholder
  // (countdown of remaining time in the current sequence). The renderer
  // emits <span data-showpilot-timer> elements with initial server-computed
  // text; this code ticks them client-side once a second. State is the
  // server-anchored start time + duration. When either is missing, the
  // ticker writes --:--; once remaining hits zero, it writes 0:00 and
  // stops updating until /api/state reports a new song.
  //
  // We deliberately do NOT use the audio engine's clock-sync (clockOffset)
  // here. The timer ticks at second granularity; sub-second sync isn't
  // visible. Avoiding the dependency keeps this code module-isolated and
  // works even when audio is disabled.
  let timerStartedAtMs = null;     // ms epoch when the song started (server's clock)
  let timerDurationSec = null;     // seconds, total length
  let timerInterval = null;        // setInterval handle
  // v0.33.206: estimated (server clock − this device's clock), from the
  // serverNowMs in /api/state responses. Keeps {NOW_PLAYING_TIMER} and the
  // progress bar right on phones whose clock is off. Lowest-round-trip
  // sample of the last few polls wins (least network asymmetry).
  let viewerClockOffsetMs = 0;
  let clockSamples = [];           // [{ rtt, offset }]
  let pageSock = null;             // the page's live connection (see warmTiming in the player)

  // ---- Small covers (lib/cover-small.js) ----
  // The song list asks for covers 240 pixels wide. A template that shows them
  // bigger than that looks sharp on gets the full ones: before they load
  // where that's known already, or else as soon as a small one is in.
  function smallCover(url) { return /^\/covers\/[\w-]+\.jpe?g\?v=\d+$/i.test(url || '') ? url + '&w=240' : url; }
  function sharpCover(img) {
    const src = img.getAttribute && img.getAttribute('src');
    if (!src || !/^\/covers\/.*&w=240$/.test(src)) return;
    const fit = Math.max(img.clientWidth, img.clientHeight) * Math.min(3, window.devicePixelRatio || 1);
    if (fit > 280) img.setAttribute('src', src.slice(0, -6));
  }
  const sharpCovers = () => document.querySelectorAll('img[src$="&w=240"]').forEach(sharpCover);
  document.addEventListener('load', (e) => { if (e.target && e.target.tagName === 'IMG') sharpCover(e.target); }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sharpCovers); else sharpCovers();
  { let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(sharpCovers, 300); }); }
  function serverNowMs() { return Date.now() + viewerClockOffsetMs; }
  // Rough seed from the page's bootstrap (off by however long the page took
  // to arrive); the first /api/state poll replaces it with a timed sample.
  if (typeof boot.serverNowMs === 'number' && isFinite(boot.serverNowMs)) {
    viewerClockOffsetMs = boot.serverNowMs - Date.now();
  }
  function noteServerTime(serverMs, sentAt, receivedAt) {
    if (typeof serverMs !== 'number' || !isFinite(serverMs)) return;
    const rtt = receivedAt - sentAt;
    if (!(rtt >= 0) || rtt > 10000) return;
    clockSamples.push({ rtt, offset: serverMs - (sentAt + receivedAt) / 2 });
    if (clockSamples.length > 8) clockSamples.shift();
    let best = clockSamples[0];
    for (const c of clockSamples) if (c.rtt < best.rtt) best = c;
    viewerClockOffsetMs = best.offset;
  }

  // ======= Error/success message helpers =======
  // RF templates include divs with these IDs; we show the appropriate one.
  // Vote-specific success goes to #voteSuccessful when present (so templates
  // can word it differently from the jukebox "Successfully Added"); falls
  // back to #requestSuccessful for templates that don't define a separate
  // vote message. This keeps backward compatibility with all imported RF
  // templates while letting newer templates differentiate the two flows.
  const MSG_IDS = {
    success: 'requestSuccessful',
    voteSuccess: 'voteSuccessful',
    invalidLocation: 'invalidLocation',
    invalidLocationCode: 'invalidLocationCode',
    failed: 'requestFailed',
    alreadyQueued: 'requestPlaying',
    // v0.33.264: the viewer already has as many requests waiting as the show
    // allows. Remote Falcon's templates call this #alreadyRequested; without
    // one, #requestFailed shows the server's sentence.
    alreadyRequested: 'alreadyRequested',
    // Remote Falcon's "song not available right now" box, used for
    // cooldowns when a page has no #songCooldown (v0.33.264).
    sequenceUnavailable: 'sequenceUnavailable',
    queueFull: 'queueFull',
    alreadyVoted: 'alreadyVoted',
    songPlaying: 'songPlaying',
    songNextUp:  'songNextUp',
    // A visitor removed their own request. Templates can add their own
    // <div id="cancelSuccessful">; without one, #requestSuccessful shows
    // "Your request was removed."
    cancelSuccess: 'cancelSuccessful',
    // v0.33.258: a song that's cooling down. Templates can add their own
    // <div id="songCooldown">; an element inside it with
    // data-showpilot-cooldown-text gets "after 3 more songs". Without one,
    // #requestFailed shows the server's sentence.
    songCooldown: 'songCooldown',
  };

  function showMessage(id, durationMs, textOverride, fallbackText) {
    let el = document.getElementById(id);
    let usedFallback = false;
    // Fallback: if a vote-specific success isn't defined in this template,
    // use the generic success element. Some templates only have one.
    if (!el && id === MSG_IDS.voteSuccess) {
      el = document.getElementById(MSG_IDS.success);
      usedFallback = true;
    }
    // Fallback: if a specific error element isn't in this template (e.g. code-mode
    // or imported RF templates that predate these IDs), show #requestFailed with
    // the actual server error text so the user gets a meaningful message.
    if (!el && fallbackText) {
      el = document.getElementById(MSG_IDS.failed);
      if (el) textOverride = fallbackText;
    }
    if (!el) {
      console.warn('[ShowPilot] no element with id', id, '— message could not be displayed');
      return;
    }
    // If we fell back from voteSuccess to requestSuccess, override the
    // text so the user doesn't see jukebox wording ("Successfully Added")
    // for a vote action. We stash the original HTML the first time we
    // override so the element returns to its original wording for
    // subsequent jukebox successes (templates may use the same element
    // for both, just changing wording per-action).
    //
    // Templates with their own #voteSuccessful div get whatever wording
    // they put inside it; this only kicks in for templates that don't
    // define one. textOverride lets callers pass custom wording too.
    const desiredText = textOverride || (
      (id === MSG_IDS.voteSuccess || (usedFallback && id === MSG_IDS.voteSuccess))
        ? 'You\'ve Successfully Voted! 🗳️'
        : null
    );
    if (desiredText) {
      if (!el.__showpilotOriginalHtml) {
        el.__showpilotOriginalHtml = el.innerHTML;
      }
      el.textContent = desiredText;
    } else if (el.__showpilotOriginalHtml) {
      // Restore original wording for non-vote uses of the same element
      el.innerHTML = el.__showpilotOriginalHtml;
    }
    el.style.display = 'block';
    // Tap-to-dismiss: most templates style these as floating overlays
    // with cursor: pointer, but no actual click handler. Add one so
    // users who tap the message can dismiss it immediately rather than
    // wait for the timeout. Idempotent — set once per element.
    if (!el.__showpilotDismissBound) {
      el.addEventListener('click', () => { el.style.display = 'none'; });
      el.__showpilotDismissBound = true;
    }
    if (el.__showpilotHideTimer) clearTimeout(el.__showpilotHideTimer);
    el.__showpilotHideTimer = setTimeout(() => {
      el.style.display = 'none';
    }, durationMs || 3000);
  }

  // #songCooldown when the page has one, else Remote Falcon's
  // #sequenceUnavailable; showMessage falls back to #requestFailed after that.
  function cooldownMsgId() {
    if (document.getElementById(MSG_IDS.songCooldown)) return MSG_IDS.songCooldown;
    if (document.getElementById(MSG_IDS.sequenceUnavailable)) return MSG_IDS.sequenceUnavailable;
    return MSG_IDS.songCooldown;
  }

  function mapErrorToId(error, data) {
    // Server explicitly flags code failures (v0.33.24+) — use the dedicated toast.
    if (data && data.invalidLocationCode) return MSG_IDS.invalidLocationCode;
    if (data && data.cooldown) return cooldownMsgId();
    if (data && data.viewerLimit) return MSG_IDS.alreadyRequested;
    if (data && data.sequenceLimit) return MSG_IDS.alreadyQueued;
    const msg = (error || '').toLowerCase();
    if (msg.startsWith('you already have')) return MSG_IDS.alreadyRequested;
    if (msg.includes('requested the maximum number')) return MSG_IDS.alreadyQueued;
    if (/(miles?|km) of the show/.test(msg)) return MSG_IDS.invalidLocation;
    if (msg.includes('access code')) return MSG_IDS.invalidLocationCode;
    if (msg.includes('location')) return MSG_IDS.invalidLocation;
    if (msg.includes('already voted')) return MSG_IDS.alreadyVoted;
    if (msg.includes('already') && (msg.includes('request') || msg.includes('queue'))) return MSG_IDS.alreadyQueued;
    if (msg.includes('queue is full') || msg.includes('full')) return MSG_IDS.queueFull;
    if (msg.includes('playing right now')) return MSG_IDS.songPlaying;
    if (msg.includes('already up next')) return MSG_IDS.songNextUp;
    return MSG_IDS.failed;
  }

  // ======= Now-playing timer ({NOW_PLAYING_TIMER}) =======
  // Format remaining seconds as m:ss. Negative/NaN → 0:00 (timer expired).
  // null → --:-- (no song or duration unknown). Matches RF's display.
  function formatTimerText(remainingSec) {
    if (remainingSec === null || !isFinite(remainingSec)) return '--:--';
    const sec = Math.max(0, Math.floor(remainingSec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  // Update every <span data-showpilot-timer> on the page with the current
  // remaining-time text. Called from the 1-second interval AND once
  // immediately on each /api/state poll (in case the song changed and the
  // tick is up to a second away from firing). Idempotent.
  function paintTimer() {
    const els = document.querySelectorAll('[data-showpilot-timer]');
    const bars = document.querySelectorAll('[data-showpilot-progress]');
    if (!els.length && !bars.length) return; // nothing on the page to update
    let text;
    let frac = null;
    if (timerStartedAtMs === null || timerDurationSec === null) {
      text = '--:--';
    } else {
      const elapsedSec = (serverNowMs() - timerStartedAtMs) / 1000;
      text = formatTimerText(timerDurationSec - elapsedSec);
      frac = Math.min(1, Math.max(0, elapsedSec / timerDurationSec));
    }
    els.forEach(el => { if (el.textContent !== text) el.textContent = text; });
    // Progress bars (v0.33.206+): fixed bar and {NOW_PLAYING_PROGRESS}.
    bars.forEach(bar => {
      bar.classList.toggle('sp-progress--idle', frac === null);
      const fill = bar.querySelector('.sp-progress-fill');
      if (fill) fill.style.width = (frac === null ? 0 : Math.round(frac * 1000) / 10) + '%';
      const tEl = bar.querySelector('[data-showpilot-progress-time]');
      if (tEl && tEl.textContent !== text) tEl.textContent = text;
      bar.setAttribute('aria-valuenow', frac === null ? '0' : String(Math.round(frac * 100)));
    });
    if (typeof placeProgressBar === 'function') placeProgressBar();
  }

  // ======= Song progress bar (v0.33.206+, placement v0.33.207+) =======
  // Admin setting: a slim bar with time left on every viewer page regardless
  // of template. Placement:
  //   'player' (default) — sits on the top edge of the Listen-on-Phone player
  //       while it's open; when the player is closed/minimized (or the build
  //       has no player, e.g. ShowPilot-Lite) it sits on the bottom edge of
  //       the screen instead.
  //   'top' — a strip across the top of the screen (stored 'screen-top').
  // Color: the admin override if set, else the player's theme accent
  // (--of-border of an of-theme-* decoration), else a light default. Custom
  // player colors only change the background (--of-border stays a faint
  // default), so they fall through to the light default.
  // Templates can instead place {NOW_PLAYING_PROGRESS}; both share
  // paintTimer() and the CSS below (overridable: .sp-progress,
  // .sp-progress-track, .sp-progress-fill, .sp-progress-time,
  // --sp-progress-color).
  let lastProgressCfgKey = null;
  let progressCfg = null;
  function ensureProgressStyles() {
    if (document.getElementById('sp-progress-styles')) return;
    const st = document.createElement('style');
    st.id = 'sp-progress-styles';
    st.textContent =
      '.sp-progress{--sp-progress-color:#f5f5f5;display:flex;align-items:center;gap:10px;box-sizing:border-box;' +
        'font:600 13px/1 system-ui,-apple-system,sans-serif;font-variant-numeric:tabular-nums;color:#fff;transition:opacity .3s}' +
      '.sp-progress-track{flex:1;height:6px;border-radius:999px;background:rgba(255,255,255,.22);overflow:hidden}' +
      '.sp-progress-fill{height:100%;width:0;border-radius:999px;background:var(--sp-progress-color);transition:width 1s linear}' +
      '.sp-progress--idle{opacity:0}' +
      '.sp-progress--inline{width:100%;color:inherit}' +
      '.sp-progress--inline .sp-progress-track{background:rgba(127,127,127,.3)}' +
      // Top-of-screen strip
      '.sp-progress--fixed{position:fixed;left:0;right:0;z-index:9990;padding:8px 14px;pointer-events:none;' +
        'background:rgba(10,10,14,.72);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}' +
      '.sp-progress--top{top:0;padding-top:calc(8px + env(safe-area-inset-top,0px))}' +
      '.sp-progress--fixed.sp-progress--no-time{padding-top:0;padding-bottom:0;background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none}' +
      '.sp-progress--fixed.sp-progress--no-time .sp-progress-track{height:4px;border-radius:0;background:rgba(127,127,127,.25)}' +
      '.sp-progress--fixed.sp-progress--no-time .sp-progress-fill{border-radius:0}' +
      // Edge bar: on the player's top edge, or the screen's bottom edge
      '.sp-progress--edge{left:0;right:0;height:4px;padding:0;pointer-events:none;display:block}' +
      '.sp-progress--edge .sp-progress-track{height:4px;border-radius:0;background:rgba(127,127,127,.28)}' +
      '.sp-progress--edge .sp-progress-fill{border-radius:0}' +
      '.sp-progress--edge .sp-progress-time{position:absolute;bottom:calc(100% + 6px);padding:4px 9px;border-radius:999px;' +
        'font-size:12px;background:rgba(10,10,14,.78);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}' +
      '.sp-progress--onplayer{position:absolute;top:0;z-index:3}' +
      '.sp-progress--onplayer .sp-progress-time{left:12px}' +
      '.sp-progress--screenbottom{position:fixed;bottom:env(safe-area-inset-bottom,0px);z-index:9990}' +
      '.sp-progress--screenbottom .sp-progress-time{left:10px}' +
      '.sp-progress--no-time .sp-progress-time{display:none}' +
      '@media (prefers-reduced-motion:reduce){.sp-progress-fill{transition:none}}';
    document.head.appendChild(st);
  }
  // The player's theme accent, or '' when no decoration theme is active.
  function playerThemeColor() {
    const panel = document.getElementById('of-listen-panel');
    if (!panel || !/(^|\s)of-theme-/.test(panel.className)) return '';
    try { return (getComputedStyle(panel).getPropertyValue('--of-border') || '').trim(); } catch (_) { return ''; }
  }
  function playerIsOpen() {
    const panel = document.getElementById('of-listen-panel');
    return !!(panel && panel.style.display !== 'none' && panel.style.transform !== 'translateY(100%)');
  }
  // Put the bar in the right place and color. Cheap; runs every paint tick
  // and on player open/close/theme events.
  function placeProgressBar() {
    const cfg = progressCfg;
    const bar = document.getElementById('sp-progress-fixed');
    const color = (cfg && cfg.color) || playerThemeColor();
    document.querySelectorAll('[data-showpilot-progress]').forEach(el => {
      if (color) {
        if (el.style.getPropertyValue('--sp-progress-color') !== color) el.style.setProperty('--sp-progress-color', color);
      } else if (el.style.getPropertyValue('--sp-progress-color')) {
        el.style.removeProperty('--sp-progress-color');
      }
    });
    if (!bar || !cfg) return;
    const idle = bar.classList.contains('sp-progress--idle') ? ' sp-progress--idle' : '';
    const noTime = cfg.showTime ? '' : ' sp-progress--no-time';
    let placement, parent;
    if (cfg.position === 'top') {
      placement = 'sp-progress--fixed sp-progress--top';
      parent = document.body;
    } else if (playerIsOpen()) {
      placement = 'sp-progress--edge sp-progress--onplayer';
      parent = document.getElementById('of-listen-panel');
    } else {
      placement = 'sp-progress--edge sp-progress--screenbottom';
      parent = document.body;
    }
    if (bar.parentNode !== parent) parent.appendChild(bar);
    const cls = 'sp-progress ' + placement + noTime + idle;
    if (bar.className !== cls) bar.className = cls;
  }
  window.addEventListener('showpilot:player-mode', () => placeProgressBar());
  window.addEventListener('showpilot:player-theme', () => placeProgressBar());

  // ---- Listen-on-Phone launcher colors (v0.33.249+) ----
  // Admin colors ({bg, fg}, each '#rrggbb' or '') arrive in the bootstrap and
  // every /api/state poll. They're set as --sp-launcher-bg / --sp-launcher-fg
  // on #of-listen-btn itself; the button's styles read those variables with
  // the built-in red / white as fallback. An empty value removes the inline
  // variable, so a template's own --sp-launcher-* (e.g. on :root) applies.
  let launcherColorCfg = null;
  let lastLauncherColorKey = '';
  function applyLauncherColors(cfg) {
    if (cfg && typeof cfg === 'object') launcherColorCfg = cfg;
    const c = launcherColorCfg;
    const btn = document.getElementById('of-listen-btn');
    if (!c || !btn) return;
    const key = (c.bg || '') + '|' + (c.fg || '');
    if (key === lastLauncherColorKey && btn.dataset.spLauncherColors === key) return;
    lastLauncherColorKey = key;
    btn.dataset.spLauncherColors = key;
    const hex = /^#[0-9a-f]{6}$/i;
    if (hex.test(c.bg || '')) btn.style.setProperty('--sp-launcher-bg', c.bg);
    else btn.style.removeProperty('--sp-launcher-bg');
    if (hex.test(c.fg || '')) btn.style.setProperty('--sp-launcher-fg', c.fg);
    else btn.style.removeProperty('--sp-launcher-fg');
    try { window.dispatchEvent(new CustomEvent('showpilot:launcher-style')); } catch (_) {}
  }

  // ---- Visitor messages (v0.33.250+) ----
  // {MESSAGE_BOX} renders form[data-showpilot-message-box]; the optional
  // {message-dynamic-container} marks [data-showpilot-container="messages"].
  // Both are shown only while messages are open ({enabled, open, maxLength}
  // from the bootstrap and every /api/state poll). Sending goes through
  // buildBody(), so the access code / GPS checks match voting and requests.
  // Results: the box's own status line always, plus the template's
  // #messageSent / #messageFailed / #messageTooSoon when it has them.
  let messagesCfg = null;
  function applyMessagesState(m) {
    if (!m || typeof m !== 'object') return;
    messagesCfg = m;
    const open = !!(m.enabled && m.open);
    document.querySelectorAll('[data-showpilot-container="messages"], form[data-showpilot-message-box]').forEach(el => {
      if (open) el.removeAttribute('hidden'); else el.setAttribute('hidden', '');
    });
    const max = Number(m.maxLength) || 280;
    const hex = /^#[0-9a-f]{6}$/i;
    document.querySelectorAll('form[data-showpilot-message-box]').forEach(form => {
      const ta = form.querySelector('.sp-message-text');
      if (ta && String(ta.maxLength) !== String(max)) { ta.maxLength = max; updateMessageCount(form); }
      // Admin accent color: set on the form only when chosen, so a template's
      // own --sp-message-accent applies otherwise.
      if (m.customAccent && hex.test(m.accent || '') && hex.test(m.accentText || '')) {
        form.style.setProperty('--sp-message-accent', m.accent);
        form.style.setProperty('--sp-message-accent-text', m.accentText);
      } else if ('customAccent' in m) {
        form.style.removeProperty('--sp-message-accent');
        form.style.removeProperty('--sp-message-accent-text');
      }
      form.setAttribute('data-sp-theme', m.theme === 'light' ? 'light' : 'dark'); // box style (v0.33.254+)
      // Message wall on/off (v0.33.252+): the "show my message" box and the
      // matching sub-heading.
      const wallOn = !!(m.wall && m.wall.enabled);
      form.querySelectorAll('.sp-message-public, [data-sp-sub-public]').forEach(el => { el.hidden = !wallOn; });
      form.querySelectorAll('[data-sp-sub-private]').forEach(el => { el.hidden = wallOn; });
    });
    renderMessageWalls(m);
  }
  // ---- Message wall (v0.33.252+) ----
  // Same markup as lib/visitor-messages.js wallHtml(), built with DOM APIs
  // (textContent) so visitor text can never become markup.
  const WALL_STYLES = ['cards', 'bubbles', 'ticker'];
  const wallSeenIds = new Set();
  let wallFirstPaint = true;
  function wallTimeAgo(iso) {
    const ms = Date.parse(iso || '');
    if (!Number.isFinite(ms)) return '';
    const s = Math.max(0, Math.round((serverNowMs() - ms) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' hr ago';
    const d = new Date(ms);
    return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()] + ' ' + d.getDate();
  }
  function wallHue(name) {
    let h = 0;
    const s = String(name || '?');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  function wallItemEl(m, isNew) {
    const li = document.createElement('li');
    li.className = 'sp-wall-item' + (isNew ? ' sp-wall-new' : '');
    li.dataset.id = String(m.id);
    const av = document.createElement('span');
    av.className = 'sp-wall-avatar';
    av.setAttribute('aria-hidden', 'true');
    av.style.setProperty('--sp-wall-hue', String(wallHue(m.name)));
    av.textContent = (String(m.name || '♥').trim().charAt(0).toUpperCase()) || '♥';
    const body = document.createElement('div');
    body.className = 'sp-wall-body';
    const text = document.createElement('div');
    text.className = 'sp-wall-text';
    text.textContent = m.message || '';
    const meta = document.createElement('div');
    meta.className = 'sp-wall-meta';
    const nm = document.createElement('span');
    nm.className = 'sp-wall-name';
    nm.textContent = m.name || 'A visitor';
    const tm = document.createElement('time');
    tm.className = 'sp-wall-time';
    tm.setAttribute('datetime', m.at || '');
    tm.textContent = wallTimeAgo(m.at);
    meta.appendChild(nm); meta.appendChild(tm);
    body.appendChild(text); body.appendChild(meta);
    li.appendChild(av); li.appendChild(body);
    return li;
  }
  function renderMessageWalls(m) {
    const walls = document.querySelectorAll('[data-showpilot-message-wall]');
    if (!walls.length) return;
    const w = (m && m.wall) || {};
    const items = Array.isArray(w.items) ? w.items : [];
    const style = WALL_STYLES.indexOf(w.style) !== -1 ? w.style : 'cards';
    const key = style + '|' + items.map(i => i.id).join(',');
    const hex = /^#[0-9a-f]{6}$/i;
    walls.forEach(wall => {
      if (m.customAccent && hex.test(m.accent || '') && hex.test(m.accentText || '')) {
        wall.style.setProperty('--sp-message-accent', m.accent);
        wall.style.setProperty('--sp-message-accent-text', m.accentText);
      } else if ('customAccent' in m) {
        wall.style.removeProperty('--sp-message-accent');
        wall.style.removeProperty('--sp-message-accent-text');
      }
      wall.hidden = !(w.enabled && items.length);
      wall.setAttribute('data-sp-theme', m.theme === 'light' ? 'light' : 'dark');
      if (wall.dataset.spWallKey === key) return;
      wall.dataset.spWallKey = key;
      wall.setAttribute('data-style', style);
      const track = wall.querySelector('.sp-wall-track');
      if (!track) return;
      track.textContent = '';
      const ul = document.createElement('ul');
      ul.className = 'sp-wall-list';
      items.forEach(it => ul.appendChild(wallItemEl(it, !wallFirstPaint && !wallSeenIds.has(it.id))));
      track.appendChild(ul);
      if (style === 'ticker' && items.length) {
        const dup = ul.cloneNode(true);
        dup.classList.add('sp-wall-list--dup');
        dup.setAttribute('aria-hidden', 'true');
        track.appendChild(dup);
        // Same reading speed whatever the length: about 6 characters a second.
        const chars = items.reduce((n, it) => n + String(it.message || '').length + String(it.name || '').length + 8, 0);
        wall.style.setProperty('--sp-wall-duration', Math.max(18, Math.round(chars / 6)) + 's');
      }
    });
    items.forEach(it => wallSeenIds.add(it.id));
    wallFirstPaint = false;
  }
  // Keep "5 min ago" current.
  setInterval(() => {
    document.querySelectorAll('[data-showpilot-message-wall] time.sp-wall-time').forEach(t => {
      t.textContent = wallTimeAgo(t.getAttribute('datetime'));
    });
  }, 30000);

  function updateMessageCount(form) {
    const ta = form.querySelector('.sp-message-text');
    const cnt = form.querySelector('.sp-message-count');
    if (!ta || !cnt) return;
    const max = ta.maxLength > 0 ? ta.maxLength : ((messagesCfg && messagesCfg.maxLength) || 280);
    cnt.textContent = ta.value.length + '/' + max;
    if (ta.value.length >= max * 0.9) cnt.setAttribute('data-near', ''); else cnt.removeAttribute('data-near');
  }
  function setMessageStatus(form, text, kind) {
    const st = form.querySelector('.sp-message-status');
    if (!st) return;
    st.textContent = text || '';
    st.setAttribute('data-kind', kind || '');
  }
  function showTemplateMessage(id, text) {
    if (!document.getElementById(id)) return;
    showMessage(id, 5000, text || null);
  }
  async function sendVisitorMessage(form) {
    const ta = form.querySelector('.sp-message-text');
    const nameEl = form.querySelector('.sp-message-name');
    const btn = form.querySelector('.sp-message-send');
    const text = ta ? ta.value.trim() : '';
    if (!text) { setMessageStatus(form, 'Please type a message first.', 'error'); if (ta) ta.focus(); return; }
    if (form.__spSending) return;
    form.__spSending = true;
    if (btn) btn.disabled = true;
    setMessageStatus(form, 'Sending…', '');
    try {
      let body;
      try {
        const pub = form.querySelector('.sp-message-public');
        const pubBox = pub && !pub.hidden ? pub.querySelector('input[type="checkbox"]') : null;
        body = await buildBody({ message: text, name: nameEl ? nameEl.value.trim() : '', public: !!(pubBox && pubBox.checked) });
      } catch (e) {
        setMessageStatus(form, (e && e.help) || 'Location is needed to send a message.', 'error');
        return;
      }
      const r = await postJson('/api/message', body);
      if (r.ok) {
        if (ta) ta.value = '';
        updateMessageCount(form);
        setMessageStatus(form,
          r.data && r.data.onWall ? 'Thanks! Your message is on the page.'
            : r.data && r.data.needsApproval ? "Thanks! Your message was sent. It'll appear on the page once the show approves it."
            : 'Thanks! Your message was sent to the show.', 'ok');
        if (r.data && r.data.onWall) refreshState();
        form.classList.remove('sp-message-sent');
        void form.offsetWidth; // restart the animation
        form.classList.add('sp-message-sent');
        showTemplateMessage('messageSent');
        return;
      }
      const err = (r.data && r.data.error) || 'Your message could not be sent.';
      setMessageStatus(form, err, 'error');
      const reason = r.data && r.data.reason;
      if (reason === 'tooSoon') showTemplateMessage('messageTooSoon', err);
      else if (reason === 'location') showMessage(mapErrorToId(err, r.data), 6000, null, err);
      else showTemplateMessage('messageFailed', err);
      if (reason === 'closed') refreshState();
    } catch (_) {
      setMessageStatus(form, 'Your message could not be sent. Please try again.', 'error');
      showTemplateMessage('messageFailed');
    } finally {
      form.__spSending = false;
      if (btn) btn.disabled = false;
    }
  }
  document.addEventListener('submit', (e) => {
    const form = e.target && e.target.closest ? e.target.closest('form[data-showpilot-message-box]') : null;
    if (!form) return;
    e.preventDefault();
    sendVisitorMessage(form);
  });
  document.addEventListener('input', (e) => {
    const form = e.target && e.target.closest ? e.target.closest('form[data-showpilot-message-box]') : null;
    if (form) updateMessageCount(form);
  });

  // ---- Show buttons (v0.33.278-master.12+) ----
  // {SHOW_BUTTONS} renders section[data-showpilot-show-buttons]; the optional
  // {show-buttons-dynamic-container} marks [data-showpilot-container="showbuttons"].
  // State ({enabled, open, heading, layout, buttons:[{id,label,icon,color,
  // textColor,waitMs}]}) comes from the bootstrap, every /api/state poll and
  // the 'showButtonsUpdate' socket event (sent to every page when anyone
  // presses one). Same markup as lib/show-buttons.js buttonsHtml().
  // Pressing goes through buildBody(), so the access code / GPS checks match
  // voting and requests.
  const sbReadyAt = new Map(); // button id -> local ms when it can be pressed again
  let sbMyWaitUntil = 0;       // this visitor's own gap between presses
  let sbTimer = null;
  let sbKey = '';
  let sbGapMs = 0;             // the show's gap between one visitor's presses
  function sbButton(b) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sp-sb-btn';
    btn.setAttribute('data-sp-button-id', String(Number(b.id) || 0));
    if (b.color && /^#[0-9a-f]{6}$/i.test(b.color)) {
      btn.style.setProperty('--sp-sb-bg', b.color);
      if (/^#[0-9a-f]{6}$/i.test(b.textColor || '')) btn.style.setProperty('--sp-sb-fg', b.textColor);
    }
    if (b.icon) {
      const ic = document.createElement('span');
      ic.className = 'sp-sb-icon';
      ic.setAttribute('aria-hidden', 'true');
      ic.textContent = b.icon;
      btn.appendChild(ic);
    }
    const lb = document.createElement('span');
    lb.className = 'sp-sb-label';
    lb.textContent = b.label || '';
    btn.appendChild(lb);
    const w = document.createElement('span');
    w.className = 'sp-sb-wait';
    w.setAttribute('aria-hidden', 'true');
    btn.appendChild(w);
    return btn;
  }
  function applyShowButtonsState(st) {
    if (!st || typeof st !== 'object') return;
    const open = !!(st.enabled && st.open);
    const list = Array.isArray(st.buttons) ? st.buttons : [];
    const now = Date.now();
    sbGapMs = Math.max(0, Number(st.viewerGapSeconds) || 0) * 1000;
    list.forEach(b => sbReadyAt.set(String(b.id), now + Math.max(0, Number(b.waitMs) || 0)));
    document.querySelectorAll('[data-showpilot-container="showbuttons"], [data-showpilot-show-buttons]').forEach(el => {
      if (open) el.removeAttribute('hidden'); else el.setAttribute('hidden', '');
    });
    // Rebuild the buttons only when the set changed (added, removed, renamed,
    // recolored); cooldown changes just repaint.
    const key = JSON.stringify([st.layout, st.heading, list.map(b => [b.id, b.label, b.icon, b.color, b.textColor])]);
    document.querySelectorAll('[data-showpilot-show-buttons]').forEach(sec => {
      sec.setAttribute('data-layout', st.layout === 'grid' ? 'grid' : 'row');
      const h = sec.querySelector('.sp-sb-heading');
      if (h) { h.textContent = st.heading || ''; h.hidden = !st.heading; }
      const box = sec.querySelector('.sp-sb-list');
      if (box && (key !== sbKey || box.children.length !== list.length)) {
        box.textContent = '';
        list.forEach(b => box.appendChild(sbButton(b)));
      }
    });
    sbKey = key;
    paintShowButtons();
  }
  function paintShowButtons() {
    const now = Date.now();
    let waiting = false;
    document.querySelectorAll('[data-showpilot-show-buttons] .sp-sb-btn').forEach(btn => {
      const ready = sbReadyAt.get(btn.getAttribute('data-sp-button-id')) || 0;
      const left = Math.max(ready, sbMyWaitUntil) - now;
      const cooling = left > 0;
      if (cooling) waiting = true;
      btn.disabled = cooling || !!btn.__spSending;
      btn.classList.toggle('sp-sb-cooling', cooling);
      const w = btn.querySelector('.sp-sb-wait');
      if (w) w.textContent = cooling ? Math.ceil(left / 1000) + 's' : '';
    });
    if (waiting && sbTimer === null) sbTimer = setInterval(paintShowButtons, 250);
    else if (!waiting && sbTimer !== null) { clearInterval(sbTimer); sbTimer = null; }
  }
  function setShowButtonsStatus(sec, text) {
    const s = sec && sec.querySelector('.sp-sb-status');
    if (!s) return;
    s.textContent = text || '';
    clearTimeout(s.__spClear);
    if (text) s.__spClear = setTimeout(() => { s.textContent = ''; }, 4000);
  }
  async function pressShowButton(btn) {
    if (btn.disabled || btn.__spSending) return;
    const sec = btn.closest('[data-showpilot-show-buttons]');
    const id = Number(btn.getAttribute('data-sp-button-id'));
    btn.__spSending = true;
    btn.disabled = true;
    try {
      let body;
      try { body = await buildBody({ id }); } catch (e) {
        setShowButtonsStatus(sec, (e && e.help) || 'Location is needed to use the buttons.');
        return;
      }
      const r = await postJson('/api/show-button', body);
      if (r.ok) {
        btn.classList.remove('sp-sb-fired');
        void btn.offsetWidth; // restart the animation
        btn.classList.add('sp-sb-fired');
        if (navigator.vibrate) { try { navigator.vibrate(30); } catch (_) {} }
        if (sbGapMs) sbMyWaitUntil = Date.now() + sbGapMs;
        setShowButtonsStatus(sec, 'Watch the show!');
        return; // the socket update (or next poll) starts the cooldown
      }
      const d = r.data || {};
      if (d.waitMs > 0) {
        if (d.viewerWait) sbMyWaitUntil = Date.now() + d.waitMs;
        else sbReadyAt.set(String(id), Date.now() + d.waitMs);
      }
      setShowButtonsStatus(sec, d.error || 'That didn’t work. Please try again.');
      if (d.invalidLocationCode) showMessage(mapErrorToId(d.error, d), 6000, null, d.error);
      if (d.closed || r.status === 404) refreshState();
    } catch (_) {
      setShowButtonsStatus(sec, 'That didn’t work. Please try again.');
    } finally {
      btn.__spSending = false;
      paintShowButtons();
    }
  }
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-showpilot-show-buttons] .sp-sb-btn') : null;
    if (!btn) return;
    e.preventDefault();
    pressShowButton(btn);
  });

  function applyProgressBarConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const key = JSON.stringify(cfg);
    if (key === lastProgressCfgKey) return;
    lastProgressCfgKey = key;
    progressCfg = cfg;
    ensureProgressStyles();
    let bar = document.getElementById('sp-progress-fixed');
    if (!cfg.enabled) {
      if (bar) bar.remove();
      placeProgressBar(); // still colors inline {NOW_PLAYING_PROGRESS} bars
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'sp-progress-fixed';
      bar.className = 'sp-progress sp-progress--idle';
      bar.setAttribute('data-showpilot-progress', '');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Song progress');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.innerHTML = '<div class="sp-progress-track"><div class="sp-progress-fill"></div></div>' +
        '<span class="sp-progress-time" data-showpilot-progress-time>--:--</span>';
      document.body.appendChild(bar);
    }
    placeProgressBar();
    if (timerInterval === null) timerInterval = setInterval(paintTimer, 1000);
    paintTimer();
  }

  // Update the anchor values from a /api/state response (or bootstrap).
  // We accept ISO string + duration in seconds. When the song or its anchor
  // changes, we replace state and immediately re-paint so the user doesn't
  // see a stale value for up to a second. The 1-second interval is started
  // on first call and lives for the page lifetime — cheap and ensures we
  // don't miss updates if a /api/state poll is delayed.
  function updateTimerFromState(startedAtIso, durationSeconds) {
    const newStartMs = startedAtIso ? Date.parse(startedAtIso) : null;
    const newDurSec = (typeof durationSeconds === 'number' && isFinite(durationSeconds) && durationSeconds > 0)
      ? durationSeconds : null;
    // Only re-paint when something actually changed — avoids a textContent
    // write per /api/state poll for songs that haven't changed.
    if (newStartMs !== timerStartedAtMs || newDurSec !== timerDurationSec) {
      timerStartedAtMs = newStartMs && isFinite(newStartMs) ? newStartMs : null;
      timerDurationSec = newDurSec;
      paintTimer();
    }
    // Lazy-start the interval. Once running, it stays running for the
    // page lifetime — there's no benefit to stopping it (it does nothing
    // when there's no [data-showpilot-timer] on the page anyway).
    if (timerInterval === null && document.querySelector('[data-showpilot-timer], [data-showpilot-progress]')) {
      timerInterval = setInterval(paintTimer, 1000);
    }
  }
  // Seed from bootstrap so the timer is correct before the first poll.
  // boot.nowPlayingStartedAtIso / nowPlayingDurationSeconds are set by
  // viewer-renderer.js when a song is currently playing.
  if (boot.nowPlayingStartedAtIso || boot.nowPlayingDurationSeconds) {
    updateTimerFromState(boot.nowPlayingStartedAtIso, boot.nowPlayingDurationSeconds);
  }
  // Inline {NOW_PLAYING_PROGRESS} needs the styles even with the setting off.
  if (document.querySelector('[data-showpilot-progress]')) ensureProgressStyles();
  if (boot.messages) {
    if (document.body) applyMessagesState(boot.messages);
    else document.addEventListener('DOMContentLoaded', () => applyMessagesState(boot.messages));
  }
  if (boot.showButtons) {
    if (document.body) applyShowButtonsState(boot.showButtons);
    else document.addEventListener('DOMContentLoaded', () => applyShowButtonsState(boot.showButtons));
  }
  if (boot.progressBar) {
    if (document.body) applyProgressBarConfig(boot.progressBar);
    else document.addEventListener('DOMContentLoaded', () => applyProgressBarConfig(boot.progressBar));
  }

  // ======= GPS =======
  // Plain-language help when the phone won't give a location (v0.33.249+).
  // iPhones have a second switch most people never see: Settings → Privacy &
  // Security → Location Services → Safari Websites. When that is "Never",
  // Safari doesn't even ask, it just refuses. In-app browsers (Facebook,
  // Messenger, Instagram) often refuse too.
  const UA = navigator.userAgent || '';
  const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|Line\/|Snapchat|TikTok/i.test(UA);
  function locationHelpText(code) {
    if (IN_APP) return 'This app\'s built-in browser won\'t share your location. Open this page in ' + (IS_IOS ? 'Safari' : 'Chrome') + ' (use the menu, then "Open in browser") and try again.';
    if (code === 1) {
      return IS_IOS
        ? 'Your iPhone blocked location for this page. Open Settings → Privacy & Security → Location Services, make sure it is on, tap Safari Websites and choose "While Using the App", then reload this page and allow location.'
        : 'Location is blocked for this page. Allow location for this site in your browser settings (the icon next to the address), then reload the page.';
    }
    if (code === 3) return 'Finding your location took too long. Make sure Location is on for your phone, then try again.';
    return IS_IOS
      ? 'Your iPhone couldn\'t find your location. Make sure Location Services is on (Settings → Privacy & Security), then try again.'
      : 'Your phone couldn\'t find your location. Make sure Location is on, then try again.';
  }
  // A reading this rough (meters) can put someone at the show "miles away":
  // on iPhone it usually means Precise Location is off for Safari.
  const ROUGH_FIX_M = 1500;
  function roughLocationHint() {
    if (!cachedLocation || !(cachedLocation.accuracy > ROUGH_FIX_M)) return '';
    return IS_IOS
      ? ' Your iPhone only shared an approximate location. Turn on Precise Location: Settings → Privacy & Security → Location Services → Safari Websites → Precise Location.'
      : ' Your phone only shared an approximate location. Turn on precise location for your browser and try again.';
  }
  async function getLocation() {
    if (cachedLocation) return cachedLocation;
    if (!navigator.geolocation) {
      throw Object.assign(new Error('Location not supported'), { help: 'This browser can\'t share your location. Try Safari or Chrome.' });
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          cachedLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
          resolve(cachedLocation);
        },
        (err) => reject(Object.assign(new Error('Location required but denied'), { help: locationHelpText(err && err.code) })),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  // Force-fresh location fetch — used by the audio gate at the moment the
  // user taps the player button. Bypasses the browser's position cache
  // (maximumAge: 0) so we get the user's CURRENT physical location, not
  // a cached reading from when they were elsewhere. This is the copyright
  // safeguard: even if they granted permission earlier at home and drove
  // to the show, or vice versa, this re-evaluates from scratch.
  function getFreshLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Location not supported on this device'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
          cachedLocation = loc; // update cache for follow-up requests
          resolve(loc);
        },
        (err) => {
          // Friendly, device-specific help (see locationHelpText).
          const msg = 'Listening is only for people at the show, so your location is needed. ' + locationHelpText(err && err.code);
          reject(new Error(msg));
        },
        // maximumAge: 0 forces a brand-new GPS reading every tap.
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }

  // Best-effort location fetch. Used by interaction endpoints (vote/jukebox)
  // that already have their own location-required logic. NOT used by the
  // audio gate — that uses getFreshLocation() above for stricter checks.
  function tryGetLocationSilently() {
    if (cachedLocation || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        cachedLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      },
      () => { /* silently ignore */ },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
    );
  }

  // ============================================================
  // Haversine distance — copy of the server's calculation so the player can
  // do client-side proximity checks without a round trip. Used by the
  // continuous watchPosition watcher started in startup() to react in
  // seconds when a listener walks/drives away from the show, instead of
  // waiting for the periodic server re-check to fire.
  //
  // Server is still authoritative — every audio-stream request goes through
  // the server-side gate too, and the periodic re-check stays as a fallback
  // for tampered clients and GPS outages. This is just a fast first line.
  // ============================================================
  function haversineMiles(lat1, lng1, lat2, lng2) {
    const R = 3958.8; // Earth radius in miles
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  // Build query string with viewer location for endpoints that need it
  function locationQuery() {
    if (!cachedLocation) return '';
    return `?lat=${encodeURIComponent(cachedLocation.lat)}&lng=${encodeURIComponent(cachedLocation.lng)}`;
  }

  // No location, so the pick is never sent: tell ShowPilot, which counts it
  // for the owner's Stats page (lib/pick-outcomes.js). Nothing about the phone
  // or where it is goes along.
  function reportNoLocation(action) {
    if (!action) return;
    try {
      fetch('/api/pick-blocked', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        keepalive: true, body: JSON.stringify({ action }),
      }).catch(() => {});
    } catch (_) { /* never in the way */ }
  }

  async function buildBody(baseBody, action) {
    const body = { ...baseBody };
    if (boot.requiresLocation) {
      try {
        const loc = await getLocation();
        body.viewerLat = loc.lat;
        body.viewerLng = loc.lng;
      } catch (e) {
        showMessage(MSG_IDS.invalidLocation, 9000, e && e.help, e && e.help);
        reportNoLocation(action);
        throw e;
      }
    }
    // Location code (v0.33.24+): read from #locationCodeInput if present.
    // Always include when requiresLocationCode so the server can validate;
    // silently omit on installs where the feature is off.
    if (boot.requiresLocationCode) {
      const codeEl = document.getElementById('locationCodeInput');
      body.locationCode = codeEl ? codeEl.value.trim() : '';
    }
    return body;
  }

  // ======= API calls =======
  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch {}
    return { ok: res.ok, status: res.status, data };
  }

  // ======= Custom Triggers (v0.33.288-beta.11+, GitHub #117) =======
  // /<code> redirects to this page as /?trigger=<code>. We take the code off
  // the address bar right away (a refresh or a shared link doesn't fire it
  // again), send the press from the browser (link previews never run this)
  // and show a toast. Templates can:
  //   - restyle the toast: .sp-trigger-toast (+ --pending / --ok / --error),
  //     __icon, __body, __title, __message, __close, and CSS variables
  //     --sp-trigger-toast-bg / -color / -ok / -error / -radius / -font /
  //     -top. Our <style> goes first in <head>, so a template rule for the
  //     same class wins, while broad resets (div {...}) don't reach it.
  //   - react in their own script: window 'showpilot:trigger' event,
  //     detail { code, state: 'pending'|'ok'|'error', name, icon, message, waitMs }.
  //   - hide our toast and show their own: <body data-showpilot-trigger-toast="off">.
  //   - fire one from a button: ShowPilotTrigger('Santa') (returns the result).
  const TRIGGER_TOAST_CSS = `
.sp-trigger-toast{position:fixed;left:50%;top:calc(var(--sp-trigger-toast-top,16px) + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:12px;box-sizing:border-box;width:max-content;max-width:min(92vw,440px);padding:12px 14px 12px 16px;border-radius:var(--sp-trigger-toast-radius,14px);background:var(--sp-trigger-toast-bg,rgba(17,24,39,.97));color:var(--sp-trigger-toast-color,#f9fafb);font-family:var(--sp-trigger-toast-font,system-ui,-apple-system,Segoe UI,Roboto,sans-serif);font-size:15px;line-height:1.35;text-align:left;box-shadow:0 10px 30px rgba(0,0,0,.35);border-left:4px solid var(--sp-trigger-toast-accent,#9ca3af);animation:sp-trigger-toast-in .25s ease-out}
.sp-trigger-toast--ok{--sp-trigger-toast-accent:var(--sp-trigger-toast-ok,#22c55e)}
.sp-trigger-toast--error{--sp-trigger-toast-accent:var(--sp-trigger-toast-error,#ef4444)}
.sp-trigger-toast__icon{font-size:28px;line-height:1;flex:none}
.sp-trigger-toast__body{flex:1;min-width:0}
.sp-trigger-toast__title{font-weight:700}
.sp-trigger-toast__message{opacity:.92}
.sp-trigger-toast__close{flex:none;background:none;border:0;color:inherit;opacity:.7;font-size:22px;line-height:1;padding:4px 6px;cursor:pointer;min-height:0;min-width:0}
.sp-trigger-toast.sp-trigger-toast--leaving{opacity:0;transition:opacity .3s}
@keyframes sp-trigger-toast-in{from{transform:translate(-50%,-14px)}to{transform:translate(-50%,0)}}`;
  let triggerToastEl = null;
  let triggerToastTimer = null;
  function triggerToast(d) {
    try { window.dispatchEvent(new CustomEvent('showpilot:trigger', { detail: d })); } catch (_) { /* old browser */ }
    if (!document.body || document.body.getAttribute('data-showpilot-trigger-toast') === 'off') return;
    if (!document.getElementById('sp-trigger-toast-style')) {
      const st = document.createElement('style');
      st.id = 'sp-trigger-toast-style';
      st.textContent = TRIGGER_TOAST_CSS;
      const head = document.head || document.documentElement;
      head.insertBefore(st, head.firstChild);
    }
    if (!triggerToastEl || !triggerToastEl.isConnected) {
      triggerToastEl = document.createElement('div');
      triggerToastEl.setAttribute('role', 'status');
      triggerToastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(triggerToastEl);
    }
    const el = triggerToastEl;
    el.className = 'sp-trigger-toast sp-trigger-toast--' + d.state;
    el.setAttribute('data-trigger', d.code || '');
    el.textContent = '';
    const mk = (cls, txt, tag) => { const e = document.createElement(tag || 'div'); e.className = cls; if (txt) e.textContent = txt; return e; };
    if (d.icon) el.appendChild(mk('sp-trigger-toast__icon', d.icon, 'span'));
    const body = mk('sp-trigger-toast__body');
    if (d.name) body.appendChild(mk('sp-trigger-toast__title', d.name));
    body.appendChild(mk('sp-trigger-toast__message', d.message));
    el.appendChild(body);
    const close = mk('sp-trigger-toast__close', '×', 'button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => { el.remove(); });
    el.appendChild(close);
    clearTimeout(triggerToastTimer);
    if (d.state !== 'pending') {
      triggerToastTimer = setTimeout(() => {
        el.classList.add('sp-trigger-toast--leaving');
        setTimeout(() => { if (el.classList.contains('sp-trigger-toast--leaving')) el.remove(); }, 350);
      }, d.state === 'ok' ? 6000 : 10000);
    }
  }
  async function sendTrigger(code, toast) {
    code = String(code || '').trim().replace(/^\/+/, '');
    const show = (d) => { d.code = code; if (toast !== false) triggerToast(d); return d; };
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(code)) return show({ state: 'error', message: 'That trigger address isn’t valid.' });
    show({ state: 'pending', message: 'Sending to the show…' });
    const body = { code };
    if (boot.requiresLocation) {
      try {
        const loc = await getLocation();
        body.viewerLat = loc.lat;
        body.viewerLng = loc.lng;
      } catch (e) {
        return show({ state: 'error', message: 'This needs your location to check you’re at the show. ' + ((e && e.help) || '') });
      }
    }
    let r;
    try { r = await postJson('/api/trigger', body); }
    catch (_) { return show({ state: 'error', message: 'Couldn’t reach the show. Check your connection and try again.' }); }
    const d = r.data || {};
    if (r.ok) return show({ state: 'ok', name: d.name || '', icon: d.icon || '', message: d.message || 'Sent! Watch the lights.' });
    let msg = d.error || 'That didn’t work. Try again.';
    if (d.waitMs > 0) msg += ' Ready again in ' + Math.ceil(d.waitMs / 1000) + 's.';
    return show({ state: 'error', name: d.name || '', icon: d.icon || '', message: msg, waitMs: d.waitMs || 0 });
  }
  window.ShowPilotTrigger = function (code, opts) { return sendTrigger(code, !(opts && opts.toast === false)); };
  function runTriggerFromUrl() {
    let code = null;
    try {
      const u = new URL(location.href);
      code = u.searchParams.get('trigger');
      if (code === null) return;
      u.searchParams.delete('trigger');
      history.replaceState(history.state, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '') + u.hash);
    } catch (_) { return; }
    // The page's admin preview frame never fires triggers.
    if (window.top !== window.self && /\/admin\//.test(document.referrer || '')) return;
    sendTrigger(code);
  }
  if (document.body) runTriggerFromUrl();
  else document.addEventListener('DOMContentLoaded', runTriggerFromUrl);

  // ======= Lyrics (v0.33.290-beta.1+, lib/lyrics.js, GitHub #139) =======
  // Karaoke lyrics from the show's xLights lyric tracks, for visitors who
  // can't hear the music (or just want to sing along). When the owner turns
  // Lyrics on and the song playing has lyrics, an "Aa" (text) button shows in
  // the Listen on Phone player (#sp-lyrics-player-btn); it opens a sheet
  // with the whole song, the current line highlighted word by word. (beta.1–3
  // also had a floating page button; removed in 0.33.290-beta.4.)
  // Timing: this phone's own audio when it's playing the song (so words match
  // what it hears), otherwise the show's position (the speakers / FM).
  // For templates:
  //   - put <div data-showpilot-lyrics></div> anywhere to show the lyrics
  //     inline (it hides itself when there are none);
  //   - open them from your own button: ShowPilotLyrics.open() / .close(); event 'showpilot:lyrics' with
  //     detail { sequence, has } when the song changes;
  //   - classes .sp-lyrics-*, colours via --sp-lyrics-* (see the template
  //     reference).
  const LYRICS_CSS = `
.sp-lyrics-backdrop{position:fixed;inset:0;z-index:10002;background:rgba(0,0,0,.45)}
.sp-lyrics-sheet{position:fixed;left:0;right:0;bottom:var(--sp-lyrics-sheet-bottom,0px);z-index:10003;box-sizing:border-box;max-width:640px;height:min(72vh,620px,calc(100vh - var(--sp-lyrics-sheet-bottom,0px) - 16px));margin:0 auto;display:flex;flex-direction:column;border-radius:18px 18px 0 0;background:var(--sp-lyrics-bg,#0b0d16);color:var(--sp-lyrics-color,#9ca3af);font-family:var(--sp-lyrics-font,system-ui,-apple-system,Segoe UI,Roboto,sans-serif);box-shadow:0 -10px 30px rgba(0,0,0,.4);padding-bottom:env(safe-area-inset-bottom,0px)}
.sp-lyrics-sheet__head{display:flex;align-items:center;gap:10px;padding:14px 14px 10px 18px;border-bottom:1px solid rgba(255,255,255,.08)}
.sp-lyrics-sheet__title{flex:1;min-width:0;color:var(--sp-lyrics-title-color,#fff);font-weight:700;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-lyrics-sheet__artist{font-weight:400;opacity:.7;font-size:13px}
.sp-lyrics-sheet__btn{flex:none;background:rgba(255,255,255,.1);border:0;color:#fff;border-radius:10px;font-size:15px;line-height:1;padding:8px 10px;cursor:pointer;min-height:0;min-width:0;margin:0}
.sp-lyrics{overflow-y:auto;-webkit-overflow-scrolling:touch;padding:18px 18px 40vh;font-size:var(--sp-lyrics-size,22px);line-height:1.35;font-weight:600;text-align:var(--sp-lyrics-align,center)}
.sp-lyrics--inline{padding:8px 0;max-height:var(--sp-lyrics-inline-height,40vh);color:var(--sp-lyrics-color,inherit)}
.sp-lyrics--s{--sp-lyrics-size:17px}.sp-lyrics--l{--sp-lyrics-size:30px}
.sp-lyrics__line{margin:0 0 .55em;transition:opacity .2s}
.sp-lyrics__line.is-past{opacity:.45}
.sp-lyrics__line--backup{font-style:italic;font-weight:500;font-size:.82em;opacity:.8}
.sp-lyrics__line.is-current{color:var(--sp-lyrics-line-color,#e5e7eb)}
.sp-lyrics__word.is-sung,.sp-lyrics__word.is-current{color:var(--sp-lyrics-sung-color,#facc15)}
.sp-lyrics__word.is-current{text-shadow:0 0 12px var(--sp-lyrics-glow,rgba(250,204,21,.55))}
.sp-lyrics__empty{opacity:.7;font-weight:500;font-size:16px}`;
  const lyricsState = { on: !!boot.lyricsEnabled, now: null, lines: null, key: '', song: null, sheet: null, raf: 0, userScrollAt: 0, lastCur: -2, size: '' };
  try { lyricsState.size = localStorage.getItem('sp-lyrics-size') || ''; } catch (_) {}
  function lyricsCss() {
    if (document.getElementById('sp-lyrics-style')) return;
    const st = document.createElement('style');
    st.id = 'sp-lyrics-style';
    st.textContent = LYRICS_CSS;
    const head = document.head || document.documentElement;
    head.insertBefore(st, head.firstChild);
  }
  // Song position in ms right now, or null.
  function lyricsPosMs() {
    const n = lyricsState.now;
    if (!n || !n.sequence) return null;
    try {
      const lp = window.__spListenPos && window.__spListenPos();
      if (lp && lp.sequence === n.sequence && isFinite(lp.sec)) return lp.sec * 1000;
    } catch (_) {}
    if (typeof n.posMs !== 'number') return null;
    return n.posMs + (serverNowMs() - n.serverNowMs);
  }
  // All merged tracks show alike (0.33.290-beta.3+); .sp-lyrics__line--backup
  // is only for a line explicitly marked b = 1 (none are today).
  const lyricsBacking = (l) => l.b === 1;
  function lyricsRender(box) {
    box.textContent = '';
    const lines = lyricsState.lines;
    if (!lines || !lines.length) {
      const e = document.createElement('div');
      e.className = 'sp-lyrics__empty';
      e.textContent = 'No lyrics for this song.';
      box.appendChild(e);
      return;
    }
    lines.forEach((l, i) => {
      const p = document.createElement('div');
      p.className = 'sp-lyrics__line' + (lyricsBacking(l) ? ' sp-lyrics__line--backup' : '');
      p.setAttribute('data-i', String(i));
      l.w.forEach((w, j) => {
        if (j) p.appendChild(document.createTextNode(' '));
        const s = document.createElement('span');
        s.className = 'sp-lyrics__word';
        s.textContent = w[2];
        p.appendChild(s);
      });
      box.appendChild(p);
    });
    box._spCur = -2;
  }
  // Mark past / current lines and sung words in one box; scroll it.
  function lyricsPaint(box, pos, follow) {
    const lines = lyricsState.lines;
    if (!lines || !lines.length || pos == null) return;
    const kids = box.querySelectorAll('.sp-lyrics__line');
    let focus = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const el = kids[i];
      if (!el) break;
      const cur = pos >= l.s && pos < l.e;
      const past = pos >= l.e;
      if (cur && focus < 0 && !lyricsBacking(l)) focus = i;
      el.classList.toggle('is-current', cur);
      el.classList.toggle('is-past', past);
      if (cur || el._spWords) {
        const ws = el.children;
        for (let j = 0; j < l.w.length; j++) {
          const w = l.w[j];
          if (!ws[j]) break;
          ws[j].classList.toggle('is-sung', pos >= w[1]);
          ws[j].classList.toggle('is-current', pos >= w[0] && pos < w[1]);
        }
        el._spWords = cur;
      }
    }
    if (focus < 0) { // between lines: aim at the next one
      for (let i = 0; i < lines.length; i++) if (lines[i].s > pos) { focus = i; break; }
      if (focus < 0) focus = lines.length - 1;
    }
    if (follow && focus !== box._spCur && kids[focus]) {
      box._spCur = focus;
      const el = kids[focus];
      const top = el.offsetTop - box.offsetTop - box.clientHeight * 0.3;
      try { box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); } catch (_) { box.scrollTop = Math.max(0, top); }
    }
  }
  function lyricsInlineBoxes() {
    return Array.prototype.slice.call(document.querySelectorAll('[data-showpilot-lyrics]'));
  }
  function lyricsTick() {
    lyricsState.raf = 0;
    const pos = lyricsPosMs();
    const follow = Date.now() - lyricsState.userScrollAt > 4000;
    const boxes = lyricsInlineBoxes().map((h) => h.querySelector('.sp-lyrics')).filter(Boolean);
    if (lyricsState.sheet) boxes.push(lyricsState.sheet.box);
    if (!boxes.length) return;
    for (const b of boxes) lyricsPaint(b, pos, follow);
    lyricsState.raf = requestAnimationFrame(lyricsTick);
  }
  function lyricsKick() { if (!lyricsState.raf) lyricsState.raf = requestAnimationFrame(lyricsTick); }
  function lyricsLift() {
    // Sit above the phone player bar when it's open.
    // (The player bar is position:fixed, so offsetParent is always null for
    // it; go by where it actually is on screen.)
    let lift = 16;
    const panel = document.getElementById('of-listen-panel');
    if (panel) {
      const cs = getComputedStyle(panel);
      const r = panel.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight;
      if (cs.display !== 'none' && cs.visibility !== 'hidden' && r.height > 0 && r.top < vh) lift = Math.max(16, Math.round(vh - r.top) + 12);
    }
    document.documentElement.style.setProperty('--sp-lyrics-lift', lift + 'px');
    document.documentElement.style.setProperty('--sp-lyrics-sheet-bottom', (lift > 16 ? lift - 12 : 0) + 'px');
  }
  // The phone player grew or shrank (beta.54): keep the lyrics just above it.
  window.addEventListener('showpilot:player-size', () => { try { lyricsLift(); } catch (_) {} });
  function lyricsUpdateUi() {
    if (!document.body) return;
    const has = !!(lyricsState.on && lyricsState.now && lyricsState.now.has && lyricsState.lines && lyricsState.lines.length);
    lyricsCss();
    lyricsLift();
    // The button lives in the phone player, beside the volume button.
    const pb = document.getElementById('sp-lyrics-player-btn');
    if (pb) {
      if (!pb._spBound) { pb._spBound = true; pb.addEventListener('click', (e) => { e.stopPropagation(); lyricsOpen(); }); }
      pb.style.display = has ? 'flex' : 'none';
    }
    for (const host of lyricsInlineBoxes()) {
      let box = host.querySelector('.sp-lyrics');
      if (!box) {
        box = document.createElement('div');
        box.className = 'sp-lyrics sp-lyrics--inline';
        for (const ev of ['touchstart', 'touchmove', 'wheel']) box.addEventListener(ev, lyricsPauseFollow, { passive: true });
        host.appendChild(box);
      }
      host.style.display = has ? '' : 'none';
      if (box._spKey !== lyricsState.key) { box._spKey = lyricsState.key; lyricsRender(box); }
    }
    if (lyricsState.sheet) {
      const s = lyricsState.sheet;
      const n = lyricsState.now || {};
      s.title.textContent = n.displayName || n.sequence || 'Lyrics';
      if (n.artist) { const a = document.createElement('div'); a.className = 'sp-lyrics-sheet__artist'; a.textContent = n.artist; s.title.appendChild(a); }
      if (s.box._spKey !== lyricsState.key) { s.box._spKey = lyricsState.key; lyricsRender(s.box); }
    }
    if (has) lyricsKick();
  }
  // A finger or wheel scroll stops following the song for 4 s, so people
  // can read back; our own smooth scrolling doesn't count.
  function lyricsPauseFollow() { lyricsState.userScrollAt = Date.now(); }
  function lyricsOpen() {
    if (lyricsState.sheet) return;
    lyricsCss();
    const back = document.createElement('div');
    back.className = 'sp-lyrics-backdrop';
    const sh = document.createElement('div');
    sh.className = 'sp-lyrics-sheet';
    sh.setAttribute('role', 'dialog');
    sh.setAttribute('aria-label', 'Lyrics');
    const head = document.createElement('div');
    head.className = 'sp-lyrics-sheet__head';
    const title = document.createElement('div');
    title.className = 'sp-lyrics-sheet__title';
    const size = document.createElement('button');
    size.type = 'button';
    size.className = 'sp-lyrics-sheet__btn';
    // Small A + big A (the usual text-size sign), so it isn't mistaken for
    // the player's "Aa" lyrics button.
    size.innerHTML = '<span style="font-size:.68em">A</span>A';
    size.setAttribute('aria-label', 'Text size');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'sp-lyrics-sheet__btn';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close');
    head.appendChild(title); head.appendChild(size); head.appendChild(close);
    const box = document.createElement('div');
    box.className = 'sp-lyrics' + (lyricsState.size ? ' sp-lyrics--' + lyricsState.size : '');
    box.setAttribute('aria-live', 'off');
    for (const ev of ['touchstart', 'touchmove', 'wheel']) box.addEventListener(ev, lyricsPauseFollow, { passive: true });
    sh.appendChild(head); sh.appendChild(box);
    size.addEventListener('click', () => {
      const next = ({ '': 'l', l: 's', s: '' })[lyricsState.size] || '';
      lyricsState.size = next;
      try { localStorage.setItem('sp-lyrics-size', next); } catch (_) {}
      box.className = 'sp-lyrics' + (next ? ' sp-lyrics--' + next : '');
      box._spCur = -2;
    });
    const shut = () => lyricsClose();
    close.addEventListener('click', shut);
    back.addEventListener('click', shut);
    document.body.appendChild(back);
    document.body.appendChild(sh);
    lyricsState.sheet = { el: sh, back, box, title };
    lyricsState.userScrollAt = 0;
    lyricsUpdateUi();
    lyricsKick();
  }
  function lyricsClose() {
    const s = lyricsState.sheet;
    if (!s) return;
    s.el.remove(); s.back.remove();
    lyricsState.sheet = null;
    lyricsUpdateUi();
  }
  async function lyricsPoll() {
    if (!lyricsState.on || document.hidden) return;
    let d;
    try {
      const sentAt = Date.now();
      const r = await fetch('/api/lyrics/now', { credentials: 'include', cache: 'no-store' });
      const receivedAt = Date.now();
      if (!r.ok) return;
      d = await r.json();
      noteServerTime(d.serverNowMs, sentAt, receivedAt);
    } catch (_) { return; }
    if (!d.enabled) { lyricsState.on = false; lyricsState.now = null; lyricsState.lines = null; lyricsState.key = ''; lyricsClose(); lyricsUpdateUi(); return; }
    const prevSeq = lyricsState.now && lyricsState.now.sequence;
    lyricsState.now = d;
    const key = d.has ? d.sequence + '|' + d.version : '';
    if (key && key !== lyricsState.key) {
      try {
        const r = await fetch('/api/lyrics/song?name=' + encodeURIComponent(d.sequence) + '&v=' + d.version, { credentials: 'include' });
        const j = r.ok ? await r.json() : null;
        lyricsState.lines = j && Array.isArray(j.lines) ? j.lines : null;
      } catch (_) { lyricsState.lines = null; }
      lyricsState.key = key;
      lyricsState.userScrollAt = 0;
    } else if (!key) {
      lyricsState.lines = null;
      lyricsState.key = '';
    }
    if (prevSeq !== d.sequence) {
      try { window.dispatchEvent(new CustomEvent('showpilot:lyrics', { detail: { sequence: d.sequence || null, has: !!key } })); } catch (_) {}
    }
    lyricsUpdateUi();
  }
  window.ShowPilotLyrics = { open: () => lyricsOpen(), close: () => lyricsClose() };
  function lyricsStart() {
    if (!lyricsState.on) { for (const h of lyricsInlineBoxes()) h.style.display = 'none'; return; }
    lyricsPoll();
    setInterval(lyricsPoll, 3000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) lyricsPoll(); });
    setInterval(lyricsLift, 400);
    window.addEventListener('resize', lyricsLift);
  }
  if (document.body) lyricsStart();
  else document.addEventListener('DOMContentLoaded', lyricsStart);

  // Globals exposed to template onclick handlers
  window.ShowPilotVote = async function (sequenceName) {
    if (listenOnlyBlocked()) return;
    if (cooldownTapBlocked(sequenceName)) return;
    // If a tiebreak is in progress, route through the tiebreak path
    // instead. Voting for a candidate goes via /api/tiebreak-vote;
    // voting for a non-candidate is rejected with a clear message.
    if (tiebreakState) {
      const candidateNames = tiebreakState.candidates.map(c => c.sequenceName);
      if (candidateNames.includes(sequenceName)) {
        return window.ShowPilotTiebreakVote(sequenceName);
      } else {
        // Non-candidate vote during tiebreak. Show a clear message.
        // Falls back to alreadyVoted message id since most templates
        // have it, with text users will recognize as "voting blocked."
        showMessage(MSG_IDS.alreadyVoted);
        return;
      }
    }
    if (hasVoted) {
      // Vote shifting: if the admin allows changing votes, let the click
      // through so the server can swap. Otherwise the existing block.
      if (!allowVoteChange) {
        showMessage(MSG_IDS.alreadyVoted);
        return;
      }
      // No-op: user clicked the same song they already voted for. Don't
      // round-trip; just acknowledge silently. (We could show "still
      // voted!" but that risks looking buggy.)
      if (votedFor === sequenceName) {
        return;
      }
    }
    let body;
    try { body = await buildBody({ sequenceName }, 'vote'); }
    catch { return; }

    const result = await postJson('/api/vote', body);
    if (result.ok) {
      hasVoted = true;
      votedFor = sequenceName;
      // Vote-specific success message. showMessage falls back to the
      // generic #requestSuccessful element if #voteSuccessful isn't
      // defined in the active template (backward compat for RF imports).
      // On a successful shift, override the text so users understand
      // their vote moved rather than "you've already voted."
      if (result.data && result.data.shifted) {
        showMessage(MSG_IDS.voteSuccess, undefined, 'Vote changed! 🗳️');
      } else {
        showMessage(MSG_IDS.voteSuccess);
      }
      // (v0.32.11+) Refresh state immediately so the count cell updates
      // the moment the server acks the vote, regardless of socket health.
      // Without this, count updates rely entirely on the voteUpdate
      // socket event reaching the browser — which is fast on a healthy
      // connection but unreliable behind some proxies or when socket.io
      // can't establish (mixed-content, blocked WebSockets, etc.). The
      // 3-second poll loop catches it eventually but feels broken to a
      // user clicking and watching a counter that doesn't move. Mirrors
      // ShowPilotRequest's behavior, which has always done this.
      refreshState();
    } else {
      showFailure(result.data);
    }
  };

  // Shows a failed vote/request. A "too far away" answer gets the server's
  // wording plus, when the phone only gave a rough fix, how to turn on
  // precise location (v0.33.249+).
  function showFailure(data) {
    const err = data && data.error;
    const id = mapErrorToId(err, data);
    if (id === MSG_IDS.invalidLocation && /(miles?|km) of the show/i.test(err || '')) {
      const hint = roughLocationHint();
      showMessage(id, hint ? 9000 : undefined, hint ? err + hint : undefined, err + hint);
      return;
    }
    if (id === MSG_IDS.songCooldown || id === MSG_IDS.sequenceUnavailable) {
      fillCooldownText(id, data.cooldown && data.cooldown.text);
      showMessage(id, 4500, undefined, err);
      return;
    }
    showMessage(id, undefined, undefined, err);
  }
  function fillCooldownText(id, text) {
    const box = document.getElementById(id);
    if (!box || !text) return;
    box.querySelectorAll('[data-showpilot-cooldown-text]').forEach(el => { el.textContent = text; });
  }
  // A tap on a song marked as cooling down (kept on the page by the show's
  // setting) answers right away from its data-cooldown, without a request.
  function cooldownTapBlocked(sequenceName) {
    let row = null;
    document.querySelectorAll('.showpilot-cooldown[data-seq]').forEach(el => {
      if (!row && el.getAttribute('data-seq') === sequenceName) row = el;
    });
    if (!row) return false;
    const text = row.getAttribute('data-cooldown') || 'a little later';
    const msg = 'That song was just played. You can pick it again ' + text + '.';
    const id = cooldownMsgId();
    fillCooldownText(id, text);
    showMessage(id, 4500, undefined, msg);
    return true;
  }
  // Listen Only (v0.33.249+): picking is closed, the page and audio stay up.
  const LISTEN_MSG = 'Requests and voting are closed for now. You can still listen along!';
  let listenOnly = !!boot.listenOnly;
  // Visitors may remove their own waiting requests (refreshed from /api/state).
  let viewerCancel = !!boot.viewerCancel;
  function listenOnlyBlocked() {
    if (!listenOnly) return false;
    showMessage(MSG_IDS.failed, 4000, LISTEN_MSG, LISTEN_MSG);
    return true;
  }

  window.ShowPilotRequest = async function (sequenceName) {
    if (listenOnlyBlocked()) return;
    if (cooldownTapBlocked(sequenceName)) return;
    let body;
    try { body = await buildBody({ sequenceName }, 'request'); }
    catch { return; }

    const result = await postJson('/api/jukebox/add', body);
    if (result.ok) {
      showMessage(MSG_IDS.success);
      refreshState();
    } else {
      showFailure(result.data);
    }
  };

  // ======= Public template API aliases =======
  // ShowPilot's canonical names are ShowPilotRequest / ShowPilotVote, but
  // we expose every alias a viewer template might call so that:
  //   1. Existing templates written for the old "OpenFalcon" name keep working
  //   2. Imported Remote Falcon templates work unmodified — RF's own JS
  //      exposed `RemoteFalconRequest` / `RemoteFalconVote` plus generic
  //      `request` / `vote`. We honor all of those.
  // Removing any alias would break user-facing templates with no warning,
  // so this list is append-only.
  // Remove one of this visitor's own waiting requests (setting "Let visitors
  // remove their own requests"). The queue list's Remove buttons call this;
  // templates with their own queue markup can call it with an entry's id
  // from /api/state (entries with mine: true and no handed_off_at).
  // The server decides: a request handed to the show player a moment
  // before the tap is refused with "already on its way", and the list
  // refreshes either way.
  const CANCEL_DONE_MSG = 'Your request was removed.';
  window.ShowPilotCancel = async function (queueId) {
    const result = await postJson('/api/jukebox/cancel', { queueId });
    if (result.ok) {
      if (document.getElementById(MSG_IDS.cancelSuccess)) showMessage(MSG_IDS.cancelSuccess);
      else showMessage(MSG_IDS.success, undefined, CANCEL_DONE_MSG);
    } else {
      const err = (result.data && result.data.error) || 'That didn’t work. Please try again.';
      showMessage(MSG_IDS.failed, 4500, err, err);
    }
    refreshState();
    return result.ok;
  };
  document.addEventListener('click', async (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.queue-cancel[data-queue-id]') : null;
    if (!btn || btn.disabled) return;
    e.preventDefault();
    btn.disabled = true;
    try { await window.ShowPilotCancel(Number(btn.getAttribute('data-queue-id'))); }
    finally { btn.disabled = false; }
  });

  window.OpenFalconRequest = window.ShowPilotRequest;
  window.OpenFalconVote = window.ShowPilotVote;
  window.RemoteFalconRequest = window.ShowPilotRequest;
  window.RemoteFalconVote = window.ShowPilotVote;
  window.vote = window.ShowPilotVote;
  window.request = window.ShowPilotRequest;

  // ======= Block helpers (v0.33.265) =======
  // Countdown, date-limited elements and the page-stats blocks. Each part
  // only does anything when the page has the matching data-showpilot-* hook.
  (function initBlockHelpers() {
    // --- Date ranges: data-showpilot-from / data-showpilot-until ---
    // Values are YYYY-MM-DD (one date) or MM-DD (every year; 12-20 to 01-05
    // wraps over New Year). Both ends are included. Either may be blank.
    function md(d) { return (d.getMonth() + 1) * 100 + d.getDate(); }
    function inRange(from, until, now) {
      const full = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
      const short = (v) => /^\d{2}-\d{2}$/.test(v);
      const today = now.getFullYear() * 10000 + md(now);
      const asNum = (v) => full(v) ? parseInt(v.replace(/-/g, ''), 10) : null;
      const asMd = (v) => short(v) ? parseInt(v.replace('-', ''), 10) : null;
      if ((from && short(from)) || (until && short(until))) {
        const f = asMd(from), u = asMd(until), t = md(now);
        if (f !== null && u !== null) return f <= u ? (t >= f && t <= u) : (t >= f || t <= u);
        if (f !== null) return t >= f;
        if (u !== null) return t <= u;
        return true;
      }
      const f = asNum(from), u = asNum(until);
      if (f !== null && today < f) return false;
      if (u !== null && today > u) return false;
      return true;
    }
    function applyRanges() {
      const now = new Date();
      document.querySelectorAll('[data-showpilot-from], [data-showpilot-until]').forEach(el => {
        const show = inRange((el.getAttribute('data-showpilot-from') || '').trim(), (el.getAttribute('data-showpilot-until') || '').trim(), now);
        if (el.hidden === show) el.hidden = !show;
      });
    }

    // --- Countdown ---
    function hm(v) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
      return m ? { h: Math.min(23, +m[1]), m: Math.min(59, +m[2]) } : null;
    }
    function at(base, t, addDays) {
      const d = new Date(base);
      d.setDate(d.getDate() + (addDays || 0));
      d.setHours(t.h, t.m, 0, 0);
      return d;
    }
    // { live: bool, target: Date|null }
    function countdownState(el, now) {
      if (el.getAttribute('data-showpilot-countdown') === 'date') {
        const raw = el.getAttribute('data-date') || '';
        const target = raw ? new Date(raw.length === 10 ? raw + 'T00:00' : raw) : null;
        if (!target || isNaN(target)) return { live: false, target: null };
        return { live: target <= now, target };
      }
      const start = hm(el.getAttribute('data-start')) || { h: 18, m: 0 };
      const end = hm(el.getAttribute('data-end'));
      const startToday = at(now, start, 0);
      if (end) {
        let endToday = at(now, end, 0);
        // A show that runs past midnight (start 18:00, end 01:00).
        if (endToday <= startToday) {
          const startYesterday = at(now, start, -1);
          if (now >= startYesterday && now < endToday) return { live: true, target: null };
          endToday = at(now, end, 1);
        }
        if (now >= startToday && now < endToday) return { live: true, target: null };
      }
      return { live: false, target: now < startToday ? startToday : at(now, start, 1) };
    }
    function fmt(ms) {
      const s = Math.max(0, Math.floor(ms / 1000));
      const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
      const p2 = (n) => String(n).padStart(2, '0');
      if (d > 0) return d + 'd ' + h + 'h ' + p2(m) + 'm';
      if (h > 0) return h + ':' + p2(m) + ':' + p2(sec);
      return m + ':' + p2(sec);
    }
    // "Now" as the show's wall clock (v0.33.268+). Countdown times are the
    // show's local times, so a visitor in another time zone sees the right
    // countdown. Falls back to the phone's own clock.
    function showNow() {
      const now = new Date();
      const tz = window.__SHOWPILOT__ && window.__SHOWPILOT__.showTimezone;
      if (!tz) return now;
      try {
        const parts = {};
        for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(now)) parts[x.type] = x.value;
        return new Date(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second, now.getMilliseconds());
      } catch (e) { return now; }
    }
    function tickCountdowns() {
      const now = showNow();
      document.querySelectorAll('[data-showpilot-countdown]').forEach(el => {
        const st = countdownState(el, now);
        const time = el.querySelector('[data-showpilot-countdown-time]');
        const live = el.querySelector('[data-showpilot-countdown-live]');
        const title = el.querySelector('.sp-countdown-title');
        el.classList.toggle('sp-countdown--live', st.live);
        if (live) live.hidden = !st.live;
        if (title) title.hidden = st.live;
        if (time) {
          time.hidden = st.live || !st.target;
          const txt = st.target ? fmt(st.target - now) : '';
          if (time.textContent !== txt) time.textContent = txt;
        }
      });
    }

    // --- Top Songs / Tonight's Stats (GET /api/page-stats) ---
    function paintStats(data) {
      if (!data) return;
      const t = data.tonight || {};
      document.querySelectorAll('[data-showpilot-stat]').forEach(el => {
        const v = t[el.getAttribute('data-showpilot-stat')];
        const txt = typeof v === 'number' ? v.toLocaleString() : '–';
        if (el.textContent !== txt) el.textContent = txt;
      });
      document.querySelectorAll('[data-showpilot-top-songs]').forEach(box => {
        const period = box.getAttribute('data-showpilot-top-songs');
        const n = Math.max(1, Math.min(10, parseInt(box.getAttribute('data-count'), 10) || 5));
        const rows = ((data.top || {})[period] || []).slice(0, n);
        const list = box.querySelector('[data-showpilot-top-songs-list]');
        const empty = box.querySelector('[data-showpilot-top-songs-empty]');
        if (list) {
          list.hidden = !rows.length;
          list.innerHTML = rows.map(r =>
            '<li class="sp-top-song"><span class="sp-top-song-name">' + escapeHtml(r.name) + '</span>' +
            (r.artist ? ' <span class="sp-top-song-artist" style="opacity:.7;font-size:.85em;">' + escapeHtml(r.artist) + '</span>' : '') +
            '</li>').join('');
        }
        if (empty) empty.hidden = !!rows.length;
      });
    }
    let statsBusy = false;
    async function loadStats() {
      if (statsBusy || !document.querySelector('[data-showpilot-stat], [data-showpilot-top-songs]')) return;
      statsBusy = true;
      try {
        const r = await fetch('/api/page-stats', { cache: 'no-store' });
        if (r.ok) paintStats(await r.json());
      } catch (_) {} finally { statsBusy = false; }
    }

    function start() {
      applyRanges();
      tickCountdowns();
      loadStats();
      setInterval(tickCountdowns, 1000);
      setInterval(applyRanges, 60_000);
      setInterval(loadStats, 60_000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  })();

  // ======= Live state refresh =======
  // ---- Live mode switching into/out of Race mode (v0.33.231+) ----
  // The server builds the page differently in Race mode: it blanks every
  // {PLAYLISTS} and injects #showpilot-race-grid plus its stylesheet. So a
  // live switch into or out of Race mode fetches a fresh copy of the page
  // and swaps in just those parts (no reload, so phone audio keeps playing).
  let _pageIsRace = !!document.getElementById('showpilot-race-grid');
  let _swapInFlight = null;
  function onModeChanged(mode) {
    if (mode && (mode === 'RACE') !== _pageIsRace) {
      _swapInFlight = swapModeMarkup().catch(() => {}).then(() => { _swapInFlight = null; refreshState(); });
      return;
    }
    refreshState();
  }
  async function swapModeMarkup() {
    const res = await fetch(location.pathname + location.search, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    // 1) The song lists: each mode container's contents, in page order.
    //    (The access-code and after-hours blocks are left alone.)
    const pick = d => Array.from(d.querySelectorAll('[data-showpilot-container]'))
      .filter(el => !/^(locationcode|afterhours|messages|showbuttons)$/.test(el.getAttribute('data-showpilot-container')));
    const cur = pick(document), next = pick(doc);
    if (cur.length === next.length) cur.forEach((el, i) => { el.innerHTML = next[i].innerHTML; });
    // 2) The race grid: remove, replace or insert where the server puts it.
    const oldGrid = document.getElementById('showpilot-race-grid');
    const newGrid = doc.getElementById('showpilot-race-grid');
    if (oldGrid && !newGrid) oldGrid.remove();
    if (newGrid) {
      const g = document.importNode(newGrid, true);
      if (oldGrid) oldGrid.replaceWith(g);
      else {
        const inWrapper = newGrid.parentElement && /\bwrapper\b/.test(newGrid.parentElement.className || '');
        const wrapper = inWrapper && document.querySelector('.wrapper');
        (wrapper || document.body).appendChild(g);
      }
    }
    // 3) The race stylesheet.
    const oldCss = document.getElementById('showpilot-race-ui');
    const newCss = doc.getElementById('showpilot-race-ui');
    if (oldCss && !newCss) oldCss.remove();
    if (newCss && !oldCss) document.head.appendChild(document.importNode(newCss, true));
    _pageIsRace = !!document.getElementById('showpilot-race-grid');
  }
  // ---- A different template went live: reload onto it (v0.33.231+) ----
  // Staggered by a moment so a crowd doesn't reload in the same instant.
  // Someone listening on their phone isn't cut off: we wait (up to 3 min)
  // for them to close the player, with the screen off too.
  let _templateReloadPending = false;
  function reloadForNewTemplate() {
    if (_templateReloadPending) return;
    _templateReloadPending = true;
    const started = Date.now();
    const go = () => setTimeout(() => location.reload(), document.hidden ? 0 : Math.random() * 2500);
    (function wait() {
      const listening = typeof window.__spListening === 'function' && window.__spListening();
      if (!listening || Date.now() - started > 180000) return go();
      setTimeout(wait, 2000);
    })();
  }

  // Blocked from the whole page (Visitors page, v0.33.288-beta.1): reload, so
  // the server's "isn't available" page replaces this one and every sound and
  // timer on it stops at once.
  let spDark = false;
  function spGoDark() {
    if (spDark) return;
    spDark = true;
    try { document.documentElement.style.background = '#000'; document.body.style.visibility = 'hidden'; } catch (_) {}
    try { document.querySelectorAll('audio,video').forEach(m => { try { m.pause(); } catch (_) {} }); } catch (_) {}
    location.reload();
  }
  // The last complete answer, as text. Its `rev` goes along with the next
  // question, and when nothing has changed since, the server sends only the
  // caller's own bits instead of the whole song list again.
  let lastState = null; // { rev, text }
  async function refreshState() {
    try {
      const sentAt = Date.now();
      const res = await fetch('/api/state' + (lastState ? '?rev=' + encodeURIComponent(lastState.rev) : ''), { credentials: 'include' });
      const receivedAt = Date.now(); // headers in; before parsing the body
      if (res.status === 403) { const d = await res.json().catch(() => null); if (d && d.blocked) spGoDark(); return; }
      if (!res.ok) return;
      const text = await res.text();
      let data = JSON.parse(text);
      if (data.unchanged) {
        if (!lastState || lastState.rev !== data.rev) { lastState = null; return; } // answered out of order; the next one is complete
        data = Object.assign(JSON.parse(lastState.text), data);
      } else {
        lastState = data.rev ? { rev: data.rev, text } : null;
      }
      noteServerTime(data.serverNowMs, sentAt, receivedAt);
      applyStateUpdate(data);
    } catch {}
  }

  function applyStateUpdate(data) {
    // --- Vote counts ---
    if (data.voteCounts) {
      // Two attributes carry the count per row: [data-seq-count] on the
      // canonical-RF .cell-vote element, and [data-seq-votes] on the
      // RF Page Builder .sequence-votes span. Templates may style either
      // (or both), so live updates must hit both.
      // First clear all existing counts to 0 so a removed vote drops visibly
      const allCells = document.querySelectorAll('[data-seq-count], [data-seq-votes]');
      allCells.forEach(el => {
        el.textContent = '0';
      });
      // Build a name → cell map by reading the actual attribute values
      // back from the DOM. This avoids the CSS attribute-selector pitfall
      // where names with quotes, brackets, or other special chars don't
      // match — getAttribute returns the un-escaped value, so a direct
      // string compare always works regardless of how the attribute was
      // serialized in the HTML.

      // (array map, updates all matching elements). This is to fix a bug
      // where votes for songs are rendered on the first instance of the
      // voting div for a song only. There are 2 instances of those divs
      // (one for jukebox mode, one for voting mode) and the counts only
      // update on the first one. By building a map of all cells by name,
      // we can update all of them correctly.
      const cellsByName = {};
      allCells.forEach(el => {
          const n = el.getAttribute('data-seq-count') || el.getAttribute('data-seq-votes');
          if (n) {
              if (!cellsByName[n]) cellsByName[n] = [];
              cellsByName[n].push(el);
          }
      });
      data.voteCounts.forEach(v => {
          const els = cellsByName[v.sequence_name];
          if (els) els.forEach(el => { el.textContent = String(v.count); });
      });
    }

    // --- Reset "already voted" gate when the round id changes ---
    // Round-id check is the backup for voteReset socket events which
    // mobile devices can miss when backgrounded. If the server has
    // moved past our recorded round, our local "already voted" flag
    // is stale and must clear.
    // --- Allow-vote-change feature flag (v0.32.6+) ---
    // Refresh the local copy on every state poll so admin toggling the
    // setting mid-show propagates without a viewer reload.
    if (typeof data.allowVoteChange === 'boolean') {
      allowVoteChange = data.allowVoteChange;
    }

    // --- Location code flag (v0.33.24+) ---
    if (typeof data.requiresLocationCode === 'boolean') {
      boot.requiresLocationCode = data.requiresLocationCode;
    }

    // --- Show name → document title (v0.33.6+) ---
    // Admin renaming the show in settings updates every viewer's tab
    // title within a poll. We only overwrite document.title if it
    // currently matches the previously-seen show name — that way a
    // template that hard-coded its own <title> (which the server-side
    // renderer respects) keeps it.
    if (data.showName) {
      if (lastKnownShowName === null) {
        lastKnownShowName = data.showName;
      } else if (data.showName !== lastKnownShowName) {
        if (document.title === lastKnownShowName) {
          document.title = data.showName;
        }
        lastKnownShowName = data.showName;
      }
    }

    // --- Now-playing timer (v0.32.9+) ---
    // The server sends started_at + duration on every state poll. Pass
    // both (even if null — that's how we know to render --:--).
    updateTimerFromState(data.nowPlayingStartedAtIso || null, data.nowPlayingDurationSeconds || null);
    if (data.progressBar) applyProgressBarConfig(data.progressBar);
    if (data.launcherColors) applyLauncherColors(data.launcherColors);
    if (data.messages) applyMessagesState(data.messages);
    if (data.showButtons) applyShowButtonsState(data.showButtons);

    if (typeof data.currentVotingRound === 'number') {
      if (lastKnownRoundId !== null && data.currentVotingRound !== lastKnownRoundId) {
        // Round advanced. Clear local vote state regardless of whether
        // the new round has zero votes yet (someone else may have
        // already voted before this client polled).
        hasVoted = false;
        hasTiebreakVoted = false;
        votedFor = null;
      }
      lastKnownRoundId = data.currentVotingRound;
    }
    // Legacy fallback: if we have no round id (older server) but vote
    // counts came back empty, the round was reset. Same effect.
    if (data.viewerControlMode === 'VOTING' && data.voteCounts && data.voteCounts.length === 0) {
      hasVoted = false;
      votedFor = null;
    }

    // --- Tiebreak state (v0.24.0+) ---
    // If the server reports a tiebreak in progress and we don't already
    // have one displayed, render the UI now. This handles page-reload
    // mid-tiebreak — the socket event already fired before we connected,
    // so we rely on /api/state to surface the active tiebreak. If the
    // server says no tiebreak but we have one displayed (race or dump),
    // clean up.
    if (data.tiebreak && data.tiebreak.candidates && data.tiebreak.candidates.length >= 2) {
      if (!tiebreakState) {
        // Compute deadline. Server sends ISO timestamp for the absolute
        // deadline (capped at song-end on the server side). Append 'Z'
        // since SQLite stores UTC without the marker.
        const deadlineMs = data.tiebreak.deadlineAtIso
          ? new Date(data.tiebreak.deadlineAtIso + 'Z').getTime()
          : Date.now() + 60000;
        // Look up display info for each candidate from the sequences list
        const seqByName = {};
        (data.sequences || []).forEach(s => { seqByName[s.name] = s; });
        const candidates = data.tiebreak.candidates.map(name => {
          const seq = seqByName[name] || {};
          return {
            sequenceName: name,
            displayName: seq.display_name || name,
            artist: seq.artist || '',
            imageUrl: seq.image_url || '',
          };
        });
        showTiebreakUI({
          candidates,
          deadlineAtMs: deadlineMs,
        });
      }
    } else if (tiebreakState) {
      // Server says no tiebreak but we have one. Clean up.
      clearTiebreakUI();
    }

    // --- NOW_PLAYING text ---
    const nowEls = document.querySelectorAll('.now-playing-text');
    if (nowEls.length) {
      // nowPlayingDisplayName (v0.33.243+) is looked up by the server; the
      // playing song is usually not in data.sequences (cooldown, hidden).
      const nowDisplay = data.nowPlaying
        ? data.nowPlayingDisplayName || (data.sequences || []).find(s => s.name === data.nowPlaying)?.display_name || data.nowPlaying
        : '—';
      nowEls.forEach(el => {
        if (el.textContent !== nowDisplay) el.textContent = nowDisplay;
      });
    }

    // --- NEXT_PLAYLIST_IMAGE (v0.33.249+): the Up Next song's cover ---
    const nextImgEls = document.querySelectorAll('[data-showpilot-next-img]');
    if (nextImgEls.length) {
      const nextSeq = data.nextScheduled ? (data.sequences || []).find(s => s.name === data.nextScheduled) : null;
      const nextImgUrl = nextSeq && nextSeq.image_url ? nextSeq.image_url
        : (data.nextScheduled && data.nextScheduledImageUrl) || '';
      nextImgEls.forEach(el => {
        if (nextImgUrl) {
          if (el.getAttribute('src') !== nextImgUrl) el.setAttribute('src', nextImgUrl);
          if (el.style.display === 'none') el.style.display = '';
        } else {
          el.style.display = 'none';
        }
      });
    }

    // --- NOW_PLAYING_ARTIST (v0.33.249+) ---
    if (data.nowPlayingArtist !== undefined) {
      const artist = data.nowPlaying ? (data.nowPlayingArtist || '') : '';
      document.querySelectorAll('[data-showpilot-now-artist]').forEach(el => {
        if (el.textContent !== artist) el.textContent = artist;
      });
    }

    // --- NEXT_PLAYLIST_ARTIST (v0.33.249+) ---
    if (data.nextScheduledArtist !== undefined) {
      const artist = data.nextScheduled ? (data.nextScheduledArtist || '') : '';
      document.querySelectorAll('[data-showpilot-next-artist]').forEach(el => {
        if (el.textContent !== artist) el.textContent = artist;
      });
    }

    // --- Songs already in the request queue (v0.33.249+) ---
    if (data.queue) markQueued(data.queue);

    // --- NOW_PLAYING_IMAGE (v0.32.13+) ---
    // Updates any <img data-showpilot-now-img> elements when the playing
    // song changes. Hides the image when no song is playing, or when the
    // current song has no cover art (image_url empty / null on the
    // sequence row).
    const nowImgEls = document.querySelectorAll('[data-showpilot-now-img]');
    if (nowImgEls.length) {
      const nowSeq = data.nowPlaying
        ? (data.sequences || []).find(s => s.name === data.nowPlaying)
        : null;
      const nowImgUrl = nowSeq && nowSeq.image_url ? nowSeq.image_url
        : (data.nowPlaying && data.nowPlayingImageUrl) || '';
      nowImgEls.forEach(el => {
        if (nowImgUrl) {
          if (el.getAttribute('src') !== nowImgUrl) el.setAttribute('src', nowImgUrl);
          if (el.style.display === 'none') el.style.display = '';
        } else {
          el.style.display = 'none';
        }
      });
    }

    // --- NEXT_PLAYLIST text (RF templates use .body_text inside the jukebox container) ---
    // We can't reliably pick "the right" .body_text element without a data attribute,
    // so we tag it during render-time. Fall back: leave it alone.
    // In templates we render server-side, we add data-showpilot-next to the NEXT_PLAYLIST spot.
    // The data-openfalcon-* selectors are kept for backward compat with templates
    // written against the old name.
    // querySelectorAll so templates that place {NEXT_PLAYLIST} both outside and
    // inside the jukebox container (e.g. as the jukebox "Up Next" display) get
    // every copy updated — querySelector would silently skip the second one.
    const nextEls = document.querySelectorAll('[data-showpilot-next], [data-openfalcon-next]');
    // For the phone player's "Up next" line (beta.49).
    {
      const nx = data.nextScheduled ? data.nextScheduledDisplayName || (data.sequences || []).find(s => s.name === data.nextScheduled)?.display_name || data.nextScheduled : '';
      if (nx !== window.__spNextUp) { window.__spNextUp = nx; try { window.dispatchEvent(new CustomEvent('showpilot:next-up', { detail: { title: nx } })); } catch (_) {} }
    }
    if (nextEls.length) {
      const nextDisplay = data.nextScheduled
        ? data.nextScheduledDisplayName || (data.sequences || []).find(s => s.name === data.nextScheduled)?.display_name || data.nextScheduled
        : '—';
      nextEls.forEach(el => {
        if (el.textContent !== nextDisplay) el.textContent = nextDisplay;
      });
    }

    // --- Queue size & queue list ---
    const queueSizeEls = document.querySelectorAll('[data-showpilot-queue-size], [data-openfalcon-queue-size]');
    queueSizeEls.forEach(el => { el.textContent = String((data.queue || []).length); });

    if (typeof data.viewerCancel === 'boolean') viewerCancel = data.viewerCancel;
    const queueListEls = document.querySelectorAll('[data-showpilot-queue-list], [data-openfalcon-queue-list]');
    if (queueListEls.length) {
      const byName = Object.fromEntries((data.sequences || []).map(s => [s.name, s]));
      const queueHtml = (data.queue || []).length === 0
        // Match the server-side renderQueue empty-state shape (v0.32.13+).
        ? '<div class="queue-empty">Queue is empty.</div>'
        // Match the server-side renderQueue shape: each entry is its own
        // <div class="queue-item"> so RF Page Builder's `.queue-list > div`
        // selector matches. The visitor's own requests get showpilot-mine,
        // and a Remove button while they can still be removed (not yet
        // handed to the show player).
        : data.queue.map(e => {
            const seq = byName[e.sequence_name];
            const name = seq ? seq.display_name : e.sequence_name;
            const removable = viewerCancel && e.mine && !e.handed_off_at && e.id;
            const remove = removable
              ? `<button type="button" class="queue-cancel" data-queue-id="${Number(e.id)}" aria-label="Remove my request for ${escapeAttr(name)}">Remove</button>`
              : '';
            return `<div class="queue-item jukebox-queue${e.mine ? ' showpilot-mine' : ''}" data-seq="${escapeAttr(e.sequence_name)}">${escapeHtml(name)}${remove}</div>`;
          }).join('');
      // Only touch the list when it changed, so a Remove button isn't
      // replaced under a finger between polls.
      queueListEls.forEach(el => {
        if (el.__spQueueHtml === queueHtml) return;
        el.innerHTML = queueHtml;
        el.__spQueueHtml = queueHtml;
      });
    }

    // --- Sequence list live rebuild (v0.33.6+) ---
    // When admin adds/removes/reorders/renames sequences (or edits
    // display_name / artist / image_url), the viewer's clickable grid is
    // stale until refresh. We mirror renderPlaylistGrid from
    // lib/viewer-renderer.js client-side and rebuild the affected
    // wrapper's innerHTML when the data signature changes.
    //
    // We find the wrapper by walking up from any [data-seq] element.
    // Templates have at most two wrappers (one in the jukebox container,
    // one in the voting container, if they support both modes). If the
    // server-rendered list was empty at page load, there are no [data-seq]
    // anchors and we can't find the wrapper — viewers in that narrow case
    // need a refresh to see newly-added sequences. Documented as known.
    rebuildPlaylistGridIfNeeded(data);

    // --- Sequence cover images (live-update when admin changes a cover) ---
    // Each sequence-image carries data-seq-name so we can target it precisely.
    // The server returns image_url with a ?v=<mtime> cache-buster, so a different
    // src means the cover was updated. After rebuildPlaylistGridIfNeeded this is
    // typically a no-op (the rebuild used the new url) — kept as a lighter-weight
    // path for the "only the cover changed" case where rebuild was skipped.
    (data.sequences || []).forEach(seq => {
      if (!seq.image_url) return;
      const imgs = document.querySelectorAll(`img[data-seq-name="${CSS.escape(seq.name)}"]`);
      imgs.forEach(img => {
        // (the small one and the full one are the same picture)
        if ((img.getAttribute('src') || '').replace(/&w=240$/, '') !== seq.image_url) {
          img.setAttribute('src', smallCover(seq.image_url));
        }
      });
    });

    // --- Mode container visibility ---
    // Both data-showpilot-container and data-openfalcon-container are honored
    // so templates from earlier versions keep working. We toggle via the
    // HTML5 `hidden` attribute (matching the server-side renderer in
    // v0.33.8+), AND clear any inline `display:none` left by older
    // server renders (in case the user is running a viewer page that
    // was loaded before a server upgrade). Idempotent on repeat calls.
    function setVisible(el, visible) {
      if (visible) {
        el.removeAttribute('hidden');
        // If a previous render set inline display:none, clear it. Don't
        // touch any non-display inline styles the template author may
        // have placed (margin, etc.) — only flip display.
        if (el.style && el.style.display === 'none') el.style.display = '';
      } else {
        el.setAttribute('hidden', '');
        // Belt-and-braces: also set inline display:none for older
        // viewer-side code paths that may have read it directly.
        if (el.style) el.style.display = 'none';
      }
    }
    // Mode changed but the page still has the other layout (e.g. noticed by
    // polling rather than the socket): swap the Race-mode markup in or out.
    if (data.viewerControlMode && (data.viewerControlMode === 'RACE') !== _pageIsRace && !_swapInFlight) {
      _swapInFlight = swapModeMarkup().catch(() => {}).then(() => { _swapInFlight = null; refreshState(); });
    }
    // Listen Only shows the last active mode's list (listDisplayMode),
    // unless the template has its own Listen Only section (v0.33.281).
    const hasListenSection = !!document.querySelector('[data-showpilot-container="listenonly"]');
    const shownMode = (data.viewerControlMode === 'LISTEN' && hasListenSection)
      ? 'NONE' : (data.listDisplayMode || data.viewerControlMode);
    document.querySelectorAll('[data-showpilot-container="jukebox"], [data-openfalcon-container="jukebox"]').forEach(el => {
      setVisible(el, shownMode === 'JUKEBOX');
    });
    document.querySelectorAll('[data-showpilot-container="voting"], [data-openfalcon-container="voting"]').forEach(el => {
      setVisible(el, shownMode === 'VOTING');
    });
    if (data.viewerControlMode) setListenOnly(data.viewerControlMode === 'LISTEN');
    if (data.viewerControlMode) setModeAttr(data.viewerControlMode);
    // After-hours: visible when viewer control is OFF. Mirror of the server-side
    // logic in viewer-renderer.js, so flipping the admin "Off" toggle propagates
    // to viewers within one poll without requiring a reload.
    document.querySelectorAll('[data-showpilot-container="afterhours"]').forEach(el => {
      setVisible(el, data.viewerControlMode === 'OFF');
    });
    // Listen Only / show-on sections (v0.33.281, issue #70)
    if (data.viewerControlMode) {
      document.querySelectorAll('[data-showpilot-container="listenonly"]').forEach(el => {
        setVisible(el, data.viewerControlMode === 'LISTEN');
      });
      document.querySelectorAll('[data-showpilot-container="showon"]').forEach(el => {
        setVisible(el, data.viewerControlMode !== 'OFF');
      });
    }
    // Race mode container visibility (v0.33.155+)
    document.querySelectorAll('[data-showpilot-container="race"]').forEach(el => {
      setVisible(el, data.viewerControlMode === 'RACE');
    });
    // In RACE mode, hide jukebox/voting containers so only race UI shows
    if (data.viewerControlMode === 'RACE') {
      document.querySelectorAll('[data-showpilot-container="jukebox"], [data-showpilot-container="voting"]').forEach(el => {
        setVisible(el, false);
      });
    }

    // --- Race state update (v0.33.155+) ---
    if (data.race) {
      applyRaceTapUpdate({
        counts: data.race.tapCounts || [],
        bars: buildRaceBars(data.race.tapCounts || []),
        leadingSequence: data.race.tapCounts?.[0]?.sequence_name || null,
      });
      if (data.race.winner) {
        // Winner arrived via state poll. Only show the overlay once per winner —
        // track which winner we've already shown so repeated polls don't re-fire it.
        // Also don't show on page load (covered by the boot-time IIFE above).
        if (data.race.winner !== _lastShownRaceWinner) {
          _lastShownRaceWinner = data.race.winner;
          const winSeq = (data.sequences || []).find(s => s.name === data.race.winner);
          showRaceWinner({
            sequenceName: data.race.winner,
            displayName: winSeq ? winSeq.display_name : data.race.winner,
            artist: winSeq ? (winSeq.artist || '') : '',
            tapCount: data.race.tapCounts?.[0]?.count || null,
          });
        }
        // Always disable tap buttons and clear timer when race is over
        document.querySelectorAll('.race-tap-btn').forEach(b => { b.disabled = true; });
        if (_raceTimerInterval) { clearInterval(_raceTimerInterval); _raceTimerInterval = null; }
        const countdownEl = document.getElementById('showpilot-race-countdown');
        if (countdownEl) countdownEl.textContent = 'Race over — next song coming up!';
      } else {
        updateRaceTimer(data.race.endsAt);
      }
    }
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }


  // ============================================================
  // Race mode UI (v0.33.155+)
  // ============================================================
  let _raceTimerInterval = null;
  let _lastShownRaceWinner = null; // track which winner we've already shown the overlay for

  function buildRaceBars(tapCounts) {
    if (!tapCounts || !tapCounts.length) return {};
    const maxTaps = tapCounts[0].count || 1;
    const bars = {};
    tapCounts.forEach(r => { bars[r.sequence_name] = Math.round((r.count / maxTaps) * 100); });
    return bars;
  }

  function applyRaceTapUpdate(data) {
    if (!data) return;
    const { counts, bars, leadingSequence } = data;
    if (!counts) return;
    counts.forEach(r => {
      // All of them: a song can be listed under more than one category.
      document.querySelectorAll('[data-race-count="' + CSS.escape(r.sequence_name) + '"]').forEach(countEl => {
        const old = parseInt(countEl.textContent, 10) || 0;
        countEl.textContent = String(r.count);
        if (r.count > old) {
          countEl.classList.remove('race-bump');
          void countEl.offsetWidth;
          countEl.classList.add('race-bump');
          setTimeout(() => countEl.classList.remove('race-bump'), 300);
        }
      });
      if (bars) {
        document.querySelectorAll('[data-race-bar="' + CSS.escape(r.sequence_name) + '"]').forEach(barEl => { barEl.style.width = (bars[r.sequence_name] || 0) + '%'; });
      }
    });
    document.querySelectorAll('.race-row').forEach(row => {
      const seq = row.getAttribute('data-race-seq');
      row.classList.toggle('race-leading', seq === leadingSequence);
    });
  }

  // Track the endsAt value the timer was last started with so repeated
  // state polls don't needlessly restart a running countdown.
  let _raceTimerEndsAt = null;

  function updateRaceTimer(endsAt) {
    // Don't restart an already-running timer for the same race
    if (endsAt && endsAt === _raceTimerEndsAt && _raceTimerInterval) return;
    if (_raceTimerInterval) { clearInterval(_raceTimerInterval); _raceTimerInterval = null; }
    _raceTimerEndsAt = endsAt || null;

    // Prefer the injected race grid wrapper; fall back to the first race-row's parent
    const container = document.getElementById('showpilot-race-grid') ||
                      (document.querySelector('.race-row') && document.querySelector('.race-row').parentElement);
    if (!container) return;

    // Create timer bar and countdown once; leave them alone on subsequent calls
    let timerBar = document.getElementById('showpilot-race-timer-bar');
    let countdownEl = document.getElementById('showpilot-race-countdown');
    if (!timerBar) {
      timerBar = document.createElement('div');
      timerBar.id = 'showpilot-race-timer-bar';
      // Insert before first child so it appears above the songs
      container.insertBefore(timerBar, container.firstChild);
    }
    if (!countdownEl) {
      countdownEl = document.createElement('div');
      countdownEl.id = 'showpilot-race-countdown';
      timerBar.insertAdjacentElement('afterend', countdownEl);
    }
    if (!endsAt) {
      timerBar.style.width = '100%';
      countdownEl.textContent = 'Race ends with this song';
      return;
    }
    const endMs = new Date(endsAt).getTime();
    const boot = window.__SHOWPILOT__ || {};
    const totalMs = (boot.raceDurationSeconds || 60) * 1000;
    function tick() {
      const remaining = Math.max(0, endMs - Date.now());
      const pct = Math.min(100, Math.round((remaining / totalMs) * 100));
      timerBar.style.width = pct + '%';
      if (remaining <= 10000) timerBar.style.background = '#ff3a4f';
      const secs = Math.ceil(remaining / 1000);
      countdownEl.textContent = remaining > 0 ? secs + 's remaining' : 'Race over!';
      if (remaining <= 0 && _raceTimerInterval) {
        clearInterval(_raceTimerInterval);
        _raceTimerInterval = null;
        // Timer expired client-side — poll state immediately so we pick up
        // the winner the server resolves via its own setTimeout.
        setTimeout(refreshState, 500);
      }
    }
    tick();
    _raceTimerInterval = setInterval(tick, 1000);
  }

  function initRaceUI(data) {
    const overlay = document.getElementById('showpilot-race-winner-overlay');
    if (overlay) { overlay.classList.remove('active'); overlay.innerHTML = ''; }
    _lastShownRaceWinner = null;
    _raceTimerEndsAt = null; // force timer restart for new race
    document.querySelectorAll('.race-tap-btn').forEach(b => { b.disabled = false; });
    document.querySelectorAll('[data-race-bar]').forEach(el => { el.style.width = '0%'; });
    document.querySelectorAll('[data-race-count]').forEach(el => { el.textContent = '0'; });
    document.querySelectorAll('.race-row').forEach(r => r.classList.remove('race-leading'));
    updateRaceTimer(data && data.endsAt ? data.endsAt : null);
  }

  function showRaceWinner(data) {
    document.querySelectorAll('.race-tap-btn').forEach(b => { b.disabled = true; });
    if (_raceTimerInterval) { clearInterval(_raceTimerInterval); _raceTimerInterval = null; }
    _lastShownRaceWinner = data.sequenceName || null; // mark as shown so state poll doesn't re-fire
    const overlay = document.getElementById('showpilot-race-winner-overlay');
    if (!overlay) return;
    const name   = escapeHtml(data.displayName || data.sequenceName || 'Unknown');
    const artist = data.artist ? '<div class="race-winner-artist">' + escapeHtml(data.artist) + '</div>' : '';
    const taps   = data.tapCount != null ? '<div class="race-winner-taps">\uD83C\uDFC6 ' + data.tapCount + ' taps</div>' : '';
    overlay.innerHTML =
      '<div class="race-winner-flag">\uD83C\uDFC1</div>' +
      '<div class="race-winner-label">' + _pt('Winner!') + '</div>' +
      '<div class="race-winner-song">' + name + '</div>' +
      artist + taps +
      '<div style="color:rgba(255,255,255,0.5);font-size:0.8em">Playing next \u2013 tap to dismiss</div>';
    overlay.classList.add('active');
    launchRaceConfetti();
    overlay.addEventListener('click', () => overlay.classList.remove('active'), { once: true });
  }

  function launchRaceConfetti() {
    const colors = ['#ffd700','#ff6b35','#ff3a4f','#4fc3f7','#81c784','#ce93d8','#fff'];
    for (let i = 0; i < 80; i++) {
      const el = document.createElement('div');
      el.className = 'race-confetti-piece';
      const color    = colors[Math.floor(Math.random() * colors.length)];
      const x        = Math.random() * 100;
      const duration = 1.5 + Math.random() * 2;
      const delay    = Math.random() * 0.8;
      const size     = 6 + Math.floor(Math.random() * 10);
      el.style.cssText = 'left:' + x + 'vw;top:-20px;background:' + color +
        ';width:' + size + 'px;height:' + size + 'px' +
        ';animation-duration:' + duration + 's;animation-delay:' + delay + 's';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), (duration + delay + 0.2) * 1000);
    }
  }

  // Global tap handler called from race row buttons
  window.ShowPilotRaceTap = async function(sequenceName) {
    try {
      await fetch('/api/race/tap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sequenceName }),
      });
      // Server emits raceTapUpdate via socket — UI updates from there
    } catch {}
  };

  // Initialize race UI on page load if mode is already RACE.
  // Runs after DOMContentLoaded so #showpilot-race-grid is in the DOM.
  // We intentionally do NOT show the winner overlay on page load — it is a
  // real-time socket event, not persistent state to re-show on refresh.
  document.addEventListener('DOMContentLoaded', function() {
    const boot = window.__SHOWPILOT__ || {};
    if (boot.mode === 'RACE') {
      if (boot.raceActive && !boot.raceWinner) {
        updateRaceTimer(boot.raceEndsAt || null);
      } else if (boot.raceWinner) {
        document.querySelectorAll('.race-tap-btn').forEach(b => { b.disabled = true; });
        const countdownEl = document.getElementById('showpilot-race-countdown');
        if (countdownEl) countdownEl.textContent = 'Race over — next song coming up!';
      }
    }
  });

  // Heartbeat (for active viewer count). Since v0.33.288-beta.1 it also keeps
  // a copy of this phone's signed visitor ID (`vt`) in localStorage and sends
  // it back as X-SP-Viewer, so clearing cookies doesn't make a new visitor.
  function spHeartbeat() {
    let vt = '';
    try { vt = localStorage.getItem('sp_vt') || ''; } catch (_) {}
    const headers = /^[0-9a-f]{32}\.[0-9a-f]{16}$/.test(vt) ? { 'X-SP-Viewer': vt } : {};
    fetch('/api/heartbeat', { method: 'POST', credentials: 'include', headers })
      .then(r => r.json())
      .then(d => { if (d && typeof d.vt === 'string' && d.vt !== vt) { try { localStorage.setItem('sp_vt', d.vt); } catch (_) {} } })
      .catch(() => {});
  }
  setInterval(spHeartbeat, 15000);

  // Poll state every 3s for live updates (Socket.io provides instant updates too)
  setInterval(refreshState, 3000);

  // ============================================================
  // Tiebreak UI (v0.24.0+)
  // ============================================================
  // Renders a sticky banner at the top of the page when a tiebreak is
  // active, plus visual emphasis on the tied candidates within the
  // existing voting list. The banner shows a countdown timer and
  // lists the tied songs as tap targets — tapping casts a tiebreak
  // vote via /api/tiebreak-vote (rather than the regular /api/vote).
  //
  // Design intent: the existing voting list stays intact so users can
  // see the score progression. We just overlay an urgent banner and
  // mark the candidates with a visible badge so users know which two
  // are eligible for the tiebreak vote.
  function showTiebreakUI(data) {
    if (!data || !Array.isArray(data.candidates) || data.candidates.length < 2) return;
    // The deadline is a wall-clock moment, computed server-side as
    // min(timer-cap, current-song-end). The viewer countdown is just
    // (deadline - now) capped at 0 — no need to know the configured
    // timer duration, just the absolute end moment.
    const deadlineMs = data.deadlineAtMs || (data.startedAtMs && data.durationSec
      ? data.startedAtMs + data.durationSec * 1000
      : Date.now() + 60000);
    tiebreakState = {
      candidates: data.candidates,
      deadlineMs,
    };
    hasTiebreakVoted = false;
    renderTiebreakBanner();
    markTiebreakCandidatesInList();
    startTiebreakCountdown();
  }

  function clearTiebreakUI() {
    tiebreakState = null;
    if (tiebreakCountdownTimer) {
      clearInterval(tiebreakCountdownTimer);
      tiebreakCountdownTimer = null;
    }
    const banner = document.getElementById('showpilot-tiebreak-banner');
    if (banner) banner.remove();
    document.querySelectorAll('.cell-vote-playlist').forEach(el => {
      el.classList.remove('showpilot-tiebreak-candidate');
      const badge = el.querySelector('.showpilot-tie-badge');
      if (badge) badge.remove();
    });
  }

  function renderTiebreakBanner() {
    let banner = document.getElementById('showpilot-tiebreak-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'showpilot-tiebreak-banner';
      // Inline styles — keeps the banner self-contained even if a
      // template's CSS doesn't include rules for it. Templates can
      // restyle by setting CSS variables (--showpilot-tiebreak-bg etc.)
      // or by overriding #showpilot-tiebreak-banner directly.
      banner.style.cssText = [
        'position: fixed',
        'top: 0',
        'left: 0',
        'right: 0',
        'z-index: 9997',
        'padding: 14px 18px',
        'background: var(--showpilot-tiebreak-bg, linear-gradient(135deg, #d63031, #6c0e0e))',
        'color: var(--showpilot-tiebreak-text, #fff)',
        'font-family: var(--showpilot-toast-font, system-ui, -apple-system, sans-serif)',
        'box-shadow: 0 6px 18px rgba(0,0,0,0.5)',
        'animation: showpilot-tb-shake 0.7s cubic-bezier(.36,.07,.19,.97) both',
        'animation-iteration-count: 2',
      ].join(';');
      document.body.appendChild(banner);
      // Add keyframes once
      if (!document.getElementById('showpilot-tb-keyframes')) {
        const styleEl = document.createElement('style');
        styleEl.id = 'showpilot-tb-keyframes';
        styleEl.textContent = `
          @keyframes showpilot-tb-shake {
            10%, 90% { transform: translate3d(-1px, 0, 0); }
            20%, 80% { transform: translate3d(2px, 0, 0); }
            30%, 50%, 70% { transform: translate3d(-3px, 0, 0); }
            40%, 60% { transform: translate3d(3px, 0, 0); }
          }
          @keyframes showpilot-tb-pulse {
            0%, 100% { box-shadow: 0 0 0 0 rgba(255, 80, 80, 0.7); }
            50% { box-shadow: 0 0 0 10px rgba(255, 80, 80, 0); }
          }
          .showpilot-tiebreak-candidate {
            outline: 3px solid var(--showpilot-tiebreak-accent, #ff5050) !important;
            outline-offset: -3px;
            animation: showpilot-tb-pulse 1.5s infinite;
          }
          .showpilot-tie-badge {
            display: inline-block;
            background: var(--showpilot-tiebreak-bg, #d63031);
            color: var(--showpilot-tiebreak-text, #fff);
            font-size: 0.7rem;
            font-weight: 700;
            padding: 2px 8px;
            border-radius: 999px;
            margin-left: 8px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            vertical-align: middle;
          }
          #showpilot-tiebreak-banner button {
            background: rgba(255,255,255,0.18);
            border: 1px solid rgba(255,255,255,0.4);
            color: inherit;
            font-family: inherit;
            font-size: 0.95rem;
            font-weight: 600;
            padding: 8px 14px;
            margin: 4px;
            border-radius: 8px;
            cursor: pointer;
          }
          #showpilot-tiebreak-banner button:hover {
            background: rgba(255,255,255,0.3);
          }
          #showpilot-tiebreak-banner button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
          }
        `;
        document.head.appendChild(styleEl);
      }
    }
    if (!tiebreakState) return;
    const candList = tiebreakState.candidates.map(c => `
      <button data-tb-candidate="${escapeAttr(c.sequenceName)}" onclick="window.ShowPilotTiebreakVote('${escapeJsString(c.sequenceName)}')">
        ${escapeHtml(c.displayName || c.sequenceName)}
      </button>
    `).join('');
    banner.innerHTML = `
      <div style="text-align:center;">
        <div style="font-weight:800;font-size:1.05rem;letter-spacing:0.05em;text-transform:uppercase;">
          ⚡ Tiebreak — Vote Now ⚡
        </div>
        <div style="font-size:0.85rem;opacity:0.9;margin-top:4px;">
          Vote within <span id="showpilot-tb-countdown">--</span>s or all votes are dumped.
        </div>
        <div style="margin-top:10px;display:flex;flex-wrap:wrap;justify-content:center;">
          ${candList}
        </div>
      </div>
    `;
  }

  function markTiebreakCandidatesInList() {
    if (!tiebreakState) return;
    const candidateNames = tiebreakState.candidates.map(c => c.sequenceName);
    document.querySelectorAll('.cell-vote-playlist').forEach(el => {
      const seqName = el.getAttribute('data-seq');
      if (seqName && candidateNames.includes(seqName)) {
        el.classList.add('showpilot-tiebreak-candidate');
        if (!el.querySelector('.showpilot-tie-badge')) {
          const badge = document.createElement('span');
          badge.className = 'showpilot-tie-badge';
          badge.textContent = 'TIE';
          el.appendChild(badge);
        }
      }
    });
  }

  function startTiebreakCountdown() {
    if (tiebreakCountdownTimer) clearInterval(tiebreakCountdownTimer);
    const tick = () => {
      if (!tiebreakState) return;
      const remaining = Math.max(0, Math.ceil((tiebreakState.deadlineMs - Date.now()) / 1000));
      const cdEl = document.getElementById('showpilot-tb-countdown');
      if (cdEl) cdEl.textContent = String(remaining);
      if (remaining <= 0) {
        // Visual feedback that timer is up. Server will emit tiebreakFailed
        // (or we'll get a state update with no tiebreak active) shortly,
        // and that will clean us up.
        if (cdEl) cdEl.textContent = 'time up';
      }
    };
    tick();
    tiebreakCountdownTimer = setInterval(tick, 250);
  }

  function showTiebreakFailedToast(data) {
    // Use the existing winner-toast infrastructure with different content.
    // We don't have the renderer's showWinnerToast helper exposed to us,
    // so just log and rely on the "votes dumped" implication being clear
    // when the tiebreak banner disappears. Templates can listen for the
    // socket event themselves if they want a custom failure UI.
    console.info('[ShowPilot] tiebreak expired — votes dumped:', data);
  }

  // Vote click during tiebreak — routes to the tiebreak endpoint instead
  // of the main vote endpoint. Exposed globally so the banner buttons can
  // call it directly. Returns nothing; uses showMessage for feedback.
  window.ShowPilotTiebreakVote = async function(sequenceName) {
    if (hasTiebreakVoted) {
      showMessage(MSG_IDS.alreadyVoted);
      return;
    }
    let body;
    try { body = await buildBody({ sequenceName }); }
    catch { return; }
    const result = await postJson('/api/tiebreak-vote', body);
    if (result.ok) {
      hasTiebreakVoted = true;
      showMessage(MSG_IDS.voteSuccess);
      // (v0.32.11+) Same reasoning as ShowPilotVote — refresh immediately
      // so the user sees their tiebreak vote register without waiting on
      // the tiebreakVoteUpdate socket event.
      refreshState();
    } else {
      showFailure(result.data);
    }
  };

  function escapeAttr(s) {
    return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  }
  function escapeJsString(s) {
    return String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'");
  }

  // ============================================================
  // Playlist grid live rebuild (v0.33.6+)
  // ============================================================
  // Mirrors lib/viewer-renderer.js#renderPlaylistGrid so the viewer's
  // clickable list updates without a refresh when admin edits the
  // sequence list. Called from applyStateUpdate on every state poll.
  //
  // We find playlist wrappers by walking up from any [data-seq]
  // element. The wrapper is the parent that holds rows. Templates may
  // have one (single-mode template) or two (dual-mode template, one
  // wrapper per mode-container). We rebuild each wrapper independently
  // and only when its computed signature differs from the data — so
  // unchanged wrappers don't churn the DOM and unrelated event handlers
  // / hover state survive.
  //
  // The empty-initial-load edge case: if the page was rendered with
  // zero sequences, there are no [data-seq] anchors to find a wrapper
  // by, and a subsequent admin sequence-add won't appear until the
  // viewer refreshes. Acceptable trade-off — alternative would be
  // emitting a sentinel element on every {PLAYLISTS} substitution,
  // which risks breaking template CSS that targets direct-child
  // siblings (.voting_table grid-template-columns, etc.).

  // Stable signature of the desired grid contents — name, display_name,
  // artist, and image_url. Order matters (admin-controlled ordering is
  // meaningful). Mode is included so a JUKEBOX→VOTING flip forces a
  // rebuild. Vote counts are intentionally excluded: they're managed by
  // the direct DOM update in applyStateUpdate and don't need a full
  // innerHTML rebuild on every vote change.
  function computeGridSignature(sequences, mode, catOpts) {
    const parts = [mode, 'cat:' + (catOpts && catOpts.categoryHeaders === false ? '0' : '1') + ':' + ((catOpts && catOpts.uncategorizedLabel) || '')];
    for (const s of sequences) {
      parts.push(
        s.name + '|' +
        (s.display_name || '') + '|' +
        (s.artist || '') + '|' +
        (s.image_url || '') + '|' +
        (s.category || '') + '|' +
        badgeList(s).join(',') + '|' + (s.badgeLook ? s.badgeLook.cls + s.badgeLook.layer + s.badgeLook.name : '') + '|' +
        (s.cooldown ? s.cooldown.text : '')
        // vote counts excluded — managed by the direct DOM update in applyStateUpdate
      );
    }
    return parts.join('\n');
  }

  // Mirror of the server's renderPlaylistGrid — must produce IDENTICAL
  // markup so click handlers and template CSS keep working. If you
  // change one side, change the other. (Tested by comparing rendered
  // HTML in /tmp/test-playlist-rebuild.js.)
  //
  // Note: we use escapeHtml (not escapeAttr) for data-seq and
  // data-seq-name values because that's what the server-side renderer
  // does — escapeAttr doesn't escape ' or > and would produce
  // divergent markup for sequences with those chars in their names.
  // Mirror of lib/viewer-renderer.js#withCategoryHeaders — change both.
  // The list arrives pre-grouped from /api/state; emit a header row each
  // time the category changes.
  function withCategoryHeaders(sequences, opts, rowFn) {
    const on = !opts || opts.categoryHeaders !== false;
    const anyCat = on && sequences.some(s => s.category && String(s.category).trim());
    if (!anyCat) return sequences.map(rowFn);
    const other = (opts && typeof opts.uncategorizedLabel === 'string' && opts.uncategorizedLabel.trim()) || 'Other';
    const out = [];
    let prevKey = null;
    for (const seq of sequences) {
      const label = (seq.category && String(seq.category).trim()) || other;
      const key = label.toLowerCase();
      if (key !== prevKey) {
        out.push(`<div class="sequence-category-header category-label" data-showpilot-category="${escapeHtml(label)}">${escapeHtml(label)}</div>`);
        prevKey = key;
      }
      out.push(rowFn(seq));
    }
    return out;
  }

  // Mirrors of lib/viewer-renderer.js#badgeList, badgeLabels and badgeSlug.
  function badgeList(seq) {
    const list = Array.isArray(seq.badges) ? seq.badges : [seq.badge];
    return list.map(b => String(b == null ? '' : b).trim()).filter(Boolean);
  }
  function badgeLabels(badges) {
    const html = badges.map(b => `<span class="sequence-badge">${escapeHtml(b)}</span>`).join('');
    return badges.length > 1 ? `<span class="sequence-badges">${html}</span>` : html;
  }
  function badgeSlug(b) {
    return String(b).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'badge';
  }

  // Songs already in the request queue get the showpilot-queued class and
  // data-queue-position (1 = next), the same as the server renders, so a
  // template (or the "Dim songs already in the queue" setting) can style them.
  let _lastQueued = null;
  function markQueued(queue) {
    const pos = {};
    queue.forEach((q, i) => { if (!pos[q.sequence_name]) pos[q.sequence_name] = i + 1; });
    document.querySelectorAll('.sequence-item[data-seq]').forEach(el => {
      const p = pos[el.getAttribute('data-seq')];
      el.classList.toggle('showpilot-queued', !!p);
      if (p) { if (el.getAttribute('data-queue-position') !== String(p)) el.setAttribute('data-queue-position', String(p)); }
      else if (el.hasAttribute('data-queue-position')) el.removeAttribute('data-queue-position');
    });
    _lastQueued = queue;
  }

  // data-showpilot-mode on <html> and <body> for template CSS (the server
  // sets it on load; this keeps it current when the mode changes).
  const MODE_SLUGS = { VOTING: 'voting', JUKEBOX: 'jukebox', RACE: 'race', LISTEN: 'listen-only', OFF: 'off' };
  function setModeAttr(raw) {
    const slug = MODE_SLUGS[raw] || 'off';
    [document.documentElement, document.body].forEach(el => {
      if (el && el.getAttribute('data-showpilot-mode') !== slug) el.setAttribute('data-showpilot-mode', slug);
    });
  }

  // Listen Only: body class plus one notice above the song list.
  function setListenOnly(on) {
    listenOnly = on;
    if (!document.body) return;
    document.body.classList.toggle('showpilot-listen-only', on);
    let note = document.getElementById('showpilot-listen-notice');
    if (!on) { if (note) note.remove(); return; }
    if (note) return;
    const wrappers = findPlaylistWrappers().filter(w => w.offsetParent !== null);
    const at = wrappers[0];
    if (!at || !at.parentElement) return;
    note = document.createElement('div');
    note.id = 'showpilot-listen-notice';
    note.className = 'showpilot-listen-notice';
    note.setAttribute('role', 'status');
    note.textContent = LISTEN_MSG;
    at.parentElement.insertBefore(note, at);
  }

  function renderRowsForMode(sequences, voteCountsByName, mode, catOpts) {
    return withCategoryHeaders(sequences, catOpts, seq => {
      const safeNameJs = escapeJsString(seq.name);
      const safeNameAttr = escapeHtml(seq.name);
      const safeDisplay = escapeHtml(seq.display_name || seq.name);
      const safeArtist = seq.artist ? escapeHtml(seq.artist) : '';
      const count = voteCountsByName[seq.name] || 0;
      // width/height are presentational hints — author CSS overrides them.
      // See lib/viewer-renderer.js renderPlaylistGrid for the full rationale.
      // Mirror the server-side defaults here so live rebuilds (mode flip,
      // sequence list change) don't reintroduce native-resolution images.
      const artImg = seq.image_url
        ? `<img class="sequence-image" data-seq-name="${safeNameAttr}" src="${escapeHtml(smallCover(seq.image_url))}" alt="" width="40" loading="lazy" />`
        : '';
      // Badge: same markup as the server (queued state is applied after by markQueued).
      const badges = badgeList(seq);
      const badge = badges[0] || '';
      const look = badge ? seq.badgeLook : null; // badge designer
      // Cooldown marks (v0.33.258), same as the server's cooldownMarkup.
      const cd = seq.cooldown && typeof seq.cooldown === 'object' ? seq.cooldown : null;
      const cdText = cd ? String(cd.text || '') : '';
      const cdCls = cd ? ' showpilot-cooldown' : '';
      const extraCls = (badge ? ' showpilot-badge' + badges.map(b => ` showpilot-badge-${badgeSlug(b)}`).join('') : '') + (look ? ' ' + look.cls : '') + cdCls;
      const extraAttr = (badge ? ` data-badge="${escapeHtml(badge)}"` : '') + (badges.length > 1 ? ` data-badges="${escapeHtml(badges.join('|'))}"` : '') +
        (cd ? ` data-cooldown="${escapeHtml(cdText)}" data-cooldown-left="${Number(cd.left) || 0}" data-cooldown-unit="${cd.unit === 'songs' ? 'songs' : 'minutes'}" aria-disabled="true"` : '');
      const badgeEl = look ? '' : badgeLabels(badges);
      const nameEl = safeDisplay + (look ? look.name : '');
      // Inside the artist line, like the server render.
      const artistHtml = safeArtist + (cd ? `<span class="sequence-cooldown">Available again ${escapeHtml(cdText)}</span>` : '');
      if (mode === 'VOTING') {
        return `<div class="cell-vote-playlist sequence-item${extraCls}" onclick="ShowPilotVote('${safeNameJs}')" data-seq="${safeNameAttr}"${extraAttr}><div>${artImg}<span class="sequence-name">${nameEl}</span>${badgeEl}<div class="cell-vote-playlist-artist sequence-artist">${artistHtml}</div><span class="sequence-votes" data-seq-votes="${safeNameAttr}">${count}</span></div>${look ? look.layer : ''}</div><div class="cell-vote${cdCls}" onclick="ShowPilotVote('${safeNameJs}')" data-seq-count="${safeNameAttr}">${count}</div>`;
      } else {
        return `<div class="jukebox-list sequence-item${extraCls}" onclick="ShowPilotRequest('${safeNameJs}')" data-seq="${safeNameAttr}"${extraAttr}><div>${artImg}<span class="sequence-name">${nameEl}</span>${badgeEl}<div class="jukebox-list-artist sequence-artist">${artistHtml}</div><span class="sequence-requests" data-seq-requests="${safeNameAttr}"></span></div>${look ? look.layer : ''}</div>`;
      }
    }).join('');
  }

  // Find the unique playlist wrapper(s) by walking up from existing rows.
  // Returns 0, 1, or 2 elements depending on template shape.
  function findPlaylistWrappers() {
    const wrappers = new Set();
    document.querySelectorAll('[data-seq]').forEach(el => {
      // Skip queue items and tiebreak candidate buttons — they also use
      // data-seq but live in different parents. Identify them by class.
      if (el.classList.contains('queue-item')) return;
      if (el.hasAttribute('data-tb-candidate')) return;
      if (el.parentElement) wrappers.add(el.parentElement);
    });
    return Array.from(wrappers);
  }

  // Per-wrapper signature cache so we only rebuild on actual change.
  // WeakMap so detached wrappers GC normally.
  const _gridSigCache = new WeakMap();

  // The badge designer's CSS and layout script, kept current on open pages.
  function applyBadgeDesign(rev) {
    if (rev === undefined) return;
    let link = document.getElementById('showpilot-badge-design');
    if (!rev) { if (link) link.remove(); return; }
    const href = '/viewer-badges.css?v=' + rev;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'stylesheet'; link.id = 'showpilot-badge-design';
      document.head.appendChild(link);
    }
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    if (!document.querySelector('script[src^="/badge-design.js"]')) {
      const s = document.createElement('script');
      s.src = '/badge-design.js?v=1';
      document.head.appendChild(s);
    }
  }

  function rebuildPlaylistGridIfNeeded(data) {
    applyBadgeDesign(data.badgeRev);
    const sequences = data.sequences || [];
    const mode = data.listDisplayMode || data.viewerControlMode || 'OFF';
    // Only meaningful in JUKEBOX or VOTING; in OFF the mode containers
    // are hidden, so rebuilding their stale contents wastes work but
    // doesn't hurt. Skip to keep churn low.
    if (mode !== 'JUKEBOX' && mode !== 'VOTING') return;

    const voteCountsByName = {};
    (data.voteCounts || []).forEach(v => { voteCountsByName[v.sequence_name] = v.count; });
    const catOpts = { categoryHeaders: data.categoryHeaders, uncategorizedLabel: data.uncategorizedLabel };
    const desiredSig = computeGridSignature(sequences, mode, catOpts);

    const wrappers = findPlaylistWrappers();
    if (wrappers.length === 0) return; // Empty-initial-load edge case.

    for (const wrapper of wrappers) {
      // Determine which mode this wrapper belongs to. Walk up to the
      // nearest [data-showpilot-container] ancestor and read its mode.
      // If no container ancestor (single-mode template with no mode
      // container), assume the active mode.
      let targetMode = mode;
      let cur = wrapper;
      while (cur && cur !== document.body) {
        const c = cur.getAttribute && cur.getAttribute('data-showpilot-container');
        if (c === 'jukebox') { targetMode = 'JUKEBOX'; break; }
        if (c === 'voting') { targetMode = 'VOTING'; break; }
        cur = cur.parentElement;
      }
      // Only rebuild a wrapper whose mode matches the active mode —
      // the inactive one is hidden anyway and won't be seen.
      if (targetMode !== mode) continue;

      const wrapperSig = _gridSigCache.get(wrapper);
      if (wrapperSig === desiredSig) continue;

      wrapper.innerHTML = renderRowsForMode(sequences, voteCountsByName, targetMode, catOpts);
      _gridSigCache.set(wrapper, desiredSig);
      if (_lastQueued) markQueued(_lastQueued);
    }
  }

  // Initial heartbeat + immediate state refresh
  spHeartbeat();
  refreshState();

  // Try Socket.io if available for instant updates
  try {
    if (window.io) {
      const socket = window.io();
      pageSock = socket;
      socket.on('spBlocked', () => spGoDark());
      socket.on('voteUpdate', () => refreshState());
      socket.on('queueUpdated', () => refreshState());
      socket.on('nowPlaying', () => refreshState());
      socket.on('nextScheduled', () => refreshState());
      socket.on('voteReset', () => {
        hasVoted = false;
        hasTiebreakVoted = false;
        votedFor = null;
        // Clear any tiebreak banner that's still on screen — round
        // moved on (either resolution succeeded or timer expired).
        clearTiebreakUI();
        refreshState();
      });
      socket.on('sequencesReordered', () => refreshState());
      socket.on('sequencesSynced', () => refreshState());
      // Mode toggle (admin flipping JUKEBOX / VOTING / OFF) — fires
      // server-side in routes/plugin.js. Without this, viewers wait up
      // to 3s for the next poll to see the after-hours block appear or
      // the active grid swap. With it, propagation is instant.
      socket.on('viewerModeChanged', (data) => onModeChanged(data && data.mode));
      // A different viewer template was activated (by hand or on a schedule):
      // reload onto it (v0.33.231+).
      socket.on('viewerTemplateChanged', () => reloadForNewTemplate());
      // ---- Tiebreak events (v0.24.0+) ----
      socket.on('tiebreakStarted', (data) => {
        showTiebreakUI(data);
      });
      socket.on('tiebreakFailed', (data) => {
        showTiebreakFailedToast(data);
        clearTiebreakUI();
      });
      socket.on('tiebreakVoteUpdate', () => refreshState());
      // On reconnect (after network blip or mobile background-suspend),
      // resync state immediately. Otherwise we'd keep showing whatever
      // round we had before disconnect, including a stale "already
      // voted" gate. Socket.io fires 'connect' both on initial connect
      // and on each reconnect, so this covers both.
      socket.on('connect', () => refreshState());

      // ---- Race mode socket events (v0.33.155+) ----
      socket.on('showButtonsUpdate', (data) => applyShowButtonsState(data));
      // Live announcements (the Listen on Phone player handles them).
      socket.on('liveAnnounceReady', (d) => { if (window.__spLiveAnnounce) window.__spLiveAnnounce.ready(d); });
      socket.on('liveAnnounce', (d) => { if (window.__spLiveAnnounce) window.__spLiveAnnounce.play(d); });
      socket.on('liveAnnounceStop', (d) => { if (window.__spLiveAnnounce) window.__spLiveAnnounce.stop(d); });
      socket.on('raceStarted', (data) => {
        initRaceUI(data);
        refreshState();
      });
      socket.on('raceTapUpdate', (data) => {
        applyRaceTapUpdate(data);
      });
      socket.on('raceWinner', (data) => {
        showRaceWinner(data);
      });
      socket.on('raceEnded', () => {
        // No winner (no taps at all) — just re-render state
        refreshState();
      });
    }
  } catch {}

  // Mobile devices commonly suspend background tabs aggressively. When
  // the user comes back to the page (visibilitychange to 'visible'),
  // pull a fresh state so we don't continue working from stale data.
  // Pairs with the socket reconnect handler above — covers the case
  // where the socket reconnected silently in the background but the
  // tab missed events while suspended.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshState();
    }
  });

  // ============================================================
  // LISTEN ON PHONE — Web Audio API player with sample-precise sync
  //
  // Sync strategy (timestamp-anchored, NTP-style):
  //   1. Server provides trackStartedAtMs (epoch ms when current track began on FPP)
  //      AND serverNowMs in same response — client computes clock offset
  //   2. Client decodes full audio file into AudioBuffer (~5MB per song, fine in RAM)
  //   3. Schedules playback at exact moment via AudioContext.start(when, offset):
  //        offset = (clientNow + clockOffset - trackStartedAtMs) / 1000
  //        when   = audioCtx.currentTime + 0.05  (small lead-in to be safe)
  //   4. Pre-fetches next song's AudioBuffer while current plays — zero gap
  //   5. Re-syncs once per second with cheap REST poll (no per-second WebSocket needed)
  //
  // Commercial-grade sync without C++ or Node.
  //
  // Player UI is sticky bottom-of-page when open. "Hide" minimizes to a small
  // status pill while audio keeps playing.
  // ============================================================
  // ============================================================
  // ============================================================
  // PAGE EFFECTS — full-screen ambient overlays (snow, leaves,
  // fireworks, hearts, stars, bats, confetti, petals, embers,
  // bubbles, rain — plus 'none').
  //
  // Three knobs from the server:
  //   pageEffect          — string id (see EFFECTS table below)
  //   pageEffectColor     — '' for the effect's default, or any CSS color
  //   pageEffectIntensity — 'subtle' | 'medium' | 'heavy'
  //
  // Engine contract: each effect declares { name, defaultColor, build }.
  // build(layer, color, count) populates `layer` with absolutely-positioned
  // children using whatever animations the effect needs. The engine
  // handles the layer container, lifecycle (start/stop/swap), and
  // prefers-reduced-motion respect. Effects don't need to clean up — when
  // we swap, we drop the whole layer and rebuild.
  //
  // Backward compat: bootstrap.pageSnowEnabled is mapped to pageEffect='snow'
  // by the server, so old templates that hardcoded that name keep working.
  //
  // pointer-events:none on the layer so it never blocks clicks. z-index
  // sits above page background but below the player bar.
  // ============================================================
  // ============================================================
  // Long-name truncation guard (v0.32.14+)
  // ============================================================
  // Some imported third-party templates (e.g. RF Page Builder)
  // style `.sequence-name` with `white-space: nowrap; overflow: hidden;
  // text-overflow: ellipsis;`. That assumes one-line song titles. Real
  // shows have titles like "Walk the Dinosaur (From Ice Age: Dawn of
  // the Dinosaurs)" which then truncate to "Walk the Din…". The
  // template author can't anticipate every show's catalog, and asking
  // every operator to learn CSS to fix it is a non-starter.
  //
  // Strategy: inject a low-specificity defensive rule that allows
  // wrapping AND caps at 2 lines. We scope it to .sequence-name inside
  // .sequence-item — that's RF Page Builder territory. Built-in
  // ShowPilot templates and canonical RF templates never style
  // .sequence-name (they target .jukebox-list / .cell-vote-playlist
  // descendants), so this override is invisible to them.
  //
  // We use !important so RFPB's existing rules don't beat us. The
  // 2-line clamp uses both the modern `line-clamp` and the legacy
  // `-webkit-line-clamp` for browser coverage; modern browsers honor
  // both. The min-width:0 guard prevents flex children from refusing
  // to shrink and overflowing their card.
  // ============================================================
  (function initSequenceNameWrap() {
    if (document.getElementById('of-seqname-wrap-style')) return; // idempotent
    const style = document.createElement('style');
    style.id = 'of-seqname-wrap-style';
    style.textContent = `
      .sequence-item .sequence-name {
        white-space: normal !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        display: -webkit-box !important;
        -webkit-line-clamp: 2 !important;
        line-clamp: 2 !important;
        -webkit-box-orient: vertical !important;
        word-break: break-word;
        min-width: 0;
      }
      .sequence-item .sequence-artist {
        white-space: normal !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        display: -webkit-box !important;
        -webkit-line-clamp: 1 !important;
        line-clamp: 1 !important;
        -webkit-box-orient: vertical !important;
        word-break: break-word;
        min-width: 0;
      }
    `;
    // Append to <head> so it lands before the template's late <style>
    // blocks at the end of <body>. CSS source order is what determines
    // which rule wins among tied specificity, so position matters; but
    // we also use !important to win across the board against templates
    // that put nowrap rules in the body's late <style>.
    (document.head || document.documentElement).appendChild(style);
  })();

  // ============================================================
  // Page effects engine — snow / leaves / etc.
  (function initPageEffects() {
    const prefersReduced = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return; // respect OS-level motion preference always

    let layer = null;
    let styleEl = null;
    // Track last-applied state to avoid pointless rebuilds. The poll runs
    // every 5s; if nothing changed we skip the DOM churn (and the visual
    // restart of the animations).
    let last = { name: null, color: null, intensity: null };

    // ============================================================
    // KEYFRAMES — emitted once, shared across all effects. We don't
    // namespace per-effect because most fall/drift effects share the
    // same fall + sway pattern; keeping it DRY makes the file shorter.
    // ============================================================
    function ensureStyle() {
      if (styleEl) return;
      styleEl = document.createElement('style');
      styleEl.textContent = `
        @keyframes ofPageFall {
          0%   { transform: translateY(-30px) rotate(0deg); }
          100% { transform: translateY(108vh) rotate(360deg); }
        }
        @keyframes ofPageDrift {
          0%   { transform: translateY(-30px) rotate(-25deg); }
          100% { transform: translateY(108vh) rotate(335deg); }
        }
        @keyframes ofPageSway {
          0%   { margin-left: 0; }
          100% { margin-left: var(--of-sway, 30px); }
        }
        @keyframes ofPageRise {
          0%   { transform: translateY(110vh) rotate(0deg); opacity: 0; }
          10%  { opacity: var(--of-peak-opacity, 0.8); }
          90%  { opacity: var(--of-peak-opacity, 0.8); }
          100% { transform: translateY(-30px) rotate(360deg); opacity: 0; }
        }
        @keyframes ofPageTwinkle {
          0%, 100% { opacity: 0.2; transform: scale(0.8); }
          50%      { opacity: 1;   transform: scale(1.1); }
        }
        @keyframes ofPageBatFly {
          0%   { transform: translateX(-12vw) translateY(0); }
          100% { transform: translateX(112vw) translateY(var(--of-bat-dy, 8vh)); }
        }
        @keyframes ofPageBatFlap {
          0%, 100% { transform: scaleY(1); }
          50%      { transform: scaleY(0.55); }
        }
        @keyframes ofPageRain {
          0%   { transform: translateY(-30vh); }
          100% { transform: translateY(108vh); }
        }
        @keyframes ofPageBurst {
          0%   { transform: scale(0); opacity: 0; }
          10%  { opacity: 1; }
          70%  { opacity: 1; }
          100% { transform: scale(1); opacity: 0; }
        }
      `;
      document.head.appendChild(styleEl);
    }

    // ============================================================
    // INTENSITY MAPS — per-effect particle counts.
    // Heavier effects (fireworks, bats) ship fewer at "heavy" than
    // small confetti would, because each is bigger / more visually loud.
    // ============================================================
    const COUNTS = {
      // [subtle, medium, heavy]
      snow:      [25, 50, 90],
      leaves:    [15, 30, 55],
      fireworks: [3,  6,  12],
      hearts:    [20, 40, 70],
      stars:     [30, 60, 110],
      bats:      [3,  6,  10],
      confetti:  [40, 80, 140],
      petals:    [20, 40, 70],
      embers:    [25, 50, 90],
      bubbles:   [15, 30, 55],
      rain:      [60, 120, 200],
    };
    function pickCount(name, intensity) {
      const arr = COUNTS[name];
      if (!arr) return 0;
      const idx = intensity === 'subtle' ? 0 : intensity === 'heavy' ? 2 : 1;
      return arr[idx];
    }

    // ============================================================
    // EFFECT DEFINITIONS — each is { defaultColor, build(layer, color, count) }.
    // `color` is always a non-empty string here (the engine substitutes
    // defaultColor when the admin left the override blank).
    //
    // Each effect creates absolutely-positioned children inside `layer`.
    // Random number tweaks aim for "feels alive" not "looks identical".
    // ============================================================
    const EFFECTS = {
      // ---------- SNOW ----------
      snow: {
        defaultColor: '#ffffff',
        build(root, color, count) {
          const flakeSvg = (col) => `<svg viewBox="0 0 14 14" xmlns="http://www.w3.org/2000/svg"><g stroke="${col}" stroke-width="0.8" stroke-linecap="round" fill="none" opacity="0.9"><line x1="7" y1="1" x2="7" y2="13"/><line x1="1" y1="7" x2="13" y2="7"/><line x1="2.5" y1="2.5" x2="11.5" y2="11.5"/><line x1="2.5" y1="11.5" x2="11.5" y2="2.5"/><path d="M 7,2 L 6,3 M 7,2 L 8,3"/><path d="M 7,12 L 6,11 M 7,12 L 8,11"/><path d="M 2,7 L 3,6 M 2,7 L 3,8"/><path d="M 12,7 L 11,6 M 12,7 L 11,8"/></g></svg>`;
          const svgMarkup = flakeSvg(color);
          for (let i = 0; i < count; i++) {
            const flake = document.createElement('div');
            const size = 8 + Math.random() * 14;
            const left = Math.random() * 100;
            const duration = 8 + Math.random() * 10;
            const delay = -Math.random() * duration;
            const sway = 20 + Math.random() * 40;
            const opacity = 0.4 + Math.random() * 0.5;
            flake.style.cssText = `position:absolute;left:${left}vw;top:-30px;width:${size}px;height:${size}px;opacity:${opacity};filter:drop-shadow(0 0 2px ${color}66);animation:ofPageFall ${duration}s linear infinite, ofPageSway ${duration / 2}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            flake.innerHTML = svgMarkup;
            root.appendChild(flake);
          }
        },
      },

      // ---------- LEAVES ---------- (autumn maple-like silhouettes)
      leaves: {
        defaultColor: '#d2691e',
        build(root, color, count) {
          // Random palette around the chosen color so leaves look varied.
          // We render one default svg shape and tint it via CSS filter for
          // the "varied colors" feel without bloating the markup.
          const leafSvg = (col) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 2 C8 4, 4 8, 4 13 C4 18, 8 22, 12 22 C16 22, 20 18, 20 13 C20 8, 16 4, 12 2 Z M12 4 L12 22" fill="${col}" stroke="${col}" stroke-width="0.5"/></svg>`;
          for (let i = 0; i < count; i++) {
            const leaf = document.createElement('div');
            const size = 16 + Math.random() * 18;
            const left = Math.random() * 100;
            const duration = 10 + Math.random() * 12;
            const delay = -Math.random() * duration;
            const sway = 60 + Math.random() * 80;
            const opacity = 0.55 + Math.random() * 0.4;
            // Vary the hue a little: ±20deg rotation gives autumnal range
            const hueShift = Math.round(-20 + Math.random() * 40);
            leaf.style.cssText = `position:absolute;left:${left}vw;top:-30px;width:${size}px;height:${size}px;opacity:${opacity};filter:hue-rotate(${hueShift}deg) drop-shadow(0 1px 2px rgba(0,0,0,0.3));animation:ofPageDrift ${duration}s linear infinite, ofPageSway ${duration / 2.5}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            leaf.innerHTML = leafSvg(color);
            root.appendChild(leaf);
          }
        },
      },

      // ---------- FIREWORKS ---------- (radial bursts at random positions)
      fireworks: {
        defaultColor: '#ff5050',
        build(root, color, count) {
          // Each "firework" is a burst of N small dots radiating from a center.
          // We stagger their delays so the sky doesn't fire all at once.
          const sparksPerBurst = 14;
          for (let i = 0; i < count; i++) {
            const burst = document.createElement('div');
            const cx = 10 + Math.random() * 80; // vw
            const cy = 8 + Math.random() * 50;  // vh — keep above the fold mostly
            const burstDuration = 1.6 + Math.random() * 1.2;
            const cycle = 4 + Math.random() * 5;
            const cycleDelay = Math.random() * cycle;
            // Vary color slightly via hue-rotate on each spark's filter
            const baseHue = Math.round(Math.random() * 360);
            burst.style.cssText = `position:absolute;left:${cx}vw;top:${cy}vh;width:0;height:0;`;
            for (let s = 0; s < sparksPerBurst; s++) {
              const angle = (s / sparksPerBurst) * Math.PI * 2;
              const dist = 60 + Math.random() * 50;
              const dx = Math.cos(angle) * dist;
              const dy = Math.sin(angle) * dist;
              const spark = document.createElement('div');
              spark.style.cssText = `position:absolute;left:0;top:0;width:6px;height:6px;border-radius:50%;background:${color};filter:hue-rotate(${baseHue}deg) drop-shadow(0 0 6px ${color});transform-origin:0 0;animation:sparkFly_${i}_${s} ${cycle}s ease-out infinite;animation-delay:${cycleDelay}s;`;
              const styleId = `ofSpark_${i}_${s}`;
              const style = document.createElement('style');
              style.textContent = `@keyframes sparkFly_${i}_${s} { 0%,${(burstDuration/cycle*100).toFixed(0)}% { transform: translate(0,0); opacity: 1; } ${(burstDuration/cycle*100*0.6).toFixed(0)}% { opacity: 1; } ${(burstDuration/cycle*100).toFixed(0)}% { transform: translate(${dx}px,${dy}px); opacity: 0; } 100% { transform: translate(${dx}px,${dy}px); opacity: 0; } }`;
              root.appendChild(style);
              burst.appendChild(spark);
            }
            root.appendChild(burst);
          }
        },
      },

      // ---------- HEARTS ----------
      hearts: {
        defaultColor: '#ff4d8d',
        build(root, color, count) {
          const heartSvg = (col) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 21 C 12 21, 4 14, 4 8.5 C 4 5, 6.5 3, 9 3 C 10.5 3, 12 4, 12 5.5 C 12 4, 13.5 3, 15 3 C 17.5 3, 20 5, 20 8.5 C 20 14, 12 21, 12 21 Z" fill="${col}" stroke="${col}" stroke-width="0.5"/></svg>`;
          const svgMarkup = heartSvg(color);
          for (let i = 0; i < count; i++) {
            const heart = document.createElement('div');
            const size = 12 + Math.random() * 18;
            const left = Math.random() * 100;
            const duration = 10 + Math.random() * 8;
            const delay = -Math.random() * duration;
            const sway = 30 + Math.random() * 50;
            const opacity = 0.5 + Math.random() * 0.4;
            heart.style.cssText = `position:absolute;left:${left}vw;top:110vh;width:${size}px;height:${size}px;--of-peak-opacity:${opacity};filter:drop-shadow(0 0 4px ${color}77);animation:ofPageRise ${duration}s linear infinite, ofPageSway ${duration / 2.5}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            heart.innerHTML = svgMarkup;
            root.appendChild(heart);
          }
        },
      },

      // ---------- STARS ---------- (twinkling, fixed positions)
      stars: {
        defaultColor: '#fff5b3',
        build(root, color, count) {
          for (let i = 0; i < count; i++) {
            const star = document.createElement('div');
            const size = 2 + Math.random() * 3;
            const left = Math.random() * 100;
            const top = Math.random() * 95;
            const duration = 1.5 + Math.random() * 3;
            const delay = -Math.random() * duration;
            star.style.cssText = `position:absolute;left:${left}vw;top:${top}vh;width:${size}px;height:${size}px;border-radius:50%;background:${color};box-shadow:0 0 ${size * 2}px ${color};animation:ofPageTwinkle ${duration}s ease-in-out infinite;animation-delay:${delay}s;`;
            root.appendChild(star);
          }
        },
      },

      // ---------- BATS ---------- (silhouettes flying horizontally)
      bats: {
        defaultColor: '#1a0033',
        build(root, color, count) {
          const batSvg = (col) => `<svg viewBox="0 0 32 18" xmlns="http://www.w3.org/2000/svg"><path d="M16 5 L13 2 L11 4 L8 2 L5 4 L2 5 L0 9 L4 8 L7 11 L11 9 L13 12 L16 10 L19 12 L21 9 L25 11 L28 8 L32 9 L30 5 L27 4 L24 2 L21 4 L19 2 Z" fill="${col}"/></svg>`;
          const svgMarkup = batSvg(color);
          for (let i = 0; i < count; i++) {
            const bat = document.createElement('div');
            const size = 24 + Math.random() * 18;
            const top = 5 + Math.random() * 60;
            const duration = 10 + Math.random() * 8;
            const delay = -Math.random() * duration;
            const dy = -8 + Math.random() * 16; // ± vertical drift across screen
            const flapDuration = 0.25 + Math.random() * 0.2;
            // Outer animates the horizontal+vertical sweep; inner animates the flap.
            // We achieve "two transforms at once" by nesting: the outer translate is
            // a separate element from the inner scaleY.
            const inner = document.createElement('div');
            inner.style.cssText = `width:${size}px;height:${size * 9 / 16}px;animation:ofPageBatFlap ${flapDuration}s ease-in-out infinite;`;
            inner.innerHTML = svgMarkup;
            bat.style.cssText = `position:absolute;left:0;top:${top}vh;animation:ofPageBatFly ${duration}s linear infinite;animation-delay:${delay}s;--of-bat-dy:${dy}vh;`;
            bat.appendChild(inner);
            root.appendChild(bat);
          }
        },
      },

      // ---------- CONFETTI ---------- (rectangular bits, multi-color)
      confetti: {
        defaultColor: '#ff4d4d',
        build(root, color, count) {
          for (let i = 0; i < count; i++) {
            const piece = document.createElement('div');
            const w = 4 + Math.random() * 6;
            const h = 8 + Math.random() * 8;
            const left = Math.random() * 100;
            const duration = 5 + Math.random() * 6;
            const delay = -Math.random() * duration;
            const sway = 30 + Math.random() * 70;
            // Vary hue by ±60deg for confetti-rainbow look around the chosen color
            const hueShift = Math.round(-60 + Math.random() * 120);
            piece.style.cssText = `position:absolute;left:${left}vw;top:-30px;width:${w}px;height:${h}px;background:${color};filter:hue-rotate(${hueShift}deg);animation:ofPageFall ${duration}s linear infinite, ofPageSway ${duration / 2.5}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            root.appendChild(piece);
          }
        },
      },

      // ---------- PETALS ---------- (cherry blossom / spring)
      petals: {
        defaultColor: '#ffb3d1',
        build(root, color, count) {
          const petalSvg = (col) => `<svg viewBox="0 0 16 24" xmlns="http://www.w3.org/2000/svg"><path d="M8 1 C 4 6, 2 14, 8 23 C 14 14, 12 6, 8 1 Z" fill="${col}" stroke="${col}" stroke-width="0.3" opacity="0.85"/></svg>`;
          const svgMarkup = petalSvg(color);
          for (let i = 0; i < count; i++) {
            const petal = document.createElement('div');
            const size = 12 + Math.random() * 12;
            const left = Math.random() * 100;
            const duration = 12 + Math.random() * 10;
            const delay = -Math.random() * duration;
            const sway = 80 + Math.random() * 100;
            const opacity = 0.5 + Math.random() * 0.4;
            petal.style.cssText = `position:absolute;left:${left}vw;top:-30px;width:${size}px;height:${size * 1.5}px;opacity:${opacity};filter:drop-shadow(0 1px 2px rgba(0,0,0,0.2));animation:ofPageDrift ${duration}s linear infinite, ofPageSway ${duration / 3}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            petal.innerHTML = svgMarkup;
            root.appendChild(petal);
          }
        },
      },

      // ---------- EMBERS ---------- (rising glowing dots)
      embers: {
        defaultColor: '#ff7a1a',
        build(root, color, count) {
          for (let i = 0; i < count; i++) {
            const ember = document.createElement('div');
            const size = 2 + Math.random() * 4;
            const left = Math.random() * 100;
            const duration = 6 + Math.random() * 6;
            const delay = -Math.random() * duration;
            const sway = 20 + Math.random() * 40;
            const opacity = 0.6 + Math.random() * 0.4;
            ember.style.cssText = `position:absolute;left:${left}vw;top:110vh;width:${size}px;height:${size}px;border-radius:50%;background:${color};box-shadow:0 0 ${size * 3}px ${color}aa, 0 0 ${size * 6}px ${color}55;--of-peak-opacity:${opacity};animation:ofPageRise ${duration}s linear infinite, ofPageSway ${duration / 2}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            root.appendChild(ember);
          }
        },
      },

      // ---------- BUBBLES ---------- (rising spheres)
      bubbles: {
        defaultColor: '#a0d8ef',
        build(root, color, count) {
          for (let i = 0; i < count; i++) {
            const bubble = document.createElement('div');
            const size = 14 + Math.random() * 26;
            const left = Math.random() * 100;
            const duration = 9 + Math.random() * 8;
            const delay = -Math.random() * duration;
            const sway = 25 + Math.random() * 50;
            const opacity = 0.3 + Math.random() * 0.4;
            bubble.style.cssText = `position:absolute;left:${left}vw;top:110vh;width:${size}px;height:${size}px;border-radius:50%;background:radial-gradient(circle at 30% 30%, ${color}cc, ${color}55 70%, ${color}11 100%);border:1px solid ${color}88;--of-peak-opacity:${opacity};animation:ofPageRise ${duration}s linear infinite, ofPageSway ${duration / 2.5}s ease-in-out infinite alternate;animation-delay:${delay}s, ${delay}s;--of-sway:${sway}px;`;
            root.appendChild(bubble);
          }
        },
      },

      // ---------- RAIN ---------- (vertical streaks)
      rain: {
        defaultColor: '#a8c5e0',
        build(root, color, count) {
          for (let i = 0; i < count; i++) {
            const drop = document.createElement('div');
            const left = Math.random() * 100;
            const len = 12 + Math.random() * 20;
            const duration = 0.5 + Math.random() * 0.7;
            const delay = -Math.random() * duration;
            const opacity = 0.25 + Math.random() * 0.45;
            drop.style.cssText = `position:absolute;left:${left}vw;top:0;width:1px;height:${len}px;background:linear-gradient(to bottom, ${color}00, ${color});opacity:${opacity};animation:ofPageRain ${duration}s linear infinite;animation-delay:${delay}s;`;
            root.appendChild(drop);
          }
        },
      },
    };

    // ============================================================
    // ENGINE — applyEffect drives the whole thing.
    // ============================================================
    function buildLayer() {
      ensureStyle();
      const el = document.createElement('div');
      el.id = 'of-page-effects';
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = `position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;z-index:9990;overflow:hidden;`;
      return el;
    }

    function teardown() {
      if (layer) { layer.remove(); layer = null; }
    }

    // Public-ish API. The visual-config poll calls this every 5s; if the
    // tuple (name, color, intensity) hasn't changed, we no-op.
    function applyEffect(rawName, rawColor, rawIntensity) {
      const name = String(rawName || 'none').toLowerCase();
      const intensity = (rawIntensity === 'subtle' || rawIntensity === 'heavy') ? rawIntensity : 'medium';
      const color = (rawColor && String(rawColor).trim()) || '';

      // Skip rebuild if nothing changed since last apply
      if (last.name === name && last.color === color && last.intensity === intensity) return;
      last = { name, color, intensity };

      teardown();
      const def = EFFECTS[name];
      if (!def) return; // 'none' or unknown — leave the page bare

      const effectiveColor = color || def.defaultColor;
      const count = pickCount(name, intensity);
      if (count <= 0) return;

      layer = buildLayer();
      try {
        def.build(layer, effectiveColor, count);
        document.body.appendChild(layer);
      } catch (err) {
        // Effect crashed — fail silent, leave page clean
        teardown();
      }
    }

    // Apply initial state from the bootstrap blob, with backward-compat
    // for the old pageSnowEnabled boolean (an older server / older template
    // bundle might still set it but not the new keys).
    const bootstrap = window.__SHOWPILOT__ || {};
    const initialName = bootstrap.pageEffect != null
      ? bootstrap.pageEffect
      : (bootstrap.pageSnowEnabled ? 'snow' : 'none');
    applyEffect(initialName, bootstrap.pageEffectColor || '', bootstrap.pageEffectIntensity || 'medium');

    // Expose so the unified visual-config poll (below) can drive updates
    window._ofApplyEffect = applyEffect;
    // Backward-compat shim: any caller still toggling _ofApplySnowState
    // gets routed through the new engine. Older RF-style templates might
    // poke this; preserving it is cheap.
    window._ofApplySnowState = function (enabled) {
      applyEffect(enabled ? 'snow' : 'none', '', 'medium');
    };
  })();

  // ============================================================
  // VISUAL CONFIG POLL — runs unconditionally. Drives snow toggle and the
  // server-side audio gate (control mode OFF, etc.). Does NOT include
  // location; location is checked at click time, not page load. The
  // server returns blocked: true only when the show is off — so the
  // button is visible whenever the show is running, and clicking it
  // triggers a fresh location prompt that's the actual safeguard.
  // ============================================================
  (function initVisualConfigPoll() {
    async function poll() {
      try {
        // Intentionally no location passed — see comment above. Server's
        // gate decision here is purely "is the show running?".
        const r = await fetch('/api/visual-config?gateCheck=mode', { credentials: 'include' });
        if (r.ok) {
          const data = await r.json();
          if (typeof window._ofApplyEffect === 'function') {
            // New three-knob API. Server sends pageEffect/Color/Intensity.
            // Falls back to legacy pageSnowEnabled boolean if the server
            // is older and only sends that.
            const name = data.pageEffect != null
              ? data.pageEffect
              : (data.pageSnowEnabled ? 'snow' : 'none');
            window._ofApplyEffect(name, data.pageEffectColor || '', data.pageEffectIntensity || 'medium');
          } else if (typeof window._ofApplySnowState === 'function') {
            // Pre-engine viewer (e.g. an older rf-compat.js on a stale tab) — keep working.
            window._ofApplySnowState(!!data.pageSnowEnabled);
          }
          applyAudioGateState(!!data.audioGateBlocked, data.audioGateReason || '');
          // Show-not-playing is a SEPARATE, non-sticky signal from the audio
          // gate. The launcher button stays visible (so viewers can still
          // tap it) but the player panel content swaps to a "Show isn't
          // playing right now" message. Toggles freely as FPP starts/stops.
          if (typeof window._ofApplyShowNotPlaying === 'function') {
            window._ofApplyShowNotPlaying(!!data.showNotPlaying);
          }
        }
      } catch {}
    }
    setInterval(poll, 5000);
    poll(); // immediate initial poll
  })();

  //
  // Two distinct concerns, kept separate:
  //   (1) Server-side block — show offline, control OFF, manual disable, etc.
  //       When blocked, the launcher button is hidden via CSS class. This is
  //       polled every 5s.
  //   (2) Location verification — happens at the moment the user taps the
  //       button (and periodically while audio plays). NOT on page load.
  //       This means a stale page can't accidentally let someone who's
  //       walked away (or never been there) play audio.
  //
  // The latch: once a server-side block fires during this page session, we
  // don't auto-reveal the button. The user must refresh the page to start
  // a fresh evaluation. This prevents auto-resume when admin flips control
  // off→on while the page was open.
  // ============================================================
  let _audioGateBlocked = false;
  let _audioGateReason = '';
  // Latch state — null when not latched, otherwise the CATEGORY of block:
  //   'server'    — admin disabled the show, control mode flipped, etc.
  //                 Sticky: only a page refresh clears this. We don't
  //                 want auto-resume when an admin toggles control.
  //   'proximity' — client-side watcher saw user move out of the radius.
  //                 NOT sticky: auto-clears when the watcher reports
  //                 back in-range, so the button reappears for one-tap
  //                 resume. This is the common "user walked across the
  //                 street and came back" case.
  let _gateLatchedBlocked = null;

  // Apply gate state. `category` distinguishes the two latch behaviors:
  //   'server'    — server-side block, refresh required to recover
  //   'proximity' — client-side proximity block, auto-clears on return
  // Defaults to 'server' since that's the conservative/legacy behavior
  // and most callers (the show-state poll, /api/now-playing-audio path,
  // periodic fallback) all want the sticky latch. Only the watcher's
  // direct out-of-range path passes 'proximity'.
  function applyAudioGateState(blocked, reason, category) {
    // Inside the ShowPilot app (app bridge, master.17) the app checks the
    // distance gate with the phone's location and shows the result in the
    // player bar; this page's own polls carry no location, so they must not
    // hide the bar or the Listen button there.
    if (window.ShowPilotApp && typeof window.ShowPilotApp.send === 'function') return;
    _audioGateBlocked = blocked;
    _audioGateReason = reason;
    if (blocked) {
      // 'server' wins over 'proximity' — if the server has already said
      // "you're blocked because show is offline", a subsequent proximity
      // block shouldn't downgrade the latch. Once a server latch is set,
      // it stays until refresh.
      if (_gateLatchedBlocked !== 'server') {
        _gateLatchedBlocked = category || 'server';
      }
    }
    const effectiveBlocked = blocked || _gateLatchedBlocked !== null;
    const btn = document.getElementById('of-listen-btn');
    const pill = document.getElementById('of-listen-minimized-pill');
    const panel = document.getElementById('of-listen-panel');
    if (btn) {
      if (effectiveBlocked) {
        btn.classList.add('of-audio-gate-pending');
      } else {
        btn.classList.remove('of-audio-gate-pending');
      }
    }
    if (pill && effectiveBlocked) pill.style.display = 'none';
    if (panel && effectiveBlocked) {
      panel.style.display = 'none';
      try { window.dispatchEvent(new CustomEvent('showpilot:audio-gate-blocked')); } catch {}
    }
  }

  // Lift a proximity latch — called by the watcher when the user re-enters
  // the radius after walking out. Does NOT affect server latches: if the
  // show is genuinely offline or admin has disabled the gate, we leave
  // that block in place. Only the proximity-specific latch is cleared.
  // After this call, the button/pill is revealed again — user taps to
  // resume audio. We don't auto-restart playback for two reasons:
  //   (1) Mobile audio contexts (especially iOS) require a user gesture
  //       to start playing, so silent auto-restart would fail anyway.
  //   (2) User agency — surprise music playing when someone walks past
  //       a parked car would be jarring. They tap when they're ready.
  function liftProximityLatch() {
    if (_gateLatchedBlocked !== 'proximity') return; // not our latch to lift
    _gateLatchedBlocked = null;
    _audioGateBlocked = false;
    _audioGateReason = '';
    const btn = document.getElementById('of-listen-btn');
    if (btn) {
      btn.classList.remove('of-audio-gate-pending');
      // Also restore the inline display — it was likely 'none' from when
      // the panel was open at the moment the watcher kicked out. Without
      // this, removing the CSS class lifts the !important but the inline
      // display:none still wins, leaving the button invisible.
      btn.style.display = 'flex';
    }
    // Note: we don't reveal pill/panel here — those were closed by the
    // out-of-range event, and re-opening them automatically would feel
    // weird. The launcher button reappears; user taps to start fresh.
  }
  window._ofAudioGate = () => ({ blocked: _audioGateBlocked, latched: _gateLatchedBlocked, reason: _audioGateReason });

  // Verify location with the server BEFORE allowing audio to start. This is
  // called at click time (and during playback re-checks). Returns a Promise
  // that resolves with { allowed, reason }. Forces a fresh GPS reading every
  // call — no maximumAge cache trickery.
  async function verifyLocationForAudio() {
    let loc;
    try {
      loc = await getFreshLocation();
    } catch (err) {
      return { allowed: false, reason: err.message || 'Location required' };
    }
    try {
      const r = await fetch(
        `/api/visual-config?lat=${encodeURIComponent(loc.lat)}&lng=${encodeURIComponent(loc.lng)}`,
        { credentials: 'include' }
      );
      if (!r.ok) return { allowed: false, reason: 'Server unavailable' };
      const data = await r.json();
      if (data.audioGateBlocked) {
        return { allowed: false, reason: data.audioGateReason || 'Audio not available right now.' };
      }
      return { allowed: true };
    } catch {
      return { allowed: false, reason: 'Network error verifying location' };
    }
  }
  window._ofVerifyLocationForAudio = verifyLocationForAudio;

  // ============================================================
  // GATE DENIAL MODAL
  // Replaces the browser's native alert() with a themed modal that fits the
  // viewer page. Used when the audio gate denies listening (out of range,
  // location denied, show offline, etc.). One modal per page session reused
  // for all denials.
  // ============================================================
  let _gateModalEl = null;
  function ensureGateModal() {
    if (_gateModalEl) return _gateModalEl;
    const style = document.createElement('style');
    style.textContent = `
      #of-gate-modal {
        position: fixed; inset: 0; z-index: 10000;
        background: rgba(0,0,0,0.65);
        display: none; align-items: center; justify-content: center;
        padding: 1rem;
        animation: ofGateFadeIn 0.18s ease-out;
      }
      #of-gate-modal.show { display: flex; }
      @keyframes ofGateFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      #of-gate-modal-card {
        background: linear-gradient(180deg, rgba(30,30,40,0.98), rgba(20,20,28,0.98));
        color: #fff;
        border: 1px solid rgba(255,255,255,0.18);
        border-radius: 14px;
        padding: 1.5rem 1.25rem 1.25rem;
        width: 100%; max-width: 380px;
        box-shadow: 0 12px 48px rgba(0,0,0,0.6);
        text-align: center;
        animation: ofGateSlideUp 0.22s ease-out;
      }
      @keyframes ofGateSlideUp {
        from { transform: translateY(10px); opacity: 0; }
        to { transform: translateY(0); opacity: 1; }
      }
      #of-gate-modal-icon {
        font-size: 2.5rem; margin-bottom: 0.5rem; line-height: 1;
      }
      #of-gate-modal-title {
        font-size: 1.15rem; font-weight: 700;
        margin: 0 0 0.5rem; color: #fff;
      }
      #of-gate-modal-msg {
        font-size: 0.95rem; line-height: 1.4;
        color: rgba(255,255,255,0.88);
        margin: 0 0 1.25rem;
      }
      #of-gate-modal-btn {
        display: block; width: 100%;
        padding: 0.75rem 1rem;
        background: rgba(220,38,38,0.95); color: #fff;
        border: 0; border-radius: 8px;
        font-size: 0.95rem; font-weight: 600;
        cursor: pointer;
        transition: background 0.15s, transform 0.1s;
      }
      #of-gate-modal-btn:hover { background: rgba(220,38,38,1); }
      #of-gate-modal-btn:active { transform: scale(0.98); }
    `;
    document.head.appendChild(style);

    const modal = document.createElement('div');
    modal.id = 'of-gate-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div id="of-gate-modal-card">
        <div id="of-gate-modal-icon">🎧</div>
        <h3 id="of-gate-modal-title">Audio unavailable</h3>
        <p id="of-gate-modal-msg"></p>
        <button id="of-gate-modal-btn">OK</button>
      </div>
    `;
    document.body.appendChild(modal);

    const closeFn = () => modal.classList.remove('show');
    modal.querySelector('#of-gate-modal-btn').onclick = closeFn;
    // Tap-outside dismiss
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeFn();
    });
    // Escape dismiss
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.classList.contains('show')) closeFn();
    });

    _gateModalEl = modal;
    return modal;
  }

  function showGateModal(reason) {
    const modal = ensureGateModal();
    const msgEl = modal.querySelector('#of-gate-modal-msg');
    msgEl.textContent = reason || 'Audio is not available right now.';
    modal.classList.add('show');
  }
  window._ofShowGateModal = showGateModal;

  // ---- Player bar translation table ----
  // Translates the ~15 hardcoded strings in the player bar HTML and status
  // messages into the viewer's browser language. Client-side only — these
  // strings are injected by JS after page load so the server translator
  // never sees them. Falls back to English for any missing key or language.
  const _PLAYER_STRINGS = {
    es: {
      'Listen on phone': 'Escuchar en el teléfono',
      'Preparing…': 'Preparando…',
      'Play/pause': 'Reproducir/pausar',
      'Mute': 'Silenciar',
      'Hide player (audio keeps playing)': 'Ocultar reproductor (el audio continúa)',
      'Hide (audio keeps playing)': 'Ocultar (el audio continúa)',
      'Stop and close': 'Detener y cerrar',
      'Stop & close': 'Detener y cerrar',
      'Audio playing — tap to expand': 'Audio en reproducción — toca para expandir',
      'No audio for this sequence': 'Sin audio para esta secuencia',
      'Show is not playing': 'El espectáculo no está en marcha',
      'Idle': 'Inactivo',
      'No audio source available': 'No hay fuente de audio disponible',
      "Show isn't playing right now": 'El espectáculo no está en marcha ahora',
      'Winner!': '¡Ganador!',
    },
    fr: {
      'Listen on phone': 'Écouter sur le téléphone',
      'Preparing…': 'Préparation…',
      'Play/pause': 'Lecture/pause',
      'Mute': 'Couper le son',
      'Hide player (audio keeps playing)': 'Masquer le lecteur (audio continue)',
      'Hide (audio keeps playing)': 'Masquer (audio continue)',
      'Stop and close': 'Arrêter et fermer',
      'Stop & close': 'Arrêter et fermer',
      'Audio playing — tap to expand': 'Audio en lecture — appuyez pour agrandir',
      'No audio for this sequence': 'Pas d’audio pour cette séquence',
      'Show is not playing': 'Le spectacle n’est pas en cours',
      'Idle': 'Inactif',
      'No audio source available': 'Aucune source audio disponible',
      "Show isn't playing right now": 'Le spectacle n’est pas en cours maintenant',
      'Winner!': 'Gagnant !',
    },
    de: {
      'Listen on phone': 'Auf dem Telefon anhören',
      'Preparing…': 'Vorbereitung…',
      'Play/pause': 'Abspielen/Pause',
      'Mute': 'Stummschalten',
      'Hide player (audio keeps playing)': 'Player ausblenden (Audio läuft weiter)',
      'Hide (audio keeps playing)': 'Ausblenden (Audio läuft weiter)',
      'Stop and close': 'Stoppen und schließen',
      'Stop & close': 'Stoppen und schließen',
      'Audio playing — tap to expand': 'Audio läuft — tippe zum Erweitern',
      'No audio for this sequence': 'Kein Audio für diese Sequenz',
      'Show is not playing': 'Die Show läuft nicht',
      'Idle': 'Inaktiv',
      'No audio source available': 'Keine Audioquelle verfügbar',
      "Show isn't playing right now": 'Die Show läuft gerade nicht',
      'Winner!': 'Gewinner!',
    },
    pt: {
      'Listen on phone': 'Ouvir no telefone',
      'Preparing…': 'Preparando…',
      'Play/pause': 'Reproduzir/pausar',
      'Mute': 'Silenciar',
      'Hide player (audio keeps playing)': 'Ocultar player (áudio continua)',
      'Hide (audio keeps playing)': 'Ocultar (áudio continua)',
      'Stop and close': 'Parar e fechar',
      'Stop & close': 'Parar e fechar',
      'Audio playing — tap to expand': 'Áudio tocando — toque para expandir',
      'No audio for this sequence': 'Sem áudio para esta sequência',
      'Show is not playing': 'O show não está tocando',
      'Idle': 'Inativo',
      'No audio source available': 'Nenhuma fonte de áudio disponível',
      "Show isn't playing right now": 'O show não está tocando agora',
      'Winner!': 'Vencedor!',
    },
    it: {
      'Listen on phone': 'Ascolta sul telefono',
      'Preparing…': 'Preparazione…',
      'Play/pause': 'Riproduci/pausa',
      'Mute': 'Silenzia',
      'Hide player (audio keeps playing)': 'Nascondi player (audio continua)',
      'Hide (audio keeps playing)': 'Nascondi (audio continua)',
      'Stop and close': 'Ferma e chiudi',
      'Stop & close': 'Ferma e chiudi',
      'Audio playing — tap to expand': 'Audio in riproduzione — tocca per espandere',
      'No audio for this sequence': 'Nessun audio per questa sequenza',
      'Show is not playing': 'Lo show non è in corso',
      'Idle': 'Inattivo',
      'No audio source available': 'Nessuna sorgente audio disponibile',
      "Show isn't playing right now": 'Lo show non è in corso adesso',
      'Winner!': 'Vincitore!',
    },
    pl: {
      'Listen on phone': 'Słuchaj na telefonie',
      'Preparing…': 'Przygotowanie…',
      'Play/pause': 'Odtwórz/pauza',
      'Mute': 'Wycisz',
      'Hide player (audio keeps playing)': 'Ukryj odtwarzacz (audio gra dalej)',
      'Hide (audio keeps playing)': 'Ukryj (audio gra dalej)',
      'Stop and close': 'Zatrzymaj i zamknij',
      'Stop & close': 'Zatrzymaj i zamknij',
      'Audio playing — tap to expand': 'Audio odtwarzane — dotknij, aby rozwinąć',
      'No audio for this sequence': 'Brak dźwięku dla tej sekwencji',
      'Show is not playing': 'Pokaz nie jest odtwarzany',
      'Idle': 'Bezczynny',
      'No audio source available': 'Brak dostępnego źródła dźwięku',
      "Show isn't playing right now": 'Pokóz nie jest teraz odtwarzany',
      'Winner!': 'Zwycięzca!',
    },
  };

  // Translate a player bar string using the viewer's browser language.
  // Returns the original string if no translation is found.
  function _pt(str) {
    // navigator.languages[0] is the first preference (what Accept-Language sends).
    // navigator.language is the browser UI language, which may differ.
    const preferred = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    const lang = preferred.split('-')[0].toLowerCase();
    const table = _PLAYER_STRINGS[lang];
    return (table && table[str]) || str;
  }

  (function initListenOnPhone() {
    // ---- Floating launcher button ----
    //
    // Customizable per admin Settings → Viewer Page → Listen Button:
    //   - launcherIconSource: 'default' | 'preset:<key>' | 'custom'
    //   - launcherIconData: base64 data URL when source='custom'
    //   - launcherShowChrome: round red button background visible
    //   - launcherSize: 'small' | 'medium' | 'large' (40 / 52 / 72 px)
    //
    // Presets are inline SVGs (compact, scale cleanly, no extra requests).
    // Sized to the button via 100% width/height; SVGs use currentColor so
    // they pick up the button's text color when chrome is enabled.

    const LAUNCHER_PRESETS = {
      headphones: '<svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%" style="display:block;"><path d="M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 1 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z"/></svg>',
      tree: '<svg viewBox="0 0 24 24" fill="currentColor" width="65%" height="65%" style="display:block;"><path d="M12 2L7 9h3l-4 6h3l-5 7h16l-5-7h3l-4-6h3l-5-7zm-1 19h2v2h-2v-2z"/></svg>',
      pumpkin: '<svg viewBox="0 0 24 24" fill="currentColor" width="62%" height="62%" style="display:block;"><path d="M12 4c-.7 0-1.3.3-1.7.8A2.5 2.5 0 0 0 8 5C5 5 3 8 3 12s2 7 5 7c.6 0 1.2-.1 1.7-.4.7.5 1.5.8 2.3.8s1.6-.3 2.3-.8c.5.3 1.1.4 1.7.4 3 0 5-3 5-7s-2-7-5-7c-.8 0-1.6.3-2.3.8C12.6 4.3 12.3 4 12 4zm-3 7l1.5 2L9 15l-1.5-2L9 11zm6 0l1.5 2L15 15l-1.5-2L15 11zm-5 4h4l-1 2h-2l-1-2z"/></svg>',
      ghost: '<svg viewBox="0 0 24 24" fill="currentColor" width="62%" height="62%" style="display:block;"><path d="M12 2a8 8 0 0 0-8 8v12l2.5-2 2.5 2 2.5-2 2.5 2 2.5-2 2.5 2v-12a8 8 0 0 0-8-8zm-3 7a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm6 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z"/></svg>',
      snowflake: '<svg viewBox="0 0 24 24" fill="currentColor" width="65%" height="65%" style="display:block;"><path d="M12 2v3.5l2-1.5 1 1.3-3 2.2v3l2.6-1.5.5-3.6 1.7.2-.3 2.4 3-1.7.9 1.5-3 1.7 2.2.9-.7 1.6-3-1.2L17 12l2.2 1.2 3-1.2.7 1.6-2.2.9 3 1.7-.9 1.5-3-1.7.3 2.4-1.7.2-.5-3.6-2.6-1.5v3l3 2.2-1 1.3-2-1.5V22h-2v-3.5l-2 1.5-1-1.3 3-2.2v-3l-2.6 1.5-.5 3.6-1.7-.2.3-2.4-3 1.7-.9-1.5 3-1.7L4.6 13l.7-1.6 3 1.2L7 12l-2.2-1.2-3 1.2-.7-1.6 2.2-.9-3-1.7.9-1.5 3 1.7-.3-2.4 1.7-.2.5 3.6L9 9.5v-3L6 4.3l1-1.3 2 1.5V2h3z" transform="scale(0.85) translate(2.1,2.1)"/></svg>',
      music: '<svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%" style="display:block;"><path d="M19.952 1.651a.75.75 0 01.298.599V16.303a3 3 0 01-2.176 2.884l-1.32.377a2.553 2.553 0 11-1.403-4.909l2.311-.66a1.5 1.5 0 001.088-1.442V6.994l-9 2.572v9.737a3 3 0 01-2.176 2.884l-1.32.377a2.553 2.553 0 11-1.402-4.909l2.31-.66a1.5 1.5 0 001.088-1.442V5.25a.75.75 0 01.544-.721l10.5-3a.75.75 0 01.658.122z"/></svg>',
      heart: '<svg viewBox="0 0 24 24" fill="currentColor" width="60%" height="60%" style="display:block;"><path d="M12 21s-7-4.5-9.5-9.5C1 8 3 4 7 4c2 0 3.5 1 5 3 1.5-2 3-3 5-3 4 0 6 4 4.5 7.5C19 16.5 12 21 12 21z"/></svg>',
      shamrock: '<svg viewBox="0 0 24 24" fill="currentColor" width="62%" height="62%" style="display:block;"><path d="M12 11c-1.5-3-4.5-3-5.5-1.5S6 13 9 14c-2.5 1-3 4-1.5 5s4 .5 5-2c0 3 2 5 4 5s4-2 4-5c1 2.5 3.5 3 5 2s1-4-1.5-5c3-1 4-3.5 2.5-4.5S14 8 12.5 11l-.5-9-.5 9z" transform="translate(0,1)"/></svg>',
      star: '<svg viewBox="0 0 24 24" fill="currentColor" width="62%" height="62%" style="display:block;"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7l3-7z"/></svg>',
    };

    // Resolve config to concrete style values.
    const SIZES = { small: 40, medium: 52, large: 72 };
    const launcherPx = SIZES[boot.launcherSize] || SIZES.medium;
    const showChrome = boot.launcherShowChrome !== false;
    const iconSource = boot.launcherIconSource || 'default';

    // Build the icon HTML based on source. If a custom image fails to load,
    // we fall back to the default emoji visually (broken-image alt would
    // look bad as a launcher). Image fills more of the button when chrome
    // is off (no border to compete with) and leaves padding when chrome is
    // on so the icon doesn't crowd the red ring.
    const iconSizePct = showChrome ? 75 : 100;
    let iconHtml;
    if (iconSource === 'custom' && boot.launcherIconData) {
      iconHtml =
        '<img src="' + boot.launcherIconData + '" alt="" ' +
        'style="width:' + iconSizePct + '%;height:' + iconSizePct + '%;' +
        'object-fit:contain;display:block;" ' +
        'onerror="this.outerHTML=\'\\u{1F3A7}\';" />';
    } else if (iconSource && iconSource.indexOf('preset:') === 0) {
      const key = iconSource.slice(7);
      iconHtml = LAUNCHER_PRESETS[key] || '🎧';
    } else {
      iconHtml = '🎧';
    }

    const btn = document.createElement('button');
    btn.id = 'of-listen-btn';
    btn.setAttribute('aria-label', _pt('Listen on phone'));
    btn.title = _pt('Listen on phone');
    btn.innerHTML = iconHtml;

    // Chrome ON — original red round button with image/SVG inside.
    // Chrome OFF — bare image: no background, no border, no shadow. The
    // image itself is the affordance. We still keep cursor:pointer and a
    // subtle drop-shadow so it reads as tappable on light backgrounds.
    const chromeStyles = showChrome
      ? `background: var(--sp-launcher-bg, rgba(220,38,38,0.95));
         color: var(--sp-launcher-fg, white);
         border: 2px solid rgba(255,255,255,0.4);
         box-shadow: 0 4px 12px rgba(0,0,0,0.4);`
      : `background: transparent; color: var(--sp-launcher-fg, white);
         border: 0;
         filter: drop-shadow(0 2px 6px rgba(0,0,0,0.45));`;

    btn.style.cssText = `
      position: fixed; bottom: 16px; right: 16px; z-index: 9998;
      width: ${launcherPx}px; height: ${launcherPx}px; border-radius: 50%;
      ${chromeStyles}
      font-size: ${Math.round(launcherPx * 0.46)}px; cursor: pointer;
      transition: transform 0.15s, background 0.15s, opacity 0.2s;
      padding: 0; line-height: 1;
      display: flex; align-items: center; justify-content: center;
      overflow: hidden;
    `;
    // If audio is disabled at the show level, force the button hidden.
    // Distinct from the audio-gate-pending class (which can be lifted
    // when location verifies) — this one stays hidden until admin
    // re-enables audio and the viewer reloads. We still build the rest
    // of the player so we don't have to add null-checks all through the
    // initialization code; it just stays out of view.
    if (!boot.audioEnabled) {
      btn.style.display = 'none';
    }
    // If audio gate is enabled, hide the button initially via CSS class
    // (with !important so other state changes like setMode('closed') can't
    // accidentally reveal it). The button is only revealed once the visual-config
    // poll confirms the viewer's location is within range AND the show is on.
    if (boot.audioGateEnabled) btn.classList.add('of-audio-gate-pending');
    btn.onmouseenter = () => { btn.style.transform = 'scale(1.08)'; };
    btn.onmouseleave = () => { btn.style.transform = 'scale(1)'; };

    // ---- Theme palettes (player bar colors per decoration) ----
    // Each palette: bg gradient + border accent + glow color.
    // CSS variables let decoration code read the active theme color.
    const themeStyle = document.createElement('style');
    themeStyle.textContent = `
      /* Audio gate — hides launcher button until server confirms viewer is in range.
         Uses !important so setMode('closed') and other state transitions can't
         accidentally reveal it. */
      .of-audio-gate-pending {
        display: none !important;
      }
      #of-listen-panel {
        --of-bg: rgba(20,20,30,0.97);
        --of-border: rgba(255,255,255,0.15);
        --of-glow: rgba(0,0,0,0);
        --of-text: #fff;
        --of-text-dim: #aaa;
        background: var(--of-bg) !important;
        border-top: 1px solid var(--of-border) !important;
        box-shadow: 0 -4px 20px rgba(0,0,0,0.5), 0 -2px 12px var(--of-glow);
        color: var(--of-text);
        transition: background 0.4s, border-color 0.4s, box-shadow 0.4s;
      }
      #of-listen-panel.of-theme-christmas {
        --of-bg: linear-gradient(180deg, rgba(127,29,29,0.97), rgba(20,83,45,0.97));
        --of-border: rgba(254,202,202,0.8);
        --of-glow: rgba(239,68,68,0.5);
      }
      #of-listen-panel.of-theme-christmas-live {
        --of-bg: linear-gradient(180deg, rgba(127,29,29,0.97), rgba(20,83,45,0.97));
        --of-border: rgba(254,202,202,0.8);
        --of-glow: rgba(239,68,68,0.5);
            }
      #of-listen-panel.of-theme-halloween {
        --of-bg: linear-gradient(180deg, rgba(88,28,135,0.97), rgba(154,52,18,0.97));
        --of-border: rgba(253,186,116,0.8);
        --of-glow: rgba(251,146,60,0.5);
      }
      #of-listen-panel.of-theme-easter {
        --of-bg: linear-gradient(180deg, rgba(168,85,247,0.95), rgba(96,165,250,0.95));
        --of-border: rgba(251,207,232,0.9);
        --of-glow: rgba(251,207,232,0.5);
      }
      #of-listen-panel.of-theme-stpatricks {
        --of-bg: linear-gradient(180deg, rgba(21,128,61,0.97), rgba(20,83,45,0.97));
        --of-border: rgba(134,239,172,0.8);
        --of-glow: rgba(34,197,94,0.5);
      }
      #of-listen-panel.of-theme-independence {
        --of-bg: linear-gradient(180deg, rgba(30,64,175,0.97), rgba(153,27,27,0.97));
        --of-border: rgba(255,255,255,0.85);
        --of-glow: rgba(96,165,250,0.5);
      }
      #of-listen-panel.of-theme-valentines {
        --of-bg: linear-gradient(180deg, rgba(190,24,93,0.97), rgba(112,26,117,0.97));
        --of-border: rgba(251,207,232,0.85);
        --of-glow: rgba(244,114,182,0.5);
      }
      #of-listen-panel.of-theme-hanukkah {
        --of-bg: linear-gradient(180deg, rgba(29,78,216,0.97), rgba(30,58,138,0.97));
        --of-border: rgba(191,219,254,0.85);
        --of-glow: rgba(96,165,250,0.5);
      }
      #of-listen-panel.of-theme-thanksgiving {
        --of-bg: linear-gradient(180deg, rgba(154,52,18,0.97), rgba(120,53,15,0.97));
        --of-border: rgba(253,186,116,0.8);
        --of-glow: rgba(234,88,12,0.5);
      }
      #of-listen-panel.of-theme-snow {
        --of-bg: linear-gradient(180deg, rgba(30,64,175,0.95), rgba(15,23,42,0.97));
        --of-border: rgba(186,230,253,0.85);
        --of-glow: rgba(186,230,253,0.5);
      }
      #of-listen-panel.of-theme-newyear {
        --of-bg: linear-gradient(180deg, rgba(15,23,42,0.97), rgba(49,46,129,0.97));
        --of-border: rgba(250,204,21,0.8);
        --of-glow: rgba(250,204,21,0.45);
      }
      #of-listen-panel.of-theme-newyear-live {
        --of-bg: linear-gradient(180deg, rgba(15,23,42,0.97), rgba(49,46,129,0.97));
        --of-border: rgba(250,204,21,0.8);
        --of-glow: rgba(250,204,21,0.45);
            }
      #of-listen-panel.of-theme-dayofthedead {
        --of-bg: linear-gradient(180deg, rgba(157,23,77,0.97), rgba(76,29,149,0.97));
        --of-border: rgba(251,146,60,0.85);
        --of-glow: rgba(236,72,153,0.5);
      }
      #of-listen-panel.of-theme-diwali {
        --of-bg: linear-gradient(180deg, rgba(127,29,29,0.97), rgba(49,46,129,0.97));
        --of-border: rgba(251,191,36,0.85);
        --of-glow: rgba(251,191,36,0.5);
      }
      #of-listen-panel.of-theme-kwanzaa {
        --of-bg: linear-gradient(180deg, rgba(20,83,45,0.97), rgba(17,24,39,0.97));
        --of-border: rgba(220,38,38,0.8);
        --of-glow: rgba(34,197,94,0.45);
      }
      #of-listen-panel.of-theme-lunarnewyear {
        --of-bg: linear-gradient(180deg, rgba(185,28,28,0.97), rgba(127,29,29,0.97));
        --of-border: rgba(250,204,21,0.85);
        --of-glow: rgba(239,68,68,0.5);
      }
      #of-listen-panel.of-theme-mardigras {
        --of-bg: linear-gradient(180deg, rgba(88,28,135,0.97), rgba(21,128,61,0.97));
        --of-border: rgba(234,179,8,0.85);
        --of-glow: rgba(168,85,247,0.5);
      }

      /* v0.33.278-master.19: keep the song text readable when snow, leaves or
         confetti drift behind it on a themed bar. */
      #of-listen-panel[class*="of-theme-"] .of-listen-text {
        text-shadow: 0 1px 2px rgba(0,0,0,0.85), 0 0 6px rgba(0,0,0,0.45);
      }
      /* Player button polish — hover feedback that works regardless of theme */
      #of-listen-panel button {
        outline: none;
      }
      #of-listen-panel button:focus-visible {
        outline: 2px solid rgba(255,255,255,0.6);
        outline-offset: 2px;
      }
      #of-listen-panel #of-listen-playpause:hover {
        background: rgba(255,255,255,0.25) !important;
        transform: scale(1.05);
      }
      #of-listen-panel #of-listen-playpause:active {
        transform: scale(0.95);
      }
      #of-listen-panel #sp-lyrics-player-btn:hover,
      #of-listen-panel #of-listen-mute:hover,
      #of-listen-panel #of-listen-min:hover,
      #of-listen-panel #of-listen-close:hover {
        background: rgba(255,255,255,0.12);
        color: #fff !important;
      }
      #of-listen-panel #of-listen-close:hover {
        color: #ef4444 !important;
      }

      /* Language picker buttons */
      .of-lang-btn {
        background: rgba(255,255,255,0.1);
        border: 1px solid rgba(255,255,255,0.2);
        color: rgba(255,255,255,0.75);
        border-radius: 4px;
        padding: 3px 9px;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        transition: background 0.15s, color 0.15s, border-color 0.15s;
        line-height: 1.4;
        font-family: system-ui, -apple-system, sans-serif;
      }
      .of-lang-btn:hover {
        background: rgba(255,255,255,0.18);
        color: #fff;
      }
      .of-lang-btn.of-lang-active {
        background: rgba(255,255,255,0.25);
        border-color: rgba(255,255,255,0.6);
        color: #fff;
      }

      /* Marquee scroll for long titles/artists */
      @keyframes ofMarquee {
        0%   { transform: translateX(0); }
        15%  { transform: translateX(0); }   /* hold start briefly */
        50%  { transform: translateX(var(--of-marquee-offset, 0)); }
        65%  { transform: translateX(var(--of-marquee-offset, 0)); }   /* hold end */
        100% { transform: translateX(0); }
      }
      #of-listen-title.of-marquee-on,
      #of-listen-artist.of-marquee-on {
        animation: ofMarquee var(--of-marquee-duration, 10s) ease-in-out infinite;
      }
      #of-listen-title-wrap:hover #of-listen-title,
      #of-listen-artist-wrap:hover #of-listen-artist {
        animation-play-state: paused;
      }
    `;
    document.head.appendChild(themeStyle);

    // Shown in the player when a song has no cover (or it fails to load).
    const COVER_PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">' +
      '<rect width="48" height="48" rx="6" fill="#333"/>' +
      '<path d="M20 31.5V15l14-3v16.5" fill="none" stroke="#bbb" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="16.5" cy="31.5" r="3.5" fill="none" stroke="#bbb" stroke-width="2.5"/>' +
      '<circle cx="30.5" cy="28.5" r="3.5" fill="none" stroke="#bbb" stroke-width="2.5"/></svg>');

    // ---- Sticky-bottom panel ----
    const panel = document.createElement('div');
    panel.id = 'of-listen-panel';
    panel.style.cssText = `
      position: fixed; bottom: 0; left: 0; right: 0; z-index: 9999;
      padding: 12px 16px;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      font-size: 14px; line-height: 1.4;
      display: none;
      transform: translateY(100%);
      transition: transform 0.25s ease-out, background 0.4s, border-color 0.4s;
      backdrop-filter: blur(8px);
    `;
    panel.innerHTML = `
      <div class="of-listen-row" style="max-width: 800px; margin: 0 auto; display: flex; gap: 12px; align-items: center; position: relative; z-index: 2;">
        <img id="of-listen-cover" src="${COVER_PLACEHOLDER}" alt=""
             style="width: 48px; height: 48px; border-radius: 6px; object-fit: cover;
                    background: #333; flex-shrink: 0;" />
        <div class="of-listen-text" style="flex: 1; min-width: 0;">
          <div id="of-listen-title-wrap" style="overflow: hidden; white-space: nowrap;">
            <div id="of-listen-title" style="font-weight: 600; display: inline-block;
                 white-space: nowrap;">Loading…</div>
          </div>
          <div id="of-listen-artist-wrap" style="overflow: hidden; white-space: nowrap;">
            <div id="of-listen-artist" style="font-size: 12px; color: rgba(255,255,255,0.65);
                 display: inline-block; white-space: nowrap;"></div>
          </div>
          <div style="display: flex; gap: 8px; align-items: center; margin-top: 4px; font-size: 10px; color: rgba(255,255,255,0.5);">
            <span id="of-listen-status" role="status" style="font-size: 14px; line-height: 1.3; color: rgba(255,255,255,0.9);"></span>
            <span id="of-listen-drift"></span>
          </div>
        </div>
        <!-- v0.33.215: groups the controls. display:contents keeps the normal
             single-row layout identical; the optional two-row phone layout
             (.sp-player-tall) turns this into the second row. -->
        <div class="of-listen-controls" style="display: contents;">
        <button id="of-listen-playpause" aria-label="Play/pause"
                style="background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.1); color: #fff;
                       width: 40px; height: 40px; border-radius: 50%;
                       cursor: pointer; flex-shrink: 0; padding: 0;
                       display: flex; align-items: center; justify-content: center;
                       transition: background 0.15s, transform 0.1s;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5v14l11-7z"/>
          </svg>
        </button>
        <button id="sp-lyrics-player-btn" class="sp-lyrics-player-btn" aria-label="Lyrics" title="Lyrics"
                style="background: transparent; border: 0; color: rgba(255,255,255,0.75);
                       cursor: pointer; flex-shrink: 0; padding: 8px; line-height: 0;
                       border-radius: 6px; transition: background 0.15s, color 0.15s;
                       display: none; align-items: center; justify-content: center;">
          <svg width="22" height="20" viewBox="0 0 24 22" aria-hidden="true">
            <text x="12" y="16.5" text-anchor="middle" fill="currentColor" font-size="15" font-weight="700" font-family="-apple-system, system-ui, 'Segoe UI', Roboto, sans-serif">Aa</text>
          </svg>
        </button>
        <button id="of-listen-mute" aria-label="Mute"
                style="background: transparent; border: 0; color: rgba(255,255,255,0.75);
                       cursor: pointer; flex-shrink: 0; padding: 8px; line-height: 0;
                       border-radius: 6px; transition: background 0.15s, color 0.15s;
                       display: flex; align-items: center; justify-content: center;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M3 10v4a1 1 0 0 0 1 1h3l4 4a1 1 0 0 0 1.7-.7V5.7A1 1 0 0 0 11 5L7 9H4a1 1 0 0 0-1 1zm13.5 2a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>
          </svg>
        </button>
        <button id="of-listen-min" aria-label="Hide player (audio keeps playing)"
                title="Hide (audio keeps playing)"
                style="background: transparent; border: 0; color: rgba(255,255,255,0.75);
                       cursor: pointer; flex-shrink: 0; padding: 8px; line-height: 0;
                       border-radius: 6px; transition: background 0.15s, color 0.15s;
                       display: flex; align-items: center; justify-content: center;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19 13H5v-2h14v2z"/>
          </svg>
        </button>
        <button id="of-listen-close" aria-label="Stop and close"
                title="Stop &amp; close"
                style="background: transparent; border: 0; color: rgba(255,255,255,0.75);
                       cursor: pointer; flex-shrink: 0; padding: 8px; line-height: 0;
                       border-radius: 6px; transition: background 0.15s, color 0.15s;
                       display: flex; align-items: center; justify-content: center;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/>
          </svg>
        </button>
        </div>
      </div>
      <div id="of-lang-row" style="display:none; max-width:800px; margin:6px auto 0;
           padding-top:8px; border-top:1px solid rgba(255,255,255,0.1);
           gap:6px; align-items:center; flex-wrap:wrap;">
        <span style="font-size:11px; color:rgba(255,255,255,0.5); flex-shrink:0;">&#x1F310; Language:</span>
        <div id="of-lang-btns" style="display:flex; gap:5px; flex-wrap:wrap;"></div>
      </div>
    `;

    // ---- Minimized "still playing" pill ----
    const minimizedPill = document.createElement('button');
    minimizedPill.id = 'of-listen-pill';
    minimizedPill.setAttribute('aria-label', _pt('Audio playing — tap to expand'));
    minimizedPill.style.cssText = `
      position: fixed; bottom: 16px; right: 16px; z-index: 9998;
      background: rgba(220,38,38,0.95); color: white;
      border: 2px solid rgba(255,255,255,0.4);
      border-radius: 999px; padding: 8px 14px 8px 12px;
      font-size: 13px; font-weight: 500;
      cursor: pointer; display: none;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      align-items: center; gap: 6px; max-width: 240px;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    `;
    minimizedPill.innerHTML = `
      <span style="display: inline-block; width: 8px; height: 8px; background: #4ade80; border-radius: 50%; animation: ofPulse 1.5s infinite;"></span>
      <span id="of-listen-pill-text" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">Playing</span>
    `;

    // Add pulse animation
    const style = document.createElement('style');
    style.textContent = `
      @keyframes ofPulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.6; transform: scale(1.2); }
      }
    `;
    document.head.appendChild(style);

    document.body.appendChild(btn);
    applyLauncherColors(boot.launcherColors); // v0.33.249+
    document.body.appendChild(panel);
    document.body.appendChild(minimizedPill);

    // ---- DOM refs ----
    const titleEl = panel.querySelector('#of-listen-title');
    const titleWrap = panel.querySelector('#of-listen-title-wrap');
    const artistEl = panel.querySelector('#of-listen-artist');
    const artistWrap = panel.querySelector('#of-listen-artist-wrap');
    const coverEl = panel.querySelector('#of-listen-cover');
    // A cover that fails to load shows the music note instead of the
    // browser's broken-image icon.
    coverEl.addEventListener('error', () => {
      if (coverEl.getAttribute('src') !== COVER_PLACEHOLDER) coverEl.src = COVER_PLACEHOLDER;
    });
    function setCover(url) {
      const want = url || COVER_PLACEHOLDER;
      if (coverEl.getAttribute('src') !== want) coverEl.src = want;
      coverEl.style.visibility = 'visible';
    }
    const statusEl = panel.querySelector('#of-listen-status');
    statusEl.textContent = _pt('Preparing…');
    // Only show the drift/calibration readout when player stats are enabled in admin
    // Settings → Debug. When off, set driftEl to null so all downstream writes are no-ops.
    const playerStatsEnabled = !!(window.__SHOWPILOT__ && window.__SHOWPILOT__.playerStatsEnabled);
    const driftEl = playerStatsEnabled ? panel.querySelector('#of-listen-drift') : null;

    // ---- Microphone sync measurement (debug, v0.33.218) ----
    // Settings → Debug → "Microphone sync measurement" (boot.micMeasureEnabled;
    // sp-mic.js provides SPMicCore). Records the mic with the phone playing
    // (hears phone + show speakers) and then muted (speakers only), and finds
    // both copies of the song by GCC-PHAT against the decoded track. The
    // phone − speakers gap is independent of mic/output delays. Nothing here
    // changes sync; it only reports.
    const micEnabled = !!(window.__SHOWPILOT__ && window.__SHOWPILOT__.micMeasureEnabled);
    const micResults = [];
    let micBusy = false;
    function micPanel(text, isHtml) {
      let p = document.getElementById('sp-mic-panel');
      if (!p) {
        p = document.createElement('div');
        p.id = 'sp-mic-panel';
        p.setAttribute('role', 'status');
        p.style.cssText = 'position:fixed;left:12px;right:12px;bottom:222px;z-index:10002;max-width:460px;margin:0 auto;' +
          'padding:12px 14px;border-radius:12px;background:rgba(10,12,20,.94);color:#e8eaf2;border:1px solid rgba(255,255,255,.18);' +
          'font:14px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)';
        document.body.appendChild(p);
      }
      if (isHtml) p.innerHTML = text; else p.textContent = text;
    }
    function monoSlice(buf, startSec, len) {
      const sr = buf.sampleRate, out = new Float32Array(len), s0 = Math.round(startSec * sr);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) { const j = s0 + i; if (j >= 0 && j < d.length) out[i] += d[j] / buf.numberOfChannels; }
      }
      return out;
    }
    function micCapture(stream, secs) {
      return new Promise((resolve) => {
        const sr = audioCtx.sampleRate, need = Math.round(secs * sr);
        const src = audioCtx.createMediaStreamSource(stream);
        const proc = audioCtx.createScriptProcessor(4096, 1, 1);
        const sink = audioCtx.createGain(); sink.gain.value = 0;
        src.connect(proc); proc.connect(sink); sink.connect(audioCtx.destination);
        const chunks = []; let total = 0, startCtx = null;
        proc.onaudioprocess = (e) => {
          const d = e.inputBuffer.getChannelData(0);
          // Rough start time — only used to pick the stretch of song to search
          // (±1 s window), never in the result itself.
          if (startCtx === null) startCtx = audioCtx.currentTime - d.length / sr;
          chunks.push(new Float32Array(d)); total += d.length;
          if (total >= need) {
            proc.onaudioprocess = null;
            try { src.disconnect(); proc.disconnect(); sink.disconnect(); } catch (_) {}
            const mic = new Float32Array(need); let o = 0;
            for (const c of chunks) { const n = Math.min(c.length, need - o); mic.set(c.subarray(0, n), o); o += n; if (o >= need) break; }
            resolve({ mic, startCtx });
          }
        };
      });
    }
    function micRef(cap) {
      const expected = renderedPosAt(cap.startCtx);
      if (expected === null || expected === undefined || !isFinite(expected)) return null;
      const sr = currentBuffer.sampleRate;
      const refStartSec = Math.max(0, expected - 1.0);
      return { mic: cap.mic, ref: monoSlice(currentBuffer, refStartSec, cap.mic.length + Math.round(2.2 * sr)), refStartSec, expectedPosSec: expected };
    }
    // iOS Safari refuses the mic while the audio session is 'playback'
    // ("AudioSession category is not compatible with audio capture"), the
    // same problem #71 found in Detect my delay. Measure sync and Compare
    // devices switch to play-and-record only while the mic is open, then go
    // back to 'playback' and rebuild the audio engine like Detect my delay
    // does. Only where navigator.audioSession exists (Safari); elsewhere
    // nothing changes.
    function micSessionRecord() {
      if (!navigator.audioSession) return false;
      try { navigator.audioSession.type = 'play-and-record'; return true; } catch (_) { return false; }
    }
    function micSessionDone(switched) {
      if (!switched) return;
      try { navigator.audioSession.type = 'playback'; } catch (_) {}
      try { ltRestoreAudio(); } catch (_) {}
    }
    async function micMeasure() {
      if (micBusy) return;
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        micPanel('The microphone needs the normal https:// viewer page. Open it from your show\'s web address.'); return;
      }
      if (!window.SPMicCore) { micPanel('Measurement code not loaded — reload the page.'); return; }
      if (!audioCtx || !currentBuffer || !currentSource) { micPanel('Start listening first, then tap Measure sync while a song plays.'); return; }
      micBusy = true;
      const buf = currentBuffer;
      const wasMuted = isMuted;
      let stream = null, iosSwitched = false;
      try {
        iosSwitched = micSessionRecord();
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (gainNode) gainNode.gain.value = 1;
        micPanel('Step 1 of 2 — listening with the phone playing (5 s)… keep the phone\'s volume up and stay still.');
        const a = await micCapture(stream, 5);
        if (gainNode) gainNode.gain.value = 0;
        micPanel('Step 2 of 2 — listening to the show speakers only (5 s)…');
        const b = await micCapture(stream, 5);
        if (gainNode) gainNode.gain.value = wasMuted ? 0 : 1;
        stream.getTracks().forEach(tr => tr.stop()); stream = null;
        if (currentBuffer !== buf) { micPanel('The song changed during the measurement. Try again mid-song.'); return; }
        const A = micRef(a), B = micRef(b);
        if (!A || !B) { micPanel('Could not read the player position. Try again mid-song.'); return; }
        micPanel('Analyzing…');
        await new Promise(r => setTimeout(r, 50));
        const r = window.SPMicCore.analyze(A, B, buf.sampleRate);
        console.log('[ShowPilot] mic measurement:', JSON.stringify({ ok: r.ok, deltaMs: r.deltaMs, merged: r.merged, reason: r.reason,
          speakerPeaks: (r.pb || []).slice(0, 4).map(p => [Math.round(p.rel * 1000), Math.round(p.strength)]),
          playingPeaks: (r.pa || []).slice(0, 4).map(p => [Math.round(p.rel * 1000), Math.round(p.strength)]),
          showOffsetMs: audioSyncOffsetMs, listenerOffsetMs: Math.round((listenerOffsetSec || 0) * 1000) }));
        if (!r.ok) { micPanel('No result: ' + r.reason + '. Try again.'); return; }
        micResults.push(r.deltaMs);
        const n = micResults.length;
        const avg = Math.round(micResults.reduce((x, y) => x + y, 0) / n);
        const d = r.deltaMs;
        const verdict = r.merged ? 'In sync: the phone and the show speakers land within a few ms of each other.'
          : d > 0 ? 'The show speakers are <b>' + d + ' ms behind</b> this phone.'
          : 'The show speakers are <b>' + (-d) + ' ms ahead of</b> this phone.';
        const suggest = Math.round(audioSyncOffsetMs + avg);
        micPanel(verdict +
          '<div style="margin-top:6px;color:#aab0c0">Runs: ' + micResults.join(', ') + ' ms (average ' + (avg >= 0 ? '+' : '') + avg + ' ms)' +
          '<br>Show offset now ' + audioSyncOffsetMs + ' ms → try <b style="color:#fff">' + suggest + ' ms</b> (Settings → Audio → Offset), then reload and measure again.' +
          ((listenerOffsetSec || 0) !== 0 ? '<br>Note: this phone also has its own timing offset of ' + Math.round(listenerOffsetSec * 1000) + ' ms set.' : '') +
          '</div>', true);
      } catch (e) {
        if (gainNode) gainNode.gain.value = wasMuted ? 0 : 1;
        micPanel(e && e.name === 'NotAllowedError' ? 'Microphone permission was denied.' : 'Measurement failed: ' + (e && e.message ? e.message : e));
      } finally {
        if (stream) stream.getTracks().forEach(tr => tr.stop());
        micSessionDone(iosSwitched);
        micBusy = false;
      }
    }
    if (micEnabled) {
      const mb = document.createElement('button');
      mb.type = 'button';
      mb.id = 'sp-mic-btn';
      mb.textContent = '🎤 Measure sync';
      mb.style.cssText = 'position:fixed;left:12px;bottom:170px;z-index:10001;padding:10px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.25);' +
        'background:rgba(10,12,20,.9);color:#fff;font:600 14px system-ui,-apple-system,sans-serif;cursor:pointer';
      mb.addEventListener('click', () => micMeasure());
      document.body.appendChild(mb);
    }

    // ---- Compare devices (beta, ?debug=1) ----
    // Is this device in sync with another one playing the same show nearby?
    // Same method as Measure sync: listen 4 s with this device playing (the
    // mic hears it and the other device), then 4 s with it muted (only the
    // other device), and find each copy against the decoded song. Result:
    // how far the OTHER device is behind (+) or ahead (-) of this one.
    // Needs mic permission and the https page. Repeat mode measures every
    // 20 s so a phone can be refreshed and checked again and again.
    // window.__spCompare = { run(), results } is for the sync-rig script.
    const spCompareOn = (() => {
      try { return new URLSearchParams(window.location.search).get('debug') === '1'; } catch (_) { return false; }
    })();
    const compareResults = [];
    let compareRepeatTimer = null;
    function comparePanel(latest) {
      const ok = compareResults.filter(r => r.ok);
      const avg = ok.length ? Math.round(ok.reduce((a, r) => a + r.otherBehindMs, 0) / ok.length) : null;
      const say = (r) => !r.ok ? 'no result (' + r.reason + ')'
        : r.otherBehindMs === 0 ? 'in sync'
        : r.otherBehindMs > 0 ? '<b>' + r.otherBehindMs + ' ms behind</b>' : '<b>' + (-r.otherBehindMs) + ' ms ahead</b>';
      const hist = compareResults.slice(-8).reverse().map(r =>
        '<div>' + r.at.slice(11, 19) + ' · ' + say(r) + '</div>').join('');
      micPanel('<div>Other device: ' + say(latest) + '</div>' +
        '<div style="margin-top:6px;color:#aab0c0;font-size:13px">' + hist +
        (avg !== null ? '<div style="margin-top:4px">Average of ' + ok.length + ': ' + (avg >= 0 ? '+' : '') + avg + ' ms (+ = other device behind)</div>' : '') +
        '</div>' +
        '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">' +
        '<button type="button" data-sp-cmp="again" style="padding:6px 10px;border-radius:8px">Measure again</button>' +
        '<button type="button" data-sp-cmp="repeat" style="padding:6px 10px;border-radius:8px">' + (compareRepeatTimer ? 'Stop repeating' : 'Repeat every 20 s') + '</button>' +
        '<button type="button" data-sp-cmp="close" style="padding:6px 10px;border-radius:8px">Close</button></div>', true);
      const p = document.getElementById('sp-mic-panel');
      if (p) p.querySelectorAll('[data-sp-cmp]').forEach(b => b.addEventListener('click', () => {
        const a = b.getAttribute('data-sp-cmp');
        if (a === 'again') compareRun();
        else if (a === 'repeat') {
          if (compareRepeatTimer) { clearInterval(compareRepeatTimer); compareRepeatTimer = null; comparePanel(latest); }
          else { compareRepeatTimer = setInterval(() => { if (!micBusy) compareRun(); }, 20000); comparePanel(latest); }
        } else { if (compareRepeatTimer) { clearInterval(compareRepeatTimer); compareRepeatTimer = null; } p.remove(); }
      }));
    }
    async function compareRun() {
      const fail = (reason) => {
        const res = { ok: false, at: new Date().toISOString(), otherBehindMs: null, reason };
        compareResults.push(res);
        console.log('[ShowPilot] compare failed reason=' + JSON.stringify(reason));
        comparePanel(res);
        return res;
      };
      if (micBusy) return { ok: false, reason: 'a measurement is already running' };
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail('the microphone needs the https:// page');
      try { await ltLoadMicCore(); } catch (e) { return fail(e.message || 'measurement code missing'); }
      if (!audioCtx || !currentBuffer || !currentSource || !htmlAudio) return fail('start listening first, then compare while a song plays');
      micBusy = true;
      const buf = currentBuffer;
      const wasMuted = isMuted;
      let stream = null, iosSwitched = false;
      try {
        iosSwitched = micSessionRecord();
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (gainNode) gainNode.gain.value = 1;
        micPanel('Comparing — step 1 of 2: listening with this device playing (4 s)…');
        const a = await micCapture(stream, 4);
        if (gainNode) gainNode.gain.value = 0;
        micPanel('Comparing — step 2 of 2: this device muted, listening to the other device (4 s)…');
        const b = await micCapture(stream, 4);
        if (gainNode) gainNode.gain.value = wasMuted ? 0 : 1;
        stream.getTracks().forEach(tr => tr.stop()); stream = null;
        if (currentBuffer !== buf) { micBusy = false; return fail('the song changed during the measurement'); }
        const A = micRef(a), B = micRef(b);
        if (!A || !B) { micBusy = false; return fail('could not read the player position'); }
        micPanel('Comparing — analyzing…');
        await new Promise(r => setTimeout(r, 30));
        const r = window.SPMicCore.analyze(A, B, buf.sampleRate);
        const reason = r.ok ? null : String(r.reason || 'no clear result').replace('the show speakers', 'the other device');
        const res = {
          ok: !!r.ok, at: new Date().toISOString(),
          otherBehindMs: r.ok ? (r.merged ? 0 : r.deltaMs) : null, merged: !!r.merged, reason,
          thisSpeakerDelayMs: Math.round((getOutputLatencySec() - (listenerOffsetSec || 0)) * 1000),
          track: currentTrackMediaName, posSec: +htmlAudio.currentTime.toFixed(2),
          otherStrength: r.ok && r.speakerStrength ? Math.round(r.speakerStrength) : null,
        };
        compareResults.push(res);
        if (compareResults.length > 200) compareResults.shift();
        console.log('[ShowPilot] compare ' + (res.ok ? 'otherBehindMs=' + res.otherBehindMs : 'failed reason=' + JSON.stringify(res.reason)) +
          ' thisSpeakerDelayMs=' + res.thisSpeakerDelayMs + ' pos=' + res.posSec + ' track=' + JSON.stringify(res.track || ''));
        comparePanel(res);
        return res;
      } catch (e) {
        if (gainNode) gainNode.gain.value = wasMuted ? 0 : 1;
        micBusy = false;
        return fail(e && e.name === 'NotAllowedError' ? 'microphone permission was denied' : (e && e.message ? e.message : String(e)));
      } finally {
        if (stream) stream.getTracks().forEach(tr => tr.stop());
        micSessionDone(iosSwitched);
        micBusy = false;
      }
    }
    if (spCompareOn) {
      window.__spCompare = { run: compareRun, results: compareResults };
      const cb = document.createElement('button');
      cb.type = 'button';
      cb.id = 'sp-compare-btn';
      cb.textContent = '🎤 Compare devices';
      cb.style.cssText = 'position:fixed;left:12px;bottom:' + (micEnabled ? 220 : 170) + 'px;z-index:10001;padding:10px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.25);' +
        'background:rgba(10,12,20,.9);color:#fff;font:600 14px system-ui,-apple-system,sans-serif;cursor:pointer';
      cb.addEventListener('click', () => compareRun());
      document.body.appendChild(cb);
    }

    // ---- Phone player: big, then shrinks itself (v0.33.290-beta.49, #139) ----
    // Replaces the optional two-row phone player (v0.33.215, setting
    // player_tall_layout, now unused). On screens <= 600px wide the player
    // opens big (readable title and artist, a "Now playing" label, progress,
    // what's next, large buttons and a labelled audio timing button), then
    // shrinks to a small bar (cover, title, play/pause, Aa, close) after 8 s
    // or when the visitor scrolls, unless the owner turned that off
    // (player_auto_shrink, boot.playerAutoShrink). Tap or swipe the bar up to
    // open it big again; drag the handle or swipe down to shrink it. Same
    // buttons, ids and handlers as before: only classes and a few added parts.
    const TALL_QUERY = '(max-width: 600px)';
    function isTallPlayer() {
      try { return window.matchMedia(TALL_QUERY).matches; } catch (_) { return false; }
    }

    // ---- Listener audio timing (v0.33.213+) ----
    // Phones can't report Bluetooth / car-stereo delay to a web page, but
    // the listener can hear it. A per-phone offset (localStorage only, never
    // sent anywhere) is added to getOutputLatencySec(), which every sync path
    // already uses to play audio early by the device's output delay — so the
    // start position, snap, follow-up and drift loop all honor it, and the
    // existing speed-nudge / crossfade correction applies it smoothly.
    // Positive = play earlier ("music is late"). Admin switch:
    // listener_timing_enabled (boot.listenerTimingEnabled); off = no button
    // and any saved offset ignored.
    const listenerTimingEnabled = !(window.__SHOWPILOT__ && window.__SHOWPILOT__.listenerTimingEnabled === false);
    const LT_KEY = 'sp_listener_offset_ms';
    // Slider range: admin-configurable (v0.33.218+, listener_timing_min_ms /
    // _max_ms), sanitized here so a typo can't break the player: min in
    // [-2000, 0], max in [0, 3000], min < max, else the defaults.
    const LT_RANGE = (() => {
      const b = window.__SHOWPILOT__ || {};
      // Blank / missing means "use the default" (Number(null) would be 0).
      const num = (v) => (v === null || v === undefined || v === '' ? NaN : Math.round(Number(v)));
      let lo = num(b.listenerTimingMinMs), hi = num(b.listenerTimingMaxMs);
      if (!isFinite(lo) || lo < -2000 || lo > 0) lo = -500;
      if (!isFinite(hi) || hi < 0 || hi > 3000) hi = 1000;
      if (lo >= hi) { lo = -500; hi = 1000; }
      return [lo, hi];
    })();
    const LT_MIN_MS = LT_RANGE[0];
    const LT_MAX_MS = LT_RANGE[1];
    const LT_STEP_MS = 50;
    const ltTipEnabled = !(window.__SHOWPILOT__ && window.__SHOWPILOT__.listenerTimingTip === false);
    const LT_PRESETS = [['Phone speaker', 0], ['Bluetooth headphones', 150], ['Car Bluetooth', 250]];
    let listenerOffsetSec = 0;
    // beta.6: quick resync. Normally a big error is fixed by a jump at most
    // once per 10 s and anything under 150 ms by a slight speed change
    // (~10 s per 50 ms), so a new timing or a speaker switch could take
    // 20-30 s to line up. After such a change the drift loop jumps straight
    // to the right spot once (if it's 30 ms or more off), ignoring the
    // cooldown. Requested by: a timing change, a speaker change, and a
    // change in the measured speaker delay.
    let quickResyncFrom = 0, quickResyncUntil = 0, quickResyncWhy = '';
    function requestQuickResync(why) {
      const now = performance.now();
      quickResyncFrom = now + 1200;      // let the smoothed drift catch up first
      quickResyncUntil = now + 20000;
      quickResyncWhy = why;
    }
    const clampOffsetMs = (ms) => Math.max(LT_MIN_MS, Math.min(LT_MAX_MS, Math.round((Number(ms) || 0) / 10) * 10));
    if (listenerTimingEnabled) {
      try {
        const saved = localStorage.getItem(LT_KEY);
        if (saved !== null) listenerOffsetSec = clampOffsetMs(saved) / 1000;
      } catch (_) {}
    }
    let ltBtn = null, ltSheet = null, ltBackdrop = null;
    const ltAccent = () => {
      try { return (getComputedStyle(panel).getPropertyValue('--of-border') || '').trim() || '#60a5fa'; } catch (_) { return '#60a5fa'; }
    };
    function ltUpdateUi() {
      const ms = Math.round(listenerOffsetSec * 1000);
      if (ltBtn) {
        ltBtn.classList.toggle('sp-lt-active', ms !== 0);
        ltBtn.style.setProperty('--sp-lt-accent', ltAccent());
        ltBtn.setAttribute('aria-label', ms === 0 ? 'Audio timing' : 'Audio timing (adjusted ' + (ms > 0 ? '+' : '') + ms + ' ms)');
      }
      if (!ltSheet) return;
      ltSheet.style.setProperty('--sp-lt-accent', ltAccent());
      ltSheet.querySelector('.sp-lt-status').textContent = ms === 0 ? 'No adjustment' : ms > 0 ? 'Playing ' + ms + ' ms earlier' : 'Playing ' + (-ms) + ' ms later';
      ltSheet.querySelector('.sp-lt-ms').textContent = (ms > 0 ? '+' : '') + ms + ' ms';
      const range = ltSheet.querySelector('.sp-lt-range');
      if (document.activeElement !== range) range.value = String(ms);
      ltSheet.querySelectorAll('[data-lt-preset]').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.ltPreset) === ms ? 'true' : 'false'));
      const reset = ltSheet.querySelector('.sp-lt-reset');
      reset.disabled = ms === 0;
    }
    // The timing change is heard at once (beta.54). It used to wait for the
    // drift loop to see it, which needs the show player's live position; on a
    // server that doesn't get it (or between readings) nothing moved until
    // the page was reloaded. Now playback jumps by the change itself (a short
    // crossfade), a quarter second after the slider stops, and the loop
    // fine-tunes from there.
    let ltAppliedSec = listenerOffsetSec, ltApplyTimer = null;
    function ltApplyToPlayback() {
      ltApplyTimer = null;
      const d = listenerOffsetSec - ltAppliedSec;
      if (Math.abs(d) < 0.005) return;
      let moved = false;
      try {
        if (htmlAudio && htmlAudio._isWebAudio) moved = crossfadeTo(htmlAudio.currentTime + d);
        else if (htmlAudio && !htmlAudio.paused) { htmlAudio.currentTime = htmlAudio.currentTime + d; moved = true; }
      } catch (_) {}
      // Not playing (or nothing to move): the next start uses the new timing.
      ltAppliedSec = listenerOffsetSec;
      if (moved) { try { smoothedDriftMs = 0; lastAppliedRate = 1.0; } catch (_) {} console.log('[ShowPilot] listener timing applied now: moved ' + Math.round(d * 1000) + ' ms'); }
    }
    function setListenerOffsetMs(ms) {
      ms = clampOffsetMs(ms);
      const prevSec = listenerOffsetSec;
      listenerOffsetSec = ms / 1000;
      try { if (ms) localStorage.setItem(LT_KEY, String(ms)); else localStorage.removeItem(LT_KEY); } catch (_) {}
      ltUpdateUi();
      if (Math.round(prevSec * 1000) !== ms) { clearTimeout(ltApplyTimer); ltApplyTimer = setTimeout(ltApplyToPlayback, 250); requestQuickResync('timing ' + ms + ' ms'); }
      try { ltSpkOnManualChange(); } catch (_) {}
      console.log('[ShowPilot] listener audio timing: ' + ms + ' ms');
    }
    // ---- Detect my delay (v0.33.238-beta) ----
    // Records the microphone together with the player's own output (tapped
    // from gainNode, i.e. what is being sent to the speakers) in the same
    // ScriptProcessor blocks, so both share one clock. SPMicCore.roundTrip()
    // finds where the mic hears that output again: output delay (Bluetooth,
    // car stereo, phone buffers) + mic input delay. Subtracting the mic delay
    // and what getOutputLatencySec() already covers gives the listener offset.
    // Echo cancellation/noise suppression/AGC are off: with them on, Android
    // treats the page like a phone call (and may switch Bluetooth to
    // hands-free mode). The built-in mic is preferred over a Bluetooth one.
    const LT_DETECT_SECS = 10;
    const LT_MIC_ASSUMED_SEC = 0.02;
    const LT_BT_RE = /bluetooth|headset|hands-?free|airpods|buds|car|sco|\bbt\b/i;
    // Not offered on Android (v0.33.238-beta.2): Chrome switches the phone to
    // call audio the moment a page opens the mic, which silenced the player
    // in the first real test — a browser can't play and listen at once there.
    // That measurement needs a native app.
    // Turned off everywhere in v0.33.282: a feature that can't work on every
    // phone stays out of the web player. The code is kept; set this to true
    // to bring the button back.
    const LT_DETECT_ENABLED = false;
    const ltDetectOk = LT_DETECT_ENABLED && !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
      !/Android/i.test(navigator.userAgent || '');
    let ltDetectBusy = false, ltDetectLast = null;
    function ltDetectMsg(html) {
      ltDetectLast = html;
      const el = ltSheet && ltSheet.querySelector('.sp-lt-auto-msg');
      if (el) el.innerHTML = html;
    }
    function ltLoadMicCore() {
      if (window.SPMicCore && window.SPMicCore.roundTrip && window.SPMicCore.chirpLags) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = '/sp-mic.js?v=6';
        sc.onload = () => (window.SPMicCore && window.SPMicCore.roundTrip ? resolve() : reject(new Error('measurement code missing')));
        sc.onerror = () => reject(new Error('could not load the measurement code'));
        document.head.appendChild(sc);
      });
    }
    async function ltGetMic() {
      const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      // iOS Safari refuses the mic while the audio session is 'playback'
      // ("audio session category is not compatible with audio capture").
      // Switch to play-and-record only for the measurement; ltDetect() puts
      // it back to 'playback' when the mic closes, so normal listening is
      // unchanged. Feature-detected: a no-op outside Safari. (Thanks jddocea, #71)
      try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch (_) {}
      let stream = null, devices = [], direct = null;
      // calibrate-test-3: with mic permission already granted, labels are
      // readable before opening anything, so go straight to the phone's own
      // mic. Opening the default first picks the car's hands-free mic, which
      // can switch the phone to call mode before we ever switch away.
      try {
        const perm = navigator.permissions && await navigator.permissions.query({ name: 'microphone' });
        if (perm && perm.state === 'granted') {
          const ins = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
          const usable = ins.filter(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label && !LT_BT_RE.test(d.label));
          direct = usable.find(d => /built-?in|speakerphone|phone|bottom|back|internal/i.test(d.label)) || usable[0] || null;
          if (direct) stream = await navigator.mediaDevices.getUserMedia({ audio: Object.assign({}, base, { deviceId: { exact: direct.deviceId } }) });
        }
      } catch (_) { stream = null; }
      if (stream) {
        const all = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === 'audioinput');
        return { stream, devices: all.map(d => d.label || '?'), direct: direct.label };
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: base });
      try {
        devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
        const cur = stream.getAudioTracks()[0];
        if (cur && LT_BT_RE.test(cur.label || '')) {
          const alt = devices.find(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label && !LT_BT_RE.test(d.label));
          if (alt) {
            const s2 = await navigator.mediaDevices.getUserMedia({ audio: Object.assign({}, base, { deviceId: { exact: alt.deviceId } }) });
            stream.getTracks().forEach(t => t.stop());
            stream = s2;
          }
        }
      } catch (_) { /* keep the first stream */ }
      return { stream, devices: devices.map(d => d.label || '?') };
    }
    function ltCapture(stream, secs, onTick, tapNode) {
      return new Promise((resolve, reject) => {
        const sr = audioCtx.sampleRate, need = Math.round(secs * sr);
        const tapFrom = tapNode || gainNode;
        const src = audioCtx.createMediaStreamSource(stream);
        const merger = audioCtx.createChannelMerger(2);   // each input is mixed down to mono
        const proc = audioCtx.createScriptProcessor(4096, 2, 1);
        const sink = audioCtx.createGain(); sink.gain.value = 0;
        src.connect(merger, 0, 0);
        tapFrom.connect(merger, 0, 1);
        merger.connect(proc); proc.connect(sink); sink.connect(audioCtx.destination);
        const mic = new Float32Array(need), tap = new Float32Array(need);
        let o = 0, lastLeft = -1, done = false;
        const cleanup = () => {
          done = true; clearTimeout(timer); proc.onaudioprocess = null;
          try { src.disconnect(); } catch (_) {}
          try { tapFrom.disconnect(merger); } catch (_) {}
          try { merger.disconnect(); proc.disconnect(); sink.disconnect(); } catch (_) {}
        };
        const timer = setTimeout(() => {
          if (done) return;
          const stalled = audioCtx && audioCtx.state !== 'running';
          cleanup();
          reject(new Error(stalled
            ? 'the phone paused the audio when the microphone turned on (it may have switched Bluetooth to phone-call mode)'
            : 'the microphone stopped sending sound'));
        }, (secs + 6) * 1000);
        proc.onaudioprocess = (e) => {
          if (done) return;
          const a = e.inputBuffer.getChannelData(0);
          const b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a;
          const n = Math.min(a.length, need - o);
          mic.set(a.subarray(0, n), o); tap.set(b.subarray(0, n), o); o += n;
          const left = Math.ceil((need - o) / sr);
          if (left !== lastLeft) { lastLeft = left; if (onTick) onTick(left); }
          if (o >= need) { cleanup(); resolve({ mic, tap, sr }); }
        };
      });
    }
    // Opening the mic can leave this AudioContext silent for good (Android
    // call mode; iOS play-and-record). Rebuild the audio engine exactly like
    // closing and reopening the player does, so sound always comes back.
    function ltRestoreAudio() {
      setTimeout(() => {
        try { stopAudio(); } catch (_) {}
        try { teardown(); } catch (_) {}
        if (panelMode === 'closed' || _showNotPlaying) return;
        try { startup(); } catch (_) {}
        setTimeout(() => {
          if (!audioCtx || audioCtx.state === 'running') return;
          try { armResumeOnTap(); } catch (_) {}
          ltDetectMsg((ltDetectLast || '') + '<div class="sp-lt-auto-detail" style="color:#dfe3ec">If the music doesn\'t come back, tap anywhere on the page.</div>');
        }, 2000);
      }, 400);
    }
    async function ltDetect() {
      if (ltDetectBusy) return;
      if (!audioCtx || !gainNode || !currentSource || audioCtx.state !== 'running') {
        ltDetectMsg('Start listening first, then try this while a song plays.'); return;
      }
      if (isMuted) { ltDetectMsg('Unmute the player first — the microphone needs to hear the music.'); return; }
      ltDetectBusy = true;
      const btn = ltSheet && ltSheet.querySelector('.sp-lt-detect:not(.sp-lt-chirp)');
      if (btn) btn.disabled = true;
      const prevMs = Math.round(listenerOffsetSec * 1000);
      let stream = null, micOpened = false;
      try {
        await ltLoadMicCore();
        ltDetectMsg('Allow the microphone if your phone asks…');
        const got = await ltGetMic();
        stream = got.stream;
        micOpened = true;
        const track = stream.getAudioTracks()[0];
        const settings = (track && track.getSettings) ? track.getSettings() : {};
        const reportedIn = Number(settings.latency);
        const inSec = (isFinite(reportedIn) && reportedIn > 0 && reportedIn < 0.5) ? reportedIn : LT_MIC_ASSUMED_SEC;
        const outLatBefore = audioCtx.outputLatency || 0;
        const cap = await ltCapture(stream, LT_DETECT_SECS, (left) =>
          ltDetectMsg('Listening… ' + left + ' s. Keep the volume up and stay still.'));
        const outLatDuring = audioCtx.outputLatency || 0;
        stream.getTracks().forEach(t => t.stop()); stream = null;
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        ltDetectMsg('Working it out…');
        await new Promise(r => setTimeout(r, 30));
        const r = window.SPMicCore.roundTrip(cap.mic, cap.tap, cap.sr);
        const covered = Math.max(0, getOutputLatencySec() - listenerOffsetSec);
        const info = {
          ok: r.ok, reason: r.reason || null, roundTripMs: r.ok ? Math.round(r.lagSec * 1000) : null, runs: r.runs,
          micMs: Math.round(inSec * 1000), micReported: inSec !== LT_MIC_ASSUMED_SEC, coveredMs: Math.round(covered * 1000),
          outputLatencyMs: [Math.round(outLatBefore * 1000), Math.round(outLatDuring * 1000)],
          mic: track ? track.label : '', inputs: got.devices, sampleRate: cap.sr, strength: r.strength ? Math.round(r.strength) : null,
        };
        if (!r.ok) {
          console.log('[ShowPilot] detect delay:', JSON.stringify(info));
          ltDetectMsg('<b>No result:</b> ' + r.reason + '.');
          return;
        }
        const needMs = Math.round((r.lagSec - inSec - covered) * 1000);
        setListenerOffsetMs(needMs);
        const appliedMs = Math.round(listenerOffsetSec * 1000);
        info.neededMs = needMs; info.appliedMs = appliedMs; info.previousMs = prevMs;
        console.log('[ShowPilot] detect delay:', JSON.stringify(info));
        const headline = Math.abs(needMs) < 30
          ? 'Your audio is already in sync. Timing set to ' + (appliedMs > 0 ? '+' : '') + appliedMs + ' ms.'
          : needMs > 0
            ? 'Your speakers play <b>' + needMs + ' ms late</b>. Fixed: the music now plays ' + appliedMs + ' ms earlier.'
            : 'Your speakers play <b>' + (-needMs) + ' ms early</b>. Fixed: the music now plays ' + (-appliedMs) + ' ms later.';
        const clampNote = appliedMs !== needMs && Math.abs(appliedMs - needMs) > 10 ? ' (that\'s as far as this show allows)' : '';
        const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        ltDetectMsg(headline + clampNote +
          ' <button type="button" class="sp-lt-undo" data-prev="' + prevMs + '">Undo</button>' +
          '<div class="sp-lt-auto-detail">Round trip ' + info.roundTripMs + ' ms (runs ' + r.runs.join(', ') + ') · mic ' + info.micMs + ' ms ' +
          (info.micReported ? 'reported' : 'assumed') + ' · already covered ' + info.coveredMs + ' ms · mic: ' + esc(info.mic || 'unknown') + '</div>');
      } catch (e) {
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        ltDetectMsg(e && e.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow it for this site in your browser settings, or set the timing by hand below.'
          : '<b>No result:</b> ' + (e && e.message ? e.message : e) + '.');
        console.log('[ShowPilot] detect delay failed:', e && e.message ? e.message : e);
      } finally {
        if (stream) stream.getTracks().forEach(t => t.stop());
        if (micOpened) ltRestoreAudio();
        ltDetectBusy = false;
        const b2 = ltSheet && ltSheet.querySelector('.sp-lt-detect:not(.sp-lt-chirp)');
        if (b2) b2.disabled = false;
      }
    }
    // ---- Beep calibration (TEST BUILD, branch claude/web-calibrate-test) ----
    // Shown only on a phone that opened the page once with ?calibrate=1
    // (remembered on that phone; ?calibrate=0 turns it off). Every platform,
    // Android included, so we can see what each phone really does.
    // Differences from "Detect my delay": no song needed (the song is
    // silenced and short beeps play instead), and it records a full report
    // of the speaker delay before the mic opens, after, and during the
    // beeps. If those disagree, opening the mic moved the audio (Android
    // call mode / Bluetooth hands-free) and the number can't be trusted.
    const LT_CHIRP_KEY = 'sp_calibrate_test';
    // v0.33.285-beta.1: the show owner's switch (listener_beep_calibration)
    // offers it to everyone; ?calibrate=1 still turns it on for one phone
    // and also shows the report box (for testing).
    const ltChirpTest = (() => {
      try {
        const q = new URLSearchParams(window.location.search).get('calibrate');
        if (q === '0') localStorage.removeItem(LT_CHIRP_KEY);
        else if (q !== null) localStorage.setItem(LT_CHIRP_KEY, '1');
        return localStorage.getItem(LT_CHIRP_KEY) === '1';
      } catch (_) { return false; }
    })();
    // beta.7: not on iPhone/iPad. When a web page opens the mic, iOS puts
    // the audio in phone-call mode; in a car (CarPlay / car Bluetooth) the
    // beeps then play over the hands-free call channel, not the music
    // channel, and the result is wrong (field test: 61 ms measured, sync
    // badly off). Android avoids it by opening the phone's own mic; iOS
    // switches anyway. Test mode (?calibrate=1) still shows it, with a warning.
    // Never on iPhone/iPad (v0.33.288-beta.6), not even in ?calibrate test
    // mode: turning the mic on in Safari moves a Bluetooth speaker or car that
    // has a microphone into phone-call audio, so the page's own beep test
    // measures call delay and can leave the player stuck. iPhones measure with
    // the ShowPilot app (or its App Clip) instead.
    const ltChirpOk = !IS_IOS && (ltChirpTest || !!(window.__SHOWPILOT__ && window.__SHOWPILOT__.beepCalibration === true)) &&
      !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    const LT_CHIRP_COUNT = 8, LT_CHIRP_GAP = 1.1, LT_CHIRP_LEN = 0.12;
    let ltChirpLast = null, ltChirpReport = null;
    try { if (ltChirpTest) ltChirpReport = localStorage.getItem('sp_calibrate_last_report'); } catch (_) {}
    function ltChirpMsg(html) {
      ltChirpLast = html;
      const el = ltSheet && ltSheet.querySelector('.sp-lt-chirp-msg');
      if (el) el.innerHTML = html;
    }
    function ltDelaySnapshot() {
      const ms = (v) => (typeof v === 'number' && isFinite(v)) ? Math.round(v * 1000) : null;
      let measured = null;
      try { measured = ms(measuredOutputDelaySec()); } catch (_) {}
      return {
        state: audioCtx ? audioCtx.state : null,
        outputLatencyMs: audioCtx ? ms(audioCtx.outputLatency) : null,
        baseLatencyMs: audioCtx ? ms(audioCtx.baseLatency) : null,
        measuredMs: measured,
      };
    }
    // ---- Saved speakers (v0.33.285-beta.1) ----
    // A listener can save the current timing under a name ("My car",
    // "Kitchen speaker") and switch between them. Kept on this phone in
    // localStorage (per show site), like the timing itself. Each entry also
    // keeps the speaker delay the phone itself reported when it was saved
    // ('rep', ms); when the player sees that delay again and no other saved
    // speaker is close, it picks that entry by itself (connect to the car →
    // the car's timing). Never overrides a timing the listener just changed
    // by hand unless the reported delay moves (a different speaker).
    const LT_SPK_KEY = 'sp_lt_speakers', LT_SPK_ACTIVE = 'sp_lt_speaker_active';
    const LT_SPK_MATCH_MS = 15, LT_SPK_APART_MS = 40, LT_SPK_MAX = 8;
    // beta.3: a speaker whose saved delay looks like the phone's own speaker
    // (under 60 ms) doesn't tell the phone its delay (a JBL read 22 ms, same
    // as the phone speaker, yet added ~410 ms). It can't be recognized, so
    // it's never picked or dropped automatically: the listener taps it.
    const LT_SPK_AUTO_MIN_MS = 60;
    const ltSpkCanAuto = (e) => isFinite(e.rep) && e.rep >= LT_SPK_AUTO_MIN_MS;
    function ltSpkList() {
      try {
        const a = JSON.parse(localStorage.getItem(LT_SPK_KEY) || '[]');
        return Array.isArray(a) ? a.filter(e => e && typeof e.name === 'string' && isFinite(e.ms)).slice(0, LT_SPK_MAX) : [];
      } catch (_) { return []; }
    }
    function ltSpkSave(list) { try { localStorage.setItem(LT_SPK_KEY, JSON.stringify(list.slice(0, LT_SPK_MAX))); } catch (_) {} }
    let ltSpkActive = (() => { try { return localStorage.getItem(LT_SPK_ACTIVE) || null; } catch (_) { return null; } })();
    let ltSpkAuto = false; // the active entry was picked by itself
    function ltSpkSetActive(id, auto) {
      ltSpkActive = id || null; ltSpkAuto = !!(id && auto);
      try { if (id) localStorage.setItem(LT_SPK_ACTIVE, id); else localStorage.removeItem(LT_SPK_ACTIVE); } catch (_) {}
    }
    // The phone's own reported speaker delay right now (no listener offset).
    function ltSpkRepMs() {
      const v = getOutputLatencySec() - listenerOffsetSec;
      return isFinite(v) && v > 0 ? Math.round(v * 1000) : null;
    }
    function ltSpkEsc(t) { return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
    function ltSpkStore(name) {
      name = String(name || '').trim().slice(0, 40);
      if (!name) return null;
      const list = ltSpkList();
      const ms = Math.round(listenerOffsetSec * 1000), repMs = ltSpkRepMs();
      let e = list.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (e) { e.name = name; e.ms = ms; if (repMs !== null) e.rep = repMs; }
      else {
        if (list.length >= LT_SPK_MAX) list.shift();
        e = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, ms, rep: repMs };
        list.push(e);
      }
      ltSpkSave(list);
      ltSpkSetActive(e.id, false);
      console.log('[ShowPilot] saved speaker "' + name + '": ' + ms + ' ms (phone reported ' + repMs + ' ms)');
      return e;
    }
    function ltSpkUse(id, auto) {
      const e = ltSpkList().find(x => x.id === id);
      if (!e) return;
      ltSpkApplying = true;
      try { setListenerOffsetMs(e.ms); } finally { ltSpkApplying = false; }
      ltSpkSetActive(e.id, auto);
      requestQuickResync('picked ' + e.name);
      ltSpkRender();
      console.log('[ShowPilot] using saved speaker "' + e.name + '" (' + e.ms + ' ms)' + (auto ? ', picked automatically' : ''));
    }
    function ltSpkDelete(id) {
      ltSpkSave(ltSpkList().filter(x => x.id !== id));
      if (ltSpkActive === id) ltSpkSetActive(null);
      ltSpkRender();
    }
    let ltSpkApplying = false;
    // Called by setListenerOffsetMs: a hand change means no saved speaker
    // is exactly in use any more.
    function ltSpkOnManualChange() {
      if (ltSpkApplying || !ltSpkActive) return;
      ltSpkSetActive(null);
      ltSpkRender();
    }
    // Automatic pick: once the phone's delay readings settle, and again
    // whenever the reported delay jumps (switched speakers).
    let ltSpkLastRep = null, ltSpkLastCtx = null;
    function ltSpkAutoCheck() {
      if (!audioCtx || audioCtx.state !== 'running' || ltDetectBusy) return;
      const all = ltSpkList();
      const list = all.filter(ltSpkCanAuto);
      if (!list.length) return;
      // Only trust settled, measured readings for this.
      let m = null; try { m = measuredOutputDelaySec(); } catch (_) {}
      if (m === null) return;
      const repMs = Math.round(m * 1000);
      ltSpkNowMs = repMs;
      if (ltSheet && ltChirpTest) { const n = ltSheet.querySelector('.sp-lt-spk-now'); if (n) n.textContent = repMs + ' ms'; }
      if (ltSpkLastCtx === audioCtx && ltSpkLastRep !== null && Math.abs(repMs - ltSpkLastRep) <= 60) return;
      ltSpkLastCtx = audioCtx; ltSpkLastRep = repMs;
      const near = list.map(e => ({ e, d: Math.abs(e.rep - repMs) })).sort((a, b) => a.d - b.d);
      console.log('[ShowPilot] speakers check: phone reports ' + repMs + ' ms; saved ' +
        near.map(x => '"' + x.e.name + '" ' + x.e.rep + ' ms').join(', ') + '; in use: ' +
        ((all.find(e => e.id === ltSpkActive) || {}).name || 'none'));
      if (near[0].d > LT_SPK_MATCH_MS) {
        // Left the saved speaker that was in use (e.g. got out of the car):
        // its timing no longer fits, so go back to no adjustment.
        const act = list.find(e => e.id === ltSpkActive);
        if (act && Math.abs(act.rep - repMs) > 60) {
          ltSpkApplying = true;
          try { setListenerOffsetMs(0); } finally { ltSpkApplying = false; }
          ltSpkSetActive(null);
          ltSpkRender();
          console.log('[ShowPilot] speaker changed (phone reports ' + repMs + ' ms, "' + act.name + '" was ' + act.rep + ' ms): timing back to 0');
        }
        return;
      }
      if (near[1] && near[1].d - near[0].d < LT_SPK_APART_MS) return; // two saved speakers look alike: let the listener pick
      if (ltSpkActive === near[0].e.id && Math.round(listenerOffsetSec * 1000) === near[0].e.ms) return;
      ltSpkUse(near[0].e.id, true);
    }
    setInterval(() => { try { ltSpkAutoCheck(); } catch (_) {} }, 2000);
    let ltSpkNowMs = null;
    // beta.5: what a speaker switch looks like on Android (JBL turned off):
    // the audio clock stalls ~250 ms AND the reported delay jumps (43 → 317
    // ms) within the same second or two; Chrome sent no devicechange. A
    // stall alone is an ordinary hiccup and a jump alone is the delay
    // settling later (317 → 58 ms, 22 s on): only the two together, or a
    // devicechange, count as a speaker change.
    let ltSpkStallAt = 0, ltSpkJumpAt = 0, ltSpkRouteAt = 0;
    function ltSpkRouteChanged(why) {
      const now = performance.now();
      if (now - ltSpkRouteAt < 5000) return;   // one switch, one action
      ltSpkRouteAt = now;
      console.log('[ShowPilot] speaker changed (' + why + ')');
      requestQuickResync('speaker changed');
      if (ltSheet && ltChirpTest) { const el = ltSheet.querySelector('.sp-lt-spk-sig'); if (el) el.textContent += ' \u2192 SPEAKER CHANGED'; }
      if (ltDetectBusy) return;
      // A tap-to-use speaker can't be recognized: it may be gone, so drop
      // its timing (tap it again to use it).
      const act = ltSpkList().find(e => e.id === ltSpkActive);
      if (act && !ltSpkCanAuto(act)) {
        ltSpkApplying = true;
        try { setListenerOffsetMs(0); } finally { ltSpkApplying = false; }
        ltSpkSetActive(null);
        ltSpkRender();
        console.log('[ShowPilot] "' + act.name + '" may be off: timing back to 0');
      }
      ltSpkOnDeviceChange(why);
    }
    const ltSpkSignals = [];   // recent speaker-change hints, for test mode
    function ltSpkSignal(what) {
      const t = new Date();
      ltSpkSignals.push(t.toTimeString().slice(0, 8) + ' ' + what);
      if (ltSpkSignals.length > 6) ltSpkSignals.shift();
      console.log('[ShowPilot] speaker-change hint: ' + what);
      if (ltSheet && ltChirpTest) { const el = ltSheet.querySelector('.sp-lt-spk-sig'); if (el) el.textContent = ltSpkSignals.join(' · '); }
    }
    // The audio clock usually stalls for a moment when the phone moves its
    // output to another speaker. Logged only (test info): Android also has
    // rare hiccups for no reason, so this alone doesn't change the timing.
    (function () {
      let lastCtx = null, lastA = 0, lastP = 0;
      setInterval(() => {
        const ctx = audioCtx;
        if (!ctx || ctx.state !== 'running' || document.visibilityState !== 'visible') { lastCtx = null; return; }
        const a = ctx.currentTime, pNow = performance.now() / 1000;
        if (lastCtx === ctx) {
          const lag = (pNow - lastP) - (a - lastA);
          if (lag > 0.15) {
            ltSpkSignal('audio clock stalled ' + Math.round(lag * 1000) + ' ms');
            ltSpkStallAt = performance.now();
            if (ltSpkStallAt - ltSpkJumpAt < 3000) ltSpkRouteChanged('clock stall + delay jump');
          }
        }
        lastCtx = ctx; lastA = a; lastP = pNow;
      }, 250);
    })();
    // beta.2: when the phone switches speakers (Bluetooth on/off), Chrome on
    // Android can keep reporting the old speaker's delay for the running
    // audio context. On a device change: drop the old readings, and if the
    // reported delay hasn't moved after a few seconds, restart the player
    // once so it reads the new speaker's delay, then check again.
    let ltSpkDevTimer = 0;
    function ltSpkOnDeviceChange(why) {
      if (!audioCtx || ltDetectBusy || !ltSpkList().some(ltSpkCanAuto)) return;
      const before = ltSpkNowMs;
      console.log('[ShowPilot] audio device changed (' + why + '); phone reported ' + before + ' ms before');
      clearTimeout(ltSpkDevTimer);
      ltSpkDevTimer = setTimeout(() => {
        try { outDelaySamples.length = 0; } catch (_) {}
        ltSpkLastRep = null;
        setTimeout(() => {
          let m = null; try { m = measuredOutputDelaySec(); } catch (_) {}
          const now = m === null ? null : Math.round(m * 1000);
          if (ltDetectBusy || !audioCtx || panelMode === 'closed' || _showNotPlaying) return;
          if (now !== null && before !== null && Math.abs(now - before) > 25) {
            console.log('[ShowPilot] speaker delay after the change: ' + now + ' ms'); ltSpkAutoCheck(); return;
          }
          console.log('[ShowPilot] speaker delay looks unchanged (' + now + ' ms): restarting the player to read the new speaker');
          try { stopAudio(); } catch (_) {}
          try { teardown(); } catch (_) {}
          try { startup(); } catch (_) {}
          ltSpkLastRep = null; // the next settled reading is evaluated fresh
        }, 3000);
      }, 800);
    }
    // Speakers without a microphone may not fire devicechange; a jump in the
    // delay the browser reports for this context also counts.
    let ltSpkLastOL = null, ltSpkLastOLCtx = null;
    setInterval(() => {
      if (!audioCtx || audioCtx.state !== 'running' || typeof audioCtx.outputLatency !== 'number') return;
      const ol = Math.round(audioCtx.outputLatency * 1000);
      if (ltSpkLastOLCtx !== audioCtx) { ltSpkLastOLCtx = audioCtx; ltSpkLastOL = ol; return; }
      if (ltSpkLastOL !== null && Math.abs(ol - ltSpkLastOL) > 25) {
        ltSpkSignal('reported delay ' + ltSpkLastOL + ' \u2192 ' + ol + ' ms');
        ltSpkJumpAt = performance.now();
        if (ltSpkJumpAt - ltSpkStallAt < 3000) ltSpkRouteChanged('delay jump + clock stall');
      }
      ltSpkLastOL = ol;
    }, 1000);
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
        navigator.mediaDevices.addEventListener('devicechange', () => {
          ltSpkSignal('devicechange');
          ltSpkRouteChanged('devicechange');
        });
      }
    } catch (_) {}
    function ltSpkRender() {
      if (!ltSheet) return;
      const box = ltSheet.querySelector('.sp-lt-spk');
      if (!box) return;
      const list = ltSpkList();
      const active = list.find(e => e.id === ltSpkActive);
      box.innerHTML =
        '<div class="sp-lt-presets-label">My speakers</div>' +
        (list.length ? '<div class="sp-lt-presets">' + list.map(e =>
          '<span class="sp-lt-spk-item"><button type="button" data-lt-spk="' + e.id + '" aria-pressed="' + (e.id === ltSpkActive) + '">' +
            ltSpkEsc(e.name) + ' <small>' + (e.ms > 0 ? '+' : '') + e.ms + ' ms' + (ltSpkCanAuto(e) ? ' · auto' : '') + '</small></button>' +
          '<button type="button" class="sp-lt-spk-del" data-lt-spk-del="' + e.id + '" aria-label="Forget ' + ltSpkEsc(e.name) + '">×</button></span>').join('') + '</div>'
          : '<p style="font-size:13px">Save this timing under a name, like “My car”, to switch back to it later.</p>') +
        (list.length ? '<p style="font-size:12px;color:#7d8699">Tap a name to use it. Ones marked “auto” are picked by themselves when this phone connects to them (usually cars); most Bluetooth speakers don’t tell the phone they’re connected, so tap those.</p>' : '') +
        (active ? '<p style="font-size:13px">Using <b>' + ltSpkEsc(active.name) + '</b>' + (ltSpkAuto ? ' (picked automatically)' : '') + '.</p>' : '') +
        (ltChirpTest ? '<p class="sp-lt-auto-detail">Test info: phone reports <span class="sp-lt-spk-now">' + (ltSpkNowMs === null ? 'not settled' : ltSpkNowMs + ' ms') + '</span> now; saved: ' +
          (list.length ? list.map(e => ltSpkEsc(e.name) + ' ' + (isFinite(e.rep) ? e.rep + ' ms' : 'no reading')).join(', ') : 'none') + '.<br>Speaker-change hints: <span class="sp-lt-spk-sig">' + (ltSpkSignals.length ? ltSpkEsc(ltSpkSignals.join(' · ')) : 'none yet') + '</span></p>' : '') +
        '<form class="sp-lt-spk-form"><input type="text" maxlength="40" placeholder="Name, e.g. My car" aria-label="Name for this timing" value="' + ltSpkEsc(active ? active.name : '') + '">' +
        '<button type="submit">Save this timing</button></form>';
    }
    function ltSpkBind() {
      const box = ltSheet && ltSheet.querySelector('.sp-lt-spk');
      if (!box) return;
      box.addEventListener('click', (e) => {
        const del = e.target.closest('[data-lt-spk-del]');
        if (del) { ltSpkDelete(del.dataset.ltSpkDel); return; }
        const b = e.target.closest('[data-lt-spk]');
        if (b) ltSpkUse(b.dataset.ltSpk, false);
      });
      box.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = box.querySelector('input');
        if (!inp.value.trim()) { inp.focus(); return; }
        ltSpkStore(inp.value);
        ltSpkRender();
      });
      ltSpkRender();
    }
    // Is the audio clock actually moving? A context can say 'running' while
    // the phone has parked its output on a call channel (Android Auto when
    // the mic opens): then currentTime stops or crawls.
    async function ltCtxAdvancing(ms) {
      const ctx = audioCtx;
      if (!ctx || ctx.state !== 'running') return false;
      const a = ctx.currentTime;
      await new Promise(r => setTimeout(r, ms));
      return ctx === audioCtx && ctx.state === 'running' && (ctx.currentTime - a) > (ms / 1000) * 0.5;
    }
    // Recovery after the mic closes (calibrate-test-2). Android stays in call
    // mode for a moment after the mic is released; a player rebuilt inside
    // that moment opens its output on the call channel and stays silent
    // (seen on Android Auto). So: wait, rebuild, check the clock moves, and
    // rebuild once more if it doesn't. Last resort: a tap rebuilds it.
    async function ltChirpRestore(info) {
      const rebuild = () => {
        try { stopAudio(); } catch (_) {}
        try { teardown(); } catch (_) {}
        if (panelMode === 'closed' || _showNotPlaying) return false;
        try { startup(); } catch (_) {}
        return true;
      };
      const steps = [];
      for (const waitMs of [1500, 2500]) {
        await new Promise(r => setTimeout(r, waitMs));
        if (!rebuild()) { steps.push('player closed'); break; }
        await new Promise(r => setTimeout(r, 1500));
        const ok = await ltCtxAdvancing(600);
        steps.push('rebuilt after ' + waitMs + ' ms: ' + (ok ? 'sound running' : 'still stuck (' + (audioCtx ? audioCtx.state : 'no context') + ')'));
        if (ok) break;
      }
      if (info) info.restore = steps;
      if (steps.length && !/sound running|player closed/.test(steps[steps.length - 1])) {
        // 'click' counts as a user activation on Android; pointerdown from a
        // finger doesn't. The new context is made inside the tap, the same
        // way the Listen button does it.
        const tapFix = () => {
          document.removeEventListener('click', tapFix, true);
          try { stopAudio(); } catch (_) {}
          try { teardown(); } catch (_) {}
          try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
          try { _pendingGestureAudioCtx = spNewAudioContext(); _pendingGestureAudioCtx.resume().catch(() => {}); } catch (_) {}
          if (panelMode !== 'closed' && !_showNotPlaying) { try { startup(); } catch (_) {} }
          setTimeout(async () => {
            const ok = await ltCtxAdvancing(600);
            console.log('[ShowPilot] beep calibration: tap restart ' + (ok ? 'worked' : 'did not bring the sound back'));
            if (!ok) ltChirpMsg((ltChirpLast || '') + '<div class="sp-lt-auto-detail" style="color:#dfe3ec">Still no sound. Close the player and open it again, or reload the page.</div>');
          }, 2500);
        };
        document.addEventListener('click', tapFix, true);
        ltChirpMsg((ltChirpLast || '') + '<div class="sp-lt-auto-detail" style="color:#dfe3ec">The sound didn\'t come back on its own. Tap anywhere on the page to restart it.</div>');
      }
    }
    async function ltChirp() {
      if (ltDetectBusy) return;
      if (!audioCtx || !gainNode || audioCtx.state !== 'running') {
        ltChirpMsg('Start listening first, then try this.'); return;
      }
      ltDetectBusy = true;
      const btn = ltSheet && ltSheet.querySelector('.sp-lt-chirp');
      if (btn) btn.disabled = true;
      const prevMs = Math.round(listenerOffsetSec * 1000);
      const covered = Math.max(0, getOutputLatencySec() - listenerOffsetSec);
      const info = {
        build: 'beta-7', ua: navigator.userAgent, sampleRate: audioCtx.sampleRate,
        timing: outputTimingSource(), coveredMs: Math.round(covered * 1000), previousMs: prevMs,
        before: ltDelaySnapshot(),
      };
      let stream = null, micOpened = false, bus = null;
      try {
        await ltLoadMicCore();
        ltChirpMsg('Allow the microphone if your phone asks…');
        const got = await ltGetMic();
        stream = got.stream;
        micOpened = true;
        const track = stream.getAudioTracks()[0];
        const st = (track && track.getSettings) ? track.getSettings() : {};
        const reportedIn = Number(st.latency);
        const inSec = (isFinite(reportedIn) && reportedIn > 0 && reportedIn < 0.5) ? reportedIn : LT_MIC_ASSUMED_SEC;
        info.mic = track ? track.label : ''; info.inputs = got.devices; info.micOpenedDirect = got.direct || null;
        info.micMs = Math.round(inSec * 1000); info.micReported = inSec !== LT_MIC_ASSUMED_SEC;
        // Give the phone a moment to re-route (if it's going to), then look.
        ltChirpMsg('Getting ready…');
        await new Promise(r => setTimeout(r, 700));
        info.afterMic = ltDelaySnapshot();
        if (audioCtx.state !== 'running') { try { await audioCtx.resume(); } catch (_) {} }
        info.afterResume = audioCtx.state;
        info.clockMoving = await ltCtxAdvancing(400);
        if (!info.clockMoving) {
          info.result = { ok: false, reason: 'audio stopped when the microphone opened' };
          info.routeChanged = true;
          ltChirpMsg('<b>Stopped:</b> turning on the microphone made this phone stop playing audio (it switched to phone-call mode — common with Android Auto and car Bluetooth). No beeps were played. Bringing the sound back…');
          return;
        }
        gainNode.gain.value = 0; // silence the song while the beeps play
        const sr = audioCtx.sampleRate;
        const chirp = window.SPMicCore.makeChirp(sr, LT_CHIRP_LEN, 800, 5000);
        const buf = audioCtx.createBuffer(1, chirp.length, sr);
        buf.getChannelData(0).set(chirp);
        bus = audioCtx.createGain(); bus.gain.value = 1; bus.connect(audioCtx.destination);
        const secs = Math.ceil(0.8 + LT_CHIRP_COUNT * LT_CHIRP_GAP + 1.2);
        const capP = ltCapture(stream, secs, (left) =>
          ltChirpMsg('Beeping… ' + left + ' s. Keep the volume up and stay still.'), bus);
        const t0 = audioCtx.currentTime + 0.8;
        for (let i = 0; i < LT_CHIRP_COUNT; i++) {
          const b = audioCtx.createBufferSource(); b.buffer = buf; b.connect(bus); b.start(t0 + i * LT_CHIRP_GAP);
        }
        const cap = await capP;
        info.during = ltDelaySnapshot();
        stream.getTracks().forEach(t => t.stop()); stream = null;
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        ltChirpMsg('Working it out…');
        await new Promise(r => setTimeout(r, 30));
        const r = window.SPMicCore.chirpLags(cap.mic, cap.tap, cap.sr, chirp);
        info.result = { ok: r.ok, split: !!r.split, reason: r.reason || null, roundTripMs: r.ok ? Math.round(r.lagSec * 1000) : null, runs: r.runs, strengths: r.strengths, sent: r.sent };
        // Did opening the mic move the audio? Compare the delay the player
        // saw before the mic with what it saw while beeping.
        const pick = (snap) => snap.measuredMs !== null ? snap.measuredMs : snap.outputLatencyMs;
        const a = pick(info.before), d = pick(info.during);
        info.routeChanged = info.during.state !== 'running' || (a !== null && d !== null && Math.abs(a - d) > 40);
        if (!r.ok) {
          ltChirpMsg('<b>No result:</b> ' + r.reason + '.' + (info.routeChanged ? ' Opening the microphone changed how this phone plays audio.' : ''));
          return;
        }
        // The speaker delay while beeping already includes whatever the
        // player covered automatically at that moment; use the pre-mic
        // "covered" so the offset matches normal listening.
        const needMs = Math.round((r.lagSec - inSec - covered) * 1000);
        info.neededMs = needMs;
        if (info.routeChanged) {
          ltChirpMsg('<b>Not applied:</b> opening the microphone changed how this phone plays audio (delay ' + a + ' ms before, ' + d + ' ms during), so the beeps measured a different path than normal listening. It would have set ' + needMs + ' ms.');
          return;
        }
        setListenerOffsetMs(needMs);
        const appliedMs = Math.round(listenerOffsetSec * 1000);
        info.appliedMs = appliedMs;
        ltChirpMsg((Math.abs(needMs) < 30
            ? 'Already in sync. Timing set to ' + (appliedMs > 0 ? '+' : '') + appliedMs + ' ms.'
            : 'Your speakers play <b>' + Math.abs(needMs) + ' ms ' + (needMs > 0 ? 'late' : 'early') + '</b>. Timing set to ' + (appliedMs > 0 ? '+' : '') + appliedMs + ' ms.') +
          ' <button type="button" class="sp-lt-undo" data-prev="' + prevMs + '">Undo</button>' +
          (r.split ? '<div class="sp-lt-auto-detail">Your speaker shifted its delay during the test (' + r.runs.join(', ') + ' ms); the later beeps were used.</div>' : '') +
          '<div class="sp-lt-auto-detail" style="color:#dfe3ec">Give it a name under <b>My speakers</b> to keep it for next time.' +
          (covered * 1000 < 60 && needMs > 150 ? ' This speaker doesn\'t tell the phone it\'s connected, so tap its name when you use it.' : '') + '</div>');
        setTimeout(() => { const i = ltSheet && ltSheet.querySelector('.sp-lt-spk-form input'); if (i && !i.value) i.focus(); }, 50);
      } catch (e) {
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        info.error = (e && (e.name + ': ' + e.message)) || String(e);
        ltChirpMsg(e && e.name === 'NotAllowedError'
          ? 'Microphone permission was denied.'
          : '<b>No result:</b> ' + (e && e.message ? e.message : e) + '.');
      } finally {
        if (stream) stream.getTracks().forEach(t => t.stop());
        try { if (bus) bus.disconnect(); } catch (_) {}
        try { if (gainNode) gainNode.gain.value = isMuted ? 0 : 1; } catch (_) {}
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        if (micOpened) { try { await ltChirpRestore(info); } catch (_) {} }
        if (info.restore && /sound running/.test(info.restore[info.restore.length - 1] || '') && /Bringing the sound back/.test(ltChirpLast || '')) {
          ltChirpMsg(ltChirpLast.replace('Bringing the sound back…', 'The sound is back.'));
        }
        ltDetectBusy = false;
        ltChirpReport = JSON.stringify(info, null, 1);
        // Kept on the phone so it survives a reload if the sound broke.
        try { localStorage.setItem('sp_calibrate_last_report', ltChirpReport); } catch (_) {}
        console.log('[ShowPilot] beep calibration:', JSON.stringify(info));
        const b2 = ltSheet && ltSheet.querySelector('.sp-lt-chirp');
        if (b2) b2.disabled = false;
        const rep = ltSheet && ltSheet.querySelector('.sp-lt-chirp-report');
        if (rep && ltChirpTest) { rep.hidden = false; rep.querySelector('textarea').value = ltChirpReport; }
      }
    }
    // ---- Measure with the ShowPilot app (v0.33.287-beta.1) ----
    // A web page can't measure a car or speaker on iPhone: turning the mic on
    // moves the sound to the call channel or the phone speaker. So the page
    // hands off to the ShowPilot app, which measures natively and sends the
    // result to the app directory server under a one-time token:
    //   1. here: make a token, keep it on this phone, close the player and
    //      go to sync.showpilot.dev/sync?t=&s=&r= (opens the app);
    //   2. the app measures, POSTs the result, reopens this page ?spsync=<token>;
    //   3. this page collects it once (GET /api/sync/<token>?s=<this site>),
    //      sets the timing and saves it under the speaker's name.
    // Shown on iPhone/iPad with the owner's switch, and on any phone in the
    // ?calibrate=1 test mode. Never inside the app's own viewer.
    // Which number: the app's extraMs (the part the car adds beyond what the
    // phone reports). The browser already covers what it reports itself, the
    // same way the app does, so extraMs is the listener timing. The app's
    // totalMs also counts the app's own playback buffer and isn't used.
    const SP_SYNC_HOST = 'https://sync.showpilot.dev'; // the handoff's own host (beta.4; was installs.showpilot.dev)
    const LT_HANDOFF_KEY = 'sp_sync_handoff', LT_HANDOFF_DONE = 'sp_sync_handoff_done';
    const LT_HANDOFF_MAX_AGE_MS = 20 * 60 * 1000;
    const ltInApp = !!(window.ShowPilotApp && typeof window.ShowPilotApp.send === 'function');
    const ltAppOk = !ltInApp && !!(window.crypto && crypto.getRandomValues) &&
      (ltChirpTest || (IS_IOS && !!(window.__SHOWPILOT__ && window.__SHOWPILOT__.beepCalibration === true)));
    let ltAppLast = null;
    function ltAppMsg(html) {
      ltAppLast = html;
      const el = ltSheet && ltSheet.querySelector('.sp-lt-app-msg');
      if (el) el.innerHTML = html;
    }
    function ltAppToken() {
      const b = new Uint8Array(24);
      crypto.getRandomValues(b);
      let str = '';
      for (let i = 0; i < b.length; i++) str += String.fromCharCode(b[i]);
      return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function ltAppGo() {
      const token = ltAppToken();
      try { localStorage.setItem(LT_HANDOFF_KEY, JSON.stringify({ token, show: location.origin, at: Date.now() })); } catch (_) {
        ltAppMsg('This browser won’t let the page remember the measurement (private browsing?). Set the timing by ear instead.');
        return;
      }
      // Close the player now: the listener comes back in a new tab, and one
      // stream at a time is the rule.
      try { if (ltSheet) ltClose(); } catch (_) {}
      try { if (panelMode !== 'closed') setMode('closed'); } catch (_) {}
      const back = new URL(location.href);
      back.searchParams.delete('spsync');
      back.searchParams.set('spsync', token);
      back.hash = '';
      const q = new URLSearchParams({ t: token, s: location.origin, r: back.href });
      console.log('[ShowPilot] handing off to the ShowPilot app to measure');
      location.href = SP_SYNC_HOST + '/sync?' + q.toString();
    }

    // Banner for the result (and for the tab left behind). Not inside the
    // player: the player may be closed, and iOS needs a tap to start sound.
    function ltAppBanner(html, opts) {
      let el = document.getElementById('sp-sync-banner');
      if (!el) {
        el = document.createElement('div');
        el.id = 'sp-sync-banner';
        el.setAttribute('role', 'status');
        // Top of the screen, so it never covers the Listen button or the player.
        el.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(12px + env(safe-area-inset-top));z-index:2147483646;' +
          'max-width:520px;margin:0 auto;padding:14px 44px 14px 16px;border-radius:14px;background:#141a26;color:#f4ecdb;' +
          'border:1px solid rgba(244,236,219,.18);box-shadow:0 10px 30px rgba(0,0,0,.45);font:15px/1.45 system-ui,-apple-system,sans-serif';
        document.body.appendChild(el);
      }
      el.innerHTML = html + '<button type="button" aria-label="Close" style="position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:#b6b09c;font-size:20px;line-height:1">×</button>';
      el.querySelector('button[aria-label="Close"]').addEventListener('click', () => el.remove());
      if (opts && opts.autoHideMs) setTimeout(() => { if (el.isConnected) el.remove(); }, opts.autoHideMs);
      return el;
    }

    // Coming back from the app with ?spsync=<token>.
    async function ltAppReturn() {
      let token = null;
      try { token = new URL(location.href).searchParams.get('spsync'); } catch (_) {}
      if (!token) return;
      // Take the token out of the address bar either way.
      try {
        const u = new URL(location.href);
        u.searchParams.delete('spsync');
        history.replaceState(history.state, '', u.pathname + (u.search ? u.search : '') + u.hash);
      } catch (_) {}
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return;
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(LT_HANDOFF_KEY) || 'null'); } catch (_) {}
      // Only a measurement this phone asked for (a forwarded link does nothing).
      if (!saved || saved.token !== token || saved.show !== location.origin || Date.now() - saved.at > LT_HANDOFF_MAX_AGE_MS) {
        console.log('[ShowPilot] sync link ignored: not started on this phone (or too old)');
        return;
      }
      ltAppBanner('Getting your measurement from the ShowPilot app…');
      let result = null;
      for (let i = 0; i < 10 && !result; i++) {
        try {
          const r = await fetch(SP_SYNC_HOST + '/api/sync/' + encodeURIComponent(token) + '?s=' + encodeURIComponent(location.origin), { cache: 'no-store' });
          if (r.ok) result = await r.json();
        } catch (_) {}
        if (!result) await new Promise(res => setTimeout(res, 2000));
      }
      try { localStorage.removeItem(LT_HANDOFF_KEY); } catch (_) {}
      const extra = result && Number(result.extraMs);
      if (!result || result.show !== location.origin || !isFinite(extra) || extra < -1000 || extra > 3000) {
        ltAppBanner('The ShowPilot app didn’t send a measurement. Try again from Audio timing, or set it by ear with Earlier / Later.');
        console.log('[ShowPilot] app sync: no usable result', result);
        return;
      }
      // Tell the tab this listener came from to stand down (it was closed
      // already; this covers a player someone reopened there).
      try { localStorage.setItem(LT_HANDOFF_DONE, JSON.stringify({ token, at: Date.now() })); } catch (_) {}
      // Safari on iPhone/iPad plays Bluetooth about 50 ms later than the
      // delay it reports (measured twice with the App Clip on an iPad + JBL:
      // the page lined up at extra + 50). The app's measurement goes through
      // the app's audio, not Safari's, so it can't see that part.
      const IOS_SAFARI_BT_EXTRA_MS = 50;
      const safariExtra = IS_IOS && result.platform === 'ios' && result.routeType === 'bluetooth' ? IOS_SAFARI_BT_EXTRA_MS : 0;
      setListenerOffsetMs(extra + safariExtra);
      const ms = Math.round(listenerOffsetSec * 1000);
      // Save it under the speaker's name. The phone's own reported delay for
      // it isn't known until audio plays, so it's a tap-to-use speaker.
      const name = String(result.routeName || (result.routeType === 'bluetooth' ? 'Bluetooth speaker' : 'My car')).slice(0, 40);
      try {
        const list = ltSpkList();
        let e = list.find(x => x.name.toLowerCase() === name.toLowerCase());
        if (e) { e.ms = ms; e.rep = null; }
        else {
          if (list.length >= LT_SPK_MAX) list.shift();
          e = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, ms, rep: null };
          list.push(e);
        }
        ltSpkSave(list);
        ltSpkSetActive(e.id, false);
        ltSpkRender();
      } catch (_) {}
      // For the test report: what the app measured next to what this browser reports.
      const info = { build: 'beta-handoff-1', kind: 'app', ua: navigator.userAgent, app: result, appliedMs: ms, browser: ltDelaySnapshot() };
      ltChirpReport = JSON.stringify(info, null, 1);
      try { if (ltChirpTest) localStorage.setItem('sp_calibrate_last_report', ltChirpReport); } catch (_) {}
      console.log('[ShowPilot] app sync result:', JSON.stringify(info));
      const where = ltSpkEsc(name);
      const b = ltAppBanner('<b>' + where + '</b> plays <b>' + Math.abs(ms) + ' ms ' + (ms >= 0 ? 'late' : 'early') + '</b>. Your timing is set and saved under My speakers.' +
        (panelMode === 'closed' ? '<br><button type="button" class="sp-sync-listen" style="margin-top:10px;min-height:44px;padding:0 18px;border:0;border-radius:12px;background:#ffb155;color:#1a1206;font:inherit;font-weight:700">Start listening</button>' : ''));
      const go = b.querySelector('.sp-sync-listen');
      if (go) go.addEventListener('click', () => {
        b.remove();
        // The page's own Listen button: it starts audio inside this tap,
        // which iOS requires.
        try { const lb = document.getElementById('of-listen-btn'); if (lb) lb.click(); } catch (_) {}
      });
    }
    // The tab a listener left behind when the app reopened the show elsewhere.
    window.addEventListener('storage', (ev) => {
      if (ev.key !== LT_HANDOFF_DONE || !ev.newValue) return;
      try { if (panelMode !== 'closed') setMode('closed'); } catch (_) {}
      ltAppBanner('The show continues in the other tab with your new timing. You can close this one.');
    });
    if (listenerTimingEnabled) setTimeout(() => { ltAppReturn(); }, 0);

    function ltEnsureStyles() {
      if (document.getElementById('sp-lt-styles')) return;
      const st = document.createElement('style');
      st.id = 'sp-lt-styles';
      st.textContent =
        '#sp-lt-btn{position:relative;background:transparent;border:0;color:rgba(255,255,255,.75);cursor:pointer;flex-shrink:0;padding:8px;line-height:0;border-radius:6px;display:flex;align-items:center;justify-content:center;transition:background .15s,color .15s}' +
        '#sp-lt-btn:hover{background:rgba(255,255,255,.1);color:#fff}' +
        '#sp-lt-btn.sp-lt-active::after{content:"";position:absolute;top:5px;right:5px;width:8px;height:8px;border-radius:50%;background:var(--sp-lt-accent,#60a5fa);box-shadow:0 0 0 2px rgba(0,0,0,.6)}' +
        '#sp-lt-backdrop{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.55)}' +
        '#sp-lt-sheet{position:fixed;left:0;right:0;bottom:0;z-index:10001;box-sizing:border-box;max-width:560px;margin:0 auto;display:flex;flex-direction:column;gap:16px;' +
          'max-height:92vh;max-height:92dvh;overflow-y:auto;overscroll-behavior:contain;padding:10px 18px calc(22px + env(safe-area-inset-bottom,0px));border-radius:22px 22px 0 0;background:#161c2b;color:#f3f5fa;border-top:2px solid var(--sp-lt-accent,#60a5fa);' +
          'box-shadow:0 -10px 40px rgba(0,0,0,.5);font:15px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}' +
        '#sp-lt-sheet .sp-lt-grab{align-self:center;width:40px;height:5px;border-radius:999px;background:rgba(255,255,255,.25)}' +
        '#sp-lt-sheet .sp-lt-head{display:flex;align-items:center;gap:10px}' +
        '#sp-lt-sheet h2{margin:0;font-size:20px;font-weight:700;flex:1}' +
        '#sp-lt-sheet p{margin:0;color:#b6bdcc}' +
        '#sp-lt-sheet button{font:inherit;color:#fff;cursor:pointer}' +
        '#sp-lt-sheet .sp-lt-done{min-height:40px;padding:0 14px;border:0;border-radius:10px;background:rgba(255,255,255,.1);font-weight:700}' +
        '#sp-lt-sheet .sp-lt-nudges{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}' +
        '#sp-lt-sheet .sp-lt-nudge{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:76px;border:1px solid rgba(255,255,255,.14);border-radius:16px;background:rgba(255,255,255,.07)}' +
        '#sp-lt-sheet .sp-lt-nudge b{font-size:16px}#sp-lt-sheet .sp-lt-nudge span{color:#9aa3b5;font-size:13px}' +
        '#sp-lt-sheet .sp-lt-readout{display:flex;align-items:baseline;gap:8px}#sp-lt-sheet .sp-lt-status{font-weight:600;flex:1}' +
        '#sp-lt-sheet .sp-lt-ms{font-family:ui-monospace,"SF Mono",Menlo,monospace;color:#9aa3b5;font-variant-numeric:tabular-nums}' +
        '#sp-lt-sheet .sp-lt-range{width:100%;accent-color:var(--sp-lt-accent,#60a5fa);min-height:32px;margin:0}' +
        '#sp-lt-sheet .sp-lt-scale{display:flex;justify-content:space-between;color:#7d8699;font-size:12px}' +
        '#sp-lt-sheet .sp-lt-tip{padding:10px 12px;border-radius:12px;border:1px solid var(--sp-lt-accent,#60a5fa);background:rgba(255,255,255,.06);font-size:14px;line-height:1.45;color:#dfe3ec}' +
        '#sp-lt-sheet .sp-lt-tip b{color:var(--sp-lt-accent,#60a5fa)}' +
        '#sp-lt-sheet .sp-lt-presets-label{font-weight:700;font-size:13px;color:#9aa3b5;margin-bottom:-8px}' +
        '#sp-lt-sheet .sp-lt-presets{display:flex;flex-wrap:wrap;gap:8px}' +
        '#sp-lt-sheet [data-lt-preset]{min-height:40px;padding:0 14px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:transparent;font-weight:600}' +
        '#sp-lt-sheet [data-lt-preset][aria-pressed="true"]{border-color:var(--sp-lt-accent,#60a5fa);background:rgba(255,255,255,.18)}' +
        '#sp-lt-sheet .sp-lt-foot{display:flex;align-items:center;gap:10px}#sp-lt-sheet .sp-lt-foot span{flex:1;color:#7d8699;font-size:13px}' +
        '#sp-lt-sheet .sp-lt-reset{min-height:40px;padding:0 14px;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:transparent;font-weight:600}' +
        '#sp-lt-sheet .sp-lt-reset:disabled{color:#6b7385;cursor:default}' +
        '#sp-lt-sheet .sp-lt-auto{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12)}' +
        '#sp-lt-sheet .sp-lt-detect{min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--sp-lt-accent,#60a5fa);background:rgba(255,255,255,.08);font-weight:700}' +
        '#sp-lt-sheet .sp-lt-detect:disabled{opacity:.6;cursor:default}' +
        '#sp-lt-sheet .sp-lt-detect small{font-weight:600;color:#9aa3b5}' +
        '#sp-lt-sheet .sp-lt-auto-msg{font-size:14px;color:#dfe3ec}#sp-lt-sheet .sp-lt-auto-msg:empty{display:none}' +
        '#sp-lt-sheet .sp-lt-auto-msg b{color:#fff;font-weight:800}' +
        '#sp-lt-sheet .sp-lt-undo{margin-left:6px;padding:2px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:transparent;font-size:13px;font-weight:600}' +
        '#sp-lt-sheet .sp-lt-auto-detail{margin-top:4px;font-size:12px;color:#7d8699;overflow-wrap:anywhere}' +
        '#sp-lt-sheet .sp-lt-spk{display:flex;flex-direction:column;gap:10px}' +
        '#sp-lt-sheet .sp-lt-appgo{min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--sp-lt-accent,#60a5fa);background:rgba(255,255,255,.08);font-weight:700}' +
        '#sp-lt-sheet .sp-lt-appgo small{font-weight:600;color:#9aa3b5}' +
        '#sp-lt-sheet .sp-lt-spk-item{display:inline-flex;align-items:stretch}' +
        '#sp-lt-sheet [data-lt-spk]{min-height:40px;padding:0 12px;border-radius:999px 0 0 999px;border:1px solid rgba(255,255,255,.2);border-right:0;background:transparent;font-weight:600}' +
        '#sp-lt-sheet [data-lt-spk] small{color:#9aa3b5;font-weight:600}' +
        '#sp-lt-sheet [data-lt-spk][aria-pressed="true"]{border-color:var(--sp-lt-accent,#60a5fa);background:rgba(255,255,255,.18)}' +
        '#sp-lt-sheet .sp-lt-spk-del{min-width:36px;border-radius:0 999px 999px 0;border:1px solid rgba(255,255,255,.2);background:transparent;color:#9aa3b5;font-size:18px;line-height:1}' +
        '#sp-lt-sheet .sp-lt-spk-form{display:flex;gap:8px}' +
        '#sp-lt-sheet .sp-lt-spk-form input{flex:1;min-width:0;min-height:40px;padding:0 12px;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.06);color:#fff;font:inherit}' +
        '#sp-lt-sheet .sp-lt-spk-form button{min-height:40px;padding:0 14px;border-radius:10px;border:1px solid var(--sp-lt-accent,#60a5fa);background:rgba(255,255,255,.08);font-weight:700;white-space:nowrap}' +
        '#sp-lt-sheet :focus-visible,#sp-lt-btn:focus-visible{outline:2px solid var(--sp-lt-accent,#60a5fa);outline-offset:2px}';
      document.head.appendChild(st);
    }
    function ltClose() {
      if (!ltSheet) return;
      ltSheet.remove(); ltBackdrop.remove(); ltSheet = null; ltBackdrop = null;
      document.removeEventListener('keydown', ltOnKey);
      if (ltBtn) ltBtn.focus();
    }
    function ltOnKey(e) { if (e.key === 'Escape') ltClose(); }
    function ltOpen() {
      if (ltSheet) return;
      ltEnsureStyles();
      ltBackdrop = document.createElement('div');
      ltBackdrop.id = 'sp-lt-backdrop';
      ltBackdrop.addEventListener('click', ltClose);
      ltSheet = document.createElement('div');
      ltSheet.id = 'sp-lt-sheet';
      ltSheet.setAttribute('role', 'dialog');
      ltSheet.setAttribute('aria-modal', 'true');
      ltSheet.setAttribute('aria-labelledby', 'sp-lt-title');
      ltSheet.innerHTML =
        '<span class="sp-lt-grab" aria-hidden="true"></span>' +
        '<div class="sp-lt-head"><h2 id="sp-lt-title">Audio timing</h2><button type="button" class="sp-lt-done">Done</button></div>' +
        '<p>Watch the lights. Is the music behind them or ahead of them? Tap until they line up.</p>' +
        '<div class="sp-lt-nudges">' +
          '<button type="button" class="sp-lt-nudge" data-lt-nudge="-' + LT_STEP_MS + '"><b>Music is early</b><span>play it later</span></button>' +
          '<button type="button" class="sp-lt-nudge" data-lt-nudge="' + LT_STEP_MS + '"><b>Music is late</b><span>play it earlier</span></button>' +
        '</div>' +
        '<div><div class="sp-lt-readout"><span class="sp-lt-status" aria-live="polite"></span><span class="sp-lt-ms"></span></div>' +
          '<input class="sp-lt-range" type="range" min="' + LT_MIN_MS + '" max="' + LT_MAX_MS + '" step="10" aria-label="Fine adjust audio timing">' +
          '<div class="sp-lt-scale"><span>music early</span><span>in sync</span><span>music late</span></div></div>' +
        // Second-device tip (v0.33.221+, admin switch listener_timing_tip).
        (ltTipEnabled ? '<div class="sp-lt-tip"><b>Tip:</b> play the show on another phone\u2019s speaker nearby, then adjust until the two sound together with no echo.</div>' : '') +
        (ltDetectOk ? '<div class="sp-lt-auto">' +
          '<button type="button" class="sp-lt-detect">\ud83c\udfa4 Detect my delay <small>(beta)</small></button>' +
          '<p style="font-size:13px">Listens through the microphone for about ' + LT_DETECT_SECS + ' seconds to hear how late your Bluetooth, car or headphones play the music, then fixes it. Keep the volume up.</p>' +
          '<div class="sp-lt-auto-msg" aria-live="polite"></div></div>' : '') +
        (ltAppOk ? '<div class="sp-lt-auto sp-lt-app">' +
          '<button type="button" class="sp-lt-appgo">\ud83d\udcf1 Measure with the ShowPilot app <small>(beta)</small></button>' +
          '<p style="font-size:13px">The free ShowPilot app measures how late your car or speaker plays (about 10 seconds), then brings you back here with the timing set. The music stops while it measures.</p>' +
          '<div class="sp-lt-auto-msg sp-lt-app-msg" aria-live="polite"></div></div>' : '') +
        (ltChirpOk ? '<div class="sp-lt-auto">' +
          '<button type="button" class="sp-lt-detect sp-lt-chirp">\ud83d\udd0a Calibrate with beeps <small>(beta)</small></button>' +
          (IS_IOS ? '<p style="font-size:13px;color:#fbbf24">Test only on iPhone: iPhones switch to phone-call audio when the microphone is on, so in a car or on Bluetooth the result is usually wrong.</p>' : '') +
          '<p style="font-size:13px">Pauses the song, plays ' + LT_CHIRP_COUNT + ' short beeps and listens through the microphone to measure your Bluetooth, car or headphone delay. Keep the volume up.</p>' +
          '<div class="sp-lt-auto-msg sp-lt-chirp-msg" aria-live="polite"></div>' +
          (ltChirpTest ? '<div class="sp-lt-chirp-report" hidden><textarea readonly rows="5" style="width:100%;box-sizing:border-box;font:11px ui-monospace,monospace;background:#0e1320;color:#cfd5e2;border:1px solid rgba(255,255,255,.15);border-radius:8px"></textarea>' +
          '<button type="button" class="sp-lt-undo sp-lt-chirp-copy" style="margin:6px 0 0">Copy report</button></div>' : '') + '</div>' : '') +
        '<div class="sp-lt-presets-label">Presets</div>' +
        '<div class="sp-lt-presets">' + LT_PRESETS.filter(p => p[1] >= LT_MIN_MS && p[1] <= LT_MAX_MS).map(p => '<button type="button" data-lt-preset="' + p[1] + '">' + p[0] + '</button>').join('') + '</div>' +
        '<div class="sp-lt-spk"></div>' +
        '<div class="sp-lt-foot"><span>Saved on this phone only.</span><button type="button" class="sp-lt-reset">Reset</button></div>';
      ltSheet.querySelector('.sp-lt-done').addEventListener('click', ltClose);
      ltSheet.querySelectorAll('[data-lt-nudge]').forEach(b => b.addEventListener('click', () =>
        setListenerOffsetMs(Math.round(listenerOffsetSec * 1000) + Number(b.dataset.ltNudge))));
      ltSheet.querySelectorAll('[data-lt-preset]').forEach(b => b.addEventListener('click', () => setListenerOffsetMs(Number(b.dataset.ltPreset))));
      ltSheet.querySelector('.sp-lt-reset').addEventListener('click', () => setListenerOffsetMs(0));
      const det = ltSheet.querySelector('.sp-lt-detect:not(.sp-lt-chirp)');
      if (det) {
        det.addEventListener('click', () => ltDetect());
        if (ltDetectBusy) det.disabled = true;
        if (ltDetectLast) ltSheet.querySelector('.sp-lt-auto-msg').innerHTML = ltDetectLast;
        ltSheet.querySelector('.sp-lt-auto-msg').addEventListener('click', (e) => {
          const u = e.target.closest('.sp-lt-undo');
          if (!u) return;
          setListenerOffsetMs(Number(u.dataset.prev) || 0);
          ltDetectMsg('Undone — timing is back to ' + Math.round(listenerOffsetSec * 1000) + ' ms.');
        });
      }
      const chb = ltSheet.querySelector('.sp-lt-chirp');
      if (chb) {
        chb.addEventListener('click', () => ltChirp());
        if (ltDetectBusy) chb.disabled = true;
        const cm = ltSheet.querySelector('.sp-lt-chirp-msg');
        if (ltChirpLast) cm.innerHTML = ltChirpLast;
        cm.addEventListener('click', (e) => {
          const u = e.target.closest('.sp-lt-undo');
          if (!u) return;
          setListenerOffsetMs(Number(u.dataset.prev) || 0);
          ltChirpMsg('Undone — timing is back to ' + Math.round(listenerOffsetSec * 1000) + ' ms.');
        });
        const rep = ltSheet.querySelector('.sp-lt-chirp-report');
        if (rep && ltChirpReport) { rep.hidden = false; rep.querySelector('textarea').value = ltChirpReport; }
        const copyBtn = ltSheet.querySelector('.sp-lt-chirp-copy');
        if (copyBtn) copyBtn.addEventListener('click', (e) => {
          const ta = rep.querySelector('textarea');
          const done = () => { e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy report'; }, 1500); };
          try { navigator.clipboard.writeText(ta.value).then(done, () => { ta.select(); document.execCommand('copy'); done(); }); }
          catch (_) { ta.select(); try { document.execCommand('copy'); done(); } catch (__) {} }
        });
      }
      ltSpkBind();
      const appGo = ltSheet.querySelector('.sp-lt-appgo');
      if (appGo) {
        appGo.addEventListener('click', () => ltAppGo());
        if (ltAppLast) ltSheet.querySelector('.sp-lt-app-msg').innerHTML = ltAppLast;
      }
      ltSheet.querySelector('.sp-lt-range').addEventListener('input', (e) => setListenerOffsetMs(e.target.value));
      document.body.appendChild(ltBackdrop);
      document.body.appendChild(ltSheet);
      document.addEventListener('keydown', ltOnKey);
      ltUpdateUi();
      ltSheet.querySelector('.sp-lt-done').focus();
    }
    if (listenerTimingEnabled) {
      ltEnsureStyles();
      ltBtn = document.createElement('button');
      ltBtn.type = 'button';
      ltBtn.id = 'sp-lt-btn';
      ltBtn.title = 'Audio timing';
      ltBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
        '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>';
      ltBtn.addEventListener('click', ltOpen);
      const pp = panel.querySelector('#of-listen-playpause');
      if (pp && pp.parentNode) pp.parentNode.insertBefore(ltBtn, pp);
      ltUpdateUi();
      // "Audio Sync Help" blocks (v0.33.221+) render hidden; they only make
      // sense when this timing button exists, so reveal them here, and copy
      // the live Listen on Phone button's icon (emoji, preset or custom image,
      // ringed or not) into their [listen] icon. Re-copied when the player
      // theme changes and once after load, since the icon can be set late.
      const mirrorListenIcon = () => {
        const lb = document.getElementById('of-listen-btn');
        if (!lb) return;
        let cs = null; try { cs = getComputedStyle(lb); } catch (_) {}
        const ringed = cs ? parseFloat(cs.borderTopWidth) > 0 : true;
        document.querySelectorAll('[data-sp-listen-icon]').forEach(s => {
          s.innerHTML = '<span style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:.9em' +
            (ringed ? '' : ';transform:scale(1.45)') + '">' + lb.innerHTML + '</span>';
          if (cs) {
            s.style.background = cs.backgroundColor;
            s.style.color = cs.color;
            s.style.border = ringed ? '1px solid ' + cs.borderTopColor : '0';
            s.style.filter = cs.filter === 'none' ? '' : cs.filter;
          }
        });
      };
      // Admin can hide the panel (sync_help_enabled -> boot.syncHelpEnabled);
      // the timing button is unaffected.
      const syncHelpEnabled = !(window.__SHOWPILOT__ && window.__SHOWPILOT__.syncHelpEnabled === false);
      document.querySelectorAll('[data-showpilot-sync-help]').forEach(el => { el.hidden = !syncHelpEnabled; });
      mirrorListenIcon();
      setTimeout(mirrorListenIcon, 1500);
      window.addEventListener('showpilot:player-theme', mirrorListenIcon);
      window.addEventListener('showpilot:launcher-style', mirrorListenIcon);
      // The dot takes the player theme's accent; refresh it when the theme changes.
      window.addEventListener('showpilot:player-theme', () => ltUpdateUi());
    }
    const playBtn = panel.querySelector('#of-listen-playpause');
    const muteBtn = panel.querySelector('#of-listen-mute');
    const minBtn = panel.querySelector('#of-listen-min');
    minBtn.title = _pt('Hide (audio keeps playing)');
    const closeBtn = panel.querySelector('#of-listen-close');
    closeBtn.title = _pt('Stop & close');
    const pillText = minimizedPill.querySelector('#of-listen-pill-text');
    const langRow = panel.querySelector('#of-lang-row');
    const langBtns = panel.querySelector('#of-lang-btns');

    // ---- Language picker ----
    // Renders language toggle buttons when the current sequence has variants.
    // Hidden when only 'default' is available (single-language show).
    // Called after each now-playing-audio poll with the latest languages array.
    function updateLanguagePicker(languages) {
      availableLanguages = Array.isArray(languages) ? languages : [];
      // Guard: langRow/langBtns are only available after the panel is built
      if (!langRow || !langBtns) return;
      // Only show picker when there are at least 2 options (default + 1 variant)
      const hasVariants = availableLanguages.length >= 2;
      langRow.style.display = hasVariants ? 'flex' : 'none';
      if (!hasVariants) return;

      // Rebuild buttons only when the language list changed
      const rendered = langBtns.dataset.rendered || '';
      const key = availableLanguages.join(',');
      if (rendered === key) {
        // Just update active state
        langBtns.querySelectorAll('.of-lang-btn').forEach(b => {
          b.classList.toggle('of-lang-active', b.dataset.lang === selectedLang);
        });
        return;
      }
      langBtns.dataset.rendered = key;
      langBtns.innerHTML = '';

      // Label map for common codes — falls back to uppercase code
      const LABELS = {
        default: 'Default', en: 'EN', es: 'ES', fr: 'FR', de: 'DE',
        it: 'IT', pt: 'PT', zh: 'ZH', ja: 'JA', ko: 'KO',
        ru: 'RU', ar: 'AR', hi: 'HI', pl: 'PL', nl: 'NL',
      };

      availableLanguages.forEach(lang => {
        const btn = document.createElement('button');
        btn.className = 'of-lang-btn';
        btn.dataset.lang = lang;
        btn.textContent = LABELS[lang] || lang.toUpperCase();
        btn.title = lang === 'default' ? 'Default audio track' : lang.toUpperCase();
        if (lang === selectedLang) btn.classList.add('of-lang-active');
        btn.addEventListener('click', () => {
          if (lang === selectedLang) return;
          selectedLang = lang;
          try { localStorage.setItem('sp_audio_lang', lang); } catch(_) {}
          // Update active state immediately
          langBtns.querySelectorAll('.of-lang-btn').forEach(b => {
            b.classList.toggle('of-lang-active', b.dataset.lang === selectedLang);
          });
          // Force a track reload with the new language. The buffer cache is
          // keyed by stream URL, which includes ?lang=, so handleTrackChange
          // fetches the new language rather than replaying the cached one.
          currentSequence = null; // triggers handleTrackChange on next poll
        });
        langBtns.appendChild(btn);
      });
    }

    // ============================================================
    // SHOW-NOT-PLAYING STATE
    //
    // When the server reports that FPP isn't actively playing a sequence
    // (e.g. show is between songs, FPP stopped, plugin stale), we swap
    // the player into a stripped-down "Show isn't playing right now"
    // message instead of hiding the launcher. Per Will's spec: viewers
    // should NOT have to refresh to get the player back when the show
    // resumes — so the launcher stays available, and this state toggles
    // freely as FPP starts/stops.
    //
    // Stripped state hides: cover art, title/artist/status block, play,
    // mute, and minimize buttons. Shows: a centered message and the
    // close (×) button. Restoring un-hides everything.
    // ============================================================

    // Locate the inner column that holds title/artist/status — it's the
    // sibling of coverEl with no ID. Cache it so we don't re-query.
    const textCol = coverEl.nextElementSibling;

    // Inject the "not playing" message element. Hidden by default; lives
    // in the same flex row as the cover so it can take its place when
    // we hide the cover/text/buttons.
    const notPlayingMsg = document.createElement('div');
    notPlayingMsg.id = 'of-listen-not-playing';
    notPlayingMsg.style.cssText = `
      flex: 1; min-width: 0;
      text-align: center;
      font-size: 15px; font-weight: 500;
      color: rgba(255,255,255,0.92);
      padding: 4px 8px;
      display: none;
    `;
    notPlayingMsg.textContent = _pt("Show isn't playing right now");
    // Insert before the close button so the close stays at the right edge.
    closeBtn.parentElement.insertBefore(notPlayingMsg, closeBtn);

    // ---- Phone player parts and behaviour (beta.49, see isTallPlayer) ----
    const spAutoShrink = !(window.__SHOWPILOT__ && window.__SHOWPILOT__.playerAutoShrink === false);
    let spBig = true, spShrinkTimer = null, spTouchY = null, spScrollY = 0;
    panel.classList.add('sp-phone-player', 'sp-player-big');
    (function spPhoneParts() {
      if (!document.getElementById('sp-phone-player-styles')) {
        const st = document.createElement('style');
        st.id = 'sp-phone-player-styles';
        const P = '#of-listen-panel.sp-phone-player';
        st.textContent =
          '#sp-player-grab,#sp-player-extra,.sp-pl-kicker{display:none}' +
          '@media ' + TALL_QUERY + '{' +
            P + '{padding:4px 12px calc(10px + env(safe-area-inset-bottom,0px)) !important;border-radius:18px 18px 0 0;touch-action:none;overscroll-behavior:contain}' +
            P + ' #sp-player-grab{display:flex;align-items:center;justify-content:center;width:88px;height:22px;margin:0 auto 2px;padding:0;border:0;background:transparent;cursor:pointer}' +
            P + ' #sp-player-grab span{display:block;width:40px;height:5px;border-radius:3px;background:currentColor;opacity:.35}' +
            P + ' #of-listen-min,' + P + ' #sp-lt-btn{display:none !important}' +
            // Big
            P + '.sp-player-big .of-listen-row{display:grid !important;grid-template-columns:64px minmax(0,1fr) 44px;column-gap:14px;row-gap:14px;align-items:center}' +
            P + '.sp-player-big #of-listen-cover{grid-column:1;grid-row:1;width:64px !important;height:64px !important;border-radius:10px !important}' +
            P + '.sp-player-big .of-listen-text{grid-column:2;grid-row:1}' +
            P + '.sp-player-big .sp-pl-kicker{display:block;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.75}' +
            P + '.sp-player-big #of-listen-title-wrap,' + P + '.sp-player-big #of-listen-artist-wrap{white-space:normal !important}' +
            P + '.sp-player-big #of-listen-title{font-size:20px;line-height:1.2;white-space:normal !important;animation:none !important}' +
            P + '.sp-player-big #of-listen-artist{font-size:15px !important;white-space:normal !important;animation:none !important}' +
            P + '.sp-player-big .of-listen-controls{display:flex !important;grid-column:1 / -1;grid-row:2;align-items:center;justify-content:center;gap:26px}' +
            P + '.sp-player-big #of-listen-close{grid-column:3;grid-row:1;align-self:start;order:9}' +
            P + '.sp-player-big .of-listen-controls > #of-listen-close{position:absolute;top:2px;right:0}' +
            P + '.sp-player-big #sp-lyrics-player-btn{order:1;width:56px;height:56px;border-radius:28px !important;border:1px solid rgba(255,255,255,.16) !important;background:rgba(255,255,255,.07) !important}' +
            P + '.sp-player-big #of-listen-playpause{order:2;width:72px !important;height:72px !important}' +
            P + '.sp-player-big #of-listen-playpause svg{width:28px;height:28px}' +
            P + '.sp-player-big #of-listen-mute{order:3;width:56px;height:56px;border-radius:28px !important;border:1px solid rgba(255,255,255,.16) !important;background:rgba(255,255,255,.07) !important}' +
            P + '.sp-player-big #sp-player-extra{display:flex;flex-direction:column;gap:12px;margin-top:12px}' +
            P + '.sp-player-big.sp-not-playing #sp-player-extra,' + P + '.sp-not-playing .sp-pl-kicker{display:none !important}' +
            P + ' .sp-pl-progress{display:flex;flex-direction:column;gap:4px}' +
            P + ' .sp-pl-progress .sp-progress-track{height:4px;border-radius:2px;background:rgba(255,255,255,.15);overflow:hidden}' +
            P + ' .sp-pl-progress .sp-progress-fill{height:100%;width:0;background:var(--sp-progress-color,currentColor);opacity:.9}' +
            P + ' .sp-pl-progress.sp-progress--idle{display:none}' +
            P + ' .sp-pl-meta{display:flex;justify-content:space-between;font-size:12px;opacity:.75}' +
            P + ' #sp-player-next{font-size:14px;opacity:.8}' +
            P + ' #sp-player-next b{opacity:1}' +
            P + ' #sp-player-adjust{min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:transparent;color:inherit;font:600 15px system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer}' +
            // Small
            P + '.sp-player-small .of-listen-row{display:flex !important;gap:6px;align-items:center}' +
            P + '.sp-player-small #of-listen-cover{width:40px !important;height:40px !important;cursor:pointer}' +
            P + '.sp-player-small .of-listen-text{cursor:pointer}' +
            P + '.sp-player-small #of-listen-artist-wrap,' + P + '.sp-player-small #of-listen-mute{display:none !important}' +
            P + '.sp-player-small .of-listen-controls > button{min-width:44px;min-height:44px}' +
            P + '.sp-player-small #of-listen-playpause{order:1}' +
            P + '.sp-player-small #sp-lyrics-player-btn{order:2}' +
            P + '.sp-player-small #of-listen-close{order:3}' +
          '}' +
          '@media (prefers-reduced-motion: reduce){#of-listen-panel{transition:none !important}}';
        document.head.appendChild(st);
      }
      const grab = document.createElement('button');
      grab.type = 'button'; grab.id = 'sp-player-grab';
      grab.setAttribute('aria-label', _pt('Make the player bigger or smaller'));
      grab.innerHTML = '<span aria-hidden="true"></span>';
      grab.addEventListener('click', () => spSetBig(!spBig, true));
      panel.insertBefore(grab, panel.firstChild);
      const kicker = document.createElement('div');
      kicker.className = 'sp-pl-kicker';
      kicker.textContent = _pt('Now playing');
      const tw = panel.querySelector('#of-listen-title-wrap');
      if (tw && tw.parentNode) tw.parentNode.insertBefore(kicker, tw);
      const extra = document.createElement('div');
      extra.id = 'sp-player-extra';
      extra.innerHTML =
        '<div class="sp-pl-progress" data-showpilot-progress><div class="sp-progress-track"><div class="sp-progress-fill"></div></div>' +
        '<div class="sp-pl-meta"><span class="sp-pl-status"></span><span><span data-showpilot-progress-time>--:--</span> ' + escapeHtml(_pt('left')) + '</span></div></div>' +
        '<div id="sp-player-next" style="display:none"></div>';
      if (listenerTimingEnabled) {
        const adj = document.createElement('button');
        adj.type = 'button'; adj.id = 'sp-player-adjust';
        adj.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg>';
        adj.appendChild(document.createTextNode(_pt('Sound out of time? Adjust')));
        adj.addEventListener('click', () => { spHoldBig(); ltOpen(); });
        extra.appendChild(adj);
      }
      const row = panel.querySelector('.of-listen-row');
      if (row && row.parentNode) row.parentNode.insertBefore(extra, row.nextSibling);
      // Small bar: the cover or the song opens it big.
      [coverEl, textCol].forEach(el => el && el.addEventListener('click', () => { if (!spBig && isTallPlayer()) spSetBig(true, true); }));
      // Swipe: down shrinks, up opens (beta.54: the player follows the finger,
      // and the swipe no longer scrolls or pull-to-refreshes the page).
      let spDrag = 0;
      panel.addEventListener('touchstart', (e) => { spTouchY = e.touches && e.touches[0] ? e.touches[0].clientY : null; spDrag = 0; }, { passive: true });
      panel.addEventListener('touchmove', (e) => {
        if (spTouchY == null || !isTallPlayer() || !e.touches || !e.touches[0]) return;
        const dy = e.touches[0].clientY - spTouchY;
        if (Math.abs(dy) > 6 && e.cancelable) e.preventDefault();
        spDrag = dy;
        // Follow the finger: down when big, a little up when small.
        const off = spBig ? Math.max(0, dy) : Math.max(-40, Math.min(0, dy)) / 2;
        panel.style.transition = 'none';
        panel.style.transform = 'translateY(' + off + 'px)';
      }, { passive: false });
      const spTouchEnd = () => {
        if (spTouchY == null) return;
        const dy = spDrag; spTouchY = null; spDrag = 0;
        panel.style.transition = '';
        panel.style.transform = 'translateY(0)';
        if (!isTallPlayer()) return;
        if (spBig && dy > 50) spSetBig(false, true);
        else if (!spBig && dy < -25) spSetBig(true, true);
      };
      panel.addEventListener('touchend', spTouchEnd, { passive: true });
      panel.addEventListener('touchcancel', spTouchEnd, { passive: true });
      // Scrolling the page shrinks it.
      spScrollY = window.scrollY || 0;
      window.addEventListener('scroll', () => {
        const y = window.scrollY || 0;
        if (spBig && spAutoShrink && isTallPlayer() && panel.style.display !== 'none' && Math.abs(y - spScrollY) > 40 && !(ltSheet && ltSheet.isConnected)) spSetBig(false, false);
        if (!spBig || Math.abs(y - spScrollY) > 40) spScrollY = y;
      }, { passive: true });
      // Opening the player opens it big.
      window.addEventListener('showpilot:player-mode', (e) => { if (e.detail && e.detail.mode === 'open') { spSetBig(true, false); } });
    })();
    function spArm() {
      clearTimeout(spShrinkTimer);
      if (!spAutoShrink || !spBig) return;
      spShrinkTimer = setTimeout(() => { if (ltSheet && ltSheet.isConnected) return spArm(); spSetBig(false, false); }, 8000);
    }
    // The visitor is using the big player: start the 8 s again.
    function spHoldBig() { if (spBig) spArm(); }
    function spSetBig(big, byHand) {
      spBig = !!big;
      panel.classList.toggle('sp-player-big', spBig);
      panel.classList.toggle('sp-player-small', !spBig);
      const g = document.getElementById('sp-player-grab');
      if (g) g.setAttribute('aria-expanded', spBig ? 'true' : 'false');
      if (spBig) { spScrollY = window.scrollY || 0; spArm(); } else clearTimeout(spShrinkTimer);
      try { window.dispatchEvent(new CustomEvent('showpilot:player-size', { detail: { big: spBig, byHand: !!byHand } })); } catch (_) {}
    }
    ['#of-listen-playpause', '#of-listen-mute'].forEach(sel => { const b = panel.querySelector(sel); if (b) b.addEventListener('click', () => spHoldBig()); });
    // The lyrics need the room (beta.54): Aa on a phone shrinks the player
    // first (this runs before the lyrics open, so they sit above the small bar).
    { const ab = panel.querySelector('#sp-lyrics-player-btn'); if (ab) ab.addEventListener('click', () => { if (spBig && isTallPlayer()) spSetBig(false, true); }); }
    // What's up next (from the state poll) and the status line.
    window.addEventListener('showpilot:next-up', (e) => {
      const el = document.getElementById('sp-player-next');
      if (!el) return;
      const t = e.detail && e.detail.title;
      el.style.display = t ? '' : 'none';
      el.textContent = '';
      if (t) { el.appendChild(document.createTextNode(_pt('Up next') + ': ')); const b = document.createElement('b'); b.textContent = t; el.appendChild(b); }
    });
    if (window.__spNextUp) { try { window.dispatchEvent(new CustomEvent('showpilot:next-up', { detail: { title: window.__spNextUp } })); } catch (_) {} }
    setInterval(() => {
      const st = panel.querySelector('.sp-pl-status');
      const src = statusEl && statusEl.textContent;
      if (st && st.textContent !== (src || '')) st.textContent = src || '';
    }, 1000);

    let _showNotPlaying = false;

    function applyShowNotPlaying(notPlaying) {
      // No-op if state hasn't changed — avoids redundant DOM thrash on
      // every 5s poll.
      if (notPlaying === _showNotPlaying) return;
      _showNotPlaying = notPlaying;

      if (notPlaying) {
        // Hide the hidden minimized pill if it was visible — a "Playing"
        // indicator while nothing is playing would be confusing.
        minimizedPill.style.display = 'none';

        // Stop any in-flight audio so we're not pumping silence (or worse,
        // stale buffer tails) through the speakers while showing "not
        // playing." Don't tear down audioCtx — recreating it later requires
        // a user gesture on iOS, which would break the resume-on-restart
        // flow.
        try { stopAudio(); } catch {}
        // Stay awake for a while (a short stop between shows), then let
        // the phone sleep.
        try { scheduleKeepAwakeStop(); } catch {}

        // Hide the player content. notPlayingMsg has flex:1 so it takes
        // the textCol's place. Close (×) stays visible.
        coverEl.style.display = 'none';
        if (textCol) textCol.style.display = 'none';
        playBtn.style.display = 'none';
        muteBtn.style.display = 'none';
        minBtn.style.display = 'none';
        // v0.33.215: the timing button (v0.33.213) hides with the others, and
        // the two-row layout drops its empty first row.
        if (ltBtn) ltBtn.style.display = 'none';
        panel.classList.add('sp-not-playing');
        notPlayingMsg.style.display = 'block';
      } else {
        notPlayingMsg.style.display = 'none';
        coverEl.style.display = '';
        if (textCol) textCol.style.display = '';
        playBtn.style.display = '';
        muteBtn.style.display = '';
        minBtn.style.display = '';
        if (ltBtn) ltBtn.style.display = '';
        panel.classList.remove('sp-not-playing');
        try { setKeepAwake(!userPaused); } catch {}
        // If the user has the panel open when the show resumes, get audio
        // going. If audioCtx already exists (panel was opened during a
        // prior playing window), a syncOnce() picks up the new track.
        // If not (panel was opened in the not-playing state), we need a
        // full startup() — but Web Audio init requires a user gesture on
        // iOS, so this will only succeed if the user interacted recently.
        // Acceptable: if startup fails silently, the panel still shows the
        // (now-empty) controls and they can tap play to retry.
        if (panelMode === 'open') {
          if (audioCtx) {
            try { syncOnce(); } catch {}
          } else {
            try { startup(); } catch {}
          }
        }
      }
    }
    window._ofApplyShowNotPlaying = applyShowNotPlaying;

    // Apply marquee scroll if text overflows the wrapper. Called after any
    // title/artist text update. Adds 24px padding on the "scrolled-to" position
    // so the user can see the full text comfortably. Speed scales with overflow:
    // ~30 pixels per second feels readable.
    function setupMarquee(textEl, wrapEl) {
      // Clear existing animation first
      textEl.classList.remove('of-marquee-on');
      textEl.style.removeProperty('--of-marquee-offset');
      textEl.style.removeProperty('--of-marquee-duration');
      // Defer measurement so layout has a chance to settle
      requestAnimationFrame(() => {
        const overflow = textEl.scrollWidth - wrapEl.clientWidth;
        if (overflow > 4) {
          // Overflow is the distance we need to scroll. Negative because we're
          // scrolling LEFT to reveal text on the right.
          const offset = -(overflow + 12); // +12px so end of text is fully visible
          const speed = 30; // px per second
          // Total animation time: scroll out (50%) + scroll back (50%)
          const duration = Math.max(6, (Math.abs(offset) * 2) / speed);
          textEl.style.setProperty('--of-marquee-offset', offset + 'px');
          textEl.style.setProperty('--of-marquee-duration', duration + 's');
          textEl.classList.add('of-marquee-on');
        }
      });
    }

    // Re-evaluate marquee on viewport resize (rotation, browser resize)
    let _marqueeResizeTimer = null;
    window.addEventListener('resize', () => {
      if (_marqueeResizeTimer) clearTimeout(_marqueeResizeTimer);
      _marqueeResizeTimer = setTimeout(() => {
        if (titleEl.textContent) setupMarquee(titleEl, titleWrap);
        if (artistEl.textContent) setupMarquee(artistEl, artistWrap);
      }, 250);
    });

    // ---- SVG icons (swapped by setPlayIcon, setMuteIcon) ----
    const SVG_PLAY  = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const SVG_PAUSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
    const SVG_VOLUME = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 10v4a1 1 0 0 0 1 1h3l4 4a1 1 0 0 0 1.7-.7V5.7A1 1 0 0 0 11 5L7 9H4a1 1 0 0 0-1 1zm13.5 2a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';
    const SVG_MUTED  = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 10v4a1 1 0 0 0 1 1h3l4 4a1 1 0 0 0 1.7-.7V5.7A1 1 0 0 0 11 5L7 9H4a1 1 0 0 0-1 1zm17.7 5.3l-1.4-1.4L21 12.2l-1.7-1.7 1.4-1.4 1.7 1.7 1.7-1.7 1.4 1.4-1.7 1.7 1.7 1.7-1.4 1.4-1.7-1.7-1.7 1.7z" transform="translate(-3.5 0)"/></svg>';
    const SVG_LOADING = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.9s" repeatCount="indefinite"/></path></svg>';
    // A song is being loaded or lined up: the play button shows that, and a
    // tap doesn't start it all over (issue #163). Ends with sound, with
    // anything else the player has to say, or after LOADING_MAX_MS.
    const LOADING_MAX_MS = 20000;
    let loadingTimer = null, iconPlaying = false;
    function drawPlayBtn() {
      playBtn.innerHTML = loadingTimer ? SVG_LOADING : iconPlaying ? SVG_PAUSE : SVG_PLAY;
      playBtn.setAttribute('aria-label', loadingTimer ? _pt('Loading audio…') : 'Play/pause');
      playBtn.setAttribute('aria-busy', loadingTimer ? 'true' : 'false');
      playBtn.style.cursor = loadingTimer ? 'default' : 'pointer';
    }
    function setLoading(on) {
      clearTimeout(loadingTimer);
      loadingTimer = on ? setTimeout(() => setLoading(false), LOADING_MAX_MS) : null;
      drawPlayBtn();
    }
    function setPlayIcon(playing) {
      iconPlaying = !!playing;
      if (playing && loadingTimer) setLoading(false); else drawPlayBtn();
      if (playing) spSoundStarted();
    }
    // For the owner's Stats → Listeners (lib/listen-visits.js): the first
    // sound after the player opens, and how long it took. No wait is sent
    // when nothing was playing meanwhile (between songs, before the show).
    const spOpened = { at: null, told: true };
    function spListenEvent(body) {
      try {
        fetch('/api/listen-event', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
          keepalive: true, body: JSON.stringify(body),
        }).catch(() => {});
      } catch (_) { /* never in the way */ }
    }
    // Make and model, for the same page. Android browsers hide it unless asked
    // (https only); an iPad says it's a Mac, but has a touch screen.
    let spPhoneTold = false;
    function spTellPhone() {
      if (spPhoneTold) return;
      spPhoneTold = true;
      try {
        const u = navigator.userAgentData;
        if (u && u.getHighEntropyValues && u.platform === 'Android') {
          u.getHighEntropyValues(['model', 'platformVersion'])
            .then((v) => spListenEvent({ event: 'phone', phone: { model: v.model, version: v.platformVersion } })).catch(() => {});
        } else if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) {
          spListenEvent({ event: 'phone', phone: { ipad: true } });
        }
      } catch (_) { /* the user agent will do */ }
    }
    function spSoundStarted() {
      if (spOpened.told || !audioCtx || audioCtx.state !== 'running') return;
      spOpened.told = true;
      spListenEvent({ event: 'sound', waitMs: spOpened.at === null ? null : Math.round(performance.now() - spOpened.at) });
    }
    function setMuteIcon(muted)   { muteBtn.innerHTML = muted ? SVG_MUTED : SVG_VOLUME; }

    // ---- State ----
    let panelMode = 'closed';     // 'closed' | 'open' | 'minimized'
    // Lets the rest of the page ask whether someone is listening (v0.33.231+),
    // so a live template switch can wait instead of cutting off their audio.
    window.__spListening = () => panelMode !== 'closed';
    let audioCtx = null;
    // iOS Safari's Web Audio API defaults to the "ambient" audio session
    // category, which respects the hardware mute switch — silencing our
    // audio even when the show is playing and the AudioContext itself is
    // "running". HTML <audio>/<video> elements default to a category that
    // ignores the switch, which is why old silent-mp3 "kick" hacks (see
    // PR #17) worked at all — they weren't fixing gesture timing, they
    // were nudging Safari into a different session category. The real,
    // standards-based fix is the AudioSession API (Safari-shipped,
    // WebKit-authored): telling it this page's audio is genuine media
    // playback makes it ignore the mute switch, no silent asset needed.
    // Feature-detected since only Safari has it; harmless no-op elsewhere.
    if ('audioSession' in navigator) {
      try { navigator.audioSession.type = 'playback'; } catch {}
    }
    // Holds an AudioContext created synchronously inside a user-gesture
    // handler (btn.onclick), before startup() actually runs. iOS Safari
    // only leaves an AudioContext unsuspended if it's constructed within
    // the gesture's call stack — the moment of construction is what
    // matters, not when we hand it to startup(). Kept separate from
    // `audioCtx` itself so the `!audioCtx` check in setMode()/
    // applyShowNotPlaying (which means "has startup() run yet") still
    // works — assigning straight to `audioCtx` here made those checks
    // think startup already happened and skip it, breaking first-open
    // audio entirely. Consumed and cleared by startup().
    let _pendingGestureAudioCtx = null;
    let gainNode = null;
    // Live announcements: the song dips here while the voice talks. After
    // gainNode (mute), so the dip never fights the mute switch.
    let spDuck = null;
    let isMuted = false;

    // ---- Keep the page awake with the screen off (Android) ----
    // Chrome slows or pauses the code of a page you can't see once the tab
    // stops playing sound, and the silent gap between songs counts as not
    // playing. The code that starts the next song then doesn't run until
    // the screen is turned back on. The -80 dBFS keep-alive level below
    // (which keeps the speaker stream open) is under the level Chrome counts
    // as sound (about -72 dBFS), so while the player is open and not paused
    // the same constant level is raised to -60 dBFS: still a steady DC level
    // no speaker can reproduce, but enough for Chrome to keep the tab
    // running. It drops back to -80 dBFS on Pause, and 10 minutes after the
    // show stops, so a phone left on the page can sleep.
    // ?keepawake=0 turns this off; ?keepawake=1 turns it on off Android.
    const SP_KEEPALIVE_QUIET = 0.0001;  // -80 dBFS
    const SP_KEEPALIVE_AWAKE = 0.001;   // -60 dBFS
    const SP_KEEPAWAKE_AFTER_STOP_MS = 10 * 60 * 1000;
    let keepAliveSrc = null;
    let keepAwakeStopTimer = null;
    function spKeepAwakeOn() {
      let q = null;
      try { q = new URLSearchParams(window.location.search).get('keepawake'); } catch (_) {}
      if (q === '0') return false;
      if (q === '1') return true;
      return /Android/i.test(navigator.userAgent || '');
    }
    function setKeepAwake(on) {
      if (keepAwakeStopTimer) { clearTimeout(keepAwakeStopTimer); keepAwakeStopTimer = null; }
      try { if (on) spAnchorPlay(); else spAnchorPause(); } catch (_) {}
      if (!keepAliveSrc || !audioCtx) return;
      const level = (on && spKeepAwakeOn()) ? SP_KEEPALIVE_AWAKE : SP_KEEPALIVE_QUIET;
      // A short ramp, so the level change can't click on analog outputs.
      try { keepAliveSrc.offset.setTargetAtTime(level, audioCtx.currentTime, 0.05); }
      catch (_) { try { keepAliveSrc.offset.value = level; } catch (_) {} }
      try { if (spVerbose) console.log('[ShowPilot] keep awake:', level === SP_KEEPALIVE_AWAKE ? 'on (-60 dBFS)' : 'off (-80 dBFS)'); } catch (_) {}
    }
    // Let the phone sleep if the show stays stopped.
    function scheduleKeepAwakeStop() {
      if (keepAwakeStopTimer) clearTimeout(keepAwakeStopTimer);
      keepAwakeStopTimer = setTimeout(() => {
        keepAwakeStopTimer = null;
        setKeepAwake(false);
      }, SP_KEEPAWAKE_AFTER_STOP_MS);
    }

    // ---- Media Session: notification and lock-screen controls ----
    // Browsers only show the media notification and lock-screen controls
    // for a playing <audio>/<video> element. The player's sound comes from
    // Web Audio, which doesn't count, so while listening a looping <audio>
    // element of pure silence plays alongside it (the "anchor") and
    // navigator.mediaSession carries the song's title, artist and cover,
    // plus Play and Pause. The anchor carries no music, so sync is
    // unchanged. It follows the keep-awake state: playing while listening,
    // paused on Pause and 10 minutes after the show stops.
    // On by default where the browser has Media Session, except iPhone and
    // iPad for now (not tested there). ?mediasession=0 turns it off;
    // ?mediasession=1 turns it on anywhere.
    let spAnchor = null;
    let spAnchorUrl = null;
    let spMsReady = false;
    function spMediaSessionOn() {
      let q = null;
      try { q = new URLSearchParams(window.location.search).get('mediasession'); } catch (_) {}
      if (q === '0') return false;
      const has = ('mediaSession' in navigator) && typeof Audio !== 'undefined';
      if (q === '1') return has;
      const ua = navigator.userAgent || '';
      const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
      return has && !ios;
    }
    // Firefox on Android (v0.33.287-master.9, default since master.10): with the screen off
    // the sound stopped after about 2 minutes (seen on a Galaxy S24 Ultra).
    // Firefox only keeps a page alive in the background (media notification,
    // Android foreground service) while an <audio> element plays AUDIBLE
    // sound; the player's music comes from Web Audio, and the anchor below
    // is pure zeros, which Firefox treats as silent, so Android freezes the
    // browser soon after the screen goes off. On Firefox for Android only,
    // the anchor carries a constant -50 dBFS level instead of
    // zeros: a flat DC offset, no tone, nothing a speaker can play, but not
    // silence. On by default for Firefox on Android since master.10, after
    // testing showed the sound kept going with the screen off (without it,
    // Firefox stopped it within seconds). ?ffkeep=0 turns it off.
    function spFirefoxKeepOn() {
      let q = null;
      try { q = new URLSearchParams(window.location.search).get('ffkeep'); } catch (_) {}
      if (q === '0') return false;
      const ua = navigator.userAgent || '';
      return /Android/i.test(ua) && /Firefox\//.test(ua);
    }
    const SP_FFKEEP_LEVEL = 100;   // of 32767: about -50 dBFS
    // 10 s of 16-bit mono WAV, made once: silence, or the constant level
    // above when the Firefox keep-playing test is on.
    function spSilentWavUrl() {
      if (spAnchorUrl) return spAnchorUrl;
      const sr = 8000, n = sr * 10;
      const buf = new ArrayBuffer(44 + n * 2);
      const v = new DataView(buf);
      const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
      str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      str(36, 'data'); v.setUint32(40, n * 2, true);
      if (spFirefoxKeepOn()) {
        for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, SP_FFKEEP_LEVEL, true);
        try { if (spVerbose) console.log('[ShowPilot] Firefox keep-playing test: on (anchor at -50 dBFS)'); } catch (_) {}
      }
      spAnchorUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
      return spAnchorUrl;
    }
    // Pause from the notification / lock screen. Between songs nothing is
    // playing, so the Pause button's own test would read it as Play; set
    // the paused state directly instead.
    function spPauseFromMediaSession() {
      if (userPaused) { spAnchorPause(); return; }
      if (currentSource || changingSong() || (htmlAudio && !htmlAudio.paused)) { playBtn.onclick(); return; }
      userPaused = true;
      trackChangeAt = 0;
      setLoading(false);
      setPlayIcon(false);
      statusEl.textContent = _pt('Paused');
      setKeepAwake(false);
    }
    function spSetupMediaSession() {
      if (spMsReady) return;
      spMsReady = true;
      const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (_) {} };
      set('play', () => { if (userPaused) playBtn.onclick(); else spAnchorPlay(); });
      set('pause', () => spPauseFromMediaSession());
      // A live show: no seeking or skipping from the phone.
      ['seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack'].forEach((a) => set(a, null));
    }
    // Start (or keep) the anchor playing. The first start has to be inside a
    // tap (the Listen button or Play); later starts are allowed because the
    // page has been tapped.
    function spAnchorPlay() {
      if (!spMediaSessionOn() || isAppMode()) return;
      try {
        if (!spAnchor) {
          spAnchor = new Audio();
          spAnchor.loop = true;
          spAnchor.preload = 'auto';
          spAnchor.setAttribute('playsinline', '');
          spAnchor.src = spSilentWavUrl();
        }
        if (spAnchor.paused) {
          const p = spAnchor.play();
          if (p && p.catch) p.catch((e) => { try { if (spVerbose) console.log('[ShowPilot] media session anchor:', e && e.name); } catch (_) {} });
        }
      } catch (_) {}
      spSetupMediaSession();
      try { navigator.mediaSession.playbackState = 'playing'; } catch (_) {}
    }
    function spAnchorPause() {
      try { if (spAnchor && !spAnchor.paused) spAnchor.pause(); } catch (_) {}
      if (spMsReady) { try { navigator.mediaSession.playbackState = 'paused'; } catch (_) {} }
    }
    // Player closed: stop and clear the notification.
    function spAnchorStop() {
      spAnchorPause();
      if (spMsReady) {
        try { navigator.mediaSession.metadata = null; } catch (_) {}
        try { navigator.mediaSession.playbackState = 'none'; } catch (_) {}
        try { if (navigator.mediaSession.setPositionState) navigator.mediaSession.setPositionState(); } catch (_) {}
      }
    }
    // Song details for the notification. With a length, the notification's
    // progress bar follows the song instead of the 10 s anchor.
    function spUpdateMediaMetadata(title, artist, imageUrl, durationSec, positionSec) {
      if (!spMsReady || typeof MediaMetadata === 'undefined') return;
      try {
        const artwork = imageUrl ? [{ src: new URL(imageUrl, window.location.href).href }] : [];
        navigator.mediaSession.metadata = new MediaMetadata({ title: title || '', artist: artist || '', album: document.title || '', artwork });
      } catch (_) {}
      try {
        if (!navigator.mediaSession.setPositionState) return;
        if (durationSec > 0) {
          const pos = Math.min(durationSec, Math.max(0, positionSec || 0));
          navigator.mediaSession.setPositionState({ duration: durationSec, playbackRate: 1, position: pos });
        } else {
          navigator.mediaSession.setPositionState();
        }
      } catch (_) {}
    }
    let currentBuffer = null;     // AudioBuffer of currently-playing track
    let currentSource = null;     // AudioBufferSourceNode of currently playing
    let currentSequence = null;
    let currentMediaName = null;
    // v0.33.226: decoded audio, keyed by stream URL (path + ?v= + ?lang=) so
    // a new file version or a different language is never mistaken for the
    // cached one. Holds only the current and next songs: a decoded song is
    // ~75 MB, and more than two got phones' tabs killed.
    const decodedBufferCache = new Map(); // stream URL → AudioBuffer
    // Joined mid-song, a phone only loads the song from there on: what's
    // before that is silence in its copy. Where the music begins in such a
    // copy (none: it's all there). Played again from the top, it used to run
    // along without a sound up to that point.
    const musicFrom = new WeakMap(); // AudioBuffer → seconds
    const wholeSong = (key) => { const b = decodedBufferCache.get(key); return b && !(musicFrom.get(b) > 0) ? b : null; };
    const prefetchInFlight = new Map();   // stream URL → Promise<AudioBuffer|null>
    const prefetchRetryAt = new Map();    // stream URL → ms timestamp; backoff after a failed prefetch
    let currentStreamKey = null;  // stream URL of the song playing now
    let nextStreamKey = null;     // stream URL of the song the server says is next
    let clockOffset = 0;          // serverNow - spNow() (see clock lock below)
    // Clock used for everything timed against the show (cloud-link): the
    // page's monotonic clock, not Date.now(). Date.now() follows the phone's
    // wall clock, which the OS can step or slew at any moment (network time
    // updates), and that moved every phone's idea of the show position by the
    // same amount. Sub-millisecond and never jumps. The offset to the server
    // is re-measured every second, so a monotonic clock that pauses during
    // sleep is re-learned on wake (we re-lock on visibilitychange too).
    const spNow = (typeof performance !== 'undefined' && performance.timeOrigin > 0 && typeof performance.now === 'function')
      ? () => performance.timeOrigin + performance.now()
      : () => Date.now();
    let trackStartedAtMs = 0;     // when this track started on server (server epoch)
    let trackDuration = 0;        // total length in seconds
    let audioSyncOffsetMs = 0;    // per-show offset to compensate for FPP audio output latency vs cache delivery speed. Server sends this; positive = audio plays LATER (compensates for too-early arrival)
    // Incremented on every stopAudio/teardown/track-change so in-flight async
    // operations (scheduled play, clock fetch) can detect they're stale and bail.
    let playGeneration = 0;
    // v0.33.203: track-change recovery. Each handleTrackChange() call gets a
    // token so a stalled load that finishes late can't start playing over a
    // newer one; failures and silent stalls are retried instead of leaving
    // the track marked "current" with nothing playing until a page refresh.
    let trackChangeToken = 0;
    let trackChangeAt = 0;        // when the current track's load started (0 = none pending)
    let trackRetryNotBefore = 0;  // backoff after a failed load
    // v0.33.246: set when the listener presses Pause. While true, nothing
    // restarts audio on its own (song changes, the 15s watchdog, the show
    // stopping and starting) — only pressing Play again, or closing and
    // reopening the player, clears it.
    let userPaused = false;
    let resumeOnTapArmed = false;

    // Some devices (Android audio-route/focus changes, e.g. Bluetooth car
    // audio) pause the AudioContext on their own. Resuming may need a user
    // gesture, so on failure the next tap anywhere on the page resumes it.
    function armResumeOnTap() {
      if (resumeOnTapArmed) return;
      resumeOnTapArmed = true;
      const onTap = () => {
        resumeOnTapArmed = false;
        document.removeEventListener('pointerdown', onTap, true);
        if (audioCtx && audioCtx.state !== 'running') {
          audioCtx.resume().then(() => {
            console.log('[ShowPilot] audio context resumed by tap');
            trackRetryNotBefore = 0;
          }).catch(() => {});
        }
      };
      document.addEventListener('pointerdown', onTap, true);
    }

    // What the phone got for each song, for the debug overlay (?debug=1).
    const songFiles = new Map();  // song address without from/for/fmt -> { type, bytes, parts, firstMs }
    const songFileKey = (url) => String(url).replace(window.location.origin, '').replace(/\.sp\.\w+(?=\?|$)/, '').replace(/([?&])(?:from|for|fix|again|fmt|made)=[^&]*/g, '$1').replace(/[?&]+$/, '').replace(/&{2,}/g, '&');
    function noteSongFile(url, resp, buf, t0) {
      try {
        buf.spSkip = parseFloat(resp.headers.get('X-Audio-Skip-Sec')) || 0;
        const k = songFileKey(url), type = (resp.headers.get('Content-Type') || '').toLowerCase(), from = /[?&]for=/.test(url);
        let f = songFiles.get(k);
        if (!f || !from || f.whole) { f = { type: '', bytes: 0, parts: 0, firstMs: Math.round(performance.now() - t0), whole: !from }; songFiles.set(k, f); if (songFiles.size > 6) songFiles.delete(songFiles.keys().next().value); }
        f.type = /opus|ogg/.test(type) ? (/webm/.test(type) ? 'Opus (smaller, WebM)' : 'Opus (smaller)') : /mpeg|mp3/.test(type) ? 'MP3' : type || 'unknown'; f.bytes += buf.byteLength; f.parts++;
      } catch (_) { /* only for show */ }
      return buf;
    }
    function songFileText() {
      const f = currentStreamKey && songFiles.get(songFileKey(currentStreamKey));
      if (!f) return 'none yet';
      return `${f.type}, ${(f.bytes / 1048576).toFixed(1)} MB` + (f.whole ? `, all at once in ${(f.firstMs / 1000).toFixed(1)}s` : `, quick start: first piece in ${(f.firstMs / 1000).toFixed(1)}s, ${f.parts} so far${fillingUp ? ', more coming' : ', complete'}`);
    }

    // fetch() + arrayBuffer() with a hard timeout, so a stalled request
    // fails (and gets retried) instead of hanging the track forever.
    async function fetchAudioWithTimeout(url, ms) {
      const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
      const t0 = performance.now();
      try {
        const resp = await fetch(url, ctl ? { signal: ctl.signal } : undefined);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return noteSongFile(url, resp, await resp.arrayBuffer(), t0);
      } catch (e) {
        if (e && e.name === 'AbortError') throw new Error('audio download timed out');
        throw e;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // v0.33.279: joining mid-song, fetch only the rest of the song: the
    // server cuts the MP3 on a frame boundary just before `fromSec` and says
    // exactly where the slice starts (X-Audio-Start-Sec; 0 = whole file, as
    // for other formats or older servers). Resolves to { buf, startSec }.
    async function fetchAudioTail(url, fromSec, ms) {
      const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
      const t0 = performance.now();
      try {
        const u = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'from=' + fromSec.toFixed(3);
        const resp = await fetch(u, ctl ? { signal: ctl.signal } : undefined);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const startSec = parseFloat(resp.headers.get('X-Audio-Start-Sec') || '0') || 0;
        return { buf: noteSongFile(u, resp, await resp.arrayBuffer(), t0), startSec: startSec > 0 ? startSec : 0 };
      } catch (e) {
        if (e && e.name === 'AbortError') throw new Error('audio download timed out');
        throw e;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // A decoded slice that starts at song time `startSec`, placed in a
    // buffer of the whole song's length (silence before it), so everything
    // else keeps using song time as the buffer position.
    function placeAtSongTime(ctx, slice, startSec) {
      const off = Math.round(startSec * slice.sampleRate);
      const out = ctx.createBuffer(slice.numberOfChannels, off + slice.length, slice.sampleRate);
      for (let ch = 0; ch < slice.numberOfChannels; ch++) out.getChannelData(ch).set(slice.getChannelData(ch), off);
      return out;
    }

    // ---- Quicker and smaller music (test; both off unless the show turned them on) ----
    // smallAudio: ask for the smaller Opus copy (lib/small-audio.js). Only on
    // a phone that proves it plays one exactly in time: a tiny file with a
    // beep 0.1 s in, cut the way the server cuts songs. Ogg first, then WebM
    // (Safari before 18.4). A browser that plays the bit it should have
    // dropped at the beginning (OPUS_SKIP) is fine too: decodeSong drops it.
    // Anything else, or a song without a copy, gets the MP3.
    let quickStartOn = boot.audioQuickStart === true, smallAudioOn = false, opusWay = null, opusSaid = 'not tried';
    let fillingUp = false;        // the rest of the playing song is still coming in
    const OPUS_PROBES = [
      ['opus', 'T2dnUwACAAAAAAAAAABUTFBTAAAAAExLxngBE09wdXNIZWFkAQI4H4C7AAAAAABPZ2dTAAAAAAAAAAAAAFRMUFMBAAAAjhi+0AEZT3B1c1RhZ3MJAAAAU2hvd1BpbG90AAAAAE9nZ1MABABaAAAAAAAAVExQUwIAAADFW2d4GAMDAwMDAwMDAwMDAwNrRzIlJiMkJScpJfz//vz//vz//vz//vz//vz//vz//vz//vz//vz//vz//vz//vz//nyH/PGPhyqMRAnreOK6ldOdOxMCS8qebcl9+rkVvIkjNfanFxeQugqxhysZ5bmYyxPlvKyX980cOzm1UNXk0y9+YpfOdsP/fon+wB4bOrDP7ysdcZjwT/yFKAo2F+RoVKGkxhKl5Q6ZGg/zfIgAZUWh2xtghBAol8Dhf7GPfuthuH+Ohdo0/Dc95jVX8/eGy57Up+GsTEBCdJaEbl6+XSNWEtRsRdPGZSNyoycujzn8WAp8CAHiqCVSosZToh465i1J0ci4oAVHaoxDr85VINH599E0JSfoV9/FPM17nxeIX2DD/3wIA0sS+MH10YqJTYfSvHYnHwD77i3ZRvAs2bbcFEbDGsSsQAB8CAKVzYyVhWJJdYlIzLrCysYUu8eVRNQ+KFpfiluRhsMaxKxDr3wIAfFNkvBE6/y+ectyz4JXLGMhflPVsnad9X/ZhmrErEBffAgB7DxK7vCwix3FP2dRWxGeBYnbtxYuJ6Rats3RhmrErEP1fAgB7DxK7vCuXlbT/fPOqL7XC6lcgfsuLepsPRYBwYZqxKxMD3wIAew8Su7wsBM6CCGCctM/+Libuz6JYPW2muAlItBYGwxrErECQHwIAevVbCJZTU22gfb575NvBJbl3cTb5GRp/Zr61yOklZEGwxrErEP6fAgB7DxK8CXJFwjlXRCxDb1RQcAlkjcGrfV4kHLb8YZqxKxMUA==', 0.1665],
      ['webm', 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZxAAA1MVSalmqirXsYMPQkBEiYhAfgAAAAAAAE2AiVNob3dQaWxvdFdBiVNob3dQaWxvdBZUrmvKrsjXgQFzxYEBnIEAg4EChoZBX09QVVNjopNPcHVzSGVhZAECUB+AuwAAAAAAVqqECfQ3wFa7hATEtADhjbWIQOdwAAAAAACfgQIfQ7Z1EAACzeeEAAAAAKOHgQAAgPz//qOHgQAUgPz//qOHgQAogPz//qOHgQA8gPz//qOHgQBQgPz//qOHgQBkgPz//qOHgQB4gPz//qOHgQCMgPz//qOHgQCggPz//qOHgQC0gPz//qOHgQDIgPz//qOHgQDcgPz//qOHgQDwgPz//qPvgQEEgHyH/PGPhyqMRAnreOK6ldOdOxMCS8qebcl9+rkVvIkjNfanFxeQugqxhysZ5bmYyxPlvKyX980cOzm1UNXk0y9+YpfOdsP/fon+wB4bOrDP7ysdcZjwT/yFKAo2F+RoVKGkxhKl5Q6ZGg/zo8uBARiAfIgAZUWh2xtghBAol8Dhf7GPfuthuH+Ohdo0/Dc95jVX8/eGy57Up+GsTEBCdJaEbl6+XSNWEtRsRdPGZSNyoycujzn8WAqjtoEBLIB8CAHiqCVSosZToh465i1J0ci4oAVHaoxDr85VINH599E0JSfoV9/FPM17nxeIX2DD/6OpgQFAgHwIA0sS+MH10YqJTYfSvHYnHwD77i3ZRvAs2bbcFEbDGsSsQACjqoEBVIB8CAKVzYyVhWJJdYlIzLrCysYUu8eVRNQ+KFpfiluRhsMaxKxDr6OngQFogHwIAfFNkvBE6/y+ectyz4JXLGMhflPVsnad9X/ZhmrErEBfo6iBAXyAfAgB7DxK7vCwix3FP2dRWxGeBYnbtxYuJ6Rats3RhmrErEP1o6mBAZCAfAgB7DxK7vCuXlbT/fPOqL7XC6lcgfsuLepsPRYBwYZqxKxMD6OrgQGkgHwIAew8Su7wsBM6CCGCctM/+Libuz6JYPW2muAlItBYGwxrErECQKOtgQG4gHwIAevVbCJZTU22gfb575NvBJbl3cTb5GRp/Zr61yOklZEGwxrErEP6o6mBAcyAfAgB7DxK8CXJFwjlXRCxDb1RQcAlkjcGrfV4kHLb8YZqxKxMUA==', 0.167],
    ];
    const rawDecode = (ctx, buf) => new Promise((ok, no) => { const p = ctx.decodeAudioData(buf, ok, no); if (p && p.catch) p.catch(no); });
    // → { fmt, drop } or null
    function opusFormat() {
      if (!opusWay) opusWay = (async () => {
        // Before the tap there's no sound output yet; decoding works without.
        const ctx = audioCtx || new OfflineAudioContext(1, 1, 44100), said = [], tapped = !!audioCtx;
        for (const [fmt, b64, skip] of OPUS_PROBES) {
          let what;
          try {
            const raw = atob(b64), u = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i);
            const b = await Promise.race([rawDecode(ctx, u.buffer), new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 3000))]);
            const d = b.getChannelData(0); let from = -1, to = -1;
            for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.3) { if (from < 0) from = i; to = i; }
            const off = from / b.sampleRate - (fmt === 'webm' ? 0.0995 : 0.1), long = (to - from) / b.sampleRate;
            const fits = (by) => Math.abs(off - by) < 0.003 && Math.abs(long - 0.04) < 0.004;
            if (from >= 0 && (fits(0) || fits(skip))) { opusSaid = said.concat(fmt + ' yes' + (fits(0) ? '' : ' (start dropped here)')).join(', '); console.info('[ShowPilot] smaller songs: ' + opusSaid); return { fmt, drop: !fits(0) }; }
            what = from < 0 ? 'silent' : Math.round(off * 1000) + ' ms off, beep ' + Math.round(long * 1000) + ' ms';
          } catch (e) { what = /no answer/.test(e && e.message) ? 'no answer' : 'can\'t play it'; }
          said.push(fmt + ' ' + what);
        }
        opusSaid = said.join(', '); console.info('[ShowPilot] smaller songs: ' + opusSaid);
        if (!tapped) opusWay = null;   // ask again with the real output
        return null;
      })();
      return opusWay;
    }
    const OPUS_MADE = 'made=2';   // goes with VERSION in lib/small-audio.js
    const withParam = (url, p) => url + (url.indexOf('?') >= 0 ? '&' : '?') + p;
    async function songUrl(url) { const w = smallAudioOn ? await opusFormat().catch(() => { opusWay = null; return null; }) : null; return w ? withParam(url, 'fmt=' + w.fmt + '&' + OPUS_MADE) : url; }
    // Decodes a downloaded song or piece. spSkip (noteSongFile): what an Opus
    // file wants dropped from its beginning, for a browser that didn't.
    async function decodeSong(ctx, buf) {
      const skip = buf.spSkip || 0, b = await rawDecode(ctx, buf), w = skip ? await opusFormat() : null;
      if (!w || !w.drop) return b;
      const off = Math.round(skip * b.sampleRate), out = ctx.createBuffer(b.numberOfChannels, Math.max(1, b.length - off), b.sampleRate);
      for (let ch = 0; ch < b.numberOfChannels; ch++) out.getChannelData(ch).set(b.getChannelData(ch).subarray(off));
      return out;
    }

    // quickStart: play from the first piece of the song and get the rest
    // meanwhile. The buffer has the whole song's length from the start, so
    // everything else keeps working in song time. The server cuts pieces so
    // that they lie exactly on each other, sample for sample; they overlap
    // by a second or more and are joined inside that, where both are the same.
    // The first piece is small, so little stands between the tap and the first
    // sound on a cell connection; the next ones are as long as the connection
    // manages in good time. A browser that needs a crossfade to notice added
    // pieces starts with more, and so does the <audio> element (spElOut),
    // which changes over just once.
    //
    // Pieces are always cut at the same spots: a small one starts at an even
    // second, a big one at a multiple of BIG_SEC, and each reaches a little
    // into the next. So the same piece has the same address on every phone,
    // every time: a phone that hears the song again takes it from its own
    // storage, and a CDN (Cloudflare) can hand it out instead of the show's
    // internet connection.
    const FIRST_PIECE_SEC = 8, FIRST_PIECE_RENEW_SEC = 26, FIRST_PIECE_EL_SEC = 17, BIG_SEC = 20;
    const firstPieceSec = () => elActive() ? FIRST_PIECE_EL_SEC : bufferLiveSure ? FIRST_PIECE_SEC : FIRST_PIECE_RENEW_SEC;
    let pieceAhead = null;            // { url, from, at, p } asked for as the finger went down
    const pieceFrom = (joinAt) => Math.floor(Math.max(0, joinAt + 1) / 2) * 2;
    // The piece after what's there (have: where that ends): from the last even
    // second at least half a second before it, and to where the big ones begin
    // if that much arrives in time (inTime: seconds of music).
    function nextPiece(have, inTime) {
      const s = Math.floor((have - 0.5) / 2) * 2, big = Math.ceil((s + 4) / BIG_SEC) * BIG_SEC;
      const len = s % BIG_SEC === 0 ? BIG_SEC : big - s;
      return { from: s, len: len <= inTime ? len + 1 : FIRST_PIECE_SEC };
    }
    // ".../Song?v=..." → ".../Song.sp.mp3?v=...&from=40&for=21&fix=1"
    function pieceUrl(url, from, len) {
      const q = url.indexOf('?'), path = q < 0 ? url : url.slice(0, q), ext = /[?&]fmt=(opus|webm)/.exec(url);
      return withParam(path + '.sp.' + (ext ? (ext[1] === 'webm' ? 'webm' : 'ogg') : 'mp3') + (q < 0 ? '' : url.slice(q)), 'from=' + from + '&for=' + len + '&fix=1');
    }
    const askPiece = (url, joinAt) => { const from = pieceFrom(joinAt); return { url, from, at: performance.now(), p: fetchPiece(url, from, firstPieceSec(), 20000) }; };
    async function fetchPiece(url, fromSec, forSec, ms) {
      const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
      const t0 = performance.now();
      try {
        const resp = await fetch(pieceUrl(url, fromSec, forSec), ctl ? { signal: ctl.signal } : undefined);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const h = (n) => { const v = parseFloat(resp.headers.get(n)); return v >= 0 ? v : null; };
        return { buf: noteSongFile(resp.url || url, resp, await resp.arrayBuffer(), t0), start: h('X-Audio-Start-Sec') || 0, end: h('X-Audio-End-Sec'), total: h('X-Audio-Total-Sec') };
      } catch (e) {
        if (e && e.name === 'AbortError') throw new Error('audio download timed out');
        throw e;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    // Does a song that's already playing notice what's written into its buffer
    // further on? Then filling it in is all it takes, and nothing can be
    // heard. Tried once, silently: a source plays an empty buffer, and the
    // rest of that is filled halfway.
    let bufferLive = null, bufferLiveSure = false;
    function playsWhatIsAdded() {
      if (!bufferLive) bufferLive = (async () => {
        try {
          const c = new OfflineAudioContext(1, 4096, 44100), b = c.createBuffer(1, 4096, 44100), n = c.createBufferSource();
          n.buffer = b; n.connect(c.destination); n.start(0);
          const at = c.suspend(1024 / 44100).then(() => { b.getChannelData(0).fill(0.5, 2048); return c.resume(); });
          const out = await Promise.race([c.startRendering(), new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 3000))]);
          await at;
          return (bufferLiveSure = out.getChannelData(0)[3000] > 0.4);
        } catch (_) { return false; }
      })();
      return bufferLive;
    }
    // Puts a piece in its place. joinSec: from where on it's used (the song
    // before that is already there).
    function layPiece(song, piece, startSec, joinSec) {
      const rate = song.sampleRate, off = Math.round(startSec * rate), skip = Math.max(0, Math.round(joinSec * rate) - off);
      const n = Math.min(piece.length, song.length - off) - skip, blend = joinSec > startSec ? Math.min(256, n) : 0;
      if (n <= 0) return;
      for (let ch = 0; ch < song.numberOfChannels; ch++) {
        const to = song.getChannelData(ch), from = piece.getChannelData(Math.min(ch, piece.numberOfChannels - 1));
        const at = off + skip;
        for (let i = 0; i < blend; i++) to[at + i] += (from[skip + i] - to[at + i]) * (i / blend);
        to.set(from.subarray(skip + blend, skip + n), at + blend);
      }
    }
    // → { buffer, rest } (rest: call it to get the remaining pieces), or
    // { buffer } when the server sent the whole song.
    async function loadQuick(url, streamKey, joinAt, mine) {
      const ctx = audioCtx, el = elActive(), t0 = performance.now();
      const had = pieceAhead; pieceAhead = null;
      const mineAlready = had && had.url === url && performance.now() - had.at < 3000 && had.from <= joinAt + 1.5 && had.from > joinAt - 3;
      const asked = mineAlready ? had.p.catch(() => askPiece(url, joinAt).p) : askPiece(url, joinAt).p;
      // Nothing after 2.5 s: a request can get stuck. Ask once more under
      // another address, and take whichever comes first.
      const p = await new Promise((ok, no) => {
        let left = 1;
        const lost = (e) => { if (--left === 0) no(e); };
        const t = setTimeout(() => { left++; step('asked again'); askPiece(withParam(url, 'again=1'), joinAt).p.then(ok, lost); }, 2500);
        asked.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); lost(e); });
      });
      step(mineAlready ? 'piece (early)' : 'piece');
      const tookSec = Math.max(0.05, (performance.now() - (mineAlready ? had.at : t0)) / 1000);
      if (audioCtx !== ctx) return {};
      const first = applyStreamGain(await decodeSong(ctx, p.buf), streamKey);
      if (p.end === null || !p.total) { const b = p.start > 0 ? placeAtSongTime(ctx, first, p.start) : first; if (p.start > 0) musicFrom.set(b, p.start); return { buffer: b }; }
      const song = ctx.createBuffer(first.numberOfChannels, Math.max(1, Math.round(p.total * first.sampleRate)), first.sampleRate);
      layPiece(song, first, p.start, p.start);
      if (p.start > 0) musicFrom.set(song, p.start);
      if (el) elFromPiece(song, first, p.start);
      const rest = async () => {
        let have = p.end, wait = 1000, whole = true;
        let speed = (p.end - p.start) / tookSec;   // seconds of music per second
        const still = () => mine() && audioCtx === ctx;
        while (have !== null && still()) {
          try {
            // Fallen behind the music on a bad connection: go on from there.
            const pos = currentBuffer === song && currentSource ? renderedPosAt(ctx.currentTime) : 0;
            const behind = pos > have;
            if (behind) whole = false;
            // What should arrive in half of the time that's left to play.
            const ask = nextPiece(behind ? pos + 0.5 : have, speed * Math.max(1, have - pos) / 2);
            const askedAt = performance.now();
            const q = await fetchPiece(url, ask.from, el ? 3600 : ask.len, 60000);
            speed = ((q.end === null ? p.total : q.end) - q.start) / Math.max(0.05, (performance.now() - askedAt) / 1000);
            if (!still()) return;
            const d = applyStreamGain(await decodeSong(ctx, q.buf), streamKey);
            if (!still()) return;
            layPiece(song, d, q.start, behind ? q.start : Math.max(q.start, have - 0.7) + 0.3);
            have = q.end; wait = 1000;
            // A browser that plays a copy it made when the song started gets
            // the filled buffer, as soon as the start has settled.
            if (el) { if (have === null) await elWholeSong(song, still); }
            else if (!await playsWhatIsAdded()) for (let i = 0; i < 100 && still() && !(currentBuffer === song && renewSource()); i++) await new Promise((ok) => setTimeout(ok, 100));
          } catch (e) {
            console.warn('[ShowPilot] next piece of the song failed, trying again:', e && e.message);
            await new Promise((ok) => setTimeout(ok, wait)); wait = Math.min(8000, wait * 2);
          }
        }
        if (still() && whole && streamKey && streamKey === currentStreamKey) decodedBufferCache.set(streamKey, song);
        vlog('whole song here', { whole });
      };
      return { buffer: song, rest };
    }

    // A whole song from the big pieces, two at a time: the next one, ahead of
    // its start. Those it has from an earlier time aren't downloaded again.
    // null: the server has no pieces of this one (ask for the file itself).
    async function wholeFromPieces(ctx, url) {
      const get = async (from) => { const p = await fetchPiece(url, from, BIG_SEC + 1, 60000); return { p, d: await decodeSong(ctx, p.buf) }; };
      const a = await get(0);
      if (!a.p.total || a.p.end === null) return a.p.start === 0 ? a.d : null;
      const song = ctx.createBuffer(a.d.numberOfChannels, Math.max(1, Math.round(a.p.total * a.d.sampleRate)), a.d.sampleRate);
      layPiece(song, a.d, a.p.start, a.p.start);
      // In order, so that every join has the song up to there.
      const parts = [], n = Math.ceil(a.p.total / BIG_SEC);
      let prev = a.p;
      for (let i = 1; i < n && prev.end !== null; i++) {
        for (let k = i; k < Math.min(n, i + 2); k++) if (!parts[k]) { parts[k] = get(k * BIG_SEC); parts[k].catch(() => {}); }
        const b = await parts[i]; parts[i] = true;
        if (audioCtx !== ctx) return song;   // closed meanwhile; the caller drops it
        if (b.p.start > prev.end) throw new Error('a piece is missing');
        layPiece(song, b.d, b.p.start, Math.max(b.p.start, prev.end - 0.7) + 0.3);
        prev = b.p;
      }
      return song;
    }

    // Drop decoded songs that are neither playing nor next.
    function pruneBufferCache() {
      for (const key of decodedBufferCache.keys()) {
        if (key !== currentStreamKey && key !== nextStreamKey) decodedBufferCache.delete(key);
      }
      if (spElOut) elPruneWavs();
    }

    // v0.33.286: a song normalized on the show player carries its volume
    // change in the stream URL (&g=<dB>, see audioVersionParam on the
    // server). Scale the decoded samples once, right after decoding and
    // before the buffer is cached or played, so every play path (fast
    // start, crossfade, prefetched next song) gets it and nothing about
    // timing changes. A language variant is a different recording: no gain.
    function applyStreamGain(buffer, url) {
      try {
        if (!buffer || !url) return buffer;
        const q = String(url).split('?')[1] || '';
        const params = new URLSearchParams(q);
        const lang = params.get('lang');
        if (lang && lang !== 'default') return buffer;
        const db = Number(params.get('g'));
        if (!params.has('g') || !Number.isFinite(db) || Math.abs(db) < 0.05) return buffer;
        const f = Math.pow(10, Math.max(-30, Math.min(20, db)) / 20);
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const d = buffer.getChannelData(c);
          for (let i = 0; i < d.length; i++) d[i] *= f;
        }
      } catch (e) {
        console.warn('[ShowPilot] could not apply song gain:', e && e.message);
      }
      return buffer;
    }

    // Download + decode a song in the background (v0.33.226). Before this,
    // the next song was only fetched when it started, so listeners heard
    // silence for the download + decode and then missed its opening. One
    // request per URL: a song change while this is still running awaits it
    // (see handleTrackChange) instead of downloading the file again.
    // Resolves to the AudioBuffer, or null on failure.
    function prefetchAudio(key) {
      if (!key || !audioCtx) return Promise.resolve(null);
      if (wholeSong(key)) return Promise.resolve(wholeSong(key));
      if (prefetchInFlight.has(key)) return prefetchInFlight.get(key);
      if (Date.now() < (prefetchRetryAt.get(key) || 0)) return Promise.resolve(null);
      const ctx = audioCtx;
      const p = songUrl(window.location.origin + key)
        .then(async (u) => (quickStartOn && await wholeFromPieces(ctx, u).catch(() => null)) || decodeSong(ctx, await fetchAudioWithTimeout(u, 60000)))
        .then(decoded => {
          if (audioCtx !== ctx) return null; // player closed meanwhile
          applyStreamGain(decoded, key);
          prefetchRetryAt.delete(key);
          decodedBufferCache.set(key, decoded);
          pruneBufferCache();
          if (elActive() && decodedBufferCache.has(key)) elMakeReady(decoded);
          console.info('[ShowPilot] prefetch complete:', key);
          return decoded;
        })
        .catch(e => {
          prefetchRetryAt.set(key, Date.now() + 30000);
          console.warn('[ShowPilot] prefetch failed:', key, e && e.message);
          return null;
        })
        .finally(() => { if (prefetchInFlight.get(key) === p) prefetchInFlight.delete(key); });
      prefetchInFlight.set(key, p);
      return p;
    }

    // Multi-language audio: the viewer's chosen language code, persisted to
    // localStorage as 'sp_audio_lang'. 'default' means play the primary track.
    // When the current sequence has variants, a language picker appears in the
    // player bar. Changing language triggers a full track reload.
    let selectedLang = (() => {
      try { return localStorage.getItem('sp_audio_lang') || 'default'; } catch(_) { return 'default'; }
    })();
    let availableLanguages = []; // populated from now-playing-audio response

    // The HTML5 <audio> element used for playback. We use HTML5 audio
    // (rather than Web Audio API) because it provides much better
    // multi-phone sync — see comments in handleTrackChange. Reset to
    // null after stopAudio.
    let htmlAudio = null;
    let useRelay = false;  // true when audio is coming from the live relay stream
    let fppStatus = null;  // latest FPP position from daemon WebSocket
    let smoothedDriftMs = 0; // exponentially smoothed drift for stable correction
    let spOffSyncSince = 0, spOffSyncReported = null; // viewer problems: out-of-sync tracking
    let calibrationSamples = []; // collect drift samples for auto-calibration
    let deviceOffset = 0; // per-device learned offset stored in localStorage

    // v0.33.202: auto-calibration removed (it fed its own correction back
    // into the next measurement and ran away song after song). Clear any
    // value an older version stored; deviceOffset stays 0.
    try { localStorage.removeItem('sp_device_offset'); } catch (_) {}
    if (false) try {
      const saved = localStorage.getItem('sp_device_offset');
      if (saved) {
        const val = parseFloat(saved) || 0;
        // Discard extreme values from old HTML5 engine calibration — Web Audio
        // has different characteristics. Values beyond ±500ms are invalid.
        if (Math.abs(val) < 200) {
          deviceOffset = val;
          console.log('[ShowPilot] device offset loaded:', deviceOffset, 'ms');
        } else {
          localStorage.removeItem('sp_device_offset');
          console.log('[ShowPilot] discarded stale device offset:', val, 'ms');
        }
      }
    } catch (_) {}

    // Hardware output latency — measured inside startup() where await is valid
    let hardwareLatencyMs = 0;

    // Apply hardware latency to deviceOffset if no calibration exists yet
    // (called after measurement inside startup())
    let audioSock = null;  // Socket.io connection for position updates
    // Expose for debugging
    window._spDebug = () => ({
      audioSock: audioSock ? { connected: audioSock.connected, transport: audioSock.io?.engine?.transport?.name } : null,
      fppStatus: fppStatus ? { positionSec: fppStatus.positionSec, filename: fppStatus.filename } : null,
      clockOffset,
      hardwareLatencyMs,
    });

    // Post-startup correction state (v0.27.0).
    // The browser's `.play()` call has non-deterministic startup latency
    // — even on the same hardware between sessions, between 0 and 200ms
    // can elapse between calling .play() and the speakers actually
    // producing sound. Predicting this latency is hopeless. Measuring it
    // after the fact is straightforward.
    //
    // pendingPostStartCorrectionAtMs is the wall-clock time at which we
    // should perform a one-shot measurement of htmlAudio.currentTime
    // against the expected position from FPP and seek-correct any error.
    // Set when we call .play() for a new track; cleared once the
    // correction fires or the track ends.
    //
    // 1.0s after play start gives the audio element time to settle into
    // steady-state playback (initial buffer/decoder warmup is over) so
    // the measurement reflects real per-device startup error rather than
    // transient warmup wobble.
    let pendingPostStartCorrectionAtMs = 0;

    // Live position from FPP. When the plugin is running >= 0.11.0, it
    // pushes "FPP is at position X.Y as of timestamp T" updates every
    // ~500ms via socket.io. We use this as the authoritative anchor for
    // playback sync — it reflects FPP's actual hardware audio output
    // position, including buffer delay, so phones aligning to it
    // naturally match what the speakers are emitting.
    //
    // This replaces extrapolating from trackStartedAtMs, which has
    // whatever bias was baked in at track-change time and stays put
    // for the whole track regardless of how FPP's actual playback
    // progresses. Live position is fresh by definition.
    //
    // Shape: { sequence, position, updatedAt } or null if no update yet.
    // The viewer subscribes to 'positionUpdate' socket events to keep
    // this fresh; initial value comes from now-playing-audio response.
    let livePosition = null;
    let lastSyncResponse = null;  // raw response for debugging
    let pollTimer = null;
    let driftTimer = null;
    let locationVerifyTimer = null;
    // navigator.geolocation.watchPosition() handle — used for continuous
    // proximity checking while audio plays. Only set when audio gate is
    // enabled. Cleared in teardown() to release the GPS subscription.
    let watchPositionId = null;
    // Timestamp (ms) of the most recent watcher callback that confirmed
    // the user is IN range. Used to skip the periodic server re-check
    // when the watcher has done its job recently — see the periodic
    // check in startup() for the rationale.
    let lastWatcherInRangeMs = 0;
    // Timestamp (ms) when audio playback started. We use this to grace-
    // period the FIRST ~30 seconds of watchPosition updates, because the
    // browser often fires the first update with a stale cached position
    // from BEFORE the user reached the show. The click-time fresh-location
    // check already proved they're in range, so we trust that for the
    // first window and only start enforcing on watcher updates after.
    let audioStartedAtMs = 0;
    // ---- Drift measurement anchors (v0.18.17+) ----
    // When we schedule a buffer to play, we capture two things:
    //   trackScheduledAtAudioCtx — the audioCtx.currentTime value at the
    //     moment of src.start(). This is the audio-clock anchor that
    //     advances at exactly the rate of the audio output hardware.
    //   trackScheduledAtPositionSec — where in the track that anchor
    //     corresponds to (i.e. startOffset). Subsequent audio-clock time
    //     past the anchor maps directly to track position.
    // Together these let updateDriftDisplay() compute "where is audio
    // ACTUALLY playing right now?" and compare to "where SHOULD it be
    // per server time?" — the difference is the real drift.
    //
    // We also capture outputLatency at schedule time because some
    // browsers update it as audio devices change. Using a snapshot from
    // schedule-time means our drift number is consistent with what we
    // told the audio system to do.
    let trackScheduledAtAudioCtx = 0;
    let trackScheduledAtPositionSec = 0;
    let trackScheduledOutputLatency = 0;
    let pendingStartTimeout = null;

    // ---- Auto-sync state ----
    // We continuously adjust playbackRate based on smoothed drift. The
    // server's audio_sync_offset_ms acts as a constant target (a "bias")
    // and continuous resync corrects against it. Earlier versions tried
    // a "converge once then lock at 1.0" approach but it failed when
    // drift fluctuated mid-track (variable FPP audio output latency,
    // network jitter affecting clock sync, etc.) — once we locked at
    // 1.0, we wouldn't catch drift that developed later. This version
    // never stops adjusting.
    //
    // Key smoothing: we keep a rolling window of recent drift samples
    // and act on the AVERAGE, not the instantaneous reading. Without
    // this, normal jitter (±50–100ms tick to tick) would cause the rate
    // to constantly oscillate, producing audible warbling. Averaging
    // 5 samples (~1.25s at 250ms tick) absorbs most jitter while still
    // reacting to real trends.
    let lastAppliedRate = 1.0;
    const driftHistory = [];          // ring of recent drift values in seconds
    const DRIFT_HISTORY_SIZE = 5;     // ~1.25 seconds of samples

    // Integrated playback position. We need to track this separately from
    // (audioCtx.currentTime - trackScheduledAtAudioCtx) because the audio
    // context's clock advances at real time regardless of playbackRate.
    // When we set rate=0.98, real time advances at 1.0 but the audio file
    // position advances at 0.98. Without integrating rate over time, the
    // drift calculation diverges from reality whenever rate isn't 1.0,
    // which is exactly when we need it to be accurate.
    //
    // Each drift tick we add (real_dt * current_rate) to this counter.
    // It represents "how many seconds INTO THE FILE we have actually
    // played back since the track was scheduled."
    let integratedPlayedSec = 0;
    let lastIntegrationTime = 0;      // audioCtx.currentTime at last integration tick

    // Crossfade correction state. We use jump-cut + crossfade rather than
    // continuous rate adjustment because rate adjustment introduces
    // accumulated math errors over time and produces audible pitch shifts.
    // Multi-room audio systems use this pattern.
    //
    // The plan: when drift exceeds threshold, fade out the current source
    // over a short window while a new source starts at the corrected
    // position with a fade-in. The crossfade is brief enough (~40ms) that
    // listeners don't perceive it as a discontinuity, but the position
    // snaps to truth instantly. No oscillation, no math errors.
    //
    // We hold the per-source GainNode so we can ramp ITS volume during
    // the crossfade — the main `gainNode` at the destination handles
    // user mute/volume and stays untouched by sync operations.
    let currentSourceGain = null;
    // Throttle: don't crossfade more than once per N seconds. Without
    // this, jitter near the threshold would trigger correction on every
    // tick, which would just produce an ugly chain of crossfades.
    let lastCrossfadeAtCtx = 0;
    let snapPendingUntilMs = 0; // crossfade blocked until snap fires or times out
    let snapAnchorCtxTime = 0;  // audioCtx.currentTime when snap fired
    let snapAnchorPosSec = 0;   // audio position at snap — used for clock-free drift

    // ---- FPP position estimator (v0.33.202+) ----
    // Recent position readings from the daemon (fppPosition + fppSyncPoint),
    // for the song currently playing. Each reading's timestamp is applied by
    // the daemon when it SENDS, which is 0-100ms after FPP reported the
    // position (the daemon polls its FIFO every 100ms), and the first
    // syncPoint after a song change can re-send a position up to ~500ms old.
    // Both errors only ever make a reading look OLDER than it is, so the
    // best estimate of "where FPP is now" is the MOST ADVANCED reading
    // (upper envelope) over a short window, not the latest one.
    let fppSamples = [];              // { p, ts, file }
    let currentTrackMediaName = null; // raw FPP media filename for the current track
    const FPP_SAMPLE_WINDOW_MS = 5000;

    // ---- Audio context setup (beta test) ----
    // ?latency=playback | balanced | interactive asks the browser for that
    // output setup instead of its default. Android Chrome's default
    // low-latency output can come up with a different hidden delay each time
    // the player opens; the larger-buffer 'playback' setup may be steadier.
    // Test switch only; without it nothing changes.
    function spNewAudioContext() {
      const AC = window.AudioContext || window.webkitAudioContext;
      let hint = null;
      try { hint = new URLSearchParams(window.location.search).get('latency'); } catch (_) {}
      if (hint === 'playback' || hint === 'balanced' || hint === 'interactive') {
        try { return new AC({ latencyHint: hint }); } catch (_) {}
      }
      // Android Chrome keeps the last page's audio stream open for a few
      // seconds and hands it to the next page that asks for the same buffer
      // size. A reused stream often plays late by an amount Chrome doesn't
      // report, while a newly opened one lands in sync. So each new start
      // alternates between two buffer sizes: Chrome can't reuse the previous
      // stream and has to open a new one. The extra few ms on the larger size
      // are measured by the output timing like any other speaker delay.
      // ?fresh=0 turns this off (for comparing).
      if (spFreshStreamOn()) {
        let last = null;
        try { last = localStorage.getItem('sp-audio-alt'); } catch (_) {}
        const next = last === 'a' ? 'b' : 'a';
        try { localStorage.setItem('sp-audio-alt', next); } catch (_) {}
        spAudioAlt = next;
        try { return new AC({ latencyHint: next === 'a' ? 'interactive' : 0.012 }); } catch (_) {}
      }
      return new AC();
    }
    let spAudioAlt = null;
    function spFreshStreamOn() {
      let q = null;
      try { q = new URLSearchParams(window.location.search).get('fresh'); } catch (_) {}
      if (q === '0') return false;
      if (q === '1') return true;
      return /Android/i.test(navigator.userAgent || '');
    }
    // How far the audio clock jumps between readings (the size of the blocks
    // the device renders in, which goes with its output buffer), plus the
    // browser's own latency figures, logged once per start with ?debug=1.
    // Watched over ~300 ms without blocking.
    function logAudioSetup(label) {
      if (!spVerbose || !audioCtx) return;
      const ctx = audioCtx;
      const steps = [];
      let last = ctx.currentTime;
      const t0 = performance.now();
      const tick = () => {
        if (ctx !== audioCtx) return;
        const now = ctx.currentTime;
        if (now !== last) { steps.push(now - last); last = now; }
        if (performance.now() - t0 < 300) { setTimeout(tick, 1); return; }
        steps.sort((a, b) => a - b);
        let ts = null;
        try { ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null; } catch (_) {}
        let hint = null;
        try { hint = new URLSearchParams(window.location.search).get('latency'); } catch (_) {}
        vlog('audio setup', {
          when: label,
          blockMs: steps.length ? +(steps[steps.length >> 1] * 1000).toFixed(2) : null,
          blockMaxMs: steps.length ? +(steps[steps.length - 1] * 1000).toFixed(2) : null,
          baseLatencyMs: typeof ctx.baseLatency === 'number' ? +(ctx.baseLatency * 1000).toFixed(1) : null,
          outputLatencyMs: typeof ctx.outputLatency === 'number' ? +(ctx.outputLatency * 1000).toFixed(1) : null,
          measuredDelayMs: outDelayMs,
          rawTsGapMs: ts && ts.contextTime > 0 ? +((ctx.currentTime - ts.contextTime) * 1000).toFixed(1) : null,
          rawPerfAgeMs: ts && ts.performanceTime > 0 ? +(performance.now() - ts.performanceTime).toFixed(1) : null,
          sampleRate: ctx.sampleRate, latencyHint: hint || (spAudioAlt === 'b' ? '12ms' : spAudioAlt === 'a' ? 'interactive' : 'default'), freshStream: spAudioAlt ? 'on (' + spAudioAlt + ')' : 'off', keepAlive: spFreshStreamOn(), keepAwake: spKeepAwakeOn(), firefoxKeep: spFirefoxKeepOn(), state: ctx.state,
        });
      };
      tick();
    }

    // ---- Detailed log (cloud-link; ?debug=1 only) ----
    // One line per event, written as plain "name=value" text so a copied
    // console log keeps the numbers (objects paste as just "Object"). Normal
    // listeners never get any of it.
    const spVerbose = (() => {
      try {
        return new URLSearchParams(window.location.search).get('debug') === '1'
          || !!(window.__SHOWPILOT__ && window.__SHOWPILOT__.debugOverlayEnabled);
      } catch (_) { return false; }
    })();
    function vfmt(v) {
      if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(3);
      if (v === null || v === undefined) return '-';
      return JSON.stringify(String(v));
    }
    function vlog(label, fields) {
      if (!spVerbose) return;
      // Latest of each kind, for the sync-rig script (window.__spDiag).
      try { (window.__spDiag = window.__spDiag || {})[label] = Object.assign({ at: Date.now() }, fields); } catch (_) {}
      const parts = Object.entries(fields || {}).map(([k, v]) => k + '=' + vfmt(v));
      console.log('[ShowPilot] ' + label + (parts.length ? ' ' + parts.join(' ') : ''));
    }
    // Song-change timeline: when FPP's change reached this phone.
    let vChangeSeenAt = 0;
    let vChangeFile = null;

    function recordFppSample(msg, kind) {
      if (!msg || !msg.playing || !msg.filename || !msg.serverTimestamp) return;
      if (typeof msg.positionSec !== 'number' || msg.positionSec < 0) return;
      if (spVerbose) {
        vlog(kind === 'syncPoint' ? 'syncPoint' : 'pos', {
          file: msg.filename, p: msg.positionSec, ts: msg.serverTimestamp,
          ageMs: Math.round(spNow() + clockOffset - msg.serverTimestamp),
        });
      }
      // New song (or a different file than we hold): start fresh.
      if (fppSamples.length && fppSamples[fppSamples.length - 1].file !== msg.filename) {
        fppSamples = [];
      }
      // startGuess: 'corrected' or 'unknown' on a song's first readings, which
      // FPP sends before there is any sound (lib/audio-position-relay.js).
      fppSamples.push({ p: msg.positionSec, ts: msg.serverTimestamp, file: msg.filename, guess: msg.startGuess || null });
      if (fppSamples.length > 20) fppSamples.shift();
    }

    // Returns { pos, n, newestAgeMs } — FPP's estimated position right now
    // (server-clock based), from readings of the current track only — or
    // null when there aren't usable readings.
    // ---- Sync probe (debug, v0.33.218) ----
    // With the Debug setting on, the player ALSO connects straight to the FPP
    // audio daemon (like v0.11.0 did) and measures how far the relayed
    // position (estimateFppPosNow) is from the daemon's own, using an
    // NTP-style clock offset measured directly against the daemon (lowest
    // round-trip sample). Also compares FPP's status-API position with the
    // event-driven one. Display/logging only — nothing here steers playback.
    const probeUrl = (window.__SHOWPILOT__ && window.__SHOWPILOT__.syncProbeUrl) || null;
    const probe = { state: probeUrl ? 'starting' : 'off', offsetMs: null, rttMs: null, samples: [], pos: null, api: null, relay: [], apiVsDirect: [], apiField: null };
    window.__spProbe = probe;
    function probeStats(arr) {
      if (!arr.length) return null;
      const sorted = arr.slice().sort((a, b) => a - b);
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mean) * (b - mean), 0) / arr.length);
      return { mean: Math.round(mean), median: Math.round(sorted[Math.floor(sorted.length / 2)]), min: Math.round(sorted[0]), max: Math.round(sorted[sorted.length - 1]), sd: Math.round(sd), n: arr.length };
    }
    const fmtStat = (st) => st ? ((st.mean >= 0 ? '+' : '') + st.mean + 'ms (median ' + st.median + ', ' + st.min + '..' + st.max + ', sd ' + st.sd + ', n=' + st.n + ')') : 'waiting…';
    function probeLines() {
      if (probe.state === 'off') return [];
      return [
        `probe:       ${probe.state}`,
        `probe rtt:   ${probe.rttMs === null ? '…' : probe.rttMs + 'ms'}  offset ${probe.offsetMs === null ? '…' : Math.round(probe.offsetMs) + 'ms'}`,
        `relay−dir:   ${fmtStat(probeStats(probe.relay))}`,
        `api−dir:     ${fmtStat(probeStats(probe.apiVsDirect))}${probe.apiField ? ' [' + probe.apiField + ']' : ''}`,
      ];
    }
    if (probeUrl) {
      if (location.protocol === 'https:') {
        probe.state = 'blocked on https — open this page via the server\'s local http:// address';
        console.warn('[ShowPilot] sync probe: ' + probe.state);
      } else {
        const connectProbe = () => {
          let ws;
          try { ws = new WebSocket(probeUrl); } catch (e) { probe.state = 'cannot connect: ' + e.message; return; }
          let pingTimer = null, pings = 0;
          const ping = () => { if (ws.readyState === 1) { ws.send(JSON.stringify({ type: 'timeReq', t0: spNow() })); pings++; } };
          ws.onopen = () => {
            probe.state = 'connected to ' + probeUrl;
            ws.send(JSON.stringify({ type: 'probeHello' }));
            ping();
            pingTimer = setInterval(() => ping(), 1000); // 1/s: plenty for a debug tool
          };
          ws.onmessage = (ev) => {
            const t1 = spNow();
            let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
            if (m.type === 'timeResp' && typeof m.t0 === 'number') {
              const rtt = t1 - m.t0;
              if (rtt < 0 || rtt > 3000) return;
              probe.samples.push({ rtt, offset: m.daemonNow - (m.t0 + t1) / 2 });
              if (probe.samples.length > 30) probe.samples.shift();
              const best = probe.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
              probe.offsetMs = best.offset; probe.rttMs = best.rtt;
            } else if ((m.type === 'position' || m.type === 'syncPoint') && typeof m.positionSec === 'number') {
              probe.pos = m;
            } else if (m.type === 'apiPosition') {
              probe.api = m;
            }
          };
          ws.onclose = () => { clearInterval(pingTimer); probe.state = 'disconnected — retrying'; setTimeout(connectProbe, 3000); };
          ws.onerror = () => { probe.state = 'connection error (is the daemon reachable from this device?)'; };
        };
        connectProbe();
        // Compare once a second.
        setInterval(() => {
          if (probe.offsetMs === null || !probe.pos || !probe.pos.playing) return;
          const daemonNow = spNow() + probe.offsetMs;
          const directPos = probe.pos.positionSec + (daemonNow - probe.pos.serverTimestamp) / 1000;
          if (daemonNow - probe.pos.serverTimestamp > 3000) return; // stale
          const est = estimateFppPosNow();
          const relayFile = fppSamples.length ? fppSamples[fppSamples.length - 1].file : null;
          if (est && relayFile === probe.pos.filename) {
            probe.relay.push((est.pos - directPos) * 1000);
            if (probe.relay.length > 120) probe.relay.shift();
          }
          const a = probe.api;
          if (a && a.playing && daemonNow - a.daemonAt < 1500) {
            const apiSec = a.millisecondsElapsed !== null && a.millisecondsElapsed > 0 ? a.millisecondsElapsed / 1000
              : a.secondsPlayed !== null ? a.secondsPlayed : a.secondsElapsed;
            probe.apiField = a.millisecondsElapsed > 0 ? 'milliseconds_elapsed' : a.secondsPlayed !== null ? 'seconds_played' : 'seconds_elapsed';
            if (apiSec !== null) {
              const apiNow = apiSec + (daemonNow - a.daemonAt) / 1000;
              probe.apiVsDirect.push((apiNow - directPos) * 1000);
              if (probe.apiVsDirect.length > 120) probe.apiVsDirect.shift();
            }
          }
        }, 1000);
        setInterval(() => {
          if (probe.relay.length || probe.apiVsDirect.length) {
            console.log('[ShowPilot] sync probe — relay minus direct: ' + fmtStat(probeStats(probe.relay)) +
              ' | player status (' + (probe.apiField || '?') + ') minus event position: ' + fmtStat(probeStats(probe.apiVsDirect)) +
              ' | phone↔Pi rtt ' + probe.rttMs + 'ms');
          }
        }, 5000);
      }
    }

    function estimateFppPosNow() {
      if (!fppSamples.length) return null;
      const serverNow = spNow() + clockOffset;
      let best = -Infinity;
      let n = 0;
      let newestTs = 0;
      // A song's first readings are guesses: they only count until the first
      // real one is in. (They used to count for 5 s, and being ahead they won:
      // songs started ahead of the show and jumped back 5 s later.)
      const usable = (s) => (!currentTrackMediaName || s.file === currentTrackMediaName) &&
        serverNow - s.ts <= FPP_SAMPLE_WINDOW_MS && serverNow - s.ts >= -2000;
      const last = fppSamples[fppSamples.length - 1];
      const startedOver = last.guess && fppSamples.some(s => !s.guess);   // same song again
      if (startedOver) fppSamples = fppSamples.slice(fppSamples.map(s => !s.guess).lastIndexOf(true) + 1);
      const haveReal = fppSamples.some(s => !s.guess && usable(s));
      let guess = null;
      for (const s of fppSamples) {
        if (!usable(s) || (haveReal && s.guess)) continue;
        const age = serverNow - s.ts;
        // A corrected guess can lie a moment ahead: the sound isn't there yet.
        const implied = s.p + (s.guess ? age : Math.max(0, age)) / 1000;
        if (s.guess) guess = s.guess;
        if (implied > best) best = implied;
        if (s.ts > newestTs) newestTs = s.ts;
        n++;
      }
      if (!n) return null;
      // FPP restarted or seeked the same file backwards: newer readings sit
      // far below older ones. Drop the stale ones and use the newest only.
      const newest = fppSamples[fppSamples.length - 1];
      const newestImplied = newest.p + Math.max(0, serverNow - newest.ts) / 1000;
      if (best - newestImplied > 1.5) {
        fppSamples = [newest];
        return { pos: newestImplied, n: 1, newestAgeMs: serverNow - newest.ts, guess: newest.guess };
      }
      return { pos: best, n, newestAgeMs: serverNow - newestTs, guess };
    }

    // OS-reported delay between scheduling a sample and hearing it. Clamped:
    // some devices have reported absurd values through latency APIs, and a
    // bad reading here would shift every phone by that amount.
    // ---- Real-time song changes (v0.33.205+) ----
    // FPP's own messages (fppPosition) reach the phone within milliseconds
    // of a song change or Stop/Next. Instead of waiting for the next 1s
    // poll, react to them: stop immediately on Stop, and on a new file ask
    // the server right away, re-asking every 200ms (up to 3s) until it
    // reports FPP's current file. The server's now-playing-audio uses the
    // same live data (audio-position-relay getLiveFpp), so it usually
    // agrees on the first ask.
    let lastLiveFpp = null;        // latest fppPosition message, stops included
    let fastSyncUntil = 0;
    let fastSyncTimer = null;
    let fastSyncInFlight = false;

    // ---- The regular check (v0.33.291-beta.4) ----
    // Song changes and stops arrive over the live connection (above), so
    // asking the server every second is only a safety net. While live messages
    // keep coming and the song they name is the one playing here, ask every
    // ROUTINE_MS. Anything else (no live connection, loading, paused, stopped,
    // the last seconds of a song, when the next one is settled) asks every
    // second as before. Must stay well under the server's 15 s for counting a
    // phone as listening (lib/listeners.js WINDOW_MS).
    const ROUTINE_MS = 5000;
    let lastLiveAt = 0;
    let lastRoutineAt = 0;
    function allIsWell(now) {
      const live = lastLiveFpp;
      return !!live && live.playing && now - lastLiveAt < 3000 && !!currentSource && !userPaused
        && live.filename === currentTrackMediaName
        && !(trackDuration > 0 && live.positionSec > trackDuration - 15);
    }
    function routineSync() {
      const now = Date.now();
      if (allIsWell(now) && now - lastRoutineAt < ROUTINE_MS - 100 && now >= lastRoutineAt) return;
      lastRoutineAt = now;
      syncOnce();
    }

    function fastSyncDone() {
      const live = lastLiveFpp;
      if (!live) return true;
      if (live.playing === false) return !currentSource;
      return !!currentTrackMediaName && live.filename === currentTrackMediaName;
    }

    function startFastSync() {
      fastSyncUntil = Date.now() + 3000;
      if (fastSyncTimer || fastSyncInFlight) return;
      const tick = async () => {
        fastSyncTimer = null;
        if (!pollTimer || Date.now() > fastSyncUntil) return;
        fastSyncInFlight = true;
        try { await syncOnce(); } catch (_) {} finally { fastSyncInFlight = false; }
        if (!pollTimer || fastSyncDone() || Date.now() > fastSyncUntil) return;
        fastSyncTimer = setTimeout(tick, 200);
      };
      tick();
    }

    // ---- No gap between songs ----
    // FPP (10.5 and later) plays songs back to back without a gap. It says a
    // song is over about 0.1 s before its sound is, and announces the next one
    // right after. The phone used to cut the song there, ask the server what
    // was next, and come in more than half a second into it. Now the song plays
    // out, and if the next one is already loaded and is the one the server
    // expected, it starts straight from FPP's announcement, on time.
    let nextSong = null;           // details of the song in nextStreamKey (server: nextSong)
    let knownStart = null;         // { sequence, file, until } a song started this way
    let spTail = null;             // { src, gain, p, buffer, timer } the end of the last song

    // Between two songs, one playing out or the next about to be heard: for
    // the Pause button that's playing.
    function changingSong() {
      return !!spTail || !!(knownStart && !currentSource && performance.now() < knownStart.until);
    }
    function tailDrop() {
      const t = spTail;
      if (!t) return;
      spTail = null;
      clearTimeout(t.timer);
      if (t.src) { try { t.src.onended = null; t.src.stop(); } catch (_) {} try { t.src.disconnect(); } catch (_) {} }
      if (t.gain) { try { t.gain.disconnect(); } catch (_) {} }
      if (t.p) elDrop(t.p);
    }
    // Fade the last song's end out, starting when the next song is heard.
    function tailCut(inMs, fadeMs) {
      const t = spTail;
      if (!t) return;
      const left = Math.max(0, inMs);
      if (t.gain && audioCtx) {
        const at = audioCtx.currentTime + left / 1000;
        try { t.gain.gain.cancelScheduledValues(at); t.gain.gain.setValueAtTime(1, at); t.gain.gain.linearRampToValueAtTime(0, at + fadeMs / 1000); } catch (_) {}
      }
      if (t.p) elSleep(left).then(() => { if (spTail === t) elFade(t.p, 0, fadeMs); });
      clearTimeout(t.timer);
      t.timer = setTimeout(() => { if (spTail === t) tailDrop(); }, left + fadeMs + 60);
    }
    // The show player's song just ended by itself: let the phone's copy, which
    // is a little behind, play to its end. False when it was stopped mid-song.
    function playOutTail() {
      if (!currentSource || !currentBuffer || !audioCtx || userPaused) return false;
      const est = estimateFppPosNow();
      if (!est || est.guess || est.pos < currentBuffer.duration - 1) return false;
      const left = currentBuffer.duration - renderedPosAt(audioCtx.currentTime);
      if (!(left > 0 && left < 4)) return false;
      tailDrop();
      const t = spTail = { src: currentSource, gain: currentSourceGain, p: elNow, buffer: currentBuffer, timer: null };
      t.src.onended = null;
      t.timer = setTimeout(() => { if (spTail === t) tailDrop(); }, left * 1000 + 400);
      currentSource = null; currentSourceGain = null; elNow = null;
      stopAudio(true);
      return true;
    }
    function startKnownNext(msg) {
      const n = nextSong;
      if (!n || userPaused || n.mediaName !== msg.filename || n.streamUrl !== nextStreamKey) return;
      if (!wholeSong(n.streamUrl) || !audioCtx || audioCtx.state !== 'running') return;
      if (_gateLatchedBlocked !== null) return;
      knownStart = { sequence: n.sequenceName, file: n.mediaName, until: performance.now() + 4000 };
      const data = Object.assign({}, n, { known: true, elapsedSec: 0, serverNowMs: spNow() + clockOffset });
      vlog('known next song', { song: n.sequenceName });
      // After this message's own reading is stored (see the fppPosition handler).
      Promise.resolve().then(() => { if (nextSong === n) handleTrackChange(data); });
    }
    // An answer the server gave before the change, arriving after it.
    function staleAnswer(data) {
      const k = knownStart, live = lastLiveFpp;
      if (!k || performance.now() > k.until || !live || !live.playing || live.filename !== k.file) { knownStart = null; return false; }
      return !data.playing || data.sequenceName !== k.sequence;
    }

    // The same song again (a playlist on repeat, or a song picked twice).
    // Songs are told apart by name, so this one used to look like the one that
    // had just ended: silence until the check for "nothing playing" came by,
    // up to 15 s later. It starts right away from the copy that's here, or, when
    // that one lacks the beginning (joined mid-song), loads it from the top.
    let songOver = 0;              // the song ended here; its length in seconds
    let stoppedAt = 0;             // when the show player said stop
    function startSameAgain(msg) {
      const d = lastSyncResponse;
      if (userPaused || _gateLatchedBlocked !== null) return;
      if (currentSource) playOutTail();
      if (!d || d.sequenceName !== currentMediaName || d.mediaName !== msg.filename || !audioCtx || audioCtx.state !== 'running'
          || !currentStreamKey || d.streamUrl !== currentStreamKey) {
        stopAudio(true); currentSequence = null; startFastSync();
        return;
      }
      // The player that just finished it starts it over: with the screen off a
      // browser may not let a page set up a new one.
      const own = elActive() ? (spTail && spTail.p) || elNow : null;
      if (own && !own.base && own.buffer === decodedBufferCache.get(currentStreamKey)) {
        if (spTail && spTail.p === own) { spTail.p = null; tailDrop(); } else elNow = null;
        own.fadeId = (own.fadeId || 0) + 1; own.fade = 0; own.readings.length = 0; own.movingSince = 0; own.biasDone = false; own.retryAt = 0;
        try { own.el.volume = 0; own.el.pause(); } catch (_) {}
        if (elReady) elDrop(elReady);
        elReady = own;
      }
      knownStart = { sequence: d.sequenceName, file: d.mediaName, until: performance.now() + 4000 };
      const data = Object.assign({}, d, { known: true, elapsedSec: msg.positionSec, serverNowMs: spNow() + clockOffset, trackStartedAtMs: 0, livePosition: null });
      console.log('[ShowPilot] The same song again — starting it over');
      // After this message's own reading is stored, like startKnownNext().
      Promise.resolve().then(() => handleTrackChange(data));
    }

    function onFppLiveEvent(msg) {
      if (!msg || typeof msg.playing !== 'boolean') return;
      const prev = lastLiveFpp;
      lastLiveFpp = msg;
      lastLiveAt = Date.now();
      if (!pollTimer) return; // player not open
      // Only a CHANGE (stop/start or a different file) triggers fast syncing.
      // Repeats — e.g. the daemon's fallback re-sending "stopped" 4x/second
      // while FPP is idle, or a file ShowPilot doesn't know — must not keep
      // re-arming it, or every phone would poll the server continuously.
      const changed = !prev || prev.playing !== msg.playing || prev.filename !== msg.filename;
      if (msg.playing === false) {
        if (currentSource) {
          if (playOutTail()) {
            console.log('[ShowPilot] Song over on the show player — playing out its end');
          } else {
            console.log('[ShowPilot] Show player stopped — stopping audio');
            stopAudio();
          }
          // Any restart, even of the same song, must count as a new track.
          currentSequence = null; stoppedAt = Date.now();
        }
        if (changed) startFastSync();
        return;
      }
      if (changed && msg.filename && msg.filename !== currentTrackMediaName) {
        console.log('[ShowPilot] Show player switched to', msg.filename, '— syncing now');
        vChangeSeenAt = performance.now(); vChangeFile = msg.filename;
        vlog('song change seen', { file: msg.filename, p: msg.positionSec, ageMs: Math.round(spNow() + clockOffset - (msg.serverTimestamp || 0)) });
        if (currentSource) playOutTail();
        startKnownNext(msg);
        startFastSync();
      } else if (prev && msg.filename && msg.filename === currentTrackMediaName
                 && typeof msg.positionSec === 'number'
                 && ((currentBuffer && musicFrom.get(currentBuffer) > msg.positionSec + 5)   // back to a part it never loaded
                   || (msg.positionSec < 5 && ((prev.playing && prev.filename === msg.filename && prev.positionSec - msg.positionSec > 5)
                     || (!prev.playing && currentSource && audioCtx && renderedPosAt(audioCtx.currentTime) - msg.positionSec > 5)
                     || (!currentSource && (songOver || (!prev.playing && !currentSequence && Date.now() - stoppedAt < 30000))))))) {
        startSameAgain(msg);
      }
    }

    // ---- Output timing (cloud-link; was the opt-in "hidden output delay") ----
    // When does a sample scheduled on the audio clock actually come out of
    // the speaker? getOutputTimestamp() answers it directly: "audio-clock
    // time contextTime is being heard at performance time performanceTime".
    // We keep k = contextTime - performanceTime/1000 (the audio clock read
    // against the page clock, at the speaker), median of recent readings.
    // Then at any moment:
    //   heard audio-clock time now = performance.now()/1000 + k
    //   output delay now           = currentTime - that
    // Reading currentTime at the moment of use cancels its block-sized steps
    // (Android advances it 10-20 ms at a time), and the delay includes the
    // buffering Chrome on Android doesn't report (outputLatency 0). This is
    // what synced-audio players commonly use as their output latency.
    // Guarded: readings must be consistent (spread <= 30 ms) and the delay
    // 0-800 ms, else we fall back to the reported outputLatency (an older
    // build saw a 2000 ms+ reading). ?timing=reported forces the old way.
    const outDelaySamples = [];   // k values (seconds)
    let outDelayMs = null;        // current measured delay, for the overlay
    let outDelayLoggedMs = null;  // last value written to the console
    let outTimingCtx = null;      // the context the samples belong to
    // iPhone/iPad (beta.7): always the reported delay. Safari's output
    // timestamps agree only now and then (mostly "n/a"), and each time they
    // did the player swapped the reported Bluetooth delay (~180 ms) for the
    // measured one and jumped by the difference, back and forth mid-song
    // (seen on an iPad + JBL: drift -174 / +77 / -93 ms as it flipped).
    // ?timing=measured still tries the measured delay there.
    const outTimingQuery = new URLSearchParams(window.location.search).get('timing');
    const outTimingForcedReported = outTimingQuery === 'reported' || (IS_IOS && outTimingQuery !== 'measured');
    function sampleOutputDelay() {
      if (!audioCtx || audioCtx.state !== 'running' || typeof audioCtx.getOutputTimestamp !== 'function') return;
      if (elActive()) return;   // the element's position needs no speaker delay
      if (outTimingCtx !== audioCtx) { outDelaySamples.length = 0; outTimingCtx = audioCtx; }
      // A new context's first readings drift by ~100 ms while its output
      // warms up (seen in Chrome): skip its first 0.8 s.
      if (audioCtx.currentTime < 0.8) return;
      let ts;
      try { ts = audioCtx.getOutputTimestamp(); } catch (_) { return; }
      if (!ts || !(ts.contextTime > 0) || !(ts.performanceTime > 0)) return;
      const k = ts.contextTime - ts.performanceTime / 1000;
      const d = audioCtx.currentTime - (performance.now() / 1000 + k);
      if (!isFinite(d) || d < -0.01 || d > 1.0) return;
      outDelaySamples.push(k);
      if (outDelaySamples.length > 25) outDelaySamples.shift();
      const m = measuredOutputDelaySec();
      outDelayMs = m === null ? null : Math.round(m * 1000);
      // Log real changes, so a jump in the speaker delay can be told apart
      // from other causes when a correction fires.
      if ((outDelayMs === null) !== (outDelayLoggedMs === null) ||
          (outDelayMs !== null && Math.abs(outDelayMs - outDelayLoggedMs) > 25)) {
        if (outDelayLoggedMs !== null && outDelayMs !== null && Math.abs(outDelayMs - outDelayLoggedMs) >= 40) requestQuickResync('speaker delay ' + outDelayLoggedMs + ' \u2192 ' + outDelayMs + ' ms');
        console.log('[ShowPilot] speaker delay now', outDelayMs === null ? 'unknown (using reported)' : outDelayMs + ' ms',
          '(was ' + (outDelayLoggedMs === null ? 'unknown' : outDelayLoggedMs + ' ms') + ')');
        outDelayLoggedMs = outDelayMs;
        if (outDelayMs !== null) {
          rememberOutDelay(outDelayMs);
          if (guessedDelaySec !== null && Math.abs(outDelayMs - guessedDelaySec * 1000) >= SETTLE_THRESHOLD_MS) requestQuickResync('speaker delay guessed ' + Math.round(guessedDelaySec * 1000) + ', is ' + outDelayMs + ' ms');
          guessedDelaySec = null;
        }
      }
    }
    // Faster while there are few readings (right after the context starts),
    // so the first song can already use them.
    (function outTimingLoop() {
      sampleOutputDelay();
      setTimeout(outTimingLoop, outDelaySamples.length < 10 ? 50 : 200);
    })();
    function outTimingK() {
      if (outTimingCtx !== audioCtx || outDelaySamples.length < 8) return null;
      const s = outDelaySamples.slice().sort((a, b) => a - b);
      const q1 = s[Math.floor(s.length * 0.25)], q3 = s[Math.floor(s.length * 0.75)];
      if (q3 - q1 > 0.03) return null; // readings disagree: don't trust them
      return s[Math.floor(s.length / 2)];
    }
    function measuredOutputDelaySec() {
      if (!audioCtx) return null;
      const k = outTimingK();
      if (k === null) return null;
      const d = audioCtx.currentTime - (performance.now() / 1000 + k);
      return (d >= 0 && d <= 0.8) ? d : null;
    }
    function outputTimingSource() {
      if (elActive()) return 'audio element';
      if (outTimingForcedReported) return 'reported (forced)';
      return measuredOutputDelaySec() !== null ? 'measured' : 'reported';
    }
    // Before a song starts: wait (at most maxMs) until the clock is locked
    // and the output readings have settled. Only the first start after the
    // player opens ever waits; both are ready long before later songs.
    //
    // Quick start doesn't wait for that: the song is here in a few tenths of
    // a second, and the wait was over a second of the time from the tap to
    // the first sound. It starts with a quick clock reading and the speaker
    // delay this device had last time (or reports; it can't be measured before
    // the tap, browsers give a page no sound until then), fades in, and once the
    // real measurement is there the quick resync slides it into place, if
    // it's 30 ms or more off.
    const OUT_DELAY_KEY = 'sp_out_delay';
    let tapAt = 0, tapToSoundMs = null;   // for the debug overlay
    let tapSteps = [];                // what happened when, after the tap
    function step(what) { if (tapAt) tapSteps.push(what + ' ' + Math.round(performance.now() - tapAt)); }
    function noteFirstSound(inMs) {
      if (!tapAt) return;
      step('go');
      tapToSoundMs = performance.now() - tapAt + inMs; tapAt = 0;
      console.log('[ShowPilot] from the tap to the first sound: ' + Math.round(tapToSoundMs) + ' ms (' + tapSteps.join(', ') + ')');
      if (tapToSoundMs > 4000) spReportProblem('audio-slow-start', currentSequence, (tapToSoundMs / 1000).toFixed(1) + ' s: ' + tapSteps.join(', '));
    }
    const QUICK_CLOCK_PINGS = 5, QUICK_WAIT_MS = 400;
    let guessedDelaySec = null;       // in use until the delay is measured
    const reportedDelaySec = () => { const l = (audioCtx && (audioCtx.outputLatency || audioCtx.baseLatency)) || 0; return l > 0 && l < 0.8 ? l : 0; };
    function rememberOutDelay(ms) { try { localStorage.setItem(OUT_DELAY_KEY, JSON.stringify({ ms, reported: Math.round(reportedDelaySec() * 1000) })); } catch (_) {} }
    // Last time's measurement, if the device seems to play through the same
    // thing now (it reports about the same delay, or none at all).
    function guessOutDelay() {
      const now = reportedDelaySec();
      try {
        const m = JSON.parse(localStorage.getItem(OUT_DELAY_KEY) || 'null');
        if (m && m.ms >= 0 && m.ms <= 800 && Math.abs(m.reported / 1000 - now) < 0.03) return m.ms / 1000;
      } catch (_) {}
      return now;
    }
    // → true when the song starts before everything is measured
    async function quickTiming() {
      const until = tapAt ? Math.max(performance.now(), tapAt + QUICK_WAIT_MS) : performance.now() + QUICK_WAIT_MS;
      while (!clockLocked && clockSamples.length < QUICK_CLOCK_PINGS && performance.now() < until) await new Promise(r => setTimeout(r, 10));
      if (elActive()) return false;
      if (outTimingForcedReported || outTimingK() !== null) return !clockLocked;
      guessedDelaySec = guessOutDelay();
      return true;
    }
    async function waitForTimingReady(maxMs) {
      const until = performance.now() + maxMs;
      const outputReady = () => elActive() || outTimingForcedReported || !audioCtx ||
        typeof audioCtx.getOutputTimestamp !== 'function' || audioCtx.state !== 'running' || outTimingK() !== null;
      const clockReady = () => clockLocked || !audioSock || !audioSock.connected;
      while (!(outputReady() && clockReady()) && performance.now() < until) {
        await new Promise(r => setTimeout(r, 25));
      }
    }

    function getOutputLatencySec() {
      // An <audio> element's position is already what is being heard.
      if (elActive()) return listenerOffsetSec;
      const l = (audioCtx && (audioCtx.outputLatency || audioCtx.baseLatency)) || 0;
      // Test build: cap raised from 0.4 to 0.8 s (same as the measured path);
      // car stereos and some Bluetooth speakers really do report 400+ ms.
      let base = (l > 0 && l < 0.8) ? l : 0;
      if (!outTimingForcedReported) {
        const m = measuredOutputDelaySec();
        if (m !== null) base = m;
        else if (guessedDelaySec !== null) base = guessedDelaySec;
      }
      // + the listener's own timing offset (v0.33.213+), which covers the
      // Bluetooth / car delay the browser can't see.
      return base + listenerOffsetSec;
    }

    // ---- Smooth correction (v0.33.204+) ----
    // Small drift is corrected by nudging the playback speed (at most
    // ±0.5%, ~9 cents of pitch — inaudible) until back in sync; only large
    // errors jump, and jumps are equal-power crossfades, never a hard cut.
    //
    // Position tracking with a variable rate: the rendered position is
    //   trackScheduledAtPositionSec + (ctx.now − trackScheduledAtAudioCtx) × currentRate
    // Every rate change re-anchors first (setSourceRate), and every new
    // source resets currentRate to 1 (new AudioBufferSourceNodes start at 1).
    let currentRate = 1.0;
    const RATE_MAX_DEV = 0.005;      // max ±0.5% speed change
    const RATE_GAIN = 0.1;           // speed offset per second of drift (50ms → 0.5%)
    const RATE_DEADBAND_MS = 2;      // closer than this: no proportional push (was 8)
    // Rate trim (beta.7): FPP's clock and each device's audio clock run at
    // slightly different speeds (measured ~0.017%), so with only a
    // proportional push every device drifted to the edge of the deadband and
    // sat there, and two devices could sit at opposite edges. The trim is a
    // slow integral term that learns that speed difference and plays at it
    // all the time, so the drift stays near 0. It's kept for the whole
    // session (reset in teardown, not between songs), only learns from
    // trustworthy readings under 40 ms, and is capped at ±0.1%.
    const RATE_TRIM_GAIN = 0.001;    // trim change per second, per second of drift
    const RATE_TRIM_MAX = 0.001;     // ±0.1%
    const RATE_TRIM_LEARN_MS = 40;
    const RATE_MIN_STEP = 0.00005;   // smallest speed change worth applying (0.005%)
    let rateTrim = 0;
    let rateTrimLastCtx = 0;
    const JUMP_THRESHOLD_MS = 150;   // farther than this: crossfade jump instead
    // Settle (cloud-link): in the checks right after a start, 30 ms or more
    // is fixed with a quick crossfade at once instead of 15-20 s of
    // speed nudging (an 84 ms start error at 0.5%). Needs at
    // least two fresh readings so one odd reading can't trigger it. After
    // the start checks, the normal rules apply again.
    const SETTLE_THRESHOLD_MS = 30;
    const START_GUESS_WAIT_MS = 1500;   // longest wait for a song's first real reading
    // Late settle (beta): for the first 10 s after a start, the running check
    // also fixes >= 30 ms at once (crossfade). A player that just opened has a
    // fresh audio output whose delay reading keeps settling for a few
    // seconds after the start; the start and the first checks use the early
    // reading, so they report 0 ms while the listener hears an echo, and the
    // speed nudge then needs ~20 s per 100 ms. Song changes on a long-running
    // output didn't have this. Max 3 per start, 2 s apart, >= 3 readings.
    const LATE_SETTLE_WINDOW_SEC = 10;
    const LATE_SETTLE_GAP_MS = 2000;
    const LATE_SETTLE_MAX = 3;
    let lateSettleUntilCtx = 0;
    let lateSettleCount = 0;
    function startCheckThreshold(est) {
      return (est && est.n >= 2 && est.newestAgeMs < 1500 && !elActive()) ? SETTLE_THRESHOLD_MS : JUMP_THRESHOLD_MS;
    }

    // ---- Sound from an <audio> element (Firefox on Android) ----
    // Firefox for Android plays Web Audio through a very small low-latency
    // buffer, and on some phones (seen on a Galaxy S24 Ultra; Chrome is fine
    // on the same phone) it keeps running dry: the song drops out for exactly
    // 1024 or 2048 samples, every few seconds. Each dropout also leaves the
    // phone that much behind the show, so the sync loop kept jumping to catch
    // up. <audio> elements use a large buffer there and don't have this
    // (Mozilla bug 2087144). So on Firefox for Android the song is HEARD from
    // an <audio> element, and the Web Audio copy keeps running silently: the
    // decorations that react to the music and the measuring tools still use it.
    // The sync logic is the same one; only where the position is read
    // (renderedPosAt) and the jump (crossfadeTo) use the element instead. If
    // the element can't play, the Web Audio copy is made audible again
    // (elFallBack).
    // No speed nudges here: every playbackRate change on a playing element
    // makes Firefox skip 10-20 ms of the song, and currentTime doesn't show
    // it (measured from recordings of its output: 190 ms off after a few
    // seconds of nudging, while the player read 0). At normal speed the two
    // clocks part by about 1 ms every 6 s, so instead a drift that stays over
    // EL_JUMP_MS is fixed with one crossfade, about once a song at most.
    // The element plays a WAV made from the decoded song, so the gain is
    // already in it and seeking is exact (an MP3 seek can be off by a lot).
    // ?ffout=0 turns this off, ?ffout=1 turns it on in any browser (testing).
    const spElOut = (() => {
      let q = null;
      try { q = new URLSearchParams(window.location.search).get('ffout'); } catch (_) {}
      if (q === '0' || isAppMode()) return false;
      if (q === '1') return true;
      const ua = navigator.userAgent || '';
      return /Android/i.test(ua) && /Firefox\//.test(ua);
    })();
    // With the screen off a page's own timers run once a second at most, and
    // lining a player up takes many short looks at where it is: a song that
    // started then was never heard, while the page said it was playing. A
    // worker's timers aren't slowed down. Without one, the page's own are used.
    const elClock = { w: null, tried: false, n: 0, jobs: new Map() };
    function elClockWorker() {
      if (elClock.tried) return elClock.w;
      elClock.tried = true;
      try {
        const src = 'var j={};onmessage=function(e){var d=e.data;if(d.off){clearInterval(j[d.id]);delete j[d.id];return;}'
          + 'if(d.every)j[d.id]=setInterval(function(){postMessage(d.id)},d.ms);else setTimeout(function(){postMessage(d.id)},d.ms);};';
        const u = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const w = new Worker(u);
        w.onmessage = (e) => { const job = elClock.jobs.get(e.data); if (!job) return; if (!job.every) elClock.jobs.delete(e.data); job.fn(); };
        // Not allowed here after all: hand what's waiting to the page's timers.
        w.onerror = () => {
          elClock.w = null;
          for (const [id, job] of elClock.jobs) {
            if (job.every) job.own = setInterval(job.fn, job.ms); else { elClock.jobs.delete(id); setTimeout(job.fn, job.ms); }
          }
        };
        elClock.w = w;
      } catch (_) { elClock.w = null; }
      return elClock.w;
    }
    function elSleep(ms) {
      return new Promise((done) => {
        const w = elClockWorker();
        if (!w) { setTimeout(done, ms); return; }
        const id = ++elClock.n;
        elClock.jobs.set(id, { fn: done, ms });
        w.postMessage({ id, ms });
      });
    }
    function elEvery(fn, ms) {   // returns what stops it
      const w = elClockWorker(), id = ++elClock.n, job = { fn, ms, every: true, own: null };
      elClock.jobs.set(id, job);
      if (w) w.postMessage({ id, ms, every: true }); else job.own = setInterval(fn, ms);
      return () => { elClock.jobs.delete(id); clearInterval(job.own); if (elClock.w) elClock.w.postMessage({ id, off: true }); };
    }
    const EL_POS_WINDOW_MS = 2000;   // readings kept for the position estimate
    const EL_JUMP_MS = 45;           // drift that gets fixed (instead of 150 ms + speed nudges)
    const EL_JUMP_AFTER_MS = 2000;   // ... once it has lasted this long
    const EL_JUMP_FADE_MS = 80;
    const EL_START_FADE_MS = 350;    // a song eases in
    const EL_ON_TIME_MS = 120;       // a gapless start this close is left to the drift check (early readings are noisy)
    // For the first seconds after play() the reported position wanders by
    // tens of ms while the sound itself is steady (measured), so small drift
    // is only believed after this long. Bigger errors are fixed right away.
    const EL_SETTLE_MS = 5000;
    const EL_OK_MS = 25;             // close enough: no second try while still silent
    const EL_TRIES = 3;
    let elFailed = false;            // element output gave up: Web Audio is heard
    let elShadowOut = null;          // last gain of the Web Audio song: 0 while the element is heard
    let elNow = null;                // the player being heard
    let elNext = null;               // the one being lined up, still silent
    let elGen = 0;                   // raised by elStop(): anything in progress gives up
    let elTimer = null;
    let elDriftSince = 0;            // when the drift went over EL_JUMP_MS
    let elSmallJumps = 0;            // small fixes this song: each one waits longer for the next
    // How much the settled position differs from the reading a line-up is
    // judged by, learned after each one, so the next lands where the settled
    // reading agrees (otherwise it could "fix" the same offset forever).
    let elBiasMs = 0, elBiasKnown = false;
    let elDuck = null;               // announcement dip, in audio-context time
    // Time from play() until the element's position really moves. Learned as
    // we go, so later starts and jumps land right the first time.
    let elStartLag = 0.08, elStartLagKnown = false;
    // The same for a gapless start, a player's very first play(). It can't
    // practise silently first, so it's learned on its own.
    let elFreshLag = 0.06, elFreshLagKnown = false;
    // Both are kept on the phone, so the first song of a visit is right too.
    const EL_STORE = 'sp_el_timing';
    if (spElOut) {
      try {
        const v = JSON.parse(localStorage.getItem(EL_STORE) || 'null');
        if (v && v.lag >= 0 && v.lag <= 0.8) { elStartLag = v.lag; elStartLagKnown = true; }
        if (v && v.fresh >= 0 && v.fresh <= 0.8) { elFreshLag = v.fresh; elFreshLagKnown = true; }
        if (v && Math.abs(v.bias) <= 120) { elBiasMs = v.bias; elBiasKnown = true; }
      } catch (_) {}
    }
    function elStore() {
      const v = { lag: +elStartLag.toFixed(3), bias: Math.round(elBiasMs) };
      if (elFreshLagKnown) v.fresh = +elFreshLag.toFixed(3);
      try { localStorage.setItem(EL_STORE, JSON.stringify(v)); } catch (_) {}
    }
    const elWavs = new Map();        // AudioBuffer -> Promise<blob URL>
    const elBase = new WeakMap();    // AudioBuffer -> where in the song its WAV begins (0 when absent)
    // Quick start: the first player gets a WAV of only the first piece, and
    // once the song is complete a second one takes over with a short crossfade.
    function elFromPiece(song, piece, startSec) {
      elWavs.set(song, elWav(piece)); elWavs.delete(piece); elBase.set(song, startSec);
    }
    const elTarget = () => {
      const e = estimateFppPosNow();
      return e ? e.pos - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000) + listenerOffsetSec : null;
    };
    async function elWholeSong(song, still) {
      const part = elWavs.get(song);
      elWavs.delete(song); elBase.delete(song);
      await elWav(song);
      for (let i = 0; i < 200 && still() && elActive(); i++) {
        if (currentBuffer === song && elNow && elNow.buffer === song) {
          if (!elNow.base) break;
          const to = elTarget();
          if (to !== null && !elNext) elJump(to);
        }
        await elSleep(150);
      }
      if (part) part.then((u) => setTimeout(() => URL.revokeObjectURL(u), 5000)).catch(() => {});
    }

    function elActive() { return spElOut && !elFailed; }
    function elSettled() {
      return !!(elNow && elNow.movingSince && performance.now() - elNow.movingSince > EL_SETTLE_MS);
    }
    function elLearnBias(driftMs) {
      if (!elNow || elNow.biasDone || !elSettled()) return;
      elNow.biasDone = true;
      const off = driftMs - elNow.landedMs;
      if (Math.abs(off) > 120) return;   // the show itself moved
      elBiasMs += elBiasKnown ? off / 2 : off;
      elBiasMs = Math.max(-120, Math.min(120, elBiasMs));
      elBiasKnown = true;
      elStore();
      vlog('element settled', { driftMs, landedMs: Math.round(elNow.landedMs), biasMs: Math.round(elBiasMs) });
    }

    // Decoded song -> 16-bit WAV blob URL, a second of sound at a time with
    // pauses, so the page doesn't freeze while a 4-minute song is written.
    function elWav(buffer) {
      if (elWavs.has(buffer)) return elWavs.get(buffer);
      const p = (async () => {
        const ch = Math.min(2, buffer.numberOfChannels), sr = buffer.sampleRate, len = buffer.length;
        const bytes = len * ch * 2;
        const head = new DataView(new ArrayBuffer(44));
        const str = (o, t) => { for (let i = 0; i < t.length; i++) head.setUint8(o + i, t.charCodeAt(i)); };
        str(0, 'RIFF'); head.setUint32(4, 36 + bytes, true); str(8, 'WAVE');
        str(12, 'fmt '); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, ch, true);
        head.setUint32(24, sr, true); head.setUint32(28, sr * ch * 2, true); head.setUint16(32, ch * 2, true); head.setUint16(34, 16, true);
        str(36, 'data'); head.setUint32(40, bytes, true);
        const parts = [head.buffer];
        const data = [];
        for (let c = 0; c < ch; c++) data.push(buffer.getChannelData(c));
        let sliceT0 = performance.now();
        for (let at = 0; at < len; at += sr) {
          const n = Math.min(sr, len - at);
          const out = new Int16Array(n * ch);
          for (let c = 0; c < ch; c++) {
            const d = data[c];
            for (let i = 0, o = c; i < n; i++, o += ch) {
              const v = d[at + i];
              out[o] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
            }
          }
          parts.push(out.buffer);
          if (performance.now() - sliceT0 > 12) {
            await elSleep(0);
            sliceT0 = performance.now();
          }
        }
        return URL.createObjectURL(new Blob(parts, { type: 'audio/wav' }));
      })();
      elWavs.set(buffer, p);
      p.catch(() => { if (elWavs.get(buffer) === p) elWavs.delete(buffer); });
      return p;
    }
    // Free the WAVs of songs that are neither playing nor next.
    function elPruneWavs(all) {
      const keep = new Set(all ? [] : decodedBufferCache.values());
      if (!all && currentBuffer) keep.add(currentBuffer);
      if (!all && spTail) keep.add(spTail.buffer);
      if (elReady && !keep.has(elReady.buffer)) { elDrop(elReady); elReady = null; }
      for (const [buf, p] of elWavs) {
        if (keep.has(buf)) continue;
        elWavs.delete(buf);
        p.then(u => URL.revokeObjectURL(u)).catch(() => {});
      }
    }

    // Position of an element. currentTime only moves every ~10-40 ms, and
    // nearly always reads a little OLD, so the most advanced of the recent
    // readings are the best estimate (same idea as estimateFppPosNow). The
    // top tenth is skipped: now and then one reads tens of ms ahead.
    // Readings are kept relative to the page clock (elPlayed).
    function elPlayed(p, t) { return (t - p.madeAt) / 1000; }
    function elSample(p) {
      const t = performance.now();
      const el = p.el;
      if (el.paused || el.seeking || el.ended) { p.readings.length = 0; p.movingSince = 0; return; }
      const c = el.currentTime + p.base;
      if (!p.movingSince) {
        if (c < p.startedAt + 0.03) return;   // play() called, sound not moving yet
        p.movingSince = t;
      }
      if (t - p.movingSince < 80) return;     // first moments are not settled
      p.readings.push({ t, d: c - elPlayed(p, t) });
      while (p.readings.length && t - p.readings[0].t > EL_POS_WINDOW_MS) p.readings.shift();
    }
    function elPosOf(p) {
      if (!p || !p.readings.length) return null;
      const d = p.readings.map(r => r.d).sort((a, b) => b - a);
      return d[Math.floor(d.length / 10)] + elPlayed(p, performance.now());
    }

    // Volume: this player's own fade x the song volume (mute, and the tools
    // that silence the song for a moment) x the dip under an announcement.
    function elDuckNow() {
      if (!elDuck || !audioCtx) return 1;
      const t = audioCtx.currentTime, k = elDuck;
      if (t < k.t0) return 1;
      if (t < k.t1) return 1 + (k.low - 1) * (t - k.t0) / (k.t1 - k.t0);
      if (t < k.t2) return k.low;
      if (t < k.t3) return k.low + (1 - k.low) * (t - k.t2) / (k.t3 - k.t2);
      elDuck = null;
      return 1;
    }
    function elApplyVolume(p) {
      const v = p.fade * (gainNode ? gainNode.gain.value : (isMuted ? 0 : 1)) * elDuckNow();
      try { p.el.volume = Math.max(0, Math.min(1, v)); } catch (_) {}
    }
    function elFade(p, to, ms) {
      const from = p.fade, t0 = performance.now(), id = (p.fadeId = (p.fadeId || 0) + 1);
      return new Promise((resolve) => {
        const step = () => {
          if (p.fadeId !== id) return resolve();
          const x = Math.min(1, (performance.now() - t0) / ms);
          p.fade = to > from
            ? from + (to - from) * Math.sin(x * Math.PI / 2)
            : to + (from - to) * Math.cos(x * Math.PI / 2);
          elApplyVolume(p);
          if (x >= 1) return resolve();
          elSleep(8).then(step);
        };
        step();
      });
    }
    function elDrop(p) {
      if (!p) return;
      p.fadeId = (p.fadeId || 0) + 1;
      try { p.el.onended = null; p.el.pause(); } catch (_) {}
      try { p.el.removeAttribute('src'); p.el.load(); } catch (_) {}
    }
    function elStop() {
      elGen++;
      if (elTimer && !(spTail && spTail.p)) { elTimer(); elTimer = null; }
      elDrop(elNow); elDrop(elNext);
      elNow = elNext = null;
      elDriftSince = 0; elSmallJumps = 0;
    }
    function elFallBack(why) {
      console.warn('[ShowPilot] element output failed (' + why + ') — using Web Audio');
      elStop();
      elFailed = true;
      if (elShadowOut) { try { elShadowOut.gain.value = 1; } catch (_) {} }
      try { spReportProblem('audio-element-failed', currentSequence, String(why).slice(0, 120)); } catch (_) {}
    }
    function elTick() {
      if (elNow) {
        elSample(elNow);
        elApplyVolume(elNow);
        // The phone paused it (a call, another app): carry on when allowed.
        // The sync loop then sees how far behind it is and jumps.
        if (elNow.el.paused && !elNow.el.ended && !userPaused && performance.now() - (elNow.retryAt || 0) > 2000) {
          elNow.retryAt = performance.now();
          try { const q = elNow.el.play(); if (q && q.catch) q.catch(() => {}); } catch (_) {}
        }
      }
      if (elNext) elSample(elNext);
      if (spTail && spTail.p) elApplyVolume(spTail.p);
    }
    // A silent player for this song. The next song's is made ahead, so it can
    // start at once.
    let elReady = null;
    async function elMake(buffer) {
      const base = elBase.get(buffer) || 0, url = await elWav(buffer);
      const el = new Audio();
      el.preload = 'auto';
      el.volume = 0;
      const p = { el, buffer, base, fade: 0, madeAt: performance.now(), readings: [], movingSince: 0, startedAt: 0, landedMs: 0, biasDone: false };
      const loaded = elWait(el, 'loadedmetadata', 8000);
      el.src = url;
      await loaded;
      return p;
    }
    function elMakeReady(buffer) {
      elMake(buffer).then((p) => {
        if (elReady) elDrop(elReady);
        elReady = null;
        if ([...decodedBufferCache.values()].includes(buffer) && buffer !== currentBuffer) elReady = p; else elDrop(p);
      }).catch(() => {});
    }
    async function elTake(buffer) {
      if (elReady && elReady.buffer === buffer) { const p = elReady; elReady = null; return p; }
      return elMake(buffer);
    }
    function elWait(el, event, ms) {
      return new Promise((resolve, reject) => {
        const off = () => { clearTimeout(t); el.removeEventListener(event, ok); el.removeEventListener('error', bad); };
        const ok = () => { off(); resolve(); };
        const bad = () => { off(); reject(new Error('media error ' + (el.error ? el.error.code : '?'))); };
        const t = setTimeout(() => { off(); reject(new Error(event + ' timed out')); }, ms);
        el.addEventListener(event, ok); el.addEventListener('error', bad);
      });
    }

    // Line up a new, silent player with target() (the song position that
    // should be heard right now, in seconds). quick: hand it over as soon as
    // it moves (a song start, nothing is playing yet) instead of checking
    // where it landed first. Resolves to the player, or null if cancelled.
    async function elLineUp(buffer, target, quick) {
      const gen = elGen;
      const p = await elTake(buffer);
      if (gen !== elGen) { elDrop(p); return null; }
      step('player');
      const el = p.el;
      elNext = p;
      if (!elTimer) elTimer = elEvery(elTick, 40);
      for (let attempt = 1; ; attempt++) {
        if (gen !== elGen) return null;
        // Aim a little ahead, then press play when the show gets there.
        const at = Math.max(0, target() + elStartLag + 0.12);
        if (at >= buffer.duration - 0.2) return null;
        p.readings.length = 0; p.movingSince = 0; p.startedAt = at;
        const seeked = elWait(el, 'seeked', 5000);
        el.currentTime = Math.max(0, at - p.base);
        await seeked;
        const waitMs = (at - target() - elStartLag) * 1000;
        if (waitMs > 1) await elSleep(waitMs);
        if (gen !== elGen) return null;
        // A busy page can get here late; don't mistake that for start lag.
        const lateMs = (target() + elStartLag - at) * 1000;
        await el.play();
        const need = quick && elStartLagKnown ? 1 : 6;
        const until = performance.now() + 4000;
        while (p.readings.length < need) {
          if (gen !== elGen) return null;
          if (performance.now() > until) throw new Error('no sound after play()');
          await elSleep(15);
        }
        const errMs = (elPosOf(p) - target()) * 1000 + elBiasMs;   // + ahead, - behind
        if (Math.abs(errMs) < 600) {
          const off = (errMs + lateMs) / 1000;
          elStartLag = Math.max(0, Math.min(0.8, elStartLag - (elStartLagKnown ? off / 2 : off)));
          elStartLagKnown = true;
        }
        vlog('element lined up', { attempt, errMs: Math.round(errMs), lateMs: Math.round(lateMs), startLagMs: Math.round(elStartLag * 1000) });
        p.landedMs = errMs;
        step('try ' + attempt + ' (' + Math.round(errMs) + ' off)');
        if (Math.abs(errMs) <= EL_OK_MS || attempt >= EL_TRIES || (quick && Math.abs(errMs) < EL_JUMP_MS)) return p;
        el.pause();
      }
    }

    // Right behind another song, with everything known (this phone's timing
    // and FPP's usual start delay): play it from its very first moment, heard
    // at once. Checked against the first real reading; only an error that would
    // really be heard is worth a jump. False: not possible, start it as usual.
    async function elStartOnTime(buffer, target, gen) {
      const est = estimateFppPosNow();
      if (!elBiasKnown || !est || est.guess === 'unknown') return false;
      if (!(elReady && elReady.buffer === buffer) || target() + elFreshLag > 0.2) return false;
      const p = await elTake(buffer);
      if (gen !== elGen) { elDrop(p); return true; }
      elNext = p;
      if (!elTimer) elTimer = elEvery(elTick, 40);
      // Too little notice for its first moment: start just after it.
      let at = target() + elFreshLag + 0.08;
      if (at < 0) at = 0;
      p.startedAt = at;
      // Seek even to 0: it wakes the player up. Without it, play() took
      // 120-280 ms instead of a steady 30-60.
      const seeked = elWait(p.el, 'seeked', 5000);
      p.el.currentTime = at;
      await seeked;
      if (gen !== elGen) return true;
      const waitMs = (at - target() - elFreshLag) * 1000;
      if (waitMs > 1) await elSleep(waitMs);
      if (gen !== elGen) return true;
      const lateMs = (target() + elFreshLag - at) * 1000;
      tailCut((at - target()) * 1000, 40);
      p.fade = 1;
      elNext = null; elNow = p;
      elApplyVolume(p);
      await p.el.play();
      const until = performance.now() + START_GUESS_WAIT_MS;
      for (let e; p.readings.length < 6 || ((e = estimateFppPosNow()) && e.guess);) {
        await elSleep(20);
        if (gen !== elGen || elNow !== p) return true;
        if (performance.now() > until) {
          if (!p.readings.length) throw new Error('no sound after play()');
          break;
        }
      }
      const errMs = (elPosOf(p) - target()) * 1000 + elBiasMs;
      p.landedMs = errMs;
      if (Math.abs(errMs) < 600) {
        const off = (errMs + lateMs) / 1000;
        elFreshLag = Math.max(0, Math.min(0.8, elFreshLag - off / (elFreshLagKnown ? 4 : 2)));
        elFreshLagKnown = true;
        elStore();
      }
      vlog('element started on time', { fromMs: Math.round(at * 1000), errMs: Math.round(errMs), lateMs: Math.round(lateMs), firstPlayLagMs: Math.round(elFreshLag * 1000) });
      if (Math.abs(errMs) > EL_ON_TIME_MS) elJump(target());
      return true;
    }

    // Quick start: heard as soon as the player moves, aimed with what this
    // phone learned before, instead of lining up in silence first (0.3 s a
    // try, more than one when it lands off). Where it landed is measured while
    // it plays, and a second player takes over in the right place if needed.
    // False: start it as usual.
    async function elStartSoon(buffer, target, gen) {
      const est = estimateFppPosNow();
      if (!est || est.guess) return false;
      const p = await elTake(buffer);
      if (gen !== elGen) { elDrop(p); return true; }
      step('player');
      if (!elTimer) elTimer = elEvery(elTick, 40);
      const at = Math.max(0, target() + elStartLag + 0.06);
      if (at >= buffer.duration - 0.2) { elDrop(p); return false; }
      elNext = p; p.startedAt = at;
      const seeked = elWait(p.el, 'seeked', 5000);
      p.el.currentTime = Math.max(0, at - p.base);
      await seeked;
      step('seeked');
      const waitMs = (at - target() - elStartLag) * 1000;
      if (waitMs > 1) await elSleep(waitMs);
      if (gen !== elGen) return true;
      const lateMs = (target() + elStartLag - at) * 1000;
      elNext = null; elNow = p; smoothedDriftMs = 0;
      await p.el.play();
      if (gen !== elGen) return true;
      elFade(p, 1, 120);
      tailCut(0, 120);
      const until = performance.now() + 4000;
      const moving = () => p.movingSince || p.el.currentTime + p.base >= at + 0.005;
      while (!moving()) {
        if (gen !== elGen) return true;
        if (performance.now() > until) throw new Error('no sound after play()');
        await elSleep(5);
      }
      noteFirstSound(0);
      while (p.readings.length < 6) {
        if (gen !== elGen || elNow !== p) return true;
        if (performance.now() > until) return true;   // it plays; the drift check does the rest
        await elSleep(20);
      }
      const errMs = (elPosOf(p) - target()) * 1000 + elBiasMs;
      p.landedMs = errMs;
      if (Math.abs(errMs) < 600) {
        const off = (errMs + lateMs) / 1000;
        elStartLag = Math.max(0, Math.min(0.8, elStartLag - (elStartLagKnown ? off / 2 : off)));
        elStartLagKnown = true;
        elStore();
      }
      vlog('element started soon', { errMs: Math.round(errMs), lateMs: Math.round(lateMs), startLagMs: Math.round(elStartLag * 1000) });
      tapSteps.push('landed ' + Math.round(errMs) + ' off');
      if (Math.abs(errMs) > EL_JUMP_MS) elJump(target());
      return true;
    }

    // Start a song at pos (what should be heard at page time atMs). It plays
    // silently first. FPP's first readings of a song are only guesses, so it's
    // checked against the first real one (they come at about half a second)
    // and moved if needed while nobody can hear it, and then it eases in.
    function elStart(buffer, pos, atMs) {
      elStop();
      const gen = elGen;
      const target = () => {
        const e = estimateFppPosNow();
        return e ? e.pos - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000) + listenerOffsetSec
          : pos + (performance.now() - atMs) / 1000;
      };
      (async () => {
        const until = atMs + START_GUESS_WAIT_MS;
        if (await elStartOnTime(buffer, target, gen)) return;
        if (gen !== elGen) return;
        if (quickStartOn && await elStartSoon(buffer, target, gen)) return;
        if (gen !== elGen) return;
        for (let round = 1; ; round++) {
          const p = await elLineUp(buffer, target, true);
          if (gen !== elGen) return;
          if (!p) { elDrop(elNext); elNext = null; return; }   // too close to the end
          for (let e; (e = estimateFppPosNow()) && e.guess && performance.now() < until;) {
            await elSleep(20);
            if (gen !== elGen) return;
          }
          const errMs = (elPosOf(p) - target()) * 1000 + elBiasMs;
          vlog('element start check', { round, errMs: Math.round(errMs) });
          if (Math.abs(errMs) >= EL_JUMP_MS && round < 3) { elDrop(p); continue; }
          p.landedMs = errMs;
          elNext = null; elNow = p;
          smoothedDriftMs = 0;
          elFade(p, 1, quickStartOn ? 150 : EL_START_FADE_MS);
          noteFirstSound(0);
          tailCut(0, EL_START_FADE_MS);
          return;
        }
      })().catch((e) => { if (gen === elGen) elFallBack(e && (e.name + ': ' + e.message)); });
    }
    // Jump to pos (what should be heard now): line up a second player in
    // silence while the first keeps playing, then a short crossfade.
    // Returns false if there is nothing to jump from or one is under way.
    function elJump(pos) {
      if (!elNow || elNext || !currentBuffer) return false;
      const gen = elGen, atMs = performance.now(), old = elNow;
      const target = () => pos + (performance.now() - atMs) / 1000;
      elNext = old;   // taken until elLineUp puts the new player here
      elLineUp(currentBuffer, target, false).then((p) => {
        if (gen !== elGen) return;
        if (!p) { if (elNext !== old) elDrop(elNext); elNext = null; return; }
        elNext = null; elNow = p;
        smoothedDriftMs = 0;
        if (audioCtx) lastCrossfadeAtCtx = audioCtx.currentTime;
        elFade(p, 1, EL_JUMP_FADE_MS);
        elFade(old, 0, EL_JUMP_FADE_MS).then(() => elDrop(old));
      }).catch((e) => {
        if (gen !== elGen) return;
        // The first player is still going: keep it, try again later.
        console.warn('[ShowPilot] element jump failed:', e && e.message);
        if (elNext && elNext !== old) elDrop(elNext);
        elNext = null;
      });
      return true;
    }

    function renderedPosAt(ctxTime) {
      if (elNow && elActive() && audioCtx) {
        const pos = elPosOf(elNow);
        if (pos !== null) return pos + (ctxTime - audioCtx.currentTime);
      }
      return trackScheduledAtPositionSec
        + Math.max(0, ctxTime - trackScheduledAtAudioCtx) * currentRate;
    }

    // ---- Live announcements (Speak live) ----
    // The show speakers say something over the show; phones that are
    // listening hear the same voice, lined up with THEIR copy of the song:
    // the server says where in the song the voice starts (voiceAtMs), and
    // we start it when our own playback reaches that point, so whatever
    // delay this phone uses for its speaker or car, the voice keeps the same
    // place in the song. With no song playing it comes with a server time
    // instead. The song dips on spDuck like on the speakers.
    // socket: liveAnnounceReady (fetch early), liveAnnounce (play),
    // liveAnnounceStop.
    const spAnnBuffers = new Map();   // id -> Promise<AudioBuffer|null>
    const spAnnPlaying = new Map();   // id -> { src, g }
    function spAnnFetch(ev) {
      if (!ev || !/^[a-f0-9]{16}$/.test(ev.id || '') || !/^\/api\/announce\/[a-f0-9]{16}\.mp3$/.test(ev.audio || '')) return null;
      if (!audioCtx) return null;
      if (!spAnnBuffers.has(ev.id)) {
        const ctx = audioCtx;
        spAnnBuffers.set(ev.id, fetch(ev.audio, { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then((ab) => (ab && audioCtx === ctx ? new Promise((res) => ctx.decodeAudioData(ab, res, () => res(null))) : null))
          .catch(() => null));
        while (spAnnBuffers.size > 6) spAnnBuffers.delete(spAnnBuffers.keys().next().value);
      }
      return spAnnBuffers.get(ev.id);
    }
    function spAnnReady(ev) {
      if (!audioCtx || panelMode === 'closed') return;
      spAnnFetch(ev);
    }
    async function spAnnPlay(ev) {
      if (!audioCtx || !spDuck || panelMode === 'closed' || audioCtx.state !== 'running') return;
      if (spAnnPlaying.has(ev.id)) return;
      const p = spAnnFetch(ev);
      if (!p) return;
      const buf = await p;
      if (!buf || !audioCtx || audioCtx.state !== 'running' || !spDuck) return;
      const now = audioCtx.currentTime;
      let when;
      if (typeof ev.voiceAtMs === 'number' && ev.song) {
        // Only over the same song (and only while it's actually playing here).
        if (!currentSource || !currentSequence || String(currentSequence).toLowerCase() !== String(ev.song).toLowerCase()) return;
        when = now + (ev.voiceAtMs / 1000 - renderedPosAt(now)) / (currentRate || 1);
      } else if (typeof ev.atServerMs === 'number') {
        when = now + (ev.atServerMs - (spNow() + clockOffset)) / 1000;
      } else return;
      let offset = 0;
      if (when < now + 0.02) { offset = now + 0.02 - when; when = now + 0.02; }
      if (offset >= buf.duration - 0.2) return;   // missed it
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const g = audioCtx.createGain();
      g.gain.value = isMuted ? 0 : 1;
      src.connect(g);
      g.connect(audioCtx.destination);
      const fd = Math.max(0.01, (Number(ev.fadeDownMs) || 0) / 1000);
      const fu = Math.max(0.01, (Number(ev.fadeUpMs) || 0) / 1000);
      const low = Math.max(0, Math.min(1, (Number(ev.duck) >= 0 ? Number(ev.duck) : 25) / 100));
      const end = when + (buf.duration - offset);
      try {
        const d = spDuck.gain;
        d.cancelScheduledValues(now);
        d.setValueAtTime(d.value, now);
        d.setValueAtTime(d.value, Math.max(now, when - fd));
        d.linearRampToValueAtTime(low, Math.max(now + 0.01, when));
        d.setValueAtTime(low, end);
        d.linearRampToValueAtTime(1, end + fu);
        elDuck = { t0: Math.max(now, when - fd), t1: Math.max(now + 0.01, when), t2: end, t3: end + fu, low };
      } catch (_) {}
      src.start(when, offset);
      spAnnPlaying.set(ev.id, { src, g });
      src.onended = () => { spAnnPlaying.delete(ev.id); try { g.disconnect(); } catch (_) {} };
      console.info('[ShowPilot] announcement at', when.toFixed(3), 'ctx sec' +
        (typeof ev.voiceAtMs === 'number' ? ', song ' + (ev.voiceAtMs / 1000).toFixed(2) + ' s (now ' + renderedPosAt(now).toFixed(2) + ' s)' : '') +
        (offset ? ' (joined ' + offset.toFixed(2) + ' s in)' : ''));
    }
    function spAnnounceStop(id) {
      for (const [k, v] of spAnnPlaying) {
        if (id && k !== id) continue;
        try { v.src.stop(); } catch (_) {}
        spAnnPlaying.delete(k);
      }
      if (audioCtx && spDuck && (!id || !spAnnPlaying.size)) {
        try {
          const now = audioCtx.currentTime;
          spDuck.gain.cancelScheduledValues(now);
          spDuck.gain.setValueAtTime(spDuck.gain.value, now);
          spDuck.gain.linearRampToValueAtTime(1, now + 0.3);
          if (elDuck) elDuck = { t0: now - 1, t1: now - 0.5, t2: now, t3: now + 0.3, low: elDuckNow() };
        } catch (_) {}
      }
    }
    function spAnnounceStopAll() { spAnnounceStop(null); spAnnBuffers.clear(); }

    // ---- Listeners' sync report (beta.18, lib/listen-reports.js) ----
    // Every 10 s while playing: this player's timing, for the owner's
    // Settings → Debug → Listeners' sync. Random id per page load; no
    // device id. Stops for good if the server doesn't know the route.
    const spListen = { session: Math.random().toString(36).slice(2, 10), last: 0, song: null, dead: false };
    function spListenReport(r) {
      if (spListen.dead || !r) return;
      const now = performance.now();
      if (r.song === spListen.song && now - spListen.last < 10000) return;
      spListen.last = now; spListen.song = r.song;
      const n = (v, d) => (typeof v === 'number' && isFinite(v) ? +v.toFixed(d || 0) : null);
      try {
        fetch('/api/listen-report', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
          body: JSON.stringify({
            player: 'web', session: spListen.session, state: 'playing',
            song: String(r.song || '').slice(0, 120), positionSec: n(r.heardSec, 2),
            driftMs: n(r.driftMs), speedPercent: n(r.speedPct, 3),
            osLatencyMs: n(r.latencyMs), hardwareTimestamps: r.timing === 'measured',
            outputPath: (elActive() ? 'audio-element' : 'web-audio') + (r.timing ? ' (' + r.timing + ')' : ''),
            listenerOffsetMs: n(r.listenerOffsetMs), showOffsetMs: n(r.showOffsetMs),
            routeType: null, clockRttMs: n(r.clockRttMs), muted: !!r.muted,
          }),
        }).then((res) => { if (res.status === 404) spListen.dead = true; }).catch(() => {});
      } catch (_) {}
    }
    // Lyrics (v0.33.290-beta.1+): while this phone is playing the song, the lyrics
    // follow what its speaker is saying right now (what's been played minus
    // the output delay), so words line up with the phone's own audio.
    window.__spListenPos = () => {
      try {
        if (!htmlAudio || !currentSource || userPaused || !currentSequence) return null;
        if (!audioCtx || audioCtx.state !== 'running') return null;
        return { sequence: currentSequence, sec: renderedPosAt(audioCtx.currentTime) - getOutputLatencySec() };
      } catch (_) { return null; }
    };
    window.__spLiveAnnounce = {
      ready: (ev) => { try { spAnnReady(ev || {}); } catch (_) {} },
      play: (ev) => { spAnnPlay(ev || {}).catch(() => {}); },
      stop: (ev) => { try { spAnnounceStop(ev && ev.id ? ev.id : null); } catch (_) {} },
    };

    function setSourceRate(rate) {
      if (!audioCtx || !currentSource) return;
      if (elActive()) {
        currentRate = 1.0;   // never nudged, see spElOut
        return;
      }
      const now = audioCtx.currentTime;
      if (now > trackScheduledAtAudioCtx) {
        trackScheduledAtPositionSec = renderedPosAt(now);
        trackScheduledAtAudioCtx = now;
      }
      currentRate = rate;
      try {
        currentSource.playbackRate.setValueAtTime(rate, now);
      } catch (_) {
        try { currentSource.playbackRate.value = rate; } catch (_) {}
      }
    }

    let _epCurves = null;
    function equalPowerCurves() {
      if (_epCurves) return _epCurves;
      const n = 64, up = new Float32Array(n), down = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1);
        up[i] = Math.sin(x * Math.PI / 2);
        down[i] = Math.cos(x * Math.PI / 2);
      }
      _epCurves = { up, down };
      return _epCurves;
    }

    // Jump the current track to targetPos (the position that should be
    // rendering at ctx "now") with an equal-power crossfade. Returns false
    // if there is nothing to crossfade.
    function crossfadeTo(targetPos) {
      if (!audioCtx || !currentBuffer || !currentSource || !currentSourceGain) return false;
      if (targetPos < 0 || targetPos >= currentBuffer.duration - 0.1) return false;
      if (elActive() && !elJump(targetPos)) return false;   // the silent copy follows below
      const FADE = 0.08;
      const now = audioCtx.currentTime;
      const LEAD = 0.04;                // lead so the whole fade is scheduled ahead (cloud-link: was 10 ms, too short for 20-40 ms render blocks)
      const t0 = now + LEAD;
      const startPos = targetPos + LEAD;
      vlog('crossfade', { from: renderedPosAt(now), to: targetPos, jumpMs: Math.round((targetPos - renderedPosAt(now)) * 1000), leadMs: Math.round(LEAD * 1000) });
      const { up, down } = equalPowerCurves();
      const oldNode = currentSource;
      const oldGain = currentSourceGain;

      const newNode = audioCtx.createBufferSource();
      newNode.buffer = currentBuffer;
      const newGain = audioCtx.createGain();
      try {
        newGain.gain.setValueAtTime(0, now);
        newGain.gain.setValueCurveAtTime(up, t0, FADE);
      } catch (_) {
        newGain.gain.setValueAtTime(0, t0);
        newGain.gain.linearRampToValueAtTime(1, t0 + FADE);
      }
      try {
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(oldGain.gain.value, now);
        oldGain.gain.setValueCurveAtTime(down, t0, FADE);
      } catch (_) {
        try {
          oldGain.gain.setValueAtTime(1, t0);
          oldGain.gain.linearRampToValueAtTime(0, t0 + FADE);
        } catch (_) {}
      }
      newNode.connect(newGain);
      newGain.connect(gainNode);
      newNode.start(t0, startPos);

      oldNode.onended = null;
      setTimeout(() => {
        try { oldNode.stop(); oldNode.disconnect(); } catch (_) {}
        try { oldGain.disconnect(); } catch (_) {}
      }, (LEAD + FADE) * 1000 + 50);

      trackScheduledAtAudioCtx = t0;
      trackScheduledAtPositionSec = startPos;
      currentRate = 1.0;
      lastCrossfadeAtCtx = now;
      currentSource = newNode;
      currentSourceGain = newGain;
      newNode.onended = () => {
        if (currentSource === newNode) {
          currentSource = null; currentSourceGain = null; songOver = currentBuffer ? currentBuffer.duration : 0;
          if (htmlAudio && htmlAudio._isWebAudio) htmlAudio.paused = true;
        }
      };
      return true;
    }
    // The same moment of the same song from the same buffer, in a new source:
    // used after more of the song came in (see loadQuick). Both play the same
    // samples, so an even crossfade is hardly heard (the position
    // can be half a millisecond off after speed corrections). False = not now.
    function renewSource() {
      if (!audioCtx || !currentBuffer || !currentSource || !currentSourceGain || elActive()) return false;
      const now = audioCtx.currentTime, FADE = 0.03, t0 = now + 0.06, pos = renderedPosAt(t0);
      if (now < trackScheduledAtAudioCtx + 0.2 || now < lastCrossfadeAtCtx + 0.4 || pos < 0) return false;
      if (pos >= currentBuffer.duration - 0.2) return true;
      const oldNode = currentSource, oldGain = currentSourceGain;
      const node = audioCtx.createBufferSource(), gain = audioCtx.createGain();
      node.buffer = currentBuffer; node.playbackRate.value = currentRate;
      gain.gain.setValueAtTime(0, now); gain.gain.setValueAtTime(0, t0); gain.gain.linearRampToValueAtTime(1, t0 + FADE);
      try { oldGain.gain.cancelScheduledValues(now); } catch (_) {}
      oldGain.gain.setValueAtTime(1, now); oldGain.gain.setValueAtTime(1, t0); oldGain.gain.linearRampToValueAtTime(0, t0 + FADE);
      node.connect(gain); gain.connect(gainNode);
      node.start(t0, pos);
      oldNode.onended = null;
      setTimeout(() => {
        try { oldNode.stop(); oldNode.disconnect(); } catch (_) {}
        try { oldGain.disconnect(); } catch (_) {}
      }, 250);
      trackScheduledAtAudioCtx = t0; trackScheduledAtPositionSec = pos;
      currentSource = node; currentSourceGain = gain;
      node.onended = () => {
        if (currentSource === node) {
          currentSource = null; currentSourceGain = null; songOver = currentBuffer ? currentBuffer.duration : 0;
          if (htmlAudio && htmlAudio._isWebAudio) htmlAudio.paused = true;
        }
      };
      return true;
    }
    // Same idea but for HTML5 re-seek correction (in wall-clock ms).
    let lastReseekAtMs = 0;

    // ---- UI handlers ----
    // When the audio distance gate is enabled (admin opt-in), tapping the
    // launcher triggers a fresh location verification before the player
    // opens. getFreshLocation forces a brand-new GPS reading every time,
    // so users who loaded the page elsewhere (or walked away after granting
    // earlier) can't bypass the radius check via cached coordinates.
    //
    // When the gate is disabled, the click opens the player directly — no
    // permission prompts, no GPS. Showrunners playing original or licensed
    // content shouldn't have to ask viewers for location just to listen.
    btn.onclick = async () => {
      // iOS Safari only allows an AudioContext to start unsuspended when
      // it's created (or resumed) synchronously inside a user-gesture
      // callback. This handler is async and later awaits a location
      // prompt (_ofVerifyLocationForAudio) before startup() ever runs —
      // by the time startup() creates `audioCtx`, the gesture window has
      // long closed and iOS hands back a permanently suspended context,
      // so audio never plays. Fix: construct it right here, still inside
      // the synchronous part of the click handler, and stash it for
      // startup() to pick up. (Credit: iPhone audio-blocked repro via
      // PR #17 from jddocea.)
      //
      // NOTE: this must NOT assign directly to `audioCtx` — setMode()
      // and applyShowNotPlaying() use `!audioCtx` to mean "startup()
      // hasn't run yet." Assigning here made them think it already had,
      // so startup() (which fetches audio and builds gainNode) never
      // fired on first open. Use the pending slot instead.
      if (!audioCtx && !_pendingGestureAudioCtx) {
        try {
          _pendingGestureAudioCtx = spNewAudioContext();
        } catch {}
      }
      if (_pendingGestureAudioCtx && _pendingGestureAudioCtx.state === 'suspended') {
        _pendingGestureAudioCtx.resume().catch(() => {});
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      // Re-assert on every tap, not just at module init — WebKit can
      // reset the session type back to "ambient" after an interruption
      // (phone call, Siri, another app grabbing audio focus). Cheap and
      // idempotent, so no harm in repeating it.
      if ('audioSession' in navigator) {
        try { navigator.audioSession.type = 'playback'; } catch {}
      }
      // Media Session anchor: an <audio> element must start inside a tap.
      try { spAnchorPlay(); } catch {}
      // If the show isn't currently playing, there's no audio to gate on.
      // Skip the location prompt entirely — just open the panel so the
      // user sees the "Show isn't playing" message. We'll ask for location
      // when it actually matters (when they tap to listen to real audio).
      if (_showNotPlaying) {
        setMode('open');
        return;
      }
      if (!boot.audioGateEnabled) {
        setMode('open');
        return;
      }
      const origIcon = btn.innerHTML;
      btn.innerHTML = '⏳';
      btn.disabled = true;
      try {
        const result = await window._ofVerifyLocationForAudio();
        if (!result.allowed) {
          window._ofShowGateModal(result.reason);
          spTellPhone();
          spListenEvent({ event: 'blocked' });
          return;
        }
        setMode('open');
      } finally {
        btn.innerHTML = origIcon;
        btn.disabled = false;
      }
    };
    minBtn.onclick = () => setMode('minimized');
    closeBtn.onclick = () => setMode('closed');
    minimizedPill.onclick = () => setMode('open');

    // {LISTEN_BUTTON} / any [data-showpilot-listen] (v0.33.265): a button in
    // the template's own text that does what the corner button does. It runs
    // the corner button's click handler inside the visitor's tap, which iOS
    // needs to start audio. Hidden (.sp-listen-unavailable) whenever the
    // corner button is: phone audio off, or waiting on the location check.
    document.addEventListener('click', (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-showpilot-listen]') : null;
      if (!t) return;
      e.preventDefault();
      if (panelMode === 'minimized') { setMode('open'); return; }
      if (panelMode === 'open') return;
      if (btn.onclick) btn.onclick();
    });

    function syncInlineListen() {
      const off = !boot.audioEnabled || btn.classList.contains('of-audio-gate-pending');
      document.querySelectorAll('[data-showpilot-listen]').forEach(el => {
        if (el.classList.contains('sp-listen-unavailable') !== off) el.classList.toggle('sp-listen-unavailable', off);
      });
    }
    try { new MutationObserver(syncInlineListen).observe(btn, { attributes: true, attributeFilter: ['class'] }); } catch (_) {}
    syncInlineListen();
    setInterval(syncInlineListen, 3000);
    playBtn.onclick = () => {
      // v0.33.246 (issue #33): a real Pause/Play toggle.
      // Pause: stop audio and stay stopped — userPaused blocks every
      // automatic restart path (song change, watchdog, show restart).
      // Play: clear the flag and force a fresh load so audio rejoins the
      // show at its LIVE position, not where the listener paused.
      // (Before this, Pause stopped audio and immediately re-synced, and
      // the 15s watchdog restarted it a few seconds later.)
      if (!userPaused && (currentSource || changingSong() || (htmlAudio && !htmlAudio.paused))) {
        userPaused = true;
        trackChangeToken++;   // a song about to start doesn't
        stopAudio();
        setKeepAwake(false); // paused on purpose: let the phone sleep
        trackChangeAt = 0;
        setLoading(false);
        setPlayIcon(false);
        statusEl.textContent = _pt('Paused');
        return;
      }
      // Already on its way: starting over would only make it take longer. The
      // tap still counts for a phone that needs one before it makes sound.
      if (!userPaused && loadingTimer) {
        if (audioCtx && audioCtx.state !== 'running') { try { audioCtx.resume().catch(() => {}); } catch (_) {} }
        return;
      }
      userPaused = false;
      setKeepAwake(true);
      if (_showNotPlaying) scheduleKeepAwakeStop();
      // Resume inside the tap so iOS allows it.
      if (audioCtx && audioCtx.state === 'suspended') {
        try { audioCtx.resume().catch(() => {}); } catch {}
      }
      currentSequence = null;   // treat as a new track: rebuild at live position
      trackRetryNotBefore = 0;
      statusEl.textContent = _pt('Loading audio…');
      setLoading(true);
      syncOnce();
    };
    muteBtn.onclick = () => {
      isMuted = !isMuted;
      // Apply to HTML5 audio element (the active playback path).
      if (htmlAudio) htmlAudio.muted = isMuted;
      // Also toggle the Web Audio gain node for any legacy code paths
      // that might still produce sound through it.
      if (gainNode) gainNode.gain.value = isMuted ? 0 : 1;
      muteBtn.style.color = isMuted ? '#ef4444' : 'rgba(255,255,255,0.75)';
      setMuteIcon(isMuted);
    };

    // ---- ShowPilot app bridge (v0.33.278-master.17) ----
    // Inside the ShowPilot phone app, the app defines window.ShowPilotApp
    // before this page loads and plays the synced audio itself. The page
    // keeps drawing its own player bar (decoration theme, custom color,
    // animations, two-row layout, minimize pill), so it looks exactly as the
    // show runner set it up, but nothing here makes sound: no AudioContext,
    // no song downloads, no sync loop, no mic, no location prompt. The bar
    // shows the app's status and its buttons send messages to the app.
    // Contract: docs/APP-BRIDGE.md in the ShowPilot-Mobile-Apps repo.
    function isAppMode() {
      return !!(window.ShowPilotApp && typeof window.ShowPilotApp.send === 'function');
    }
    const spApp = isAppMode() ? window.ShowPilotApp : null;
    // master.21: the app's music is audible (playing, not muted); gates the
    // live decorations, which the app feeds with levels (see liveFrame).
    let appLivePlaying = false;
    if (spApp) {
      let appStatus = null;
      let appTitle = null;
      let appArtist = null;
      const appSend = (msg) => { try { spApp.send(msg); } catch (_) {} };
      const appRender = (st) => {
        if (!st || typeof st !== 'object') return;
        appStatus = st;
        appLivePlaying = !!(st.active && st.playing && st.state === 'playing' && !st.muted);
        if (!st.active) {
          if (panelMode !== 'closed') setMode('closed');
          return;
        }
        if (panelMode === 'closed') setMode('open');
        applyDecoration(st.playerDecoration, st.playerDecorationAnimated !== false, st.playerCustomColor || '');
        const title = st.title || st.statusText || '';
        if (title !== appTitle) {
          appTitle = title;
          titleEl.textContent = title;
          setupMarquee(titleEl, titleWrap);
        }
        const artist = st.title ? (st.artist || '') : '';
        if (artist !== appArtist) {
          appArtist = artist;
          artistEl.textContent = artist;
          setupMarquee(artistEl, artistWrap);
        }
        setCover(st.imageUrl || '');
        statusEl.textContent = st.title ? (st.statusText || '') : '';
        if (driftEl) driftEl.textContent = st.driftText || '';
        setPlayIcon(!!st.playing);
        isMuted = !!st.muted;
        setMuteIcon(isMuted);
        muteBtn.style.color = isMuted ? '#ef4444' : 'rgba(255,255,255,0.75)';
        minimizedPill.querySelector('#of-listen-pill-text').textContent = st.title || 'Playing';
      };
      // Corner button and {LISTEN_BUTTON}: ask the app to (re)start. The
      // app runs the distance gate, so the button isn't held back waiting
      // for this page's own location check.
      btn.classList.remove('of-audio-gate-pending');
      btn.onclick = () => appSend({ type: 'listen' });
      playBtn.onclick = () => appSend({ type: (appStatus && appStatus.playing) ? 'pause' : 'resume' });
      muteBtn.onclick = () => appSend({ type: 'mute', muted: !isMuted });
      closeBtn.onclick = () => appSend({ type: 'stop' });
      // The app's own full player has car timing and delay measuring.
      const openAppPlayer = (e) => { if (e) e.stopPropagation(); appSend({ type: 'openPlayer' }); };
      if (ltBtn) {
        ltBtn.removeEventListener('click', ltOpen);
        ltBtn.addEventListener('click', openAppPlayer);
      }
      coverEl.style.cursor = 'pointer';
      coverEl.addEventListener('click', openAppPlayer);
      if (textCol) { textCol.style.cursor = 'pointer'; textCol.addEventListener('click', openAppPlayer); }
      window.addEventListener('showpilot-app:status', (e) => appRender(e.detail));
      // Live decorations: band levels of what the listener hears, each frame
      // due d ms from now (the app has already allowed for output delay and
      // the car's timing). Queued for liveFrame like analyser frames.
      window.addEventListener('showpilot-app:levels', (e) => {
        const frames = e.detail && e.detail.frames;
        if (!liveOn || !appLivePlaying || !Array.isArray(frames)) return;
        const now = performance.now();
        for (const f of frames) {
          if (f && Array.isArray(f.v) && f.v.length === liveEls.length) liveQueue.push([now + Math.max(0, +f.d || 0), f.v.map(Number)]);
        }
        if (liveQueue.length > 90) liveQueue.splice(0, liveQueue.length - 90);
      });
      // After the rest of this player code has run: rendering uses state
      // (decorations, padding) declared further down.
      setTimeout(() => {
        if (spApp.status) appRender(spApp.status);
        appSend({ type: 'ready', bridge: 1 });
      }, 0);
    }

    function setMode(mode) {
      if (mode === 'open' && panelMode === 'closed') { spOpened.at = performance.now(); spOpened.told = false; spTellPhone(); }
      panelMode = mode;
      // Sticky panel takes ~75px height — push body content up so sticky doesn't
      // cover footer content the user scrolls to. Restored when panel closes/minimizes.
      // v0.33.215: the optional two-row phone player is taller.
      document.body.style.paddingBottom = (mode === 'open') ? playerBodyPad() : '';
      if (mode === 'closed') {
        panel.style.display = 'none';
        panel.style.transform = 'translateY(100%)';
        minimizedPill.style.display = 'none';
        btn.style.display = 'flex';
        userPaused = false; // reopening the player starts fresh
        stopAudio();
        teardown();
      } else if (mode === 'open') {
        btn.style.display = 'none';
        minimizedPill.style.display = 'none';
        panel.style.display = 'block';
        // Force reflow then transition in
        void panel.offsetHeight;
        panel.style.transform = 'translateY(0)';
        // Skip audio init when the show isn't playing — there's nothing
        // to sync to, and starting audio + running the gate check would
        // cause syncOnce() to flip the gate latch and immediately hide
        // the panel we just opened. The applyShowNotPlaying transition
        // back to false will call startup() when the show resumes.
        if (!audioCtx && !_showNotPlaying) { tapAt = performance.now(); tapToSoundMs = null; tapSteps = []; startup(); }
      } else if (mode === 'minimized') {
        panel.style.transform = 'translateY(100%)';
        setTimeout(() => { panel.style.display = 'none'; }, 250);
        btn.style.display = 'none';
        minimizedPill.style.display = 'flex';
        // Audio keeps playing
      }
      // v0.33.207: lets the song progress bar move onto / off the player.
      try { window.dispatchEvent(new CustomEvent('showpilot:player-mode', { detail: { mode } })); } catch {}
    }

    // ---- Initialization (when panel first opens) ----
    // ---- Debug overlay ----
    // Add ?debug=1 to URL, or enable via admin Settings → Debug, to show sync details.
    // Shows: drift, FPP position, clockOffset, playbackRate, Socket.io latency.
    const debugMode = new URLSearchParams(window.location.search).get('debug') === '1'
      || !!(window.__SHOWPILOT__ && window.__SHOWPILOT__.debugOverlayEnabled);
    let debugEl = null;
    let lastSyncReportAt = 0;
    // A short label so devices can be told apart in the show's log.
    const syncReportDevice = (() => {
      const ua = navigator.userAgent || '';
      const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
        : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : 'Other';
      const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
      return `${os} ${br} #${Math.random().toString(36).slice(2, 6)}`;
    })();
    if (debugMode) {
      debugEl = document.createElement('div');
      debugEl.style.cssText = `
        position: fixed; top: 0; left: 0; right: 0; z-index: 99999;
        background: rgba(0,0,0,0.85); color: #0f0; font: 11px monospace;
        padding: 6px 8px; line-height: 1.6; pointer-events: none;
        white-space: pre;
      `;
      document.body.appendChild(debugEl);
    }

    // Quick start: what's playing, asked before the tap (once a song, and it
    // doesn't count as listening), so the tap needs only the music itself.
    // While the server has to decide who may listen (distance limit, most
    // phones at once), it says only the time and the position (`ask`), and the
    // song is asked for after the tap.
    let ahead = null, aheadFile = null, aheadAt = -1e9, startedAhead = false, aheadComing = null;
    // sentAt, gotAt: performance.now()
    function takeAhead(d, sentAt, gotAt) {
      const toSp = spNow() - performance.now();
      ahead = d && d.quickStart && d.playing && d.hasAudio && d.streamUrl && !d.audioGateBlocked ? d : null;
      if (!d) return;
      if (d.serverNowMs) clockAddSample(gotAt - sentAt, d.serverNowMs + (gotAt - sentAt) / 2 - (gotAt + toSp));
      // Where the show was just then: a first reading, before the live
      // connection is up. A song's first moments are only guesses, so not those.
      if (d.live && d.live.positionSec > 0.5 && !(audioSock && audioSock.connected) && !fppSamples.length) recordFppSample(d.live);
      if ((ahead || d.ask) && !pollTimer && (smallAudioOn = d.smallAudio === true)) opusFormat().catch(() => { opusWay = null; });
    }
    // Asked by the page itself while it was still loading (lib/viewer-renderer.js).
    if (window.__SP_PEEK && boot.audioQuickStart === true && !isAppMode()) {
      playsWhatIsAdded();
      aheadAt = window.__SP_PEEK.at;
      aheadComing = window.__SP_PEEK.p.then((x) => { if (x) { takeAhead(x.d, window.__SP_PEEK.at, x.t); aheadFile = ahead ? ahead.mediaName : x.d && x.d.ask && x.d.live ? x.d.live.filename : null; } }).catch(() => {}).then(() => { aheadComing = null; });
    }
    function lookAhead(file) {
      if (aheadFile === file || aheadComing || document.hidden || performance.now() - aheadAt < 3000) return;
      aheadFile = file; aheadAt = performance.now();
      playsWhatIsAdded();
      // Not every phone in the same moment when a song starts.
      setTimeout(async () => {
        try {
          const t0 = performance.now(), res = await fetch('/api/now-playing-audio?peek=1', { credentials: 'include' }), t1 = performance.now();
          takeAhead(await res.json(), t0, t1);
          if (ahead && ahead.mediaName !== file) { ahead = null; if (aheadFile === file) aheadFile = null; }
        } catch (_) { if (aheadFile === file) aheadFile = null; }
      }, Math.random() * (ahead ? 1500 : 200));
    }
    // That answer as of now, if the show is still playing that song.
    function aheadNow() {
      if (!ahead || (selectedLang && selectedLang !== 'default') || _showNotPlaying || _gateLatchedBlocked !== null) return null;
      const last = fppSamples[fppSamples.length - 1];
      if (!last || last.file !== ahead.mediaName || last.guess || !clockSamples.length) return null;
      const now = spNow() + clockOffset, age = (now - last.ts) / 1000;
      if (age > 4) return null;
      return Object.assign({}, ahead, { elapsedSec: last.p + Math.max(0, age), serverNowMs: now, livePosition: null });
    }
    // The finger is on the button: ask for the first piece now. A tap takes
    // about a tenth of a second.
    btn.addEventListener('pointerdown', async () => {
      const d = !audioCtx && !pollTimer ? aheadNow() : null;
      if (!d) return;
      const at = performance.now(), url = await songUrl(window.location.origin + d.streamUrl);
      if (performance.now() - at > 100) return;
      pieceAhead = askPiece(url, d.elapsedSec - (d.audioSyncOffsetMs || 0) / 1000 - 2);
      pieceAhead.p.catch(() => {});
    });

    async function startup() {
      if (isAppMode()) return; // the ShowPilot app plays the audio (app bridge)
      try {
        // Consume the AudioContext created synchronously in btn.onclick's
        // user-gesture window (iOS requires this — see comment there).
        // Falls back to constructing one here for callers that reach
        // startup() without going through that click handler (e.g. the
        // show-resumed path in applyShowNotPlaying) — those won't get
        // the iOS gesture benefit, but that's a pre-existing, documented
        // limitation, not something this fix needs to solve.
        if (_pendingGestureAudioCtx) {
          audioCtx = _pendingGestureAudioCtx;
          _pendingGestureAudioCtx = null;
        } else if (!audioCtx) {
          audioCtx = spNewAudioContext();
        }
        gainNode = audioCtx.createGain();
        gainNode.gain.value = isMuted ? 0 : 1;
        spDuck = audioCtx.createGain();
        spDuck.gain.value = 1;
        gainNode.connect(spDuck);
        // Firefox on Android: the song is heard from an <audio> element
        // (see spElOut), so this copy is silent unless that fails.
        elShadowOut = audioCtx.createGain();
        elShadowOut.gain.value = elActive() ? 0 : 1;
        spDuck.connect(elShadowOut);
        elShadowOut.connect(audioCtx.destination);
        // The phone stopped the sound while a song was playing (screen off,
        // a call, another app took the audio): report it (viewer problems).
        try {
          const ctxForWatch = audioCtx;
          ctxForWatch.addEventListener('statechange', () => {
            if (ctxForWatch !== audioCtx || userPaused || !currentSource) return;
            if (ctxForWatch.state === 'suspended' || ctxForWatch.state === 'interrupted') {
              const mins = audioStartedAtMs ? Math.round((Date.now() - audioStartedAtMs) / 60000) : 0;
              spReportProblem('audio-stopped', currentSequence, 'the phone paused the audio (' + ctxForWatch.state + ')'
                + (document.hidden ? ', screen off or app in background' : '') + (mins ? ', ' + mins + ' min into the song' : ''));
            }
          });
        } catch (_) {}
        // Android Chrome stops the speaker stream after a few seconds of
        // silence (the gap between songs) and restarts it when sound comes
        // back. A restarted stream plays late by an amount Chrome doesn't
        // report, and the switch makes the audio clock jump. A tiny constant
        // level (-80 dBFS DC, which speakers can't reproduce) means the
        // output is never silent, so the stream stays up all show.
        // The same source keeps the page awake with the screen off while
        // listening (see setKeepAwake). An earlier one is stopped first, so
        // a second startup() on the same context doesn't stack levels.
        if (keepAliveSrc) {
          try { keepAliveSrc.stop(); } catch (_) {}
          try { keepAliveSrc.disconnect(); } catch (_) {}
          keepAliveSrc = null;
        }
        if ((spFreshStreamOn() || spKeepAwakeOn()) && audioCtx.createConstantSource) {
          try {
            const keepAlive = audioCtx.createConstantSource();
            keepAlive.offset.value = SP_KEEPALIVE_QUIET;
            keepAlive.connect(audioCtx.destination);
            keepAlive.start();
            keepAliveSrc = keepAlive;
          } catch (_) {}
        }
        // Opened before the show starts: stay awake for a while so the
        // first song can start with the screen off.
        setKeepAwake(!userPaused);
        if (_showNotPlaying) scheduleKeepAwakeStop();
        // v0.33.203: log device-driven state changes (e.g. Android pausing
        // audio on a Bluetooth route/focus change) and try to recover.
        try {
          const ctxForState = audioCtx;
          ctxForState.addEventListener('statechange', () => {
            if (ctxForState !== audioCtx) return;
            console.log('[ShowPilot] audio context state:', ctxForState.state);
            if (ctxForState.state !== 'running' && ctxForState.state !== 'closed' && pollTimer) {
              ctxForState.resume().catch(() => armResumeOnTap());
            }
          });
        } catch (_) {}
        statusEl.textContent = 'Loading…';
        setLoading(true);

        // Hardware latency measurement removed — getOutputTimestamp() was
        // returning unreliable values (2000ms+) that destroyed sync.
        // Per-device calibration (localStorage sp_device_offset) handles
        // device latency instead.
        // v0.33.126: parallelize cold-start clock sync with audio fetch.
        // syncOnce() triggers handleTrackChange() which awaits a fetch+decode
        // — those can run while clock sync is still completing. Burst of 3
        // is enough at cold start (we re-burst with 5 once Socket.io is up).
        // Establish accurate clock offset BEFORE first sync poll. The first
        // poll's track-start timestamp uses clockOffset to compute initial
        // playback position; if clockOffset is wrong by 200ms here, every
        // viewer joining at the same time gets a different bias, and they
        // drift apart from each other. Burst sync up front prevents that.
        guessedDelaySec = null;
        // Tapped while the page's own question was still out: that answer is
        // the quickest one to come.
        if (aheadComing) await Promise.race([aheadComing, new Promise((ok) => setTimeout(ok, 1500))]);
        if (!audioCtx) return;
        const known = aheadNow();
        step(known ? 'known' : 'asking');
        const coldClockSync = known ? Promise.resolve() : syncClockBurst(3);
        if (known) {
          startedAhead = true; quickStartOn = true; smallAudioOn = known.smallAudio === true;
          lastSyncResponse = known;
          handleTrackChange(known);
        }
        // Don't await — let it resolve while syncOnce() and the subsequent
        // fetch/decode run in parallel. clockOffset will be set before any
        // code path that depends on it (start position calc happens after
        // decode, which always takes >>> 200ms on real devices).
        await syncOnce();
        // Belt-and-suspenders: ensure cold sync finished before we proceed
        // past the polling setup, in case syncOnce() returned synchronously
        // (e.g. show not playing path). Cheap if it already resolved.
        await coldClockSync;
        // Re-sync periodically: every second, or every ROUTINE_MS while the
        // live connection shows all is well (routineSync).
        pollTimer = setInterval(routineSync, 1000);
        // Drift correction loop (cheap — just compares client clock to expected)
        driftTimer = setInterval(updateDriftDisplay, 250);

        // Subscribe to live position updates from the server. The plugin
        // pushes "FPP is at position X.Y" via /api/plugin/position; the
        // server relays as a socket.io 'positionUpdate' event. We update
        // our anchor each time, giving us near-real-time speaker-accurate
        // sync without polling overhead. socket.io is shared with the
        // outer (queue/voting) scope; window.io() returns a singleton.
        try {
          if (window.io) {
            audioSock = window.io();

            // Re-sync clock via Socket.io now that connection is established.
            // Socket.io ping bypasses Cloudflare HTTP overhead for much better accuracy.
            // Clock lock + one ping a second while the player is open
            // (cloud-link; replaces a 5-ping burst and a 3-ping burst every
            // 30 s, which also piled up a new timer every time the player
            // was reopened).
            startClockMaintenance();

            // Persistent fppSyncPoint handler — resolves pending syncPoint
            // promises from handleTrackChange. Keyed by filename so concurrent
            // or rapid song changes each get their own resolver and don't
            // clobber each other.
            audioSock.on('fppSyncPoint', (msg) => {
              if (!msg || !msg.playing) return;
              recordFppSample(msg, 'syncPoint');
              // Do NOT update clockOffset here — msg.serverTimestamp is a one-way
              // timestamp with no RTT correction. Updating clockOffset from it
              // corrupts the accurate NTP burst estimate from syncClockBurst().
              // Resolve the pending promise for this specific filename
              if (msg.filename && window._pendingSyncPointResolvers &&
                  typeof window._pendingSyncPointResolvers[msg.filename] === 'function') {
                window._pendingSyncPointResolvers[msg.filename](msg);
                delete window._pendingSyncPointResolvers[msg.filename];
              }
              window._lastSyncPoint = msg;
            });
            audioSock.on('positionUpdate', (msg) => {
              if (!msg || !msg.sequence) return;
              if (currentSequence && msg.sequence !== currentSequence) return;
              livePosition = {
                sequence: msg.sequence,
                position: msg.position,
                updatedAt: msg.updatedAt,
              };
            });

            // FPP live position from daemon WebSocket — use this for
            // playbackRate drift correction so phones track FPP's speakers.
            audioSock.on('fppPosition', (msg) => {
              onFppLiveEvent(msg);
              if (!msg || !msg.playing || !msg.filename || !msg.serverTimestamp) return;

              // v0.33.202: no clockOffset update here. msg.serverTimestamp is a
              // one-way timestamp; nudging clockOffset toward it made phones
              // gradually ignore the message's travel time (steady lag).
              // Only syncClockBurst() sets clockOffset.
              recordFppSample(msg);
              if (boot.audioQuickStart === true) lookAhead(msg.filename);

              // Always update fppStatus regardless of pause state —
              // needed for syncPoint seek calculation even before play()
              fppStatus = {
                positionSec: msg.positionSec,
                serverTimestamp: msg.serverTimestamp,
                arrivedAt: Date.now(),
                filename: msg.filename,
              };
            });
          }
        } catch (e) {
          console.warn('[ShowPilot] could not subscribe to position updates:', e);
        }

        // ============================================================
        // Audio gate — continuous proximity enforcement (v0.18.15+)
        // ============================================================
        // Two layers, both copyright safeguards:
        //
        //   1. CONTINUOUS — navigator.geolocation.watchPosition() fires
        //      whenever the device's GPS subscription updates (typically
        //      every few seconds when moving, less when stationary). On
        //      each update, compute distance to the show. If outside the
        //      radius, kick out immediately. This is the fast cutoff that
        //      catches users who walk/drive away mid-playback.
        //
        //   2. PERIODIC — every 5 minutes, do a full server-side re-check
        //      via verifyLocationForAudio(). This catches things the
        //      continuous watcher can't: tampered clients (DevTools-
        //      disabled watcher), GPS outages where the watcher stops
        //      firing, and server-side state changes (admin turned the
        //      gate off, control mode changed, etc).
        //
        // Both layers only run when boot.audioGateEnabled is true. Without
        // an enabled gate, the player does no location checks at all.
        // ============================================================
        if (boot.audioGateEnabled) {
          // (1) Continuous watcher — only set up if we have show coords
          // from the boot bundle. We need them to compute distance
          // client-side. If they're missing (older server, gate enabled
          // without coords configured), fall back to the periodic check
          // alone — better than nothing.
          // App listing with a rounded location (audioGateServerWatch): the
          // page carries no show coordinates, so the watcher asks the server
          // whether this position is in range (at most every 30 seconds).
          const gateHasCoords =
            typeof boot.audioGateLatitude === 'number' &&
            typeof boot.audioGateLongitude === 'number' &&
            typeof boot.audioGateRadiusMiles === 'number';
          let serverWatchLastMs = 0;
          let serverWatchBusy = false;
          if ((gateHasCoords || boot.audioGateServerWatch === true) && 'geolocation' in navigator) {
            try {
              watchPositionId = navigator.geolocation.watchPosition(
                (pos) => {
                  // Grace period: ignore the FIRST 30 seconds of watcher
                  // updates after audio starts. The first watchPosition
                  // callback often fires with a stale cached location
                  // from BEFORE the user reached the show — but the
                  // click-time fresh-location check already proved they
                  // were in range, so honor that. After 30 seconds the
                  // watcher's positions should be fresh.
                  if (audioStartedAtMs === 0) return;  // not playing yet
                  if (Date.now() - audioStartedAtMs < 30 * 1000) {
                    // During grace period, still record liveness so the
                    // periodic server re-check can skip — the click-time
                    // check already verified, no need to re-verify so soon.
                    lastWatcherInRangeMs = Date.now();
                    return;
                  }

                  if (!gateHasCoords) {
                    if (serverWatchBusy || Date.now() - serverWatchLastMs < 30 * 1000) return;
                    serverWatchBusy = true;
                    serverWatchLastMs = Date.now();
                    fetch('/api/visual-config?lat=' + encodeURIComponent(pos.coords.latitude) +
                          '&lng=' + encodeURIComponent(pos.coords.longitude), { credentials: 'include' })
                      .then((r) => (r.ok ? r.json() : null))
                      .then((data) => {
                        if (!data) return; // server hiccup: the periodic check still runs
                        if (data.audioGateBlocked) {
                          stopAudio();
                          applyAudioGateState(
                            true,
                            data.audioGateReason || 'Audio is only available to listeners present at the show.',
                            'proximity'
                          );
                          statusEl.textContent = 'Audio stopped — you have moved away from the show.';
                        } else {
                          lastWatcherInRangeMs = Date.now();
                          liftProximityLatch();
                        }
                      })
                      .catch(() => {})
                      .then(() => { serverWatchBusy = false; });
                    return;
                  }
                  const dist = haversineMiles(
                    pos.coords.latitude,
                    pos.coords.longitude,
                    boot.audioGateLatitude,
                    boot.audioGateLongitude
                  );
                  if (dist > boot.audioGateRadiusMiles) {
                    // Out of range — tear down audio immediately. Pass
                    // 'proximity' as the latch category so the user can
                    // come back later and have the button auto-reveal
                    // (one-tap resume) without needing a refresh.
                    stopAudio();
                    applyAudioGateState(
                      true,
                      'Audio is only available to listeners present at the show.',
                      'proximity'
                    );
                    statusEl.textContent =
                      'Audio stopped — you have moved away from the show.';
                  } else {
                    // In range — record this so the periodic server check
                    // can skip itself. As long as the watcher is alive and
                    // reporting in-range, the server doesn't need to be
                    // re-asked the same question.
                    lastWatcherInRangeMs = Date.now();
                    // If we were proximity-latched (user walked away and
                    // is now back), lift the latch so the launcher button
                    // reappears. liftProximityLatch is a no-op for any
                    // other latch state, so this is safe to call on
                    // every in-range update.
                    liftProximityLatch();
                  }
                },
                (err) => {
                  // Watcher errors are non-fatal — the periodic server
                  // re-check below will still fire. Log for debugging.
                  if (window.console && console.warn) {
                    console.warn('[audio-gate] watchPosition error:', err.message || err);
                  }
                },
                {
                  // Coarse positioning is fine — we're checking "within
                  // half a mile?" not "within 5 meters?" Setting
                  // enableHighAccuracy: false saves significant battery
                  // since the device can use cell-tower / Wi-Fi positioning
                  // instead of waking the GPS chip continuously.
                  enableHighAccuracy: false,
                  // No maximumAge cap on the watcher — let the browser
                  // batch positions however it wants. If the user is
                  // stationary, fewer updates is correct.
                  // No timeout — watchPosition shouldn't error on slow
                  // fixes, it just doesn't fire until it has one.
                }
              );
            } catch (e) {
              // Browser threw on watchPosition setup — extremely rare,
              // but don't let it break audio playback.
              if (window.console && console.warn) {
                console.warn('[audio-gate] watchPosition setup failed:', e.message || e);
              }
            }
          }

          // (2) Periodic server re-check — fallback layer for cases the
          // continuous watcher can't handle. Now smart: skips itself when
          // the watcher has confirmed the user is in range within the
          // last 6 minutes. The watcher is already doing the work — re-
          // asking the server would just burn battery (waking GPS for
          // getCurrentPosition with maximumAge: 0) and bandwidth for no
          // security benefit.
          //
          // The 6-minute threshold is intentionally larger than this
          // interval (5 min) to handle small timing drift. If the
          // watcher reported "in range" at minute 4:55 and we run at
          // minute 5:00, that's only 5 seconds of staleness — still
          // fresh enough to trust.
          //
          // What does this actually catch?
          //   - Tampered client (DevTools-killed watcher). lastWatcherInRangeMs
          //     stays stale, so the periodic check fires and uses
          //     getFreshLocation to verify directly with the server.
          //   - Watcher silently dead due to GPS chip outage or browser
          //     bug. Same path: stale liveness → periodic check fires.
          //
          // What does this NOT need to catch?
          //   - Admin disabled the gate / show turned off. The 5-second
          //     /api/visual-config poll above already handles those —
          //     server returns audioGateBlocked=true, applyAudioGateState
          //     fires the showpilot:audio-gate-blocked event, audio
          //     stops within seconds. Independent mechanism.
          locationVerifyTimer = setInterval(async () => {
            const watcherFreshMs = Date.now() - lastWatcherInRangeMs;
            if (lastWatcherInRangeMs > 0 && watcherFreshMs < 6 * 60 * 1000) {
              // Watcher is alive and confirmed in-range recently. Skip
              // the server round trip.
              return;
            }
            const result = await window._ofVerifyLocationForAudio();
            if (!result.allowed) {
              stopAudio();
              // Categorize as 'proximity' — this fallback path exists
              // SPECIFICALLY to catch dead-watcher scenarios where the
              // user is likely out of range. A server-side block reason
              // (admin disabled show) gets surfaced through the 5-second
              // /api/visual-config poll independently. Keeping this as
              // 'proximity' preserves the auto-recover-on-return behavior
              // even when the fallback fires before the watcher does.
              applyAudioGateState(
                true,
                result.reason || 'Audio is no longer available.',
                'proximity'
              );
              statusEl.textContent = result.reason || 'Audio gate triggered.';
              setLoading(false);
            }
          }, 5 * 60 * 1000);
        }
      } catch (err) {
        statusEl.textContent = 'Audio unavailable: ' + err.message;
        setLoading(false);
      }
    }

    function teardown() {
      setLoading(false);
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (driftTimer) { clearInterval(driftTimer); driftTimer = null; }
      stopClockMaintenance();
      if (locationVerifyTimer) { clearInterval(locationVerifyTimer); locationVerifyTimer = null; }
      // Release the GPS subscription so the device can put the GPS chip
      // back to sleep. clearWatch is a no-op for null IDs but the guard
      // keeps the code symmetric with the other clearInterval calls.
      if (watchPositionId !== null) {
        try { navigator.geolocation.clearWatch(watchPositionId); } catch {}
        watchPositionId = null;
      }
      audioStartedAtMs = 0;
      lastWatcherInRangeMs = 0;

      // Clear a proximity latch on teardown — but only proximity, not
      // server. Reasoning:
      //
      // teardown() runs when the user closes the panel via the X button.
      // That's an explicit "I'm done with audio" signal. If they later
      // tap the launcher, the click-time fresh-location check is the
      // authoritative gate — they get blocked then if still out of range.
      //
      // BUT — if they were proximity-latched at the moment they closed
      // the panel, AND we keep the watcher dead (above), they have no
      // way to ever re-engage: the launcher button is hidden by the
      // latch's CSS class, so they can't even tap it. Clearing the
      // proximity latch here unblocks the launcher; if they're still
      // out of range, the click-time check still rejects them, so this
      // is safe.
      //
      // The 'server' latch (admin disabled show, etc.) is preserved
      // through teardown. Its purpose — preventing auto-resume after
      // an admin toggle — applies regardless of whether the panel was
      // closed in between.
      if (_gateLatchedBlocked === 'proximity') {
        _gateLatchedBlocked = null;
        const btn = document.getElementById('of-listen-btn');
        if (btn) btn.classList.remove('of-audio-gate-pending');
      }

      if (pendingStartTimeout) { clearTimeout(pendingStartTimeout); pendingStartTimeout = null; }
      if (keepAwakeStopTimer) { clearTimeout(keepAwakeStopTimer); keepAwakeStopTimer = null; }
      keepAliveSrc = null;
      try { spAnchorStop(); } catch (_) {}
      try { spAnnounceStopAll(); } catch (_) {}
      if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; gainNode = null; spDuck = null; elShadowOut = null; }
      try { tailDrop(); nextSong = null; knownStart = null; elStop(); elPruneWavs(true); elDuck = null; } catch (_) {}
      rateTrim = 0; rateTrimLastCtx = 0;
      currentBuffer = null;
      // Buffers were decoded for the context just closed; free the memory.
      decodedBufferCache.clear();
      prefetchInFlight.clear();
      prefetchRetryAt.clear();
      currentStreamKey = null;
      nextStreamKey = null;
      currentSequence = null;
      currentMediaName = null;
      currentTrackMediaName = null;
    }

    // ---- Clock lock (cloud-link, NTP-style time sync) ----
    // Offset between this page's clock (spNow) and the server's clock, which
    // FPP positions are stamped in. Each sample: t1 sent, server stamps
    // t2/t3, t4 received; offset = ((t2-t1)+(t3-t4))/2, error <= rtt/2 and
    // usually far less on the quickest round trips.
    //  - LOCK: 25 pings spaced 30 ms apart (~0.8 s) when the player connects,
    //    reconnects or the page wakes. Spaced, not all at once: pings fired
    //    together queue behind each other and all see the same moment of the
    //    network, so the "best" of them is no better than the rest.
    //  - KEEP: then one ping per second, forever.
    //  - ESTIMATE: from the last 60 s of samples, the quickest 20% (at least
    //    5) by round trip; their median offset. A slow or lopsided round trip
    //    never wins, so a busy moment on the connection can't move the clock.
    // Replaces bursts of 3-5 simultaneous pings every 30 s on Date.now().
    const CLOCK_LOCK_PINGS = 25;
    const CLOCK_LOCK_SPACING_MS = 30;
    const CLOCK_KEEP_EVERY_MS = 1000;
    const CLOCK_WINDOW_MS = 60000;
    let clockSamples = [];          // { rtt, offset, at } — at = spNow()
    let clockBestRttMs = null;      // round trip of the best sample in use
    let clockSampleCount = 0;       // samples used for the current estimate
    let lastClockSyncAt = 0;        // spNow() of the last estimate (0 = none yet)
    let clockLocked = false;
    let clockKeepTimer = null;
    let clockLockRun = 0;
    let clockSockBound = null;
    const clockPending = new Map(); // t1 → { resolve, timer }

    // Wall clock minus page clock at the last sample. If it has moved a lot
    // since, the page clock paused (device asleep) and the old samples no
    // longer describe it. Otherwise they're still good and are kept.
    let clockGapRef = null;
    function clockPagePaused() {
      return clockGapRef !== null && Math.abs((Date.now() - spNow()) - clockGapRef) > 50;
    }
    function clockAddSample(rtt, offset) {
      if (!(rtt >= 0) || rtt > 5000 || !Number.isFinite(offset)) return;
      const now = spNow();
      clockGapRef = Date.now() - now;
      clockSamples.push({ rtt, offset, at: now });
      clockSamples = clockSamples.filter(s => now - s.at <= CLOCK_WINDOW_MS);
      if (clockSamples.length > 200) clockSamples.splice(0, clockSamples.length - 200);
      clockEstimate();
    }
    function clockEstimate() {
      if (!clockSamples.length) return;
      const byRtt = clockSamples.slice().sort((a, b) => a.rtt - b.rtt);
      const keep = byRtt.slice(0, Math.max(Math.min(5, byRtt.length), Math.ceil(byRtt.length * 0.2)));
      const offs = keep.map(s => s.offset).sort((a, b) => a - b);
      const mid = Math.floor(offs.length / 2);
      const est = offs.length % 2 ? offs[mid] : (offs[mid - 1] + offs[mid]) / 2;
      const prev = clockOffset;
      clockOffset = est;
      clockBestRttMs = byRtt[0].rtt;
      clockSampleCount = keep.length;
      lastClockSyncAt = spNow();
      if (clockLocked && Math.abs(est - prev) > 5) {
        console.log('[ShowPilot] clock moved', Math.round(est - prev), 'ms → offset', Math.round(est), 'ms (best rtt', Math.round(clockBestRttMs), 'ms)');
      }
    }
    function onClockReply(msg) {
      if (!msg || msg.t1 == null) return;
      const p = clockPending.get(String(msg.t1));
      if (!p) return;
      clockPending.delete(String(msg.t1));
      clearTimeout(p.timer);
      const t4 = spNow();
      p.resolve({ rtt: t4 - msg.t1, offset: ((msg.t2 - msg.t1) + (msg.t3 - t4)) / 2 });
    }
    function bindClockSocket() {
      if (!audioSock || clockSockBound === audioSock) return;
      clockSockBound = audioSock;
      audioSock.on('timesync', onClockReply);
      // A new connection may take a different path: start over.
      // A reconnect doesn't change the clocks: keep the samples (quick ones
      // still win) unless the page clock paused while disconnected.
      audioSock.on('connect', () => { if (clockPagePaused()) clockSamples = []; lockClock(); });
    }
    function clockPing() {
      return new Promise((resolve) => {
        if (!audioSock || !audioSock.connected) return resolve(null);
        const t1 = spNow();
        const timer = setTimeout(() => { clockPending.delete(String(t1)); resolve(null); }, 2000);
        clockPending.set(String(t1), { resolve, timer });
        try { audioSock.emit('timesync', { t1 }); } catch (_) { clearTimeout(timer); clockPending.delete(String(t1)); resolve(null); }
      }).then((s) => { if (s) clockAddSample(s.rtt, s.offset); return s; });
    }
    async function lockClock() {
      const run = ++clockLockRun;
      clockLocked = false;
      for (let i = 0; i < CLOCK_LOCK_PINGS; i++) {
        if (run !== clockLockRun) return;
        clockPing();
        await new Promise(r => setTimeout(r, CLOCK_LOCK_SPACING_MS));
      }
      await new Promise(r => setTimeout(r, 400)); // let the last replies land
      if (run !== clockLockRun) return;
      clockLocked = true;
      if (spVerbose && clockSamples.length) {
        const r = clockSamples.map(x => x.rtt).sort((a, b) => a - b);
        const o = clockSamples.map(x => x.offset).sort((a, b) => a - b);
        vlog('clock samples', { n: r.length, rttMin: Math.round(r[0]), rttMedian: Math.round(r[r.length >> 1]), rttMax: Math.round(r[r.length - 1]),
          offsetMin: Math.round(o[0]), offsetMax: Math.round(o[o.length - 1]) });
      }
      console.log('[ShowPilot] clock locked: offset', Math.round(clockOffset), 'ms, best rtt',
        clockBestRttMs === null ? 'n/a' : Math.round(clockBestRttMs) + ' ms', '(' + clockSampleCount + ' of ' + clockSamples.length + ' samples)');
    }
    function onClockWake() {
      if (document.hidden || !clockKeepTimer) return;
      // Only start over if the page clock actually paused while asleep.
      // Throwing away good samples left the estimate on the first few slow
      // replies and made it wander 20-40 ms until the lock finished.
      if (clockPagePaused()) clockSamples = [];
      lockClock();
    }
    function startClockMaintenance() {
      bindClockSocket();
      if (clockKeepTimer) return;
      lockClock();
      clockKeepTimer = setInterval(() => { if (clockLocked) clockPing(); }, CLOCK_KEEP_EVERY_MS);
      document.addEventListener('visibilitychange', onClockWake);
      window.addEventListener('online', onClockWake);
    }
    function stopClockMaintenance() {
      if (clockKeepTimer) { clearInterval(clockKeepTimer); clockKeepTimer = null; }
      clockLockRun++;
      document.removeEventListener('visibilitychange', onClockWake);
      window.removeEventListener('online', onClockWake);
    }

    // Quick start: be ready before the tap. The page's own connection gets
    // the show's position twice a second anyway, so from page load on the
    // readings are kept and the clock is compared (8 small messages, then one
    // every 15 s while the page is in view). The player's own connection
    // takes over once it's up.
    (function warmTiming() {
      if (boot.audioQuickStart !== true || !boot.audioEnabled || isAppMode()) return;
      let bound = null, sent = new Map();
      const playerHasIt = () => !!(audioSock && audioSock.connected);
      const ping = () => { if (!pageSock || !pageSock.connected || playerHasIt()) return; const t1 = spNow(); sent.set(String(t1), t1); if (sent.size > 20) sent.delete(sent.keys().next().value); pageSock.emit('timesync', { t1 }); };
      const burst = (n) => { for (let i = 0; i < n; i++) setTimeout(ping, i * 100); };
      const wake = () => { if (document.hidden || playerHasIt()) return; if (clockPagePaused()) clockSamples = []; burst(5); };
      (function bind() {
        if (pageSock && pageSock !== bound) {
          bound = pageSock;
          bound.on('timesync', (m) => {
            if (!m || !sent.delete(String(m.t1))) return;
            const t4 = spNow(); clockAddSample(t4 - m.t1, ((m.t2 - m.t1) + (m.t3 - t4)) / 2);
          });
          bound.on('fppPosition', (m) => { if (playerHasIt()) return; recordFppSample(m); if (m && m.playing && m.filename) lookAhead(m.filename); });
          bound.on('fppSyncPoint', (m) => { if (!playerHasIt()) recordFppSample(m, 'syncPoint'); });
          bound.on('connect', wake);
          if (bound.connected) burst(8);
        }
        if (!bound) setTimeout(bind, 300);
      })();
      document.addEventListener('visibilitychange', wake);
      setInterval(() => { if (!document.hidden) ping(); }, 15000);
    })();

    // Kept for callers: before the socket is up (cold start) this measures
    // over HTTP into the same sample pool; once the socket is up it locks.
    // HTTP samples have long round trips and drop out of the estimate as
    // soon as quicker socket samples arrive.
    async function syncClockBurst(burstSize = 5) {
      if (audioSock && audioSock.connected) {
        bindClockSocket();
        return lockClock();
      }
      let clockOk = 0, clockErr = '';
      for (let i = 0; i < burstSize; i++) {
        const t0 = spNow();
        try {
          const r = await fetch('/api/time', { credentials: 'include', cache: 'no-store' });
          const t1 = spNow(); // headers in, before parsing
          const data = await r.json();
          if (typeof data.t === 'number') { clockAddSample(t1 - t0, data.t + (t1 - t0) / 2 - t1); clockOk++; }
        } catch (e) { clockErr = (e && e.message) || String(e); }
      }
      if (!clockOk) spReportProblem('clock-sync-failed', currentSequence, clockErr || 'no answer from the server');
    }

    let fullUntil = 0; // no asking again before this (the show has all the phones it takes)
    async function syncOnce() {
      if (isAppMode()) return; // the ShowPilot app plays the audio (app bridge)
      try {
        // Master audio kill-switch — admin disabled audio for this show.
        // No point polling /api/now-playing-audio: the server returns
        // {audioDisabled:true} and there's no launcher to drive anyway.
        // Bail to keep the network quiet on every viewer's tab.
        if (!boot.audioEnabled) return;

        // If the gate is latched (panel hidden, user kicked out for any
        // reason), don't keep polling for audio. The cached location may
        // be stale, audio might try to restart invisibly into a hidden
        // panel, and any way you slice it the user shouldn't hear music
        // they can't see the UI for. When the latch clears (proximity
        // latch lifts on return, server latch only clears on refresh),
        // polling resumes naturally on the next interval.
        if (_gateLatchedBlocked !== null) return;

        // The show is at its limit of phones (listenersFull): ask again every
        // few seconds, and start by itself once there's room.
        if (Date.now() < fullUntil) return;

        const reqStart = spNow();
        const r = await fetch('/api/now-playing-audio' + locationQuery(), { credentials: 'include' });
        if (!r.ok) return;
        const data = await r.json();
        const reqEnd = spNow();

        // Server says viewer is outside the audio gate radius — stop audio
        // and signal the launcher to hide. /api/visual-config polling will
        // also pick this up but we react immediately when player is open.
        if (data.audioGateBlocked) {
          if (startedAhead) { startedAhead = false; trackChangeToken++; }
          if (currentSource) stopAudio();
          applyAudioGateState(true, data.audioGateReason || '');
          setLoading(false);
          return;
        }

        // Started from what was known before the tap, but there's nothing to
        // hear after all.
        if (startedAhead) {
          startedAhead = false;
          if (!data.playing || !data.hasAudio) { trackChangeToken++; stopAudio(); currentSequence = null; }
        }
        quickStartOn = data.quickStart === true; smallAudioOn = data.smallAudio === true;
        if (staleAnswer(data)) return;
        // The song just ended here and the server hasn't noticed yet.
        if (data.playing && !currentSequence && Date.now() - stoppedAt < 1500 && data.mediaName === currentTrackMediaName
            && lastLiveFpp && lastLiveFpp.playing === false) return;

        // Update language picker regardless of play state — variants are
        // sequence-specific and should show as soon as the panel is open,
        // even before audio starts or between songs. Must run before the
        // early-return below so it's never skipped.
        updateLanguagePicker(data.languages || []);

        // Apply decoration theme (cheap — only does work if it changed).
        // Before the no-audio return below, so the player is decorated while
        // the show is stopped or playing a sequence without audio too; it
        // used to stay plain until a song with audio played.
        applyDecoration(data.playerDecoration, data.playerDecorationAnimated, data.playerCustomColor);

        if (!data.playing || !data.hasAudio) {
          spOpened.at = null; // nothing to hear yet, so no wait to measure
          if (currentSource) { stopAudio(); currentSequence = null; }   // whatever starts next counts as new
          titleEl.textContent = data.playing ? _pt('No audio for this sequence')
            : data.listenersFull ? _pt('Lots of people are listening right now') : _pt('Show is not playing');
          artistEl.textContent = data.listenersFull ? _pt('Keep this open. The music starts when there is room.') : '';
          if (data.listenersFull) { fullUntil = Date.now() + 4500; currentSequence = null; }
          // The playing song's own cover when it has one (sent since
          // v0.33.249); otherwise none. Before, the last song's art stayed up
          // or the image showed as broken.
          const art = (data.playing && data.imageUrl) || '';
          setCover(art);
          // Name the song too, with the no-audio note underneath.
          if (data.playing && (data.displayName || data.sequenceName)) {
            titleEl.textContent = data.displayName || data.sequenceName;
            artistEl.textContent = (data.artist ? data.artist + ' · ' : '') + _pt('No audio for this sequence');
            setupMarquee(titleEl, titleWrap);
            setupMarquee(artistEl, artistWrap);
          }
          spUpdateMediaMetadata(titleEl.textContent, artistEl.textContent, art, 0, 0);
          // Song changes are noticed by name; forget the last one so a song
          // with audio after this one loads normally.
          if (data.playing && data.sequenceName) { currentSequence = null; }
          // A sequence without audio (a gap between songs): download the next
          // song now so it starts on time, not seconds late (v0.33.284-master.7+).
          if (data.playing && data.nextStreamUrl) {
            let nk = data.nextStreamUrl;
            if (selectedLang && selectedLang !== 'default') {
              nk += (nk.includes('?') ? '&' : '?') + 'lang=' + encodeURIComponent(selectedLang);
            }
            if (nk !== nextStreamKey) { nextStreamKey = nk; pruneBufferCache(); }
            nextSong = data.nextSong ? Object.assign({ streamUrl: nk }, data.nextSong) : null;
            prefetchAudio(nk);
          }
          setupMarquee(titleEl, titleWrap);
          setupMarquee(artistEl, artistWrap);
          statusEl.textContent = '';
          setLoading(false);
          pillText.textContent = _pt('Idle');
          return;
        }

        lastSyncResponse = data;

        // Update clock offset only if we haven't done a burst sync yet.
        // Burst sync (syncClockBurst) is much more accurate; once it's
        // run we leave clockOffset alone except for periodic refreshes.
        // This prevents the single-sample latency-jittered estimate from
        // overwriting our good measurement on every poll.
        if (lastClockSyncAt === 0) {
          const oneWayLatency = (reqEnd - reqStart) / 2;
          clockOffset = data.serverNowMs - reqEnd + oneWayLatency;
        }


        // Append ?lang= to streamUrl/publicStreamUrl if a non-default language
        // is selected. This is done here (not in handleTrackChange) so every
        // fetch — including prefetches — gets the right variant.
        if (selectedLang && selectedLang !== 'default' && data.streamUrl) {
          const sep = data.streamUrl.includes('?') ? '&' : '?';
          data.streamUrl = data.streamUrl + sep + 'lang=' + encodeURIComponent(selectedLang);
          if (data.publicStreamUrl) {
            const sep2 = data.publicStreamUrl.includes('?') ? '&' : '?';
            data.publicStreamUrl = data.publicStreamUrl + sep2 + 'lang=' + encodeURIComponent(selectedLang);
          }
          if (data.nextStreamUrl) {
            const sep3 = data.nextStreamUrl.includes('?') ? '&' : '?';
            data.nextStreamUrl = data.nextStreamUrl + sep3 + 'lang=' + encodeURIComponent(selectedLang);
          }
        }

        // Track changed?
        if (data.sequenceName !== currentSequence) {
          if (Date.now() >= trackRetryNotBefore) handleTrackChange(data);
        } else if (!userPaused && !currentSource && songOver && audioCtx && data.elapsedSec < songOver - 3) {
          // It ended here and the show is early in it again: the same song on
          // repeat, without a live connection to say so.
          handleTrackChange(data);
        } else if (!userPaused && !currentSource && trackChangeAt && audioCtx &&
                   (!htmlAudio || htmlAudio._isWebAudio) &&
                   Date.now() - trackChangeAt > 15000) {
          // v0.33.203 watchdog: the server says this song is playing, we
          // started loading it 15s+ ago, and nothing is playing (stalled
          // load, paused context, or a silent failure). Retry instead of
          // waiting for a page refresh. Only runs while the listener has
          // audio on: this poll stops when the player is closed, and the
          // location gate returns before reaching here.
          console.warn('[ShowPilot] nothing playing 15s after track start — retrying', data.sequenceName);
          trackChangeAt = 0;
          handleTrackChange(data);
        } else {
          // Prefetch the NEXT song so it's decoded and ready when the song
          // changes. Waits until the current song has loaded so the two
          // downloads don't compete. If the server's guess changes (e.g. a
          // new vote leader), the old guess is dropped from the cache.
          const newNextKey = data.nextStreamUrl || null;
          if (newNextKey !== nextStreamKey) {
            nextStreamKey = newNextKey;
            pruneBufferCache();
          }
          nextSong = newNextKey && data.nextSong ? Object.assign({ streamUrl: newNextKey }, data.nextSong) : null;
          if (nextStreamKey && currentBuffer && !fillingUp) prefetchAudio(nextStreamKey);
          // Nothing known to come next: it may well be this song again (a
          // playlist on repeat), so have all of it by then.
          else if (!nextStreamKey && currentBuffer && !fillingUp && currentStreamKey && musicFrom.get(currentBuffer) > 0
                   && trackDuration > 0 && data.elapsedSec > trackDuration - 30) prefetchAudio(currentStreamKey);
          // Same track — just update timing anchor in case server has new info
          if (data.trackStartedAtMs) trackStartedAtMs = data.trackStartedAtMs;
          if (data.durationSec) trackDuration = data.durationSec;
          if (typeof data.audioSyncOffsetMs === 'number') audioSyncOffsetMs = data.audioSyncOffsetMs;
          // Refresh live position from response — covers the case where
          // the socket connection is down or hasn't pushed an update
          // since this poll arrived. Only accept if it matches our
          // current sequence (defensive against race-condition stale data).
          if (data.livePosition && data.livePosition.sequence === currentSequence) {
            livePosition = data.livePosition;
          }
          // Refresh metadata in case admin changed it
          if (data.imageUrl && coverEl.getAttribute('src') !== data.imageUrl) setCover(data.imageUrl);
        }

        // Update minimized pill text
        pillText.textContent = data.displayName || data.sequenceName || 'Playing';
      } catch (err) {
        console.warn('sync error', err);
      }
    }

    // ---- Track switch ----
    async function handleTrackChange(data) {
      currentSequence = data.sequenceName; songOver = 0;

      // Register syncPoint resolver keyed by mediaName so rapid song changes
      // don't clobber each other's resolvers.
      if (!window._pendingSyncPointResolvers) window._pendingSyncPointResolvers = {};
      let pendingSyncPoint = window._lastSyncPoint || null;
      const syncPointPromise = new Promise((resolve) => {
        // If we already have a recent syncPoint for this song, use it immediately
        if (pendingSyncPoint && pendingSyncPoint.filename === data.mediaName) {
          resolve(pendingSyncPoint);
          return;
        }
        if (data.mediaName) {
          window._pendingSyncPointResolvers[data.mediaName] = resolve;
        } else {
          // No mediaName — can't key the resolver, fall back to legacy global
          window._pendingSyncPointResolver = resolve;
        }
      });

      // Seed fppStatus from now-playing-audio response on EVERY track
      // change so we always have a fresh position for the new song.
      // Without this, song 2 inherits song 1's stale position and the
      // fast-start computation produces a startPositionSec past the new
      // song's duration ("Waiting for next track…" stuck state).
      // elapsedSec + serverNowMs gives us a usable anchor.
      if (data.elapsedSec >= 0 && data.serverNowMs) {
        fppStatus = {
          positionSec: data.elapsedSec,
          serverTimestamp: data.serverNowMs,
          filename: data.mediaName || null,
        };
      }
      currentMediaName = data.sequenceName;
      currentTrackMediaName = data.mediaName || null;
      trackStartedAtMs = data.trackStartedAtMs || (spNow() + clockOffset - (data.elapsedSec * 1000));
      trackDuration = data.durationSec || 0;
      if (typeof data.audioSyncOffsetMs === 'number') audioSyncOffsetMs = data.audioSyncOffsetMs;
      livePosition = (data.livePosition && data.livePosition.sequence === data.sequenceName)
        ? data.livePosition : null;

      titleEl.textContent = data.displayName || data.sequenceName;
      artistEl.textContent = data.artist || '';
      setupMarquee(titleEl, titleWrap);
      setupMarquee(artistEl, artistWrap);
      setCover(data.imageUrl);
      spUpdateMediaMetadata(titleEl.textContent, artistEl.textContent, data.imageUrl, trackDuration, data.elapsedSec);
      // v0.33.246: listener paused — show the new song's details but don't
      // load or play it. Play rebuilds from scratch (currentSequence reset).
      if (userPaused) {
        stopAudio();
        trackChangeAt = 0;
        setLoading(false);
        setPlayIcon(false);
        statusEl.textContent = _pt('Paused');
        return;
      }
      if (!data.known) {
        statusEl.textContent = 'Loading audio…';
        iconPlaying = false; setLoading(true);
      }

      stopAudio(true);   // the last song's end keeps playing until this one is heard
      const myTrackToken = ++trackChangeToken;
      fillingUp = false;
      trackChangeAt = Date.now();
      // Still loading 15 s later (same song, nothing ready): report it once.
      setTimeout(() => {
        if (myTrackToken === trackChangeToken && !currentBuffer && audioCtx && pollTimer) {
          spReportProblem('audio-slow-load', data.sequenceName, 'still loading after 15 s');
        }
      }, 15000);

      // ---- Web Audio API BufferSource playback ----
      // Fetch the full audio file as ArrayBuffer, decode to PCM, then play
      // via AudioBufferSourceNode. This architecture gives:
      // - Clean crossfade seeks (no decoder restart artifacts)
      // - Sub-millisecond position tracking via audioCtx.currentTime
      // - AudioContext clock doesn't drift when phone screen locks
      // - Hardware output latency measurable via audioCtx.outputLatency
      useRelay = false;

      try {
        if (htmlAudio) {
          try { htmlAudio.pause(); htmlAudio.src = ''; htmlAudio.load(); } catch {}
          htmlAudio = null;
        }
        // Stop any existing Web Audio source
        if (currentSource) {
          try { currentSource.stop(); currentSource.disconnect(); } catch {}
          currentSource = null;
        }
        if (currentSourceGain) {
          try { currentSourceGain.disconnect(); } catch {}
          currentSourceGain = null;
        }
        currentBuffer = null;

        const chosenUrl = data.streamUrl
          ? window.location.origin + data.streamUrl
          : data.publicStreamUrl;

        if (!chosenUrl) {
          statusEl.textContent = _pt('No audio source available');
          setLoading(false);
          return;
        }

        console.info('[ShowPilot] audio source: CACHE (WebAudio)', chosenUrl);
        if (!data.known) statusEl.textContent = 'Loading audio…';

        // Use the prefetched buffer if there is one (or wait for a prefetch
        // of this song that's still running), otherwise fetch+decode now.
        // The result is kept as the current song's cache entry so polls
        // never download the song that's already playing.
        const streamKey = data.streamUrl || null;
        currentStreamKey = streamKey;
        if (streamKey === nextStreamKey) nextStreamKey = null; // the "next" song is now playing
        pruneBufferCache();
        let audioBuffer = streamKey ? (decodedBufferCache.get(streamKey) || null) : null;
        if (audioBuffer && musicFrom.get(audioBuffer) > Math.max(0, (data.elapsedSec || 0) - audioSyncOffsetMs / 1000)) {
          decodedBufferCache.delete(streamKey); audioBuffer = null;   // the part that's due isn't in it
        }
        const vLoadT0 = performance.now();
        let vSource = audioBuffer ? 'predecoded' : 'download';
        let vDownloadMs = null, vDecodeMs = null;
        if (!audioBuffer && streamKey && prefetchInFlight.has(streamKey)) {
          vSource = 'prefetch-wait';
          console.info('[ShowPilot] waiting for in-progress prefetch of', currentSequence);
          audioBuffer = await prefetchInFlight.get(streamKey);
          if (myTrackToken !== trackChangeToken) return; // a newer track change took over
        }
        if (audioBuffer) {
          console.info('[ShowPilot] using pre-decoded buffer for', currentSequence);
        } else {
          // v0.33.279: joining a song already under way, download and decode
          // only the rest of it (a couple of seconds before where it is now):
          // sound starts in about half the time, much less late in a song.
          const joinAt = (typeof data.elapsedSec === 'number' ? data.elapsedSec : 0)
            - (audioSyncOffsetMs / 1000) - 2;
          let sliceStart = 0;
          let arrayBuf;
          const getUrl = data.streamUrl ? await songUrl(chosenUrl) : chosenUrl;
          if (myTrackToken !== trackChangeToken || !audioCtx) return;
          let quick = null;
          if (quickStartOn && data.streamUrl) {
            try {
              quick = await loadQuick(getUrl, streamKey, joinAt, () => myTrackToken === trackChangeToken);
            } catch (e) {
              console.warn('[ShowPilot] quick start failed, loading the song as usual:', e && e.message);
            }
            if (myTrackToken !== trackChangeToken || !audioCtx) return;
          }
          if (quick && quick.buffer) {
            audioBuffer = quick.buffer;
            vDownloadMs = Math.round(performance.now() - vLoadT0);
            vSource = quick.rest ? 'first-piece' : 'download';
            if (quick.rest) { const token = myTrackToken; fillingUp = true; quick.rest().catch(() => {}).then(() => { if (token === trackChangeToken) fillingUp = false; }); }
          } else {
          if (data.streamUrl && joinAt > 5) {
            const r = await fetchAudioTail(getUrl, joinAt, 20000);
            arrayBuf = r.buf;
            sliceStart = r.startSec;
          } else {
            arrayBuf = await fetchAudioWithTimeout(getUrl, 20000);
          }
          vDownloadMs = Math.round(performance.now() - vLoadT0);
          if (myTrackToken !== trackChangeToken) return; // a newer track change took over
          // The player was closed while the song downloaded: stop quietly
          // (its audio was torn down; decoding into it threw "null").
          if (!audioCtx) return;
          const vDecT0 = performance.now();
          audioBuffer = await decodeSong(audioCtx, arrayBuf);
          vDecodeMs = Math.round(performance.now() - vDecT0);
          applyStreamGain(audioBuffer, streamKey || chosenUrl);
          if (sliceStart > 0) {
            console.info('[ShowPilot] joined mid-song: loaded from ' + sliceStart.toFixed(2) + 's on');
            audioBuffer = placeAtSongTime(audioCtx, audioBuffer, sliceStart);
            musicFrom.set(audioBuffer, sliceStart);
            vSource = 'download-rest';
          }
          if (streamKey && streamKey === currentStreamKey) decodedBufferCache.set(streamKey, audioBuffer);
          }
        }
        if (myTrackToken !== trackChangeToken) return; // a newer track change took over

        // v0.33.203: the device may have paused the AudioContext between
        // songs (seen on Android with Bluetooth/Android Auto). Sources
        // scheduled on a paused context never make a sound.
        step('decoded');
        if (audioCtx && audioCtx.state !== 'running') {
          console.warn('[ShowPilot] audio context is ' + audioCtx.state + ' at track start — resuming');
          try { await Promise.race([audioCtx.resume(), new Promise(r => setTimeout(r, 1500))]); } catch (_) {}
          if (myTrackToken !== trackChangeToken) return;
          if (audioCtx.state !== 'running') {
            armResumeOnTap();
            const e = new Error('audio paused by the device (' + audioCtx.state + ')');
            e.spSuspended = true;
            throw e;
          }
          console.log('[ShowPilot] audio context resumed');
          step('sound on');
        }

        currentBuffer = audioBuffer;
        console.info('[ShowPilot] audio ready:', audioBuffer.duration.toFixed(2) + 's', audioBuffer.sampleRate + 'Hz');
        vlog('audio ready', {
          source: vSource, readyMs: Math.round(performance.now() - vLoadT0), downloadMs: vDownloadMs, decodeMs: vDecodeMs,
          sinceChangeMs: vChangeSeenAt && vChangeFile === data.mediaName ? Math.round(performance.now() - vChangeSeenAt) : null,
          ctxRate: audioCtx ? audioCtx.sampleRate : null,
        });

        // ---- Coordinated play start (v0.33.129) ----
        // Fast-start immediately, one-time grid snap ~2s later to lock all phones
        // to the same position, then PLL handles the rest of the song.
        //
        // HOW IT WORKS:
        // 1. Audio starts immediately from current fppStatus position — no waiting,
        //    sound out right away. Phones may be slightly apart at this point.
        // 2. All phones compute the same 2s grid boundary (playAtServerMs).
        //    At that moment a setTimeout fires on every phone simultaneously,
        //    stops the current source, and restarts at the grid-correct position.
        //    One brief cut (~1ms gap), then all phones are locked together.
        // 3. syncPointPromise races against the snap timeout — if the daemon
        //    syncPoint arrives before the snap (~1.5s after song change), it gives
        //    a more accurate position for the snap. Falls back to fppStatus.
        // 4. After the snap this mechanism is done. PLL (playbackRate) takes over
        //    for any residual drift throughout the rest of the song.
        //
        // DO NOT add more snap events after the first — one cut per song change only.
        const myGeneration = playGeneration;

        // v0.33.204: start in the right place instead of starting from a
        // rough guess and jumping later. If there are no FPP readings for
        // this song yet (song just changed), wait briefly for them — they
        // arrive every ~0.5s. Listeners joining mid-song already have them.
        if (currentTrackMediaName && !estimateFppPosNow()) {
          statusEl.textContent = _pt('Syncing…');
          const waitUntil = Date.now() + 2500;
          while (!estimateFppPosNow() && Date.now() < waitUntil) {
            await new Promise(r => setTimeout(r, 50));
            if (playGeneration !== myGeneration || myTrackToken !== trackChangeToken) return;
          }
          step('position');
        }

        // cloud-link: first start after opening the player waits for the
        // clock lock and settled output readings (max 1.5 s, other players do
        // the same); later songs find both ready and don't wait.
        const early = quickStartOn ? await quickTiming() : (await waitForTimingReady(1500), false);
        step('clock');
        if (playGeneration !== myGeneration || myTrackToken !== trackChangeToken) return;

        // Only guesses so far, and the server hasn't measured yet how early
        // they are here (first song since it started): wait for a real
        // reading, about half a second, instead of starting wrong and jumping.
        // (An <audio> element does its own waiting, see elStart.)
        if (!elActive()) {
          const guessUntil = performance.now() + START_GUESS_WAIT_MS;
          for (let e; (e = estimateFppPosNow()) && e.guess === 'unknown' && performance.now() < guessUntil;) {
            await new Promise(r => setTimeout(r, 25));
            if (playGeneration !== myGeneration || myTrackToken !== trackChangeToken) return;
          }
        }

        step('ready');
        const outputLatencySec = getOutputLatencySec();
        const serverNow = spNow() + clockOffset;

        // ---- Fast-start: play immediately from current position ----
        let fastStartPos;
        const fastStartEst = estimateFppPosNow();
        if (fastStartEst) {
          fastStartPos = fastStartEst.pos
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000);
        } else if (fppStatus && fppStatus.positionSec >= 0) {
          const ageMs = Math.max(0, serverNow - (fppStatus.serverTimestamp || serverNow));
          fastStartPos = fppStatus.positionSec + (ageMs / 1000)
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000);
        } else {
          fastStartPos = Math.max(0, (serverNow - trackStartedAtMs) / 1000)
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000);
        }
        if (fastStartPos >= audioBuffer.duration) {
          statusEl.textContent = 'Waiting for next track…'; songOver = audioBuffer.duration;
          setLoading(false);
          return;
        }

        // Loaded for a later part of the song, and it has started over since.
        if (musicFrom.get(audioBuffer) > fastStartPos + 3) {
          if (streamKey) decodedBufferCache.delete(streamKey);
          currentSequence = null; startFastSync();
          return;
        }

        // v0.33.202: start 50ms from now at the position FPP will be at when
        // this sample is actually HEARD (lead + output latency ahead). Older
        // versions delayed the start by the output latency instead of
        // advancing the position, landing 50ms + 2x latency behind.
        // cloud-link: 120 ms lead (was 50). A start time the audio thread has
        // already passed starts late by however much, and nothing measures
        // that afterwards; phones with 20-40 ms render blocks could miss 50.
        const FAST_START_LEAD = 0.12;
        fastStartPos += FAST_START_LEAD + outputLatencySec;
        const elStartPos = fastStartPos - FAST_START_LEAD, elStartAt = performance.now();
        // Below 0 the song isn't due yet (the show's audio offset, a listener
        // offset, FPP's own start delay): start it from the top when it is.
        // It used to start at once, that much ahead, and then jump back.
        const notDueSec = Math.min(3, Math.max(0, -fastStartPos));
        const fastStartCtxTime = audioCtx.currentTime + FAST_START_LEAD + notDueSec;
        if (fastStartPos < 0) fastStartPos = 0;
        if (fastStartPos >= audioBuffer.duration) {
          statusEl.textContent = 'Waiting for next track…'; songOver = audioBuffer.duration;
          setLoading(false);
          return;
        }
        console.log('[ShowPilot] fast-start: pos', fastStartPos.toFixed(3) + 's');
        vlog('start detail', {
          ctxNow: audioCtx.currentTime, startAtCtx: fastStartCtxTime, leadMs: Math.round(FAST_START_LEAD * 1000),
          fppPos: fastStartEst ? fastStartEst.pos : null, readings: fastStartEst ? fastStartEst.n : 0,
          newestAgeMs: fastStartEst ? Math.round(fastStartEst.newestAgeMs) : null,
          speakerDelayMs: Math.round((outputLatencySec - listenerOffsetSec) * 1000), timing: outputTimingSource(),
          reportedLatencyMs: audioCtx ? Math.round(((audioCtx.outputLatency || 0) || (audioCtx.baseLatency || 0)) * 1000) : null,
          listenerOffsetMs: Math.round(listenerOffsetSec * 1000), showOffsetMs: audioSyncOffsetMs,
          clockMs: Math.round(clockOffset), rttMs: clockBestRttMs === null ? null : Math.round(clockBestRttMs),
          sinceChangeMs: vChangeSeenAt && vChangeFile === data.mediaName ? Math.round(performance.now() - vChangeSeenAt) : null,
        });
        logAudioSetup('start');

        if (playGeneration !== myGeneration) return;

        // Schedule fast-start source
        trackScheduledAtAudioCtx = fastStartCtxTime;
        lateSettleUntilCtx = fastStartCtxTime + LATE_SETTLE_WINDOW_SEC;
        lateSettleCount = 0;
        trackScheduledAtPositionSec = fastStartPos;
        currentRate = 1.0;
        trackScheduledOutputLatency = outputLatencySec;

        const srcNode = audioCtx.createBufferSource();
        srcNode.buffer = audioBuffer;
        const srcGain = audioCtx.createGain();
        // cloud-link: fade in over 60 ms from the scheduled start (equal
        // power), so a start mid-song never clicks.
        try {
          srcGain.gain.setValueAtTime(0, audioCtx.currentTime);
          srcGain.gain.setValueCurveAtTime(equalPowerCurves().up, fastStartCtxTime, fastStartPos === 0 ? 0.005 : early ? 0.25 : 0.06);
        } catch (_) {
          srcGain.gain.value = 1;
        }
        srcNode.connect(srcGain);
        srcGain.connect(gainNode);
        srcNode.start(fastStartCtxTime, fastStartPos);
        if (elActive()) elStart(audioBuffer, elStartPos, elStartAt);
        else tailCut((fastStartCtxTime - audioCtx.currentTime) * 1000, 40);

        currentSource = srcNode;
        currentSourceGain = srcGain;

        srcNode.onended = () => {
          if (currentSource === srcNode) {
            currentSource = null;
            currentSourceGain = null; songOver = audioBuffer.duration;
            if (htmlAudio && htmlAudio._isWebAudio) htmlAudio.paused = true;
          }
        };

        // ---- Snap on first syncPoint + one follow-up crossfade ----
        // Goal: everything locked within ~3s of song start.
        //
        // 1. Await the first syncPoint for this song (arrives ~2s after change).
        //    Snap immediately when it arrives — no grid boundary, no waiting.
        // 2. 500ms after the snap, do one crossfade correction to catch any
        //    remaining error introduced by the hard cut's scheduling jitter.
        // 3. The periodic crossfade loop handles anything beyond that only as
        //    a safety net (threshold 50ms, cooldown 10s).
        const generationAtSchedule = myGeneration;

        (async () => {
          // Await syncPoint with 8s timeout fallback
          const snapAnchor = await Promise.race([
            syncPointPromise.then(sp => (sp && sp.filename === data.mediaName) ? sp : null),
            new Promise(resolve => setTimeout(() => resolve(null), 8000)),
          ]);

          if (playGeneration !== generationAtSchedule) return;

          // cloud-link: startup grace. A listener joining mid-song already
          // has a sync point, so this check can run before the source has
          // even started (it's scheduled FAST_START_LEAD ahead), when the
          // player's position still reads the start position — a false
          // "ahead by the lead" that could trigger a needless crossfade.
          // Wait until it has been playing for 100 ms.
          if (audioCtx) {
            const graceMs = (trackScheduledAtAudioCtx + 0.1 - audioCtx.currentTime) * 1000;
            if (graceMs > 0) await new Promise(r => setTimeout(r, Math.min(graceMs, 1000)));
            if (playGeneration !== generationAtSchedule) return;
          }

          if (!snapAnchor) {
            snapPendingUntilMs = 0;
            console.log('[ShowPilot] snap: no syncPoint within 8s, skipping');
            return;
          }

          // Compute position from syncPoint
          const snapServerNow = spNow() + clockOffset;
          const ageMs = Math.max(0, snapServerNow - snapAnchor.serverTimestamp);
          // v0.33.202: best estimate of FPP's position now = the most advanced
          // of this syncPoint and recent position readings (see
          // estimateFppPosNow). Then add the output latency: snapPos is the
          // position that should be LEAVING the audio pipeline now.
          let snapFppPos = snapAnchor.positionSec + (ageMs / 1000);
          const snapEst = estimateFppPosNow();
          if (snapEst && snapEst.pos > snapFppPos) snapFppPos = snapEst.pos;
          let snapPos = snapFppPos
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000)
            + getOutputLatencySec();

          if (snapPos < 0) snapPos = 0;
          if (snapPos >= audioBuffer.duration) { snapPendingUntilMs = 0; return; }

          const currentPos = htmlAudio ? htmlAudio.currentTime : fastStartPos;
          const snapErrorMs = Math.round((snapPos - currentPos) * 1000);

          const snapLimit = startCheckThreshold(snapEst);
          if (Math.abs(snapErrorMs) < snapLimit) {
            // v0.33.204: small error — no cut; the speed loop closes it.
            console.log('[ShowPilot] snap: ' + snapErrorMs + 'ms — smoothing by speed');
          } else {
            console.log('[ShowPilot] snap: ' + snapErrorMs + 'ms → ' + (snapLimit < JUMP_THRESHOLD_MS ? 'settle ' : '') + 'crossfade to', snapPos.toFixed(3) + 's');
            if (crossfadeTo(snapPos)) {
              trackScheduledOutputLatency = outputLatencySec;
              if (htmlAudio) htmlAudio._seekedTo = snapPos;
              audioStartedAtMs = Date.now();
              snapAnchorCtxTime = trackScheduledAtAudioCtx;
              snapAnchorPosSec = trackScheduledAtPositionSec;
            }
          }

          snapPendingUntilMs = 0;

          // ---- Follow-up crossfade 500ms after snap ----
          await new Promise(resolve => setTimeout(resolve, 500));
          if (playGeneration !== generationAtSchedule) return;
          if (!currentBuffer || !currentSource || !currentSourceGain) return;

          const followFppStatus = fppStatus;
          if (!followFppStatus || followFppStatus.positionSec <= 0) return;

          const followClientTs = followFppStatus.serverTimestamp - clockOffset;
          const followAge = Math.min(Math.max(spNow() - followClientTs, 0), 2000);
          const followEst = estimateFppPosNow();
          const followFppPos = followEst
            ? followEst.pos
            : followFppStatus.positionSec + (followAge / 1000);
          // Position that should be rendering now = heard target + output latency.
          const followTarget = followFppPos
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000)
            + getOutputLatencySec();

          if (followTarget < 0 || followTarget >= audioBuffer.duration - 0.1) return;

          const followError = Math.round((followTarget - htmlAudio.currentTime) * 1000);
          const followLimit = startCheckThreshold(followEst);
          if (Math.abs(followError) < followLimit) {
            // v0.33.204: small error — the speed loop closes it smoothly.
            console.log('[ShowPilot] follow-up: ' + followError + 'ms — smoothing by speed');
            return;
          }

          console.log('[ShowPilot] follow-up: ' + followError + 'ms → ' + (followLimit < JUMP_THRESHOLD_MS ? 'settle ' : '') + 'crossfade to', followTarget.toFixed(3) + 's');
          if (crossfadeTo(followTarget)) {
            audioStartedAtMs = Date.now();
            snapAnchorCtxTime = trackScheduledAtAudioCtx;
            snapAnchorPosSec = trackScheduledAtPositionSec;
          }
        })();

        // Use a dummy htmlAudio object for compatibility with drift display
        htmlAudio = {
          _isWebAudio: true,
          _seekedTo: fastStartPos,
          _seekFppTs: fppStatus?.serverTimestamp ? new Date(fppStatus.serverTimestamp).toISOString().slice(14,22) : 'none',
          _syncPointTs: fppStatus?.serverTimestamp || 'none',
          _startupSeeked: false,
          _microSeekCooldown: false,
          paused: false,
          muted: isMuted,
          volume: 1,
          playbackRate: 1,
          duration: audioBuffer.duration,
          get currentTime() {
            if (!audioCtx || audioCtx.state === 'suspended') return trackScheduledAtPositionSec;
            return renderedPosAt(audioCtx.currentTime);
          },
          set currentTime(v) { /* drift correction handled by PLL */ },
        };

        setPlayIcon(true);
        statusEl.textContent = '';
        audioStartedAtMs = Date.now();
        pendingPostStartCorrectionAtMs = 0;

        // Block periodic crossfade until snap+follow-up resolves (~3s)
        // (started early: it has its position readings already, and must be put
        // right as soon as the speaker delay is measured)
        snapPendingUntilMs = Date.now() + (early ? 1000 : 9000);
        smoothedDriftMs = 0; // v0.33.202: don't carry the last song's drift over
        if (early) requestQuickResync('started early');
        if (!elActive()) noteFirstSound((FAST_START_LEAD + notDueSec + outputLatencySec) * 1000);

        console.info('[ShowPilot] WebAudio fast-start at', fastStartCtxTime.toFixed(3),
          'ctx sec, position', fastStartPos.toFixed(3) + 's');

      } catch (err) {
        // Player closed mid-load: nothing to report. (Quick start can get here
        // before the first poll; it must be tried again like any other.)
        if (!audioCtx || (!pollTimer && !quickStartOn) || panelMode === 'closed') return;
        const suspended = !!(err && err.spSuspended);
        spReportProblem(suspended ? 'audio-paused-by-device' : 'audio-load-failed', data.sequenceName,
          (err && (err.name && err.name !== 'Error' ? err.name + ': ' : '') + (err.message || err)) || '');
        statusEl.textContent = suspended
          ? _pt('Tap to resume audio')
          : 'Load failed: ' + (err.message || err);
        setLoading(false);
        console.warn('[ShowPilot] WebAudio load failed:', err);
        // v0.33.203: forget the track so the next poll retries it (after a
        // short backoff) instead of staying silent until a page refresh.
        if (myTrackToken === trackChangeToken && currentSequence === data.sequenceName) {
          currentSequence = null;
          trackChangeAt = 0;
          trackRetryNotBefore = Date.now() + (suspended ? 1000 : 5000);
        }
      }
    }

    // Fetch audio sequentially from a list of URLs, return the first successful
    // arrayBuffer.
    async function tryFetchAudio(urls) {
      let lastErr = null;
      for (const url of urls) {
        try {
          const r = await fetch(url);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return await r.arrayBuffer();
        } catch (err) {
          lastErr = err;
          console.warn('[ShowPilot audio] fetch failed:', url, err.message);
        }
      }
      throw lastErr || new Error('No URLs to try');
    }

    // Compute the expected current playback position. This is the
    // single source of truth for "where SHOULD audio be right now."
    //
    // Two paths:
    //
    // 1. Live position (preferred) — when the plugin has pushed a
    //    recent FPP playback position via /api/plugin/position. The
    //    update has a server timestamp; we extrapolate forward from
    //    that point at native rate. Since this position came directly
    //    from FPP's seconds_played, it reflects what FPP's hardware
    //    audio output is actually doing, including buffer delay. Phones
    //    aligning to this number naturally match the speakers.
    //
    // 2. Track-start extrapolation (fallback) — older plugin or initial
    //    bootstrap before any position update has arrived. Uses the
    //    fixed trackStartedAtMs anchor and assumes audio has been
    //    progressing at native rate ever since. Less accurate over time
    //    because trackStartedAtMs is stamped at FPP's "I'm starting
    //    playback now" event, which precedes hardware audio emission
    //    by the FPP buffer delay (~200ms typical).
    //
    // The audioSyncOffsetMs adjustment is applied in BOTH paths but
    // serves different roles:
    //  - Path 1: usually 0 — FPP's seconds_played already accounts for
    //    its hardware audio path, so listeners hearing speakers will
    //    naturally match phone playback. Offset can still be used to
    //    deliberately bias if needed.
    //  - Path 2: typically positive — compensates for the buffer delay
    //    not reflected in trackStartedAtMs.
    //
    // Returns position in seconds. Caller decides what to do if value
    // is past the buffer duration (track ended).
    function getExpectedPosition() {
      const offsetSec = audioSyncOffsetMs / 1000;
      if (livePosition && livePosition.sequence === currentSequence) {
        // livePosition.updatedAt is a SERVER timestamp (Date.now() on
        // the server when FPP reported the position). To compute "how
        // long has it been since that update?" we have to express
        // current time on the same scale — i.e. server time. The
        // client's raw Date.now() is whatever its OS thinks the time
        // is, which can be off by hundreds of ms to several seconds
        // depending on the phone's NTP/cell-tower sync state. Two
        // phones with different clock biases here would see different
        // elapsed values and seek to different positions in the track,
        // producing exactly the constant phone-to-phone offset we're
        // trying to eliminate. clockOffset is computed by burst NTP-lite
        // on connect; adding it shifts client time onto server time.
        const serverNow = spNow() + clockOffset;
        const elapsedSinceUpdate = (serverNow - livePosition.updatedAt) / 1000;
        return livePosition.position + elapsedSinceUpdate - offsetSec;
      }
      // Fallback: extrapolate from track-start anchor
      const serverNow = spNow() + clockOffset;
      return (serverNow - trackStartedAtMs) / 1000 - offsetSec;
    }

    // ---- Schedule playback at sample-precise position ----
    function scheduleStart() {
      if (!currentBuffer || !audioCtx) return;
      stopAudio();

      // Where should we be in the track right now? Defer to
      // getExpectedPosition, which prefers live FPP-reported position
      // (speaker-accurate) and falls back to track-start extrapolation
      // (with offset applied) when no live position is available.
      const positionSec = getExpectedPosition();

      // If already past the end, skip — next sync will pick up new track
      if (positionSec >= currentBuffer.duration) {
        statusEl.textContent = 'Waiting for next track…';
        return;
      }

      // Schedule with small lead-in so we don't underrun
      const leadInSec = 0.05;
      const startWhen = audioCtx.currentTime + leadInSec;
      const startOffset = Math.max(0, positionSec + leadInSec);

      // Each source gets its own gain node so the crossfade correction
      // can ramp THIS source's volume independently. The main `gainNode`
      // (connected to destination) handles user mute/volume; this source
      // gain only handles sync transitions.
      const srcGain = audioCtx.createGain();
      srcGain.gain.value = 1;
      srcGain.connect(gainNode);

      const src = audioCtx.createBufferSource();
      src.buffer = currentBuffer;
      src.connect(srcGain);
      src.start(startWhen, startOffset);
      src.onended = () => {
        if (currentSource === src) { currentSource = null; setPlayIcon(false); }
      };
      currentSource = src;
      currentSourceGain = srcGain;
      // Reset crossfade throttle on fresh schedule — we're a new track,
      // any previous correction is irrelevant.
      lastCrossfadeAtCtx = 0;

      // Capture the drift-measurement anchors. Together with audioCtx.
      // currentTime at any later moment, these let updateDriftDisplay()
      // compute the actual playback position based on the AUDIO CLOCK
      // (which advances at exactly the rate of the audio output) rather
      // than wall time (which can drift relative to the audio clock,
      // especially on devices with crystal oscillator differences).
      trackScheduledAtAudioCtx = startWhen;
      trackScheduledAtPositionSec = startOffset;
      currentRate = 1.0;
      // Initialize integration counter — we've "played" startOffset seconds
      // into the file as of startWhen. Subsequent ticks accumulate from here.
      integratedPlayedSec = startOffset;
      lastIntegrationTime = startWhen;
      // outputLatency is the OS-reported delay between samples being
      // scheduled and samples actually leaving the speaker. We snapshot
      // it here so the drift display accounts for "what you HEAR now
      // was scheduled outputLatency seconds ago." Browsers without this
      // property fall back to baseLatency, then to 0.
      trackScheduledOutputLatency = (
        audioCtx.outputLatency
        || audioCtx.baseLatency
        || 0
      );

      // Mark when audio playback actually started. The watchPosition
      // grace period uses this to ignore the (frequently stale) first
      // watcher callback that fires immediately after audio begins.
      // Set on every track start — a multi-track session resets the
      // grace period each time, but that's fine since the user is by
      // definition still in range if a previous track played without
      // tripping the watcher.
      if (audioStartedAtMs === 0) audioStartedAtMs = Date.now();
      setPlayIcon(true);
      statusEl.textContent = '';
    }

    function stopAudio(keepTail) {
      if (keepTail !== true) tailDrop();
      playGeneration++; // cancel any in-flight scheduled play
      elStop();
      fppStatus = null;
      smoothedDriftMs = 0;
      calibrationSamples = []; // recalibrate every song
      // Decoded buffers are kept: the cache holds only the current and next
      // songs (see pruneBufferCache), and handleTrackChange updates both.
      if (currentSource) {
        try { currentSource.stop(); } catch {}
        try { currentSource.disconnect(); } catch {}
        currentSource = null;
      }
      if (currentSourceGain) {
        try { currentSourceGain.disconnect(); } catch {}
        currentSourceGain = null;
      }
      if (htmlAudio && !htmlAudio._isWebAudio) {
        try { htmlAudio.pause(); } catch {}
        try { htmlAudio.src = ''; htmlAudio.load(); } catch {}
      }
      htmlAudio = null;
      currentBuffer = null;
      trackScheduledAtAudioCtx = 0;
      trackScheduledAtPositionSec = 0;
      currentRate = 1.0;
      trackScheduledOutputLatency = 0;
      lastAppliedRate = 1.0;
      driftHistory.length = 0;
      integratedPlayedSec = 0;
      lastIntegrationTime = 0;
      lastCrossfadeAtCtx = 0;
      lastReseekAtMs = 0;
      pendingPostStartCorrectionAtMs = 0;
      snapPendingUntilMs = 0;
      snapAnchorCtxTime = 0;
      snapAnchorPosSec = 0;
      smoothedDriftMs = 0;
    }

    // If the audio gate fires during playback (e.g. user walked outside the
    // radius and the next /api/visual-config poll reports blocked), stop audio
    // immediately. The launcher button is also hidden by applyAudioGateState.
    window.addEventListener('showpilot:audio-gate-blocked', () => {
      stopAudio();
      if (statusEl) statusEl.textContent = 'Audio paused — outside show range';
    });

    // ---- Drift display (real measurement) ----
    // Compares where audio is ACTUALLY playing (per the audio clock,
    // adjusted for output latency) to where it SHOULD be playing (per
    // server time). The difference is the real drift in milliseconds.
    //
    // Sign convention: positive = audio is AHEAD of server (audio came
    // out faster than expected); negative = audio is BEHIND (delayed).
    //
    // What this catches:
    //   - Initial sync error from asymmetric request/response latency
    //   - Audio clock drift over time (different oscillators)
    //   - Output latency that wasn't accounted for at scheduling
    //
    // What this does NOT catch:
    //   - Bluetooth/AirPods latency (hidden from the browser)
    //   - Receiver/DSP processing latency (downstream of OS audio)
    //   - Speaker physical placement delay (sound takes ~3ms per meter
    //     to travel — usually negligible, but two devices on opposite
    //     sides of a room can be 30-40ms apart just from physics)
    let vLastDriftLogAt = 0;
    function updateDriftDisplay() {
      // HTML5 audio path: compare element's currentTime to expected.
      if (!htmlAudio || htmlAudio.paused || !currentSequence) {
        if (driftEl) driftEl.textContent = '';
        if (htmlAudio) htmlAudio.playbackRate = 1.0;
        return;
      }

      // ---- FPP position-based playbackRate correction ----
      // If we have a live FPP position from the daemon WebSocket, use it
      // to correct drift via playbackRate. This syncs phones to FPP's
      // actual speakers rather than to each other or to a computed position.
      if (fppStatus && fppStatus.positionSec > 0 && fppStatus.serverTimestamp) {
        // Calculate how stale this fppStatus reading is.
        // msg.serverTimestamp is server clock time when daemon sent it.
        // Converting to client time: clientEquivalent = serverTimestamp - clockOffset
        // Elapsed since then: Date.now() - clientEquivalent
        // Cap at 2s — don't extrapolate beyond that on very stale readings.
        const clientTimeOfUpdate = fppStatus.serverTimestamp - clockOffset;
        const msSinceFppUpdate = Math.min(Math.max(spNow() - clientTimeOfUpdate, 0), 2000);
        const fppStatusAgeMs = Math.max(0, spNow() - clientTimeOfUpdate); // uncapped, for freshness checks
        const fppPositionNow = fppStatus.positionSec + (msSinceFppUpdate / 1000) - (deviceOffset / 1000);

        // ---- Drift measurement ----
        // Primary: audio-clock-relative drift from snap anchor.
        // This is device-clock-free — both phones compute the same value
        // because they both anchored to the same syncPoint position.
        // Falls back to fppPositionNow when no snap anchor is set.
        // v0.33.202: the snap-anchor comparison that used to be here was
        // always 0 (both anchors were set from the same values at the same
        // moment), so nothing ever corrected an error left by the snap.
        // Drift is now what the listener HEARS (rendered position minus
        // output latency) against FPP's estimated position, the way
        // synced-audio players commonly do it. Device clock differences are
        // handled by clockOffset (syncClockBurst), not by avoiding FPP.
        const loopEst = estimateFppPosNow();
        const loopLatencySec = getOutputLatencySec();
        let drift, driftMs;
        if (loopEst) {
          const heardPos = htmlAudio.currentTime - loopLatencySec;
          const targetHeardPos = loopEst.pos
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000);
          drift = heardPos - targetHeardPos;
          driftMs = Math.round(drift * 1000);
        } else {
          // v0.33.213: measured like the primary path above (heard position,
          // output latency incl. the listener's timing offset, deviceOffset
          // with the same sign). It used to compare raw currentTime against
          // fppPositionNow (which SUBTRACTS deviceOffset), so any offset read
          // as drift here. Display only; corrections need loopEst.
          const heardPos = htmlAudio.currentTime - loopLatencySec;
          const fallbackPos = fppStatus.positionSec + (msSinceFppUpdate / 1000);
          drift = heardPos - (fallbackPos - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000));
          driftMs = Math.round(drift * 1000);
        }

        // ---- Fast calibration ----
        // Measure audioPos - fppPos starting 3s after the follow-up crossfade
        // (audioStartedAtMs is reset there). Take 5 samples, use median.
        // Applied to snapPos on the NEXT song — automatically corrects the
        // fixed speaker offset without manual tuning.
        // Recalibrates every song so it adapts to changing conditions.
        const rawFppPositionNow = fppStatus.positionSec + (msSinceFppUpdate / 1000);
        const rawDriftMs = Math.round((htmlAudio.currentTime - rawFppPositionNow) * 1000);
        const playingForMs = Date.now() - audioStartedAtMs;
        const isCalibrated = calibrationSamples.length >= 5;
        // v0.33.202: disabled (see note where sp_device_offset is cleared).
        if (false && !isCalibrated && playingForMs > 3000 && fppStatusAgeMs < 300) {
          calibrationSamples.push(rawDriftMs);
          if (calibrationSamples.length === 5) {
            const sorted = [...calibrationSamples].sort((a, b) => a - b);
            const median = sorted[2]; // middle of 5
            // Sanity check — ignore wildly implausible values
            if (Math.abs(median) < 1000) {
              deviceOffset = median;
              try {
                localStorage.setItem('sp_device_offset', median.toString());
                console.log('[ShowPilot] device offset calibrated:', median, 'ms (5-sample fast cal)');
              } catch (_) {}
            }
          }
        }

        // Smooth the drift measurement to prevent oscillation from 500ms
        // FIFO update jitter. α=0.6 responds quickly while filtering noise.
        // Only estimate-based readings feed the value corrections act on
        // (v0.33.213): a fallback reading must not leak into the first
        // correction after estimates return.
        if (loopEst) smoothedDriftMs = smoothedDriftMs * 0.4 + driftMs * 0.6;
        const correctionDriftMs = Math.round(smoothedDriftMs);
        // Out of sync by more than 0.4 s for 30 s straight: report it once
        // per song (the corrections aren't catching up on this phone).
        if (loopEst && Math.abs(correctionDriftMs) > 400) {
          if (!spOffSyncSince) spOffSyncSince = Date.now();
          else if (Date.now() - spOffSyncSince > 30000 && spOffSyncReported !== currentSequence) {
            spOffSyncReported = currentSequence;
            spReportProblem('out-of-sync', currentSequence, 'about ' + Math.round(correctionDriftMs) + ' ms off for 30 s');
          }
        } else spOffSyncSince = 0;
        if (loopEst) {
          try {
            spListenReport({
              song: currentSequence, heardSec: htmlAudio.currentTime - loopLatencySec, driftMs: correctionDriftMs,
              speedPct: (currentRate - 1) * 100, latencyMs: loopLatencySec * 1000, timing: outputTimingSource(),
              listenerOffsetMs: (listenerOffsetSec || 0) * 1000, showOffsetMs: audioSyncOffsetMs,
              clockRttMs: clockBestRttMs, muted: typeof isMuted !== 'undefined' && !!isMuted,
            });
          } catch (_) {}
        }
        if (spVerbose && performance.now() - vLastDriftLogAt >= 5000) {
          vLastDriftLogAt = performance.now();
          vlog('drift check', {
            heard: htmlAudio.currentTime - loopLatencySec,
            target: loopEst ? loopEst.pos - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000) : null,
            driftMs, smoothedMs: correctionDriftMs, speedPct: +((currentRate - 1) * 100).toFixed(3), trimPct: +(rateTrim * 100).toFixed(4),
            readings: loopEst ? loopEst.n : 0, newestAgeMs: loopEst ? Math.round(loopEst.newestAgeMs) : null,
            speakerDelayMs: Math.round((loopLatencySec - listenerOffsetSec) * 1000), timing: outputTimingSource(),
            clockMs: Math.round(clockOffset), rttMs: clockBestRttMs === null ? null : Math.round(clockBestRttMs),
            track: currentTrackMediaName,
          });
        }

        if (driftEl) {
          const absMs = Math.abs(driftMs);
          const syncPtShort = htmlAudio._syncPointTs ? String(htmlAudio._syncPointTs).slice(-6) : 'none';
          driftEl.textContent = '· ' + (driftMs >= 0 ? '+' : '') + driftMs + 'ms' +
            (htmlAudio._seekedTo ? ' [s:' + htmlAudio._seekedTo.toFixed(1) + ']' : '') +
            ' [sp:' + syncPtShort + ']';
          driftEl.style.color = absMs < 150 ? '#4ade80' : (absMs < 500 ? '#fb923c' : '#ef4444');
        }

        if (debugEl) {
          const propagationMs = Math.round(spNow() - clientTimeOfUpdate);
          debugEl.textContent = [
            `drift:       ${driftMs >= 0 ? '+' : ''}${driftMs}ms`,
            `engine:      ${elActive() ? 'audio element' : htmlAudio._isWebAudio ? 'WebAudio' : 'HTML5'}`,
            `song file:   ${songFileText()}`,
            `tap to sound: ${tapToSoundMs === null ? 'n/a' : (tapToSoundMs / 1000).toFixed(2) + 's'}${tapSteps.length ? '\n  ' + tapSteps.join(', ') : ''}`,
            `small songs: ${smallAudioOn ? opusSaid : 'off'}`,
            `fppPos:      ${fppPositionNow.toFixed(3)}s`,
            `audioPos:    ${htmlAudio.currentTime.toFixed(3)}s`,
            `staleness:   ${msSinceFppUpdate}ms`,
            `propagation: ${propagationMs}ms`,
            `clockOffset: ${Math.round(clockOffset)}ms (rtt ${clockBestRttMs === null ? 'n/a' : Math.round(clockBestRttMs) + 'ms'}, ${clockSampleCount}/${clockSamples.length}${clockLocked ? '' : ', locking'})`,
            `seekedTo:    ${(htmlAudio._seekedTo || 0).toFixed(3)}s`,
            `seekFppTs:   ${htmlAudio._seekFppTs || 'none'}`,
            `syncPtTs:    ${htmlAudio._syncPointTs || 'none'}`,
            `deviceOff:   ${Math.round(deviceOffset)}ms (${calibrationSamples.length}/5)`,
            `hwLatency:   ${hardwareLatencyMs}ms`,
            `outDelay:    ${outDelayMs === null ? 'n/a' : outDelayMs + 'ms'} measured, using ${outputTimingSource()} (${Math.round(getOutputLatencySec() * 1000 - listenerOffsetSec * 1000)}ms)`,
            `speed:       ${((currentRate - 1) * 100).toFixed(3)}% (trim ${(rateTrim * 100).toFixed(4)}%)`,
            ...probeLines(),
          ].join('\n');
          // Debug sync report: every 3 s, send this readout to the show so
          // every device can be compared side by side in the show's log
          // (no phone console needed). Debug mode only.
          if (Date.now() - lastSyncReportAt > 3000) {
            lastSyncReportAt = Date.now();
            try {
              fetch('/api/sync-report', {
                method: 'POST', credentials: 'include', keepalive: true,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  device: syncReportDevice, drift: driftMs, fppPos: +fppPositionNow.toFixed(3),
                  audioPos: +htmlAudio.currentTime.toFixed(3), stale: msSinceFppUpdate, propagation: propagationMs,
                  clock: Math.round(clockOffset), rtt: clockBestRttMs === null ? null : Math.round(clockBestRttMs), timing: outputTimingSource(), outDelay: outDelayMs, speed: +((currentRate - 1) * 100).toFixed(2),
                  track: currentSequence || '',
                }),
              }).catch(() => {});
            } catch (_) {}
          }
        }

        // ---- PLL: correct drift via playbackRate ----
        // Nudge playbackRate to pull audio toward FPP's position.
        // Uses a proportional controller that tapers correction as drift
        // approaches zero — prevents overshoot.
        // Max rate: ±0.5% (5ms/s correction). Slow but inaudible.
        // Dead zone: < 20ms — reset to 1.0, not worth correcting.
        // Large drift (> 500ms): snap via re-seek.
        // Don't correct within 3s of a snap — let the new source settle first.
        // ---- Crossfade drift correction ----
        // Only fires when fppStatus is fresh (< 200ms stale) — stale readings
        // produce inaccurate targets and cause the correction to overshoot.
        // v0.33.204: two-tier correction.
        //  - |drift| > JUMP_THRESHOLD_MS: equal-power crossfade jump (rare —
        //    bad start, FPP seek), 10s cooldown.
        //  - otherwise: proportional speed nudge, ±0.5% max, back to 1.0
        //    inside the deadband. At the cap a 50ms error closes in ~10s,
        //    far slower than the ~0.5s measurement smoothing, so the loop
        //    can't overshoot or oscillate.
        const CROSSFADE_COOLDOWN_MS = 10000;
        const msSinceLastCrossfade = lastCrossfadeAtCtx > 0
          ? (audioCtx.currentTime - lastCrossfadeAtCtx) * 1000 : Infinity;
        const canCorrect = Date.now() > snapPendingUntilMs &&
          loopEst && loopEst.n >= 3 && loopEst.newestAgeMs < 1500 &&
          currentBuffer && currentSource && currentSourceGain;

        const pNowQ = performance.now();
        if (elActive() && loopEst && loopEst.n >= 3) elLearnBias(correctionDriftMs);
        if (quickResyncUntil && pNowQ > quickResyncUntil) quickResyncUntil = 0;
        if (canCorrect && quickResyncUntil && pNowQ >= quickResyncFrom) {
          quickResyncUntil = 0;
          if (Math.abs(correctionDriftMs) >= SETTLE_THRESHOLD_MS) {
            const targetPos = loopEst.pos
              - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000)
              + loopLatencySec;
            console.log('[ShowPilot] quick resync (' + quickResyncWhy + '): drift', correctionDriftMs + 'ms →', targetPos.toFixed(3) + 's');
            if (crossfadeTo(targetPos)) { smoothedDriftMs = 0; lastAppliedRate = 1.0; }
          }
        } else if (!canCorrect) {
          // No trustworthy reference right now: don't keep nudging blindly,
          // but keep playing at the learned clock-speed difference.
          rateTrimLastCtx = 0;
          const holdRate = 1.0 + rateTrim;
          if (currentSource && Math.abs(currentRate - holdRate) >= RATE_MIN_STEP) setSourceRate(holdRate);
        } else if (!elActive() && audioCtx.currentTime < lateSettleUntilCtx && lateSettleCount < LATE_SETTLE_MAX &&
                   Math.abs(correctionDriftMs) >= SETTLE_THRESHOLD_MS && Math.abs(correctionDriftMs) <= JUMP_THRESHOLD_MS &&
                   msSinceLastCrossfade > LATE_SETTLE_GAP_MS) {
          const targetPos = loopEst.pos
            - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000)
            + loopLatencySec;
          console.log('[ShowPilot] late settle: drift', correctionDriftMs + 'ms → crossfade to', targetPos.toFixed(3) + 's (' +
            Math.round(audioCtx.currentTime - (lateSettleUntilCtx - LATE_SETTLE_WINDOW_SEC)) + 's after start; speaker delay ' +
            Math.round((loopLatencySec - listenerOffsetSec) * 1000) + 'ms ' + outputTimingSource() + ')');
          if (crossfadeTo(targetPos)) {
            lateSettleCount++;
            smoothedDriftMs = 0;
            lastAppliedRate = 1.0;
          }
        } else if (Math.abs(correctionDriftMs) > (elActive() && elSettled() ? EL_JUMP_MS : JUMP_THRESHOLD_MS)) {
          if (!elDriftSince) elDriftSince = pNowQ;
          const small = elActive() && Math.abs(correctionDriftMs) <= JUMP_THRESHOLD_MS;
          if (small ? (pNowQ - elDriftSince >= EL_JUMP_AFTER_MS &&
                       msSinceLastCrossfade > CROSSFADE_COOLDOWN_MS * Math.pow(2, Math.min(3, elSmallJumps)))
                    : msSinceLastCrossfade > CROSSFADE_COOLDOWN_MS) {
            if (small) elSmallJumps++;
            const targetPos = loopEst.pos
              - (audioSyncOffsetMs / 1000) + (deviceOffset / 1000)
              + loopLatencySec;
            console.log('[ShowPilot] crossfade correction: drift', correctionDriftMs + 'ms →',
              targetPos.toFixed(3) + 's (' + loopEst.n + ' readings, newest ' + Math.round(loopEst.newestAgeMs) + 'ms old; speaker delay ' +
              Math.round((loopLatencySec - listenerOffsetSec) * 1000) + 'ms ' + outputTimingSource() + ', clock ' + Math.round(clockOffset) + 'ms)');
            if (crossfadeTo(targetPos)) {
              smoothedDriftMs = 0;
              lastAppliedRate = 1.0;
            }
          }
        } else if (elActive()) {
          elDriftSince = 0;   // close enough (or not settled yet), and no speed nudges here
        } else {
          elDriftSince = 0;
          // Learn the clock-speed difference (integral term).
          const nowCtx = audioCtx.currentTime;
          if (rateTrimLastCtx > 0 && Math.abs(correctionDriftMs) < RATE_TRIM_LEARN_MS) {
            const dt = Math.min(2, Math.max(0, nowCtx - rateTrimLastCtx));
            rateTrim = Math.max(-RATE_TRIM_MAX, Math.min(RATE_TRIM_MAX,
              rateTrim - (correctionDriftMs / 1000) * RATE_TRIM_GAIN * dt));
          }
          rateTrimLastCtx = nowCtx;
          // Proportional push on top. Ahead (positive drift) → slow down;
          // behind → speed up.
          let push = 0;
          if (Math.abs(correctionDriftMs) > RATE_DEADBAND_MS) {
            push = -(correctionDriftMs / 1000) * RATE_GAIN;
          }
          const targetRate = 1.0 + Math.max(-RATE_MAX_DEV, Math.min(RATE_MAX_DEV, push + rateTrim));
          // Only touch the AudioParam when the change is meaningful.
          if (Math.abs(targetRate - currentRate) >= RATE_MIN_STEP) {
            setSourceRate(targetRate);
            lastAppliedRate = targetRate;
          }
        }
        return;
      }

      // Fallback: use computed expected position when no FPP position available
      const actualPosition = htmlAudio.currentTime;
      const expectedPosition = getExpectedPosition();
      const drift = actualPosition - expectedPosition;
      const ms = Math.round(drift * 1000);
      if (driftEl) {
        driftEl.textContent = '· ' + (ms >= 0 ? '+' : '') + ms + 'ms';
        const absMs = Math.abs(ms);
        driftEl.style.color = absMs < 100 ? '#4ade80' : (absMs < 500 ? '#fb923c' : '#ef4444');
      }

      // Skip all seek-based corrections when fppStatus is available.
      // playbackRate correction handles drift continuously and accurately.
      // Seek corrections fight the playbackRate loop and cause audible skipping.
      if (fppStatus) return;

      // ---- One-shot post-start correction (v0.27.0, median-of-3 in v0.28.2) ----
      // Fires once, ~1s after .play() was called for the current track.
      // This is the moment of truth for multi-phone sync: the browser's
      // .play() startup latency has had time to settle, so the drift we
      // measure now reflects per-device startup error (the dominant
      // cause of phones being out of sync with each other and with the
      // show speakers). We snap-correct it in one move — no rolling
      // average, no throttle, tighter threshold than the long-tail loop.
      //
      // Median of 3 samples taken 25ms apart (v0.28.2): a single sample
      // can be biased by event-loop lag, momentary clock-sync glitches,
      // or jitter on the position-update channel — all amplified on
      // cellular. Median of 3 is robust to one outlier sample without
      // adding meaningful latency. The whole sampling window is ~50ms,
      // imperceptible.
      if (pendingPostStartCorrectionAtMs > 0 && Date.now() >= pendingPostStartCorrectionAtMs) {
        pendingPostStartCorrectionAtMs = 0;

        // Skip post-start correction when we have live FPP position from the
        // daemon WebSocket — playbackRate correction handles drift continuously
        // and more accurately. The seek snap would fight the playbackRate loop.
        if (!useRelay && !fppStatus) {
        const POST_START_THRESHOLD_MS = 80;
        // Capture the audio element handle so a stopAudio()/track-change
        // mid-sampling doesn't snap a stale element. If htmlAudio gets
        // reassigned during the 50ms window, we abort the snap.
        const audioForCorrection = htmlAudio;
        (async () => {
          const samples = [];
          for (let i = 0; i < 3; i++) {
            if (htmlAudio !== audioForCorrection) return; // track changed mid-sample, abort
            samples.push(audioForCorrection.currentTime - getExpectedPosition());
            if (i < 2) await new Promise(r => setTimeout(r, 25));
          }
          if (htmlAudio !== audioForCorrection) return; // track changed before snap, abort
          samples.sort((a, b) => a - b);
          const medianDrift = samples[1]; // middle of 3
          const medianMs = Math.round(medianDrift * 1000);
          if (Math.abs(medianMs) >= POST_START_THRESHOLD_MS) {
            const target = audioForCorrection.currentTime - medianDrift;
            if (target >= 0 && (!audioForCorrection.duration || target < audioForCorrection.duration - 0.1)) {
              try {
                audioForCorrection.currentTime = target;
                // Reset rolling history — the snap invalidated whatever
                // samples we had, and we want clean measurements going
                // forward for the long-tail loop.
                driftHistory.length = 0;
                // Update lastReseekAtMs so the long-tail loop respects its
                // own throttle relative to this snap (no double-correcting
                // a few seconds later).
                lastReseekAtMs = Date.now();
                if (typeof console !== 'undefined' && console.info) {
                  console.info('[ShowPilot] post-start correction:',
                    'startup error', medianMs, 'ms (median of 3),',
                    'samples', samples.map(s => Math.round(s * 1000) + 'ms').join(','),
                    'snapped to', target.toFixed(3), 's');
                }
              } catch (err) {
                console.warn('[ShowPilot] post-start correction failed:', err);
              }
            }
          }
        })();
        } // end !useRelay
      }

      // ---- Auto-correction via re-seek ----
      // HTML5 audio doesn't support smooth crossfade between sources
      // the way Web Audio did. The simplest correction is to set
      // currentTime directly when drift exceeds a generous threshold.
      // This produces a tiny audible blip (browser handles a brief
      // re-buffer) but it's preferable to letting drift accumulate.
      //
      // Skipped in relay mode — the relay delivers the same live bytes
      // to all listeners, seeking would break the stream.
      //
      // Tolerance is more generous than the Web Audio version because:
      // (1) every re-seek is audibly noticeable as a small pop, and
      // (2) HTML5 audio plays at native rate without rate jitter, so
      // small drift values tend to stay small instead of growing. We
      // expect this to fire rarely — mostly on track-start before live
      // position has been received, or after device sleep.
      driftHistory.push(drift);
      if (driftHistory.length > DRIFT_HISTORY_SIZE) driftHistory.shift();
      if (useRelay) return; // relay mode — no seeking, sync is automatic
      if (driftHistory.length < DRIFT_HISTORY_SIZE) return;

      const avgDrift = driftHistory.reduce((a, b) => a + b, 0) / driftHistory.length;
      const avgDriftMs = Math.abs(avgDrift) * 1000;
      const RESEEK_THRESHOLD_MS = 500;
      if (avgDriftMs < RESEEK_THRESHOLD_MS) return;

      // Throttle: don't re-seek more than once every 8 seconds.
      const RESEEK_THROTTLE_SEC = 8;
      const nowMs = Date.now();
      if (lastReseekAtMs > 0 && (nowMs - lastReseekAtMs) < RESEEK_THROTTLE_SEC * 1000) return;

      // Don't seek past end of track.
      if (htmlAudio.duration && expectedPosition >= htmlAudio.duration - 0.1) return;
      if (expectedPosition < 0) return;

      try {
        htmlAudio.currentTime = expectedPosition;
        lastReseekAtMs = nowMs;
        driftHistory.length = 0;
        if (typeof console !== 'undefined' && console.info) {
          console.info('[ShowPilot] sync correction (re-seek):',
            'drift was', Math.round(avgDriftMs), 'ms,',
            'snapped to', expectedPosition.toFixed(3), 's');
        }
      } catch (err) {
        console.warn('[ShowPilot] re-seek failed:', err);
      }
    }

    // ---- Player decoration ----
    // How far (px) a theme's decoration hangs down into the player bar from
    // its top edge. Measured from each theme's CSS below (bulb/lantern/picado
    // top + height). Not listed = drawn above the bar or falling through it.
    const DECO_TOP_CLEARANCE = {
      'christmas': 36, 'christmas-live': 36,
      'dayofthedead': 30, 'lunarnewyear': 33, 'mardigras': 26,
    };
    let currentDecoClearance = 0;
    // Room the page keeps free at the bottom while the player is open.
    function playerBodyPad() {
      // The phone player's small bar (beta.49); the big one sits over the page for a few seconds.
      return ((isTallPlayer() ? 96 : 88) + currentDecoClearance) + 'px';
    }
    let currentDecoration = null;
    let currentDecorationAnimated = null;
    let currentCustomColor = null;
    let decoLayer = null;

    // ---- "Live" decorations (v0.33.225-beta) ----
    // Theme 'christmas-live': while this listener's audio plays, an
    // AnalyserNode tapped off gainNode (after mute) splits the sound into one
    // log-spaced band per bulb (45 Hz - 9 kHz). Each bulb gets --lvl 0..1 with
    // a quick flare and an incandescent-like fade, auto-levelled per band so
    // quiet songs still animate. Frames are shown when they're HEARD: delayed
    // by getOutputLatencySec() (output delay + the listener's timing offset).
    // Paused / muted / hidden page / no phone audio: .ofd-live-on is removed
    // and the bulbs fall back to their normal twinkle. ~30 fps; stops when the
    // theme changes or animations are off.
    let liveOn = false, liveRaf = 0, liveAnalyser = null, liveBuf = null, liveBands = null;
    let liveEls = [], liveLvls = [], livePeaks = [], liveMeans = [], liveQueue = [], liveLastT = 0;
    // v0.33.280: the live lights change only the glow elements' own opacity
    // and transform (each on its own GPU layer), never a CSS variable on a
    // parent. A variable on the bulb (or on #of-deco) restyled the whole
    // subtree including the bulbs' SVG gradients 30 times a second, and on
    // iPhone/iPad that memory piled up until iOS killed the page (~1.9 GB,
    // page reload a few minutes in). Apple touch devices also update a bit
    // less often (~20/s instead of ~30/s).
    let liveTargets = [];      // bands: [{ halo, hot }] per bulb; party: { halo, glint, spots }
    const LIVE_MIN_MS = (/iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) ? 48 : 30;
    function liveClearInline() {
      const clear = (el) => { if (el) { el.style.removeProperty('opacity'); el.style.removeProperty('transform'); } };
      if (Array.isArray(liveTargets)) liveTargets.forEach(t => { clear(t.halo); clear(t.hot); });
      else if (liveTargets) { clear(liveTargets.halo); clear(liveTargets.glint); clear(liveTargets.spots); }
    }
    function liveOff() {
      if (decoLayer) decoLayer.classList.remove('ofd-live-on');
      liveClearInline();
    }
    // Modes: 'bands' (christmas-live: one band per bulb) and 'party'
    // (newyear-live, v0.33.226-beta: bass/mid/treble + energy -> --beat,
    // --energy, --treble on #of-deco, plus confetti bursts on big jumps).
    let liveMode = null, liveParty = null;
    function liveDecoUpdate(theme, animate) {
      liveMode = !animate ? null : theme === 'christmas-live' ? 'bands' : theme === 'newyear-live' ? 'party' : null;
      liveOn = !!liveMode;
      liveEls = (liveMode === 'bands' && decoLayer) ? Array.from(decoLayer.querySelectorAll('.ofd-lb'))
        : (liveMode === 'party' && decoLayer && decoLayer.querySelector('.ofd-nyball')) ? [0, 1, 2] : [];
      liveParty = liveMode === 'party' ? { beat: 0, treble: 0, energy: 0, ePeak: 0.05, eSlow: -1, lastBurst: 0 } : null;
      liveTargets = liveMode === 'bands'
        ? liveEls.map(b => ({ halo: b.querySelector('.ofd-halo'), hot: b.querySelector('.ofd-hot') }))
        : liveMode === 'party' && decoLayer
          ? { halo: decoLayer.querySelector('.ofd-nyball .ofd-nyhalo'), glint: decoLayer.querySelector('.ofd-nyball .ofd-nyglint'), spots: decoLayer.querySelector('.ofd-nyspots') }
          : [];
      liveLvls = liveEls.map(() => 0);
      livePeaks = liveEls.map(() => 0);
      liveMeans = liveEls.map(() => -1);
      liveQueue = []; liveBands = null;
      liveOff();
      // In the ShowPilot app (master.21), ask the app for the levels of
      // these ranges; it plays the audio, so it has the analyser's job.
      if (isAppMode()) {
        try { window.ShowPilotApp.send({ type: 'live', ranges: (liveOn && liveEls.length) ? liveRangesHz(liveEls.length) : null }); } catch (_) {}
      }
      if (liveOn && !liveRaf) liveRaf = requestAnimationFrame(liveFrame);
    }
    function liveEnsureAnalyser() {
      if (!audioCtx || !gainNode) return false;
      if (liveAnalyser && liveAnalyser.context === audioCtx) return true;   // re-attach after the engine is rebuilt
      try {
        liveAnalyser = audioCtx.createAnalyser();
        liveAnalyser.fftSize = 1024;
        liveAnalyser.smoothingTimeConstant = 0.35;
        gainNode.connect(liveAnalyser);
        liveBuf = new Uint8Array(liveAnalyser.frequencyBinCount);
        liveBands = null;
        return true;
      } catch (_) { liveAnalyser = null; return false; }
    }
    function liveBins(ranges) {
      const nyq = audioCtx.sampleRate / 2, bins = liveAnalyser.frequencyBinCount;
      return ranges.map(([f0, f1]) => {
        const b0 = Math.max(1, Math.floor((f0 / nyq) * bins));
        return [b0, Math.min(bins, Math.max(b0 + 1, Math.ceil((f1 / nyq) * bins)))];
      });
    }
    // Frequency ranges (Hz) for the current live mode: one per bulb, or
    // bass/mid/treble for the party mode.
    function liveRangesHz(n) {
      if (liveMode === 'party') return [[45, 180], [180, 2000], [4000, 11000]];
      const lo = 45, hi = 9000, ranges = [];
      for (let i = 0; i < n; i++) ranges.push([lo * Math.pow(hi / lo, i / n), lo * Math.pow(hi / lo, (i + 1) / n)]);
      return ranges;
    }
    function liveComputeBands(n) {
      return liveBins(liveRangesHz(n));
    }
    // One-shot confetti burst for New Year's Live (removed when done).
    function liveConfettiBurst() {
      const host = decoLayer && decoLayer.querySelector('.ofd-nyburst');
      if (!host) return;
      const div = document.createElement('div');
      div.innerHTML = decoConfetti(' ofd-anim', ['#facc15', '#fef3c7', '#e5e7eb', '#f59e0b'], 12, (Date.now() & 0xffff) + 1, 'ofdny');
      div.querySelectorAll('.ofdny-bit').forEach(el => { el.style.setProperty('--delay', (Math.random() * 0.3).toFixed(2) + 's'); el.style.setProperty('--dur', (2 + Math.random() * 1.2).toFixed(2) + 's'); });
      host.appendChild(div);
      setTimeout(() => div.remove(), 3800);
    }
    function liveFrame(t) {
      liveRaf = 0;
      if (!liveOn) return;
      liveRaf = requestAnimationFrame(liveFrame);
      if (t - liveLastT < LIVE_MIN_MS) return;
      liveLastT = t;
      // In the ShowPilot app the frames arrive from the app (already timed for
      // when they're heard) instead of from an analyser.
      const app = isAppMode();
      const playing = app
        ? (appLivePlaying && !isMuted && document.visibilityState === 'visible')
        : !!(currentSource && audioCtx && audioCtx.state === 'running' && !isMuted && document.visibilityState === 'visible');
      if (!playing || !liveEls.length || (!app && !liveEnsureAnalyser())) {
        liveOff();
        liveQueue = [];
        return;
      }
      const now = performance.now();
      if (!app) {
        if (!liveBands || liveBands.length !== liveEls.length) liveBands = liveComputeBands(liveEls.length);
        liveAnalyser.getByteFrequencyData(liveBuf);
        const raw = liveBands.map(([a, b]) => { let sum = 0; for (let k = a; k < b; k++) sum += liveBuf[k]; return sum / ((b - a) * 255); });
        liveQueue.push([now + Math.max(0, getOutputLatencySec()) * 1000, raw]);
      }
      let frame = null;
      while (liveQueue.length && liveQueue[0][0] <= now) frame = liveQueue.shift()[1];
      if (liveQueue.length > 90) liveQueue.splice(0, liveQueue.length - 90);
      if (!frame) return;
      decoLayer.classList.add('ofd-live-on');
      if (liveMode === 'party') {
        const P = liveParty;
        const onset = (i, x) => {           // same change-detection as the bulbs
          if (liveMeans[i] < 0) liveMeans[i] = x;
          liveMeans[i] = liveMeans[i] * 0.97 + x * 0.03;
          livePeaks[i] = Math.max(x - liveMeans[i], livePeaks[i] * 0.99, 0.04);
          return x < 0.04 ? 0 : Math.min(1, Math.max(0, (x - liveMeans[i]) / livePeaks[i]));
        };
        P.beat = Math.max(onset(0, frame[0]), P.beat * 0.8);
        P.treble = Math.max(onset(2, frame[2]), P.treble * 0.85);
        const overall = (frame[0] + frame[1] + frame[2]) / 3;
        // Energy is loudness against the song's peak, with a floor at typical
        // loud-music level (0.3) and a slow fade (~45 s half-life), so a quiet
        // intro reads as a fraction instead of "full" just because it's all
        // there is so far.
        P.ePeak = Math.max(overall, P.ePeak * 0.9995, 0.3);
        P.energy = P.energy * 0.85 + Math.min(1, overall / P.ePeak) * 0.15;
        P.eSlow = P.eSlow < 0 ? overall : P.eSlow * 0.985 + overall * 0.015;
        if (overall > P.eSlow * 1.6 && overall > 0.15 && now - P.lastBurst > 4000) { P.lastBurst = now; liveConfettiBurst(); }
        const T = liveTargets;
        if (T.halo) { T.halo.style.opacity = (0.12 + P.beat * 0.88).toFixed(3); T.halo.style.transform = 'scale(' + (0.85 + P.beat * 0.45).toFixed(3) + ')'; }
        if (T.glint) T.glint.style.opacity = (0.3 + P.treble * 0.7).toFixed(3);
        if (T.spots) T.spots.style.opacity = (0.18 + P.energy * 0.55 + P.beat * 0.27).toFixed(3);
        return;
      }
      for (let i = 0; i < liveEls.length; i++) {
        // React to CHANGE, not loudness: each band tracks its running average
        // (~1 s) and lights by how far it rises above it, relative to its
        // recent peak excursion. Steady sound (hiss, a held note) settles to a
        // calm glow; hits (drums, new notes, cymbals) flare. Near-silence stays dark.
        const x = frame[i];
        if (liveMeans[i] < 0) liveMeans[i] = x;
        liveMeans[i] = liveMeans[i] * 0.97 + x * 0.03;
        livePeaks[i] = Math.max(x - liveMeans[i], livePeaks[i] * 0.99, 0.04);
        const v = x < 0.04 ? 0 : Math.min(1, Math.max(0, (x - liveMeans[i]) / livePeaks[i]));
        liveLvls[i] = Math.max(v, liveLvls[i] * 0.84);
        const L = liveLvls[i], T = liveTargets[i];
        if (T && T.halo) { T.halo.style.opacity = (0.14 + L * 0.86).toFixed(3); T.halo.style.transform = 'scale(' + (0.72 + L * 0.62).toFixed(3) + ')'; }
        if (T && T.hot) T.hot.style.opacity = (0.03 + L * 0.52).toFixed(3);
      }
    }

    function applyDecoration(theme, animated, customColor) {
      theme = theme || 'none';
      animated = (animated !== false);
      const customColorKey = customColor || '';
      if (theme === currentDecoration && animated === currentDecorationAnimated && customColorKey === currentCustomColor) return;
      currentDecoration = theme;
      currentDecorationAnimated = animated;
      currentCustomColor = customColorKey;

      // Update panel theme class — strip all existing of-theme-* and add new one
      panel.className = panel.className.split(/\s+/)
        .filter(c => !c.startsWith('of-theme-'))
        .join(' ').trim();
      // Clear any prior inline background overrides
      panel.style.removeProperty('background');
      panel.style.removeProperty('background-image');
      panel.style.removeProperty('background-color');
      if (theme !== 'none') {
        panel.classList.add('of-theme-' + theme);
      } else if (customColorKey) {
        // Custom color when no theme — must use !important to beat the CSS rule's !important.
        // Value is either a hex like "#1a1a2e" OR a CSS gradient like "linear-gradient(...)".
        // background-color only takes solid colors; gradients go in background-image.
        const isGradient = customColorKey.indexOf('gradient') >= 0;
        if (isGradient) {
          panel.style.setProperty('background-color', 'transparent', 'important');
          panel.style.setProperty('background-image', customColorKey, 'important');
        } else {
          panel.style.setProperty('background-image', 'none', 'important');
          panel.style.setProperty('background-color', customColorKey, 'important');
        }
      }
      // (else: leave defaults, base CSS rule applies)
      // v0.33.207: lets the song progress bar pick up the new theme color.
      try { window.dispatchEvent(new CustomEvent('showpilot:player-theme', { detail: { theme } })); } catch {}

      // Create overlay layer if missing.
      // Lives INSIDE the player bar (top:0, left:0, full width/height) so the
      // colored player background gives decorations contrast. overflow:visible
      // so animations like falling leaves can spill below the player edge.
      if (!decoLayer) {
        decoLayer = document.createElement('div');
        decoLayer.id = 'of-deco';
        decoLayer.style.cssText = `
          position: absolute; top: 0; left: 0; right: 0; bottom: 0;
          pointer-events: none; overflow: visible;
          z-index: 0;
        `;
        panel.style.position = panel.style.position || 'fixed';
        panel.style.overflow = 'visible';
        // Insert decoration as the FIRST child so player content sits on top
        panel.insertBefore(decoLayer, panel.firstChild);
      }

      // Honor user's prefers-reduced-motion at OS level
      const prefersReduced = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const animate = animated && !prefersReduced;

      decoLayer.innerHTML = renderDecoration(theme, animate);
      liveDecoUpdate(theme, animate);
      // Reset panel padding-top in case previous decoration needed extra room
      // v0.33.278-master.19: themes whose border hangs down INTO the bar
      // (bulbs, papel picado, lanterns, beads) push the player content below
      // it, so the song title isn't drawn on top of the decoration. !important
      // so it also beats the two-row layout's padding. Themes drawn above the
      // bar or falling through it keep the usual padding.
      const clearPx = DECO_TOP_CLEARANCE[theme] || 0;
      currentDecoClearance = clearPx;
      panel.style.removeProperty('padding-top');
      if (clearPx) panel.style.setProperty('padding-top', (clearPx + 8) + 'px', 'important');
      else panel.style.paddingTop = (theme === 'none') ? '12px' : '20px';
      if (panelMode === 'open') document.body.style.paddingBottom = playerBodyPad();

      // ---- Toast/banner theme inheritance (v0.24.4+) ----
      // Make the winner toast match the player's color palette by mapping
      // the player's CSS variables (--of-bg, --of-border, --of-glow) onto
      // the toast's variables (--showpilot-toast-*). Templates that set
      // their own --showpilot-toast-* vars in their CSS still win because
      // we only fill values that aren't already template-set.
      //
      // requestAnimationFrame waits one frame so the panel's computed
      // styles reflect the just-applied class change. Reading them
      // synchronously here would return the OLD theme's values.
      requestAnimationFrame(applyPlayerThemeToToast);
    }

    // Read the player panel's computed theme variables and propagate them
    // to the toast/banner CSS variables on :root. Idempotent — safe to call
    // multiple times. Only sets a toast variable if (a) the player has a
    // value for it AND (b) the toast variable isn't already set by the
    // template's own stylesheet (we check inline-style only, since
    // template-set values in stylesheets have lower specificity than
    // root.style and would get overridden silently if we always wrote).
    function applyPlayerThemeToToast() {
      try {
        const root = document.documentElement;
        const panelEl = document.getElementById('of-listen-panel');
        if (!panelEl) return;
        const cs = getComputedStyle(panelEl);

        // For custom solid/gradient colors (no theme class), the panel
        // has inline background-image/background-color rather than the
        // theme's --of-bg. Use whichever is actually rendering.
        const ofBg = (cs.getPropertyValue('--of-bg') || '').trim();
        const inlineImg = (panelEl.style.backgroundImage || '').trim();
        const inlineColor = (panelEl.style.backgroundColor || '').trim();
        const effectiveBg = inlineImg && inlineImg !== 'none'
          ? inlineImg
          : (inlineColor && inlineColor !== 'transparent' ? inlineColor : ofBg);

        const ofBorder = (cs.getPropertyValue('--of-border') || '').trim();
        const ofGlow = (cs.getPropertyValue('--of-glow') || '').trim();

        // Helper — set a toast var only if we have a player value AND
        // the user hasn't already explicitly set it (via inline root style).
        // Template-set CSS rules are NOT inline — they have lower
        // specificity and root.style overrides them, which is what we want
        // unless the template explicitly opted into theme-matching by
        // leaving the var unset. (Templates wanting custom colors should
        // use !important in their CSS to win against this.)
        const setIfPlayerHasValue = (varName, value) => {
          if (!value) return;
          root.style.setProperty(varName, value);
        };
        setIfPlayerHasValue('--showpilot-toast-bg', effectiveBg);
        setIfPlayerHasValue('--showpilot-toast-border', ofBorder);
        setIfPlayerHasValue('--showpilot-toast-accent', ofGlow);
      } catch (e) {
        // Non-fatal — toast just stays default-themed
      }
    }
    // Expose for the winner toast script (injected separately) so it can
    // re-apply on each toast render in case the theme changed since the
    // last appearance.
    window.ShowPilotApplyPlayerThemeToToast = applyPlayerThemeToToast;

    // ---- Player decorations (v0.33.224 redesign) ----
    // Each theme returns HTML (with its own <style>) for the decoration layer
    // (#of-deco) inside the Listen-on-Phone player. Design rules:
    // - Things that fly or perch (bats, pumpkins, fireworks, menorah, eggs)
    //   live on/above the player's top edge, never over its controls or text.
    // - Only transform/opacity are animated (cheap on phones); no animated
    //   filters.
    // - Every element gets its own timing/size/path (seeded, so it's the same
    //   on every load), and each theme also looks deliberate when static
    //   (animations off or prefers-reduced-motion).
    function renderDecoration(theme, animate) {
      const A = animate ? ' ofd-anim' : '';
      switch (theme) {
        case 'christmas':    return decoChristmas(A);
        case 'christmas-live': return decoChristmas(A, true);   // v0.33.225-beta: reacts to the music
        case 'halloween':    return decoHalloween(A);
        case 'easter':       return decoEaster(A);
        case 'stpatricks':   return decoStPatricks(A);
        case 'independence': return decoIndependence(A);
        case 'valentines':   return decoValentines(A);
        case 'hanukkah':     return decoHanukkah(A);
        case 'thanksgiving': return decoThanksgiving(A);
        case 'snow':         return decoSnow(A);
        case 'newyear':      return decoNewYear(A);
        case 'newyear-live': return decoNewYear(A, true);     // v0.33.226-beta: music-driven
        case 'dayofthedead': return decoDayOfDead(A);
        case 'diwali':       return decoDiwali(A);
        case 'kwanzaa':      return decoKwanzaa(A);
        case 'lunarnewyear': return decoLunarNewYear(A);
        case 'mardigras':    return decoMardiGras(A);
        default:             return '';
      }
    }

    // Deterministic pseudo-random (same layout every load).
    function decoRand(seed) {
      let s = seed >>> 0;
      return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    }
    const decoBase = `
      #of-deco .ofd { position:absolute; pointer-events:none; }
      #of-deco .ofd svg { display:block; overflow:visible; }
    `;

    // ---------- Christmas: C9 bulbs on a scalloped green wire ----------
    function decoChristmas(A, live) {
      const N = 16;
      const palette = [
        ['#ff3b3b', '#b91c1c'], ['#22c55e', '#15803d'], ['#3b82f6', '#1d4ed8'],
        ['#ff9f1a', '#c2410c'], ['#ffe14d', '#ca8a04'],
      ];
      const r = decoRand(12);
      let wire = '';
      for (let i = 0; i < N; i++) {
        const x0 = (i / N) * 1000, x1 = ((i + 1) / N) * 1000;
        wire += `${i ? '' : 'M' + x0 + ',3 '}Q${(x0 + x1) / 2},20 ${x1},3 `;
      }
      let clips = '', bulbs = '';
      for (let i = 0; i <= N; i++) clips += `<circle cx="${(i / N) * 1000}" cy="3" r="2.2"/>`;
      for (let i = 0; i < N; i++) {
        const [hi, lo] = palette[i % palette.length];
        const dur = (2.6 + r() * 3.4).toFixed(2);
        const delay = (-r() * 6).toFixed(2);
        const twinkle = (i % 5 === 2) ? ' ofd-twinkle' : '';
        const tilt = ((r() - 0.5) * 16).toFixed(1);
        bulbs += `
          <div class="ofd ofd-bulb${A}${twinkle}${live ? ' ofd-lb' : ''}" style="left:${((i + 0.5) / N) * 100}%;--c:${hi};--dur:${dur}s;--delay:${delay}s;--lvl:0;transform:translateX(-50%) rotate(${tilt}deg)">
            <div class="ofd-halo"></div>
            <svg viewBox="0 0 20 36" width="15" height="27" aria-hidden="true">
              <defs><linearGradient id="ofdB${i}" x1="0" x2="1">
                <stop offset="0" stop-color="${lo}"/><stop offset=".45" stop-color="${hi}"/><stop offset="1" stop-color="${lo}"/>
              </linearGradient></defs>
              <rect x="6.5" y="0" width="7" height="8" rx="1.2" fill="#166534"/>
              <rect x="6.5" y="1.5" width="7" height="1" fill="#14532d"/>
              <rect x="6.5" y="4" width="7" height="1" fill="#14532d"/>
              <path d="M4,11 C4,8.5 16,8.5 16,11 C18.5,18 14,27 10,35 C6,27 1.5,18 4,11 Z" fill="url(#ofdB${i})"/>
              <path d="M6.2,12 C6,17 7.2,23 8.8,28" stroke="rgba(255,255,255,.55)" stroke-width="1.3" fill="none" stroke-linecap="round"/>
              <path class="ofd-hot" d="M4,11 C4,8.5 16,8.5 16,11 C18.5,18 14,27 10,35 C6,27 1.5,18 4,11 Z" fill="#fff"/>
            </svg>
          </div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-wire { left:0; right:0; top:0; height:24px; width:100%; }
        #of-deco .ofd-bulb { top:9px; }
        #of-deco .ofd-bulb .ofd-halo { position:absolute; left:50%; top:62%; width:34px; height:34px; margin:-17px 0 0 -17px;
          border-radius:50%; background: radial-gradient(circle, var(--c) 0%, transparent 68%); opacity:.55; }
        #of-deco .ofd-bulb .ofd-hot { opacity:.18; }
        #of-deco .ofd-bulb.ofd-anim .ofd-halo { animation: ofdGlow var(--dur) ease-in-out var(--delay) infinite alternate; }
        #of-deco .ofd-bulb.ofd-anim .ofd-hot  { animation: ofdHot  var(--dur) ease-in-out var(--delay) infinite alternate; }
        #of-deco .ofd-bulb.ofd-twinkle.ofd-anim .ofd-halo, #of-deco .ofd-bulb.ofd-twinkle.ofd-anim .ofd-hot { animation-name: ofdTwinkle; animation-direction: normal; animation-duration: calc(var(--dur) * 1.6); }
        @keyframes ofdGlow { from { opacity:.38; transform:scale(.85); } to { opacity:.75; transform:scale(1.08); } }
        @keyframes ofdHot  { from { opacity:.08; } to { opacity:.28; } }
        @keyframes ofdTwinkle { 0%,55%,100% { opacity:.6; } 65% { opacity:.05; } 72% { opacity:.7; } 80% { opacity:.12; } 88% { opacity:.65; } }
        /* "Live": while music plays, each bulb follows its frequency band (--lvl, set by the player). */
        /* (opacity/transform set per frame on the elements themselves; see liveFrame) */
        #of-deco.ofd-live-on .ofd-bulb.ofd-lb .ofd-halo { animation:none; opacity:.14; transform:scale(.72); will-change: opacity, transform; }
        #of-deco.ofd-live-on .ofd-bulb.ofd-lb .ofd-hot  { animation:none; opacity:.03; }
      </style>
      <svg class="ofd ofd-wire" viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true">
        <path d="${wire}" fill="none" stroke="#14532d" stroke-width="2.2" vector-effect="non-scaling-stroke"/>
        <path d="${wire}" fill="none" stroke="rgba(134,239,172,.25)" stroke-width=".8" vector-effect="non-scaling-stroke" transform="translate(0,-.6)"/>
        <g fill="#0f3d21">${clips}</g>
      </svg>
      ${bulbs}`;
    }

    // ---------- Halloween: realistic bats + perched jack-o'-lanterns ----------
    function decoBatSvg(id) {
      // viewBox 0 0 100 60; shoulders at (46,26) and (54,26).
      const wingR = 'M54,25 L70,15 Q77,11 83,14 L99,23 Q91,27 89,37 Q82,33 75,41 Q68,36 57,38 Q55,33 54,25 Z';
      const bonesR = 'M70,15 L89,37 M70,15 L75,41 M70,15 L99,23 M63,20 L57,38';
      const mirror = (d) => d.replace(/(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/g, (m, x, y) => (100 - parseFloat(x)) + ',' + y);
      const wingL = mirror(wingR), bonesL = mirror(bonesR);
      return `
        <svg viewBox="0 0 100 60" aria-hidden="true">
          <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#2a1f33"/><stop offset="1" stop-color="#0c0810"/>
          </linearGradient></defs>
          <g class="ofd-bat-body">
            <g class="ofd-wing ofd-wing-l">
              <path d="${wingL}" fill="url(#${id})"/>
              <path d="${bonesL}" stroke="#3b2d47" stroke-width=".9" fill="none" stroke-linecap="round"/>
              <path d="M30,15 l-2,-3 l3,1 Z" fill="#0c0810"/>
            </g>
            <g class="ofd-wing ofd-wing-r">
              <path d="${wingR}" fill="url(#${id})"/>
              <path d="${bonesR}" stroke="#3b2d47" stroke-width=".9" fill="none" stroke-linecap="round"/>
              <path d="M70,15 l2,-3 l-3,1 Z" fill="#0c0810"/>
            </g>
            <path d="M50,20 C55,20 56.5,26 55.5,32 C54.8,38 52,43 50,44 C48,43 45.2,38 44.5,32 C43.5,26 45,20 50,20 Z" fill="#1c1422"/>
            <path d="M46.2,21.5 L44.8,14.5 L48.6,19.6 Z M53.8,21.5 L55.2,14.5 L51.4,19.6 Z" fill="#1c1422"/>
            <circle cx="48.3" cy="23.2" r=".75" fill="#f59e0b" opacity=".85"/>
            <circle cx="51.7" cy="23.2" r=".75" fill="#f59e0b" opacity=".85"/>
            <path d="M47.5,43 L46,48 M52.5,43 L54,48" stroke="#1c1422" stroke-width="1.3" stroke-linecap="round"/>
          </g>
        </svg>`;
    }
    function decoPumpkinSvg(id) {
      return `
        <svg viewBox="0 0 60 48" aria-hidden="true">
          <defs>
            <radialGradient id="${id}" cx="45%" cy="38%" r="65%">
              <stop offset="0" stop-color="#ffb347"/><stop offset=".55" stop-color="#f06d0e"/><stop offset="1" stop-color="#9a3406"/>
            </radialGradient>
            <radialGradient id="${id}g" cx="50%" cy="55%" r="60%">
              <stop offset="0" stop-color="#fff7c2"/><stop offset=".45" stop-color="#ffd23f"/><stop offset="1" stop-color="#ff8c00"/>
            </radialGradient>
          </defs>
          <path d="M29,9 C28,4 30,1 34,0.5 C33,3 32,6 32.5,9 Z" fill="#4d5d2a"/>
          <path d="M33,4 C37,2 41,3 42,6" stroke="#5c7a2e" stroke-width="1.2" fill="none" stroke-linecap="round"/>
          <ellipse cx="14" cy="28" rx="12" ry="17" fill="url(#${id})"/>
          <ellipse cx="46" cy="28" rx="12" ry="17" fill="url(#${id})"/>
          <ellipse cx="22" cy="28" rx="11" ry="19" fill="url(#${id})"/>
          <ellipse cx="38" cy="28" rx="11" ry="19" fill="url(#${id})"/>
          <ellipse cx="30" cy="28" rx="10" ry="19.5" fill="url(#${id})"/>
          <path d="M22,11 C19,20 19,37 22,46 M38,11 C41,20 41,37 38,46 M14,12 C9,20 9,37 14,45 M46,12 C51,20 51,37 46,45" stroke="rgba(110,35,0,.45)" stroke-width="1" fill="none"/>
          <g class="ofd-carve" fill="url(#${id}g)">
            <path d="M17,22 L24,21 L21,15 Z"/>
            <path d="M43,22 L36,21 L39,15 Z"/>
            <path d="M28.2,27 L31.8,27 L30,24 Z"/>
            <path d="M14,31 C19,39 41,39 46,31 L42,32 L40,35 L37,32.5 L34,36 L31,33 L28,36.5 L25,33 L22,35.5 L19.5,32.5 Z"/>
          </g>
        </svg>`;
    }
    function decoHalloween(A) {
      const r = decoRand(31);
      const bats = [
        { top: -44, size: 58, dur: 13, dir: 'ltr', flap: .19, glide: true },
        { top: -30, size: 40, dur: 17, dir: 'rtl', flap: .16, glide: false },
        { top: -58, size: 32, dur: 21, dir: 'ltr', flap: .15, glide: true },
        { top: -22, size: 48, dur: 15, dir: 'rtl', flap: .18, glide: true },
      ];
      let html = '';
      bats.forEach((b, i) => {
        const far = b.size < 42 ? `opacity:${b.size < 36 ? .7 : .85};` : '';
        html += `
          <div class="ofd ofd-bat ${b.dir}${A}" style="top:${b.top}px;--dur:${b.dur}s;--delay:${(-r() * b.dur).toFixed(2)}s;${far}${A ? '' : `left:${14 + i * 22}%;`}">
            <div class="ofd-bat-bob" style="--bob:${(2.1 + r() * 1.4).toFixed(2)}s">
              <div class="ofd-bat-flap ${b.glide ? 'glide' : ''}" style="width:${b.size}px;height:${(b.size * .6).toFixed(0)}px;--flap:${b.flap}s;--cycle:${(b.flap * 7).toFixed(2)}s">
                ${decoBatSvg('ofdBat' + i)}
              </div>
            </div>
          </div>`;
      });
      html += `
        <div class="ofd ofd-pumpkin${A}" style="left:10px;width:46px;--fl:1.7s">${decoPumpkinSvg('ofdPk1')}</div>
        <div class="ofd ofd-pumpkin${A}" style="right:12px;width:36px;--fl:2.3s">${decoPumpkinSvg('ofdPk2')}</div>`;
      return `<style>${decoBase}
        #of-deco .ofd-bat { left:0; }
        #of-deco .ofd-bat.rtl .ofd-bat-flap { transform: scaleX(-1); }
        #of-deco .ofd-bat.ofd-anim.ltr { animation: ofdBatL var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-bat.ofd-anim.rtl { animation: ofdBatR var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-bat.ofd-anim .ofd-bat-bob { animation: ofdBatBob var(--bob) ease-in-out infinite alternate; }
        #of-deco .ofd-bat-flap svg { width:100%; height:100%; }
        #of-deco .ofd-bat .ofd-wing { transform-box: view-box; }
        #of-deco .ofd-bat .ofd-wing-l { transform-origin: 46px 25px; transform: rotate(8deg); }
        #of-deco .ofd-bat .ofd-wing-r { transform-origin: 54px 25px; transform: rotate(-8deg); }
        #of-deco .ofd-bat.ofd-anim .ofd-wing-l { animation: ofdFlapL var(--flap) cubic-bezier(.45,0,.55,1) infinite; }
        #of-deco .ofd-bat.ofd-anim .ofd-wing-r { animation: ofdFlapR var(--flap) cubic-bezier(.45,0,.55,1) infinite; }
        #of-deco .ofd-bat.ofd-anim .ofd-bat-body { transform-box: view-box; animation: ofdLift var(--flap) ease-in-out infinite; }
        #of-deco .ofd-bat.ofd-anim .glide .ofd-wing-l { animation: ofdGlideL var(--cycle) linear infinite; }
        #of-deco .ofd-bat.ofd-anim .glide .ofd-wing-r { animation: ofdGlideR var(--cycle) linear infinite; }
        #of-deco .ofd-bat.ofd-anim .glide .ofd-bat-body { animation: ofdGlideLift var(--cycle) linear infinite; }
        /* Quick downstroke (0-38%), slower upstroke. Up = wing tips raised. */
        @keyframes ofdFlapR { 0% { transform: rotate(-38deg); } 38% { transform: rotate(30deg) scaleY(.92); } 100% { transform: rotate(-38deg); } }
        @keyframes ofdFlapL { 0% { transform: rotate(38deg); }  38% { transform: rotate(-30deg) scaleY(.92); } 100% { transform: rotate(38deg); } }
        @keyframes ofdLift  { 0%,100% { transform: translateY(1.5px); } 45% { transform: translateY(-2px); } }
        /* Four flaps, then a short glide with wings held slightly raised. */
        @keyframes ofdGlideR {
          0% { transform: rotate(-38deg); } 8% { transform: rotate(30deg); } 15% { transform: rotate(-38deg); }
          23% { transform: rotate(30deg); } 30% { transform: rotate(-38deg); } 38% { transform: rotate(30deg); }
          45% { transform: rotate(-38deg); } 53% { transform: rotate(30deg); } 60% { transform: rotate(-12deg); }
          95% { transform: rotate(-10deg); } 100% { transform: rotate(-38deg); } }
        @keyframes ofdGlideL {
          0% { transform: rotate(38deg); } 8% { transform: rotate(-30deg); } 15% { transform: rotate(38deg); }
          23% { transform: rotate(-30deg); } 30% { transform: rotate(38deg); } 38% { transform: rotate(-30deg); }
          45% { transform: rotate(38deg); } 53% { transform: rotate(-30deg); } 60% { transform: rotate(12deg); }
          95% { transform: rotate(10deg); } 100% { transform: rotate(38deg); } }
        @keyframes ofdGlideLift { 0%,60% { transform: translateY(0); } 80% { transform: translateY(2.5px); } 100% { transform: translateY(0); } }
        @keyframes ofdBatL { from { transform: translateX(-90px); } to { transform: translateX(calc(100vw + 90px)); } }
        @keyframes ofdBatR { from { transform: translateX(calc(100vw + 90px)); } to { transform: translateX(-90px); } }
        @keyframes ofdBatBob {
          0% { transform: translateY(0) rotate(-3deg); } 30% { transform: translateY(-9px) rotate(4deg); }
          55% { transform: translateY(4px) rotate(-5deg); } 80% { transform: translateY(-5px) rotate(2deg); } 100% { transform: translateY(6px) rotate(-2deg); } }
        #of-deco .ofd-pumpkin { bottom:100%; margin-bottom:-6px; }
        #of-deco .ofd-pumpkin svg { width:100%; height:auto; filter: drop-shadow(0 2px 3px rgba(0,0,0,.55)); }
        #of-deco .ofd-pumpkin.ofd-anim .ofd-carve { animation: ofdFlicker var(--fl) steps(1) infinite; }
        @keyframes ofdFlicker { 0% { opacity:1; } 12% { opacity:.78; } 19% { opacity:.96; } 41% { opacity:.84; } 47% { opacity:1; } 68% { opacity:.72; } 74% { opacity:.93; } 90% { opacity:.86; } }
      </style>${html}`;
    }

    // ---------- Snow: crystal flakes drifting down + a snow cap ----------
    function decoFlakeSvg(arms) {
      let d = '';
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a);
        const pt = (x, y) => `${(10 + x * c - y * s).toFixed(2)},${(10 + x * s + y * c).toFixed(2)}`;
        d += `M${pt(0, 0)} L${pt(9, 0)} M${pt(5, 0)} L${pt(7.2, arms)} M${pt(5, 0)} L${pt(7.2, -arms)} `;
      }
      return `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" stroke="#fff" stroke-width="1.1" stroke-linecap="round" fill="none"/></svg>`;
    }
    function decoSnow(A) {
      const r = decoRand(7);
      let flakes = '';
      for (let i = 0; i < 14; i++) {
        const size = 7 + Math.round(r() * 9);
        flakes += `
          <div class="ofd ofd-flake${A}" style="left:${(3 + r() * 94).toFixed(1)}%;${A ? '' : `top:${(12 + r() * 50).toFixed(0)}%;`}width:${size}px;height:${size}px;--dur:${(7 + r() * 7).toFixed(2)}s;--delay:${(-r() * 14).toFixed(2)}s;--sway:${(2.5 + r() * 2.5).toFixed(2)}s;opacity:${(.55 + r() * .45).toFixed(2)}">
            <div class="ofd-flake-sway">${decoFlakeSvg(1.6 + r() * 1.8)}</div>
          </div>`;
      }
      let cap = 'M0,0 L0,5 ';
      for (let x = 0; x <= 1000; x += 40) cap += `Q${x + 20},${10 + ((x / 40) % 3) * 2.2} ${x + 40},5 `;
      cap += 'L1000,0 Z';
      return `<style>${decoBase}
        #of-deco .ofd-cap { left:0; right:0; top:-3px; width:100%; height:14px; filter: drop-shadow(0 1px 1.5px rgba(30,64,175,.35)); }
        #of-deco .ofd-flake { top:-24px; }
        #of-deco .ofd-flake svg { width:100%; height:100%; }
        #of-deco .ofd-flake.ofd-anim { animation: ofdFall var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-flake.ofd-anim .ofd-flake-sway { animation: ofdSway var(--sway) ease-in-out infinite alternate; }
        @keyframes ofdFall { 0% { transform: translateY(0) rotate(0); opacity:0; } 8% { opacity:1; } 85% { opacity:1; } 100% { transform: translateY(150px) rotate(200deg); opacity:0; } }
        @keyframes ofdSway { from { transform: translateX(-10px); } to { transform: translateX(10px); } }
      </style>
      <svg class="ofd ofd-cap" viewBox="0 0 1000 14" preserveAspectRatio="none" aria-hidden="true"><path d="${cap}" fill="#f8fbff"/></svg>
      ${flakes}`;
    }

    // ---------- Thanksgiving: maple + oak leaves tumbling down ----------
    function decoThanksgiving(A) {
      const maple = 'M10,1 L11.6,5.4 L14.6,3.6 L14,7.6 L18.4,7 L16.2,10 L19,11.4 L14.2,13.4 L14.8,15.2 L11,14.2 L10.6,19 L9.4,19 L9,14.2 L5.2,15.2 L5.8,13.4 L1,11.4 L3.8,10 L1.6,7 L6,7.6 L5.4,3.6 L8.4,5.4 Z';
      const oak = 'M10,1 C12,2 11,4 13,4.5 C15.5,5 14,7.5 15.5,8.5 C17.5,10 15,12 16,13.5 C17,15.5 13.5,15.5 12,17 C11.2,18 10.6,19 10,19 C9.4,19 8.8,18 8,17 C6.5,15.5 3,15.5 4,13.5 C5,12 2.5,10 4.5,8.5 C6,7.5 4.5,5 7,4.5 C9,4 8,2 10,1 Z';
      const colors = ['#c2410c', '#b45309', '#d97706', '#9a3412', '#a16207', '#dc2626', '#ca8a04'];
      const r = decoRand(55);
      let leaves = '';
      for (let i = 0; i < 10; i++) {
        const size = 13 + Math.round(r() * 8), c = colors[i % colors.length];
        leaves += `
          <div class="ofd ofd-leaf${A}" style="left:${(4 + r() * 92).toFixed(1)}%;${A ? '' : `top:${(8 + r() * 55).toFixed(0)}%;transform:rotate(${Math.round(r() * 360)}deg);`}width:${size}px;height:${size}px;--dur:${(8 + r() * 6).toFixed(2)}s;--delay:${(-r() * 14).toFixed(2)}s;--sway:${(2 + r() * 2).toFixed(2)}s">
            <div class="ofd-leaf-sway"><div class="ofd-leaf-tumble" style="--tum:${(2.4 + r() * 2).toFixed(2)}s">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="${i % 3 ? maple : oak}" fill="${c}"/><path d="M10,19 L10,6" stroke="rgba(60,20,0,.55)" stroke-width=".8"/></svg>
            </div></div>
          </div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-leaf { top:-26px; }
        #of-deco .ofd-leaf svg { width:100%; height:100%; }
        #of-deco .ofd-leaf.ofd-anim { animation: ofdLeafFall var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-leaf.ofd-anim .ofd-leaf-sway { animation: ofdLeafSway var(--sway) ease-in-out infinite alternate; }
        #of-deco .ofd-leaf.ofd-anim .ofd-leaf-tumble { animation: ofdTumble var(--tum) linear infinite; }
        @keyframes ofdLeafFall { 0% { transform: translateY(0); opacity:0; } 8% { opacity:1; } 88% { opacity:1; } 100% { transform: translateY(150px); opacity:0; } }
        @keyframes ofdLeafSway { from { transform: translateX(-16px) rotate(-18deg); } to { transform: translateX(16px) rotate(18deg); } }
        @keyframes ofdTumble { from { transform: rotateX(0) rotateY(0) rotate(0); } to { transform: rotateX(360deg) rotateY(180deg) rotate(90deg); } }
      </style>${leaves}`;
    }

    // ---------- St. Patrick's: shamrocks drifting + gold glints ----------
    function decoStPatricks(A) {
      const leaf = 'M10,10 C7.5,7 4,6.5 4.2,4 C4.4,1.8 7.4,1.6 8.5,3.4 C9.2,1.4 12.4,1.6 12.6,3.8 C12.8,6.2 11.5,7.6 10,10 Z';
      const shamrock = (fill) => `<svg viewBox="0 0 20 22" aria-hidden="true"><g fill="${fill}">
          <path d="${leaf}"/><path d="${leaf}" transform="rotate(120 10 10)"/><path d="${leaf}" transform="rotate(240 10 10)"/></g>
          <path d="M10,11 C10.5,15 12,18 13.5,21" stroke="${fill}" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>`;
      const greens = ['#16a34a', '#22c55e', '#15803d', '#4ade80'];
      const r = decoRand(17);
      let html = '';
      for (let i = 0; i < 9; i++) {
        const size = 13 + Math.round(r() * 8);
        html += `
          <div class="ofd ofd-leaf${A}" style="left:${(4 + r() * 92).toFixed(1)}%;${A ? '' : `top:${(8 + r() * 55).toFixed(0)}%;`}width:${size}px;height:${(size * 1.1).toFixed(0)}px;--dur:${(9 + r() * 6).toFixed(2)}s;--delay:${(-r() * 15).toFixed(2)}s;--sway:${(2.2 + r() * 2).toFixed(2)}s">
            <div class="ofd-leaf-sway"><div class="ofd-leaf-tumble" style="--tum:${(3 + r() * 2).toFixed(2)}s">${shamrock(greens[i % greens.length])}</div></div>
          </div>`;
      }
      for (let i = 0; i < 6; i++) {
        html += `<div class="ofd ofd-glint${A}" style="left:${(8 + i * 16 + r() * 6).toFixed(1)}%;top:${(-6 + r() * 10).toFixed(0)}px;--delay:${(-r() * 3).toFixed(2)}s">
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M5,0 L6,4 L10,5 L6,6 L5,10 L4,6 L0,5 L4,4 Z" fill="#fde047"/></svg></div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-leaf { top:-26px; }
        #of-deco .ofd-leaf svg { width:100%; height:100%; }
        #of-deco .ofd-leaf.ofd-anim { animation: ofdCloverFall var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-leaf.ofd-anim .ofd-leaf-sway { animation: ofdCloverSway var(--sway) ease-in-out infinite alternate; }
        #of-deco .ofd-leaf.ofd-anim .ofd-leaf-tumble { animation: ofdCloverTumble var(--tum) linear infinite; }
        @keyframes ofdCloverFall { 0% { transform: translateY(0); opacity:0; } 8% { opacity:1; } 88% { opacity:1; } 100% { transform: translateY(150px); opacity:0; } }
        @keyframes ofdCloverSway { from { transform: translateX(-14px) rotate(-15deg); } to { transform: translateX(14px) rotate(15deg); } }
        @keyframes ofdCloverTumble { from { transform: rotateY(0) rotate(0); } to { transform: rotateY(360deg) rotate(60deg); } }
        #of-deco .ofd-glint { opacity:.7; }
        #of-deco .ofd-glint.ofd-anim { animation: ofdGlint 3s ease-in-out var(--delay) infinite; }
        @keyframes ofdGlint { 0%,70%,100% { opacity:0; transform: scale(.4) rotate(0); } 82% { opacity:1; transform: scale(1.1) rotate(45deg); } }
      </style>${html}`;
    }

    // ---------- Valentine's: hearts rising and fading ----------
    function decoValentines(A) {
      const heart = 'M10,17.5 C10,17.5 1.5,12 1.5,6.5 C1.5,3.6 3.6,1.8 6,1.8 C7.8,1.8 9.2,2.9 10,4.4 C10.8,2.9 12.2,1.8 14,1.8 C16.4,1.8 18.5,3.6 18.5,6.5 C18.5,12 10,17.5 10,17.5 Z';
      const colors = [['#f43f5e', '#be123c'], ['#fb7185', '#e11d48'], ['#ec4899', '#be185d'], ['#fda4af', '#f43f5e']];
      const r = decoRand(14);
      let html = '';
      for (let i = 0; i < 10; i++) {
        const size = 11 + Math.round(r() * 10), [a, b] = colors[i % colors.length];
        html += `
          <div class="ofd ofd-heart${A}" style="left:${(4 + r() * 92).toFixed(1)}%;${A ? '' : `bottom:${(20 + r() * 60).toFixed(0)}%;`}width:${size}px;height:${size}px;--dur:${(6 + r() * 5).toFixed(2)}s;--delay:${(-r() * 11).toFixed(2)}s;--sway:${(1.8 + r() * 1.6).toFixed(2)}s">
            <div class="ofd-heart-sway"><svg viewBox="0 0 20 20" aria-hidden="true">
              <defs><linearGradient id="ofdH${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
              <path d="${heart}" fill="url(#ofdH${i})"/><ellipse cx="6.2" cy="5.6" rx="2" ry="1.3" fill="rgba(255,255,255,.55)" transform="rotate(-25 6.2 5.6)"/></svg></div>
          </div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-heart { bottom:0; }
        #of-deco .ofd-heart svg { width:100%; height:100%; }
        #of-deco .ofd-heart.ofd-anim { animation: ofdRise var(--dur) ease-out var(--delay) infinite; }
        #of-deco .ofd-heart.ofd-anim .ofd-heart-sway { animation: ofdHeartSway var(--sway) ease-in-out infinite alternate; }
        @keyframes ofdRise { 0% { transform: translateY(10px) scale(.6); opacity:0; } 12% { opacity:.95; } 70% { opacity:.85; } 100% { transform: translateY(-150px) scale(1.05); opacity:0; } }
        @keyframes ofdHeartSway { from { transform: translateX(-8px) rotate(-10deg); } to { transform: translateX(8px) rotate(10deg); } }
      </style>${html}`;
    }

    // ---------- Easter: patterned eggs nestled in grass on the top edge ----------
    function decoEaster(A) {
      const eggs = [
        ['#fbcfe8', '#db2777', 'zig'], ['#bae6fd', '#0284c7', 'dots'], ['#fef08a', '#ca8a04', 'bands'],
        ['#bbf7d0', '#16a34a', 'zig'], ['#ddd6fe', '#7c3aed', 'dots'], ['#fed7aa', '#ea580c', 'bands'], ['#a5f3fc', '#0891b2', 'zig'],
      ];
      const pattern = (kind, c) => kind === 'zig'
        ? `<path d="M2,12 L4.5,9.5 L7,12 L9.5,9.5 L12,12 L14.5,9.5 L17,12" stroke="${c}" stroke-width="1.4" fill="none"/><path d="M3,16 H17" stroke="${c}" stroke-width="1.2"/>`
        : kind === 'dots'
          ? `<g fill="${c}"><circle cx="7" cy="9" r="1.3"/><circle cx="13" cy="9" r="1.3"/><circle cx="10" cy="13" r="1.3"/><circle cx="6" cy="16" r="1.1"/><circle cx="14" cy="16" r="1.1"/></g>`
          : `<path d="M3.2,9 Q10,11 16.8,9 M2.4,13 Q10,15.2 17.6,13" stroke="${c}" stroke-width="1.8" fill="none"/>`;
      const r = decoRand(3);
      let html = '';
      eggs.forEach(([base, c, kind], i) => {
        html += `
          <div class="ofd ofd-egg${A}" style="left:${(6 + i * 14.2).toFixed(1)}%;--delay:${(-r() * 7).toFixed(2)}s">
            <svg viewBox="0 0 20 24" width="16" height="20" aria-hidden="true">
              <defs><clipPath id="ofdE${i}"><path d="M10,1 C15,1 18.5,9 18.5,14.5 C18.5,20 14.8,23 10,23 C5.2,23 1.5,20 1.5,14.5 C1.5,9 5,1 10,1 Z"/></clipPath></defs>
              <path d="M10,1 C15,1 18.5,9 18.5,14.5 C18.5,20 14.8,23 10,23 C5.2,23 1.5,20 1.5,14.5 C1.5,9 5,1 10,1 Z" fill="${base}"/>
              <g clip-path="url(#ofdE${i})">${pattern(kind, c)}</g>
              <ellipse cx="6.8" cy="7" rx="1.8" ry="3" fill="rgba(255,255,255,.55)" transform="rotate(20 6.8 7)"/>
            </svg>
          </div>`;
      });
      let grass = '';
      for (let x = 0; x <= 1000; x += 9) grass += `M${x},18 Q${x + 2},${6 + (x % 27) / 3} ${x + 4},${2 + (x % 13) / 2} Q${x + 3},${10 + (x % 7)} ${x + 7},18 Z `;
      return `<style>${decoBase}
        #of-deco .ofd-grass { left:0; right:0; top:-14px; width:100%; height:18px; }
        #of-deco .ofd-egg { top:-16px; transform-origin: 50% 100%; }
        #of-deco .ofd-egg.ofd-anim { animation: ofdWobble 7s ease-in-out var(--delay) infinite; }
        @keyframes ofdWobble { 0%,78%,100% { transform: rotate(0); } 82% { transform: rotate(-12deg); } 86% { transform: rotate(10deg); } 90% { transform: rotate(-6deg); } 94% { transform: rotate(3deg); } }
      </style>
      ${html}
      <svg class="ofd ofd-grass" viewBox="0 0 1000 18" preserveAspectRatio="none" aria-hidden="true"><path d="${grass}" fill="#4ade80"/><path d="M0,16 H1000 V18 H0 Z" fill="#22c55e"/></svg>`;
    }

    // ---------- Hanukkah: menorah with flickering flames + stars ----------
    function decoHanukkah(A) {
      let candles = '', flames = '';
      for (let i = 0; i < 9; i++) {
        const x = 8 + i * 9, shamash = i === 4, top = shamash ? 4 : 10;
        candles += `<rect x="${x - 1.6}" y="${top + 6}" width="3.2" height="${shamash ? 14 : 8}" rx=".8" fill="${shamash ? '#e0f2fe' : (i % 2 ? '#93c5fd' : '#f8fafc')}"/>`;
        flames += `<g class="ofd-flame" style="transform-origin:${x}px ${top + 6}px;--fd:${(0.9 + ((i * 37) % 7) / 10).toFixed(2)}s"><path d="M${x},${top} C${x + 2.4},${top + 3} ${x + 2},${top + 6} ${x},${top + 6.4} C${x - 2},${top + 6} ${x - 2.4},${top + 3} ${x},${top} Z" fill="#fbbf24"/><path d="M${x},${top + 2.4} C${x + 1},${top + 4} ${x + .8},${top + 5.6} ${x},${top + 5.8} C${x - .8},${top + 5.6} ${x - 1},${top + 4} ${x},${top + 2.4} Z" fill="#fff7d6"/></g>`;
      }
      const menorah = `
        <svg viewBox="0 0 88 46" aria-hidden="true">
          <defs><linearGradient id="ofdGold" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#b45309"/></linearGradient></defs>
          ${candles}
          <g fill="none" stroke="url(#ofdGold)" stroke-width="2.2" stroke-linecap="round">
            <path d="M44,20 V40"/>
            ${[1, 2, 3, 4].map(k => `<path d="M${44 - k * 9},18 V${20 + k * 1.5} Q${44 - k * 9},${30 + k * 2} 44,${30 + k * 2}"/><path d="M${44 + k * 9},18 V${20 + k * 1.5} Q${44 + k * 9},${30 + k * 2} 44,${30 + k * 2}"/>`).join('')}
          </g>
          <path d="M34,44 H54 L50,40 H38 Z" fill="url(#ofdGold)"/>
          ${flames}
        </svg>`;
      const r = decoRand(8);
      let stars = '';
      for (let i = 0; i < 7; i++) {
        stars += `<div class="ofd ofd-star${A}" style="left:${(26 + i * 11 + r() * 4).toFixed(1)}%;top:${(-20 + r() * 16).toFixed(0)}px;--delay:${(-r() * 4).toFixed(2)}s;--sz:${(9 + r() * 6).toFixed(0)}px">
          <svg viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="${i % 2 ? '#bfdbfe' : '#e5e7eb'}" stroke-width="1.4" stroke-linejoin="round"><path d="M10,2 L17,14 H3 Z"/><path d="M10,18 L3,6 H17 Z"/></g></svg></div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-menorah { left:12px; bottom:100%; margin-bottom:-4px; width:78px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); }
        #of-deco .ofd-menorah svg { width:100%; height:auto; }
        #of-deco .ofd-flame { transform-box: view-box; }
        #of-deco .ofd-menorah.ofd-anim .ofd-flame { animation: ofdFlame var(--fd) ease-in-out infinite alternate; }
        @keyframes ofdFlame { 0% { transform: scale(1,1) skewX(0); } 40% { transform: scale(.92,1.12) skewX(4deg); } 70% { transform: scale(1.05,.94) skewX(-3deg); } 100% { transform: scale(.97,1.06) skewX(2deg); } }
        #of-deco .ofd-star { width:var(--sz); height:var(--sz); opacity:.75; }
        #of-deco .ofd-star svg { width:100%; height:100%; }
        #of-deco .ofd-star.ofd-anim { animation: ofdStar 4s ease-in-out var(--delay) infinite; }
        @keyframes ofdStar { 0%,100% { opacity:.25; transform: scale(.85); } 50% { opacity:.95; transform: scale(1.05); } }
      </style>
      <div class="ofd ofd-menorah${A}">${menorah}</div>${stars}`;
    }

    // ---------- Independence Day: rockets bursting above the player ----------
    function decoIndependence(A) {
      const bursts = [
        { x: 12, y: -52, c: '#ef4444', c2: '#fecaca' }, { x: 34, y: -64, c: '#f8fafc', c2: '#bfdbfe' },
        { x: 57, y: -48, c: '#3b82f6', c2: '#dbeafe' }, { x: 78, y: -60, c: '#ef4444', c2: '#fde68a' },
        { x: 92, y: -46, c: '#f8fafc', c2: '#fecaca' },
      ];
      const r = decoRand(4);
      let html = '';
      bursts.forEach((b, i) => {
        let rays = '';
        const n = 14;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + r() * .15, len = 18 + r() * 6;
          const x2 = (30 + Math.cos(a) * len).toFixed(1), y2 = (30 + Math.sin(a) * len).toFixed(1);
          const x1 = (30 + Math.cos(a) * len * .45).toFixed(1), y1 = (30 + Math.sin(a) * len * .45).toFixed(1);
          rays += `<path d="M${x1},${y1} L${x2},${y2}" stroke="${k % 2 ? b.c : b.c2}"/><circle cx="${x2}" cy="${y2}" r="1.5" fill="${b.c2}"/>`;
        }
        const d = (-r() * 4.5).toFixed(2), dur = (3.8 + r() * 1.6).toFixed(2);
        html += `
          <div class="ofd ofd-rocket${A}" style="left:${b.x}%;--d:${d}s;--dur:${dur}s"></div>
          <div class="ofd ofd-burst${A}" style="left:${b.x}%;top:${b.y}px;--d:${d}s;--dur:${dur}s">
            <svg viewBox="0 0 60 60" width="60" height="60" aria-hidden="true"><g stroke-width="1.6" stroke-linecap="round">${rays}</g></svg></div>`;
      });
      return `<style>${decoBase}
        #of-deco .ofd-burst { margin-left:-30px; opacity:.9; transform: scale(.9); }
        #of-deco .ofd-rocket { bottom:100%; width:2px; height:16px; margin-left:-1px; border-radius:1px; opacity:0;
          background: linear-gradient(to top, rgba(253,230,138,0), #fde68a); }
        #of-deco .ofd-burst.ofd-anim  { opacity:0; animation: ofdBurst  var(--dur) ease-out var(--d) infinite; }
        #of-deco .ofd-rocket.ofd-anim { animation: ofdRocket var(--dur) ease-in var(--d) infinite; }
        @keyframes ofdRocket { 0% { transform: translateY(20px); opacity:0; } 5% { opacity:1; } 30% { transform: translateY(-34px); opacity:.9; } 34%,100% { transform: translateY(-40px); opacity:0; } }
        @keyframes ofdBurst  { 0%,32% { transform: scale(.1); opacity:0; } 36% { opacity:1; } 60% { transform: scale(1); opacity:.9; } 78% { transform: scale(1.12) translateY(4px); opacity:0; } 100% { opacity:0; } }
      </style>${html}`;
    }

    // ---------- shared helpers for the newer themes ----------
    // A candle/lamp flame (outer + inner) centred at (x, y = flame tip).
    function decoFlame(x, y, h, cls) {
      return `<g class="${cls}" style="transform-origin:${x}px ${y + h}px;--fd:${(0.8 + ((x * 13) % 7) / 10).toFixed(2)}s">
        <path d="M${x},${y} C${x + h * .38},${y + h * .45} ${x + h * .32},${y + h * .95} ${x},${y + h} C${x - h * .32},${y + h * .95} ${x - h * .38},${y + h * .45} ${x},${y} Z" fill="#fbbf24"/>
        <path d="M${x},${y + h * .38} C${x + h * .16},${y + h * .62} ${x + h * .13},${y + h * .9} ${x},${y + h * .93} C${x - h * .13},${y + h * .9} ${x - h * .16},${y + h * .62} ${x},${y + h * .38} Z" fill="#fff7d6"/>
      </g>`;
    }
    // Falling confetti pieces (rectangles and curls) in the given colours.
    function decoConfetti(A, colors, count, seed, prefix) {
      const r = decoRand(seed);
      let html = '';
      for (let i = 0; i < count; i++) {
        const c = colors[i % colors.length], curl = i % 4 === 3;
        const w = curl ? 10 : 5 + Math.round(r() * 3), h = curl ? 10 : 8 + Math.round(r() * 4);
        const shape = curl
          ? `<svg viewBox="0 0 10 10" width="${w}" height="${h}" aria-hidden="true"><path d="M1,8 C3,1 6,9 9,2" stroke="${c}" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>`
          : `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><rect width="${w}" height="${h}" rx="1" fill="${c}"/></svg>`;
        html += `<div class="ofd ${prefix}-bit${A}" style="left:${(2 + r() * 96).toFixed(1)}%;${A ? '' : `top:${(10 + r() * 60).toFixed(0)}%;transform:rotate(${Math.round(r() * 180)}deg);`}--dur:${(5 + r() * 5).toFixed(2)}s;--delay:${(-r() * 10).toFixed(2)}s;--sway:${(1.2 + r() * 1.6).toFixed(2)}s;--spin:${(0.9 + r() * 1.4).toFixed(2)}s">
          <div class="${prefix}-sway"><div class="${prefix}-spin">${shape}</div></div></div>`;
      }
      return html;
    }
    function decoConfettiCss(prefix) {
      return `
        #of-deco .${prefix}-bit { top:-18px; }
        #of-deco .${prefix}-bit.ofd-anim { animation: ${prefix}Fall var(--dur) linear var(--delay) infinite; }
        #of-deco .${prefix}-bit.ofd-anim .${prefix}-sway { animation: ${prefix}Sway var(--sway) ease-in-out infinite alternate; }
        #of-deco .${prefix}-bit.ofd-anim .${prefix}-spin { animation: ${prefix}Spin var(--spin) linear infinite; }
        @keyframes ${prefix}Fall { 0% { transform: translateY(0); opacity:0; } 6% { opacity:1; } 88% { opacity:1; } 100% { transform: translateY(150px); opacity:0; } }
        @keyframes ${prefix}Sway { from { transform: translateX(-9px); } to { transform: translateX(9px); } }
        @keyframes ${prefix}Spin { from { transform: rotateX(0) rotateY(0) rotate(0); } to { transform: rotateX(360deg) rotateY(180deg) rotate(180deg); } }`;
    }

    // ---------- New Year's: a spinning mirror ball throwing light, confetti ----------
    // The ball is rows of mirror tiles; each row scrolls sideways at a speed
    // proportional to its width (equator fastest, poles slowest, tiles shrink
    // toward the poles), under a fixed highlight and edge shading, so it reads
    // as a turning sphere. Light spots sweep across the page area above the
    // player like reflections on a ceiling. "Live" (newyear-live): the player
    // sets --beat, --energy and --treble on #of-deco while music plays.
    function decoNewYear(A, live) {
      const confetti = decoConfetti(A, ['#facc15', '#e5e7eb', '#fde68a', '#f59e0b', '#cbd5e1', '#fef3c7'], 18, 101, 'ofdny');
      const R = 17, CX = 24, CY = 22, r = decoRand(66);
      let rows = '';
      for (let row = 0; row < 8; row++) {
        const y = CY - R + 0.6 + row * 4.2, mid = y + 2;
        const half = Math.sqrt(Math.max(0, R * R - (mid - CY) ** 2));
        if (half < 2) continue;
        const pitch = Math.max(1.8, half * 0.42), tw = pitch - 0.6, n = Math.ceil((2 * half) / pitch) + 1;
        let tiles = '';
        for (let k = -n; k <= n; k++) {
          const x = CX - half + k * pitch, bright = r() < 0.18;
          tiles += `<rect class="${bright ? 'ofd-nyglint' : 'ofd-nytile'}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${tw.toFixed(2)}" height="3.6" rx=".4" fill="${bright ? '#fffbeb' : ['#e2e8f0', '#cbd5e1', '#f1f5f9', '#fef3c7'][k & 3]}"/>`;
        }
        rows += `<g class="ofd-nyrow" style="--rw:${(pitch * n).toFixed(2)}px">${tiles}</g>`;
      }
      const ball = `
        <svg viewBox="0 0 48 46" aria-hidden="true">
          <defs>
            <radialGradient id="ofdNyBase" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#94a3b8"/><stop offset="1" stop-color="#1e293b"/></radialGradient>
            <radialGradient id="ofdNyShade" cx="42%" cy="38%" r="62%"><stop offset=".55" stop-color="rgba(15,23,42,0)"/><stop offset="1" stop-color="rgba(15,23,42,.85)"/></radialGradient>
            <radialGradient id="ofdNyHalo"><stop offset="0" stop-color="rgba(254,243,199,.95)"/><stop offset="1" stop-color="rgba(250,204,21,0)"/></radialGradient>
            <clipPath id="ofdNyClip"><circle cx="${CX}" cy="${CY}" r="${R}"/></clipPath>
          </defs>
          <circle class="ofd-nyhalo" cx="${CX}" cy="${CY}" r="${R + 9}" fill="url(#ofdNyHalo)"/>
          <path d="M24,0 V5" stroke="#cbd5e1" stroke-width="1.2"/>
          <circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#ofdNyBase)"/>
          <g clip-path="url(#ofdNyClip)"><g class="ofd-nytiles">${rows}</g></g>
          <circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#ofdNyShade)"/>
          <circle cx="18" cy="15" r="3.2" fill="#fff" opacity=".85"/><circle cx="16.4" cy="13.6" r="1.1" fill="#fff"/>
        </svg>`;
      // Light spots: one scattered set, drawn twice side by side so the sweep loops seamlessly.
      let spots = '';
      for (let copy = 0; copy < 2; copy++) {
        const rs = decoRand(404);
        for (let i = 0; i < 14; i++) {
          const size = 3 + Math.round(rs() * 6);
          spots += `<i style="left:${(copy * 50 + rs() * 50).toFixed(2)}%;top:${(4 + rs() * 80).toFixed(1)}%;width:${size}px;height:${size}px;opacity:${(0.45 + rs() * 0.5).toFixed(2)};background:${rs() < 0.3 ? '#fde68a' : '#fff'}"></i>`;
        }
      }
      return `<style>${decoBase}${decoConfettiCss('ofdny')}
        #of-deco .ofd-nyball { right:18%; bottom:100%; margin-bottom:6px; width:40px; }
        #of-deco .ofd-nyball svg { width:100%; height:auto; }
        #of-deco .ofd-nyball .ofd-nyhalo { opacity:.35; transform-box: view-box; transform-origin: 24px 22px; }
        #of-deco .ofd-nyrow { transform-box: view-box; }
        #of-deco .ofd-nyball.ofd-anim { transform-origin: 50% 0; animation: ofdNySwing 5s ease-in-out infinite alternate; }
        #of-deco .ofd-nyball.ofd-anim .ofd-nyrow { animation: ofdNyRow 7s linear infinite; }
        #of-deco .ofd-nyball.ofd-anim .ofd-nyglint { animation: ofdNyGlint 2.6s ease-in-out infinite; }
        @keyframes ofdNySwing { from { transform: rotate(-3deg); } to { transform: rotate(3deg); } }
        @keyframes ofdNyRow { from { transform: translateX(0); } to { transform: translateX(var(--rw)); } }
        @keyframes ofdNyGlint { 0%,100% { opacity:.45; } 50% { opacity:1; } }
        #of-deco .ofd-nyspots { left:0; right:0; bottom:100%; height:96px; overflow:hidden; opacity:.55; }
        #of-deco .ofd-nyspots-in { position:absolute; top:0; left:0; width:200%; height:100%; }
        #of-deco .ofd-nyspots-in i { position:absolute; border-radius:50%; }
        #of-deco .ofd-nyspots.ofd-anim .ofd-nyspots-in { animation: ofdNySpots 16s linear infinite; }
        @keyframes ofdNySpots { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        /* Live: the music drives the light (variables set by the player). */
        /* (opacity/transform set per frame on the elements themselves; see liveFrame) */
        #of-deco.ofd-live-on .ofd-nyball .ofd-nyhalo { opacity:.12; transform:scale(.85); will-change: opacity, transform; }
        #of-deco.ofd-live-on .ofd-nyball .ofd-nyglint { animation:none; opacity:.3; }
        #of-deco.ofd-live-on .ofd-nyspots { opacity:.18; will-change: opacity; }
        #of-deco .ofd-nyburst .ofdny-bit { animation-iteration-count: 1 !important; }
      </style>
      <div class="ofd ofd-nyspots${A}"><div class="ofd-nyspots-in">${spots}</div></div>
      <div class="ofd ofd-nyball${A}">${ball}</div>${confetti}
      <div class="ofd ofd-nyburst" style="left:0;right:0;top:0;height:0"></div>`;
    }

    // ---------- Día de los Muertos: papel picado banner + marigold petals ----------
    function decoDayOfDead(A) {
      const flagColors = ['#ec4899', '#f97316', '#facc15', '#22c55e', '#06b6d4', '#a855f7', '#ef4444'];
      const N = 12;
      let cord = 'M0,3 ';
      for (let i = 0; i < N; i++) cord += `Q${((i + 0.5) / N) * 1000},9 ${((i + 1) / N) * 1000},3 `;
      const patterns = [
        'M6,7 h8 v2 h-8 Z M10,11 m-2.4,0 a2.4,2.4 0 1,0 4.8,0 a2.4,2.4 0 1,0 -4.8,0 Z M5,15 l2,-1.5 l2,1.5 l2,-1.5 l2,1.5 l2,-1.5 v1.4 l-2,1.5 l-2,-1.5 l-2,1.5 l-2,-1.5 l-2,1.5 Z',
        'M10,5 l1.6,3.4 l3.6,.4 l-2.7,2.5 l.8,3.6 l-3.3,-1.9 l-3.3,1.9 l.8,-3.6 l-2.7,-2.5 l3.6,-.4 Z M5,17 h10 v1.4 h-10 Z',
        'M7,8 m-1.6,0 a1.6,1.6 0 1,0 3.2,0 a1.6,1.6 0 1,0 -3.2,0 M13,8 m-1.6,0 a1.6,1.6 0 1,0 3.2,0 a1.6,1.6 0 1,0 -3.2,0 M10,12 l-1.2,2 h2.4 Z M6,16 q4,2.6 8,0 v1.2 q-4,2.6 -8,0 Z',
      ];
      let flags = '';
      for (let i = 0; i < N; i++) {
        const c = flagColors[i % flagColors.length];
        flags += `<div class="ofd ofd-picado${A}" style="left:${((i + 0.5) / N) * 100}%;--delay:${(-(i * 0.37) % 3).toFixed(2)}s;--dur:${(2.6 + (i % 4) * 0.35).toFixed(2)}s">
          <svg viewBox="0 0 20 24" width="20" height="24" aria-hidden="true">
            <path fill-rule="evenodd" fill="${c}" d="M0,0 H20 V20 L17.5,22.5 L15,20 L12.5,22.5 L10,20 L7.5,22.5 L5,20 L2.5,22.5 L0,20 Z ${patterns[i % patterns.length]}"/>
          </svg></div>`;
      }
      const r = decoRand(91);
      let petals = '';
      for (let i = 0; i < 12; i++) {
        const c = i % 3 ? '#f97316' : '#facc15', s = 7 + Math.round(r() * 5);
        petals += `<div class="ofd ofd-petal${A}" style="left:${(3 + r() * 94).toFixed(1)}%;${A ? '' : `top:${(20 + r() * 50).toFixed(0)}%;`}--dur:${(7 + r() * 5).toFixed(2)}s;--delay:${(-r() * 12).toFixed(2)}s;--sway:${(1.8 + r() * 1.6).toFixed(2)}s">
          <div class="ofd-petal-sway"><svg viewBox="0 0 10 12" width="${s}" height="${(s * 1.2).toFixed(0)}" aria-hidden="true"><path d="M5,0 C8.5,2 9.5,7 5,12 C0.5,7 1.5,2 5,0 Z" fill="${c}"/><path d="M5,2 V10" stroke="rgba(154,52,18,.5)" stroke-width=".6"/></svg></div></div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-cord { left:0; right:0; top:0; width:100%; height:12px; }
        #of-deco .ofd-picado { top:5px; margin-left:-10px; transform-origin: 50% 0; opacity:.95; }
        #of-deco .ofd-picado.ofd-anim { animation: ofdPicado var(--dur) ease-in-out var(--delay) infinite alternate; }
        @keyframes ofdPicado { from { transform: rotate(-5deg) skewX(-3deg); } to { transform: rotate(5deg) skewX(3deg); } }
        #of-deco .ofd-petal { top:-20px; }
        #of-deco .ofd-petal.ofd-anim { animation: ofdPetalFall var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-petal.ofd-anim .ofd-petal-sway { animation: ofdPetalSway var(--sway) ease-in-out infinite alternate; }
        @keyframes ofdPetalFall { 0% { transform: translateY(0) rotate(0); opacity:0; } 8% { opacity:1; } 88% { opacity:1; } 100% { transform: translateY(150px) rotate(240deg); opacity:0; } }
        @keyframes ofdPetalSway { from { transform: translateX(-12px); } to { transform: translateX(12px); } }
      </style>
      <svg class="ofd ofd-cord" viewBox="0 0 1000 12" preserveAspectRatio="none" aria-hidden="true"><path d="${cord}" fill="none" stroke="#fde68a" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>
      ${flags}${petals}`;
    }

    // ---------- Diwali: diya lamps on the edge + rising embers ----------
    function decoDiwali(A) {
      const diya = (i) => `
        <svg viewBox="0 0 40 30" aria-hidden="true">
          <defs><linearGradient id="ofdDiya${i}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#d9772b"/><stop offset="1" stop-color="#7c2d12"/></linearGradient>
            <radialGradient id="ofdDiyaG${i}"><stop offset="0" stop-color="rgba(255,200,80,.85)"/><stop offset="1" stop-color="rgba(255,160,40,0)"/></radialGradient></defs>
          <circle class="ofd-diya-glow" cx="30" cy="8" r="13" fill="url(#ofdDiyaG${i})"/>
          <path d="M3,15 C8,27 30,29 37,15 C37,13 33,12.5 30,13 L6,13 C4,13 3,13.5 3,15 Z" fill="url(#ofdDiya${i})"/>
          <path d="M3.5,14.5 C10,17 30,17 36.5,14.5" stroke="#fbbf24" stroke-width="1.1" fill="none"/>
          <g fill="#fcd34d"><circle cx="12" cy="20" r="1"/><circle cx="20" cy="21.5" r="1"/><circle cx="28" cy="20" r="1"/></g>
          <path d="M29,13 C30,11 32,11 33,13" stroke="#3f2a12" stroke-width="1" fill="none"/>
          ${decoFlame(31, 1, 11, 'ofd-flame')}
        </svg>`;
      const spots = [8, 30, 52, 74, 92];
      let html = '';
      spots.forEach((x, i) => { html += `<div class="ofd ofd-diya${A}" style="left:${x}%">${diya(i)}</div>`; });
      const r = decoRand(23);
      const ember = ['#fde047', '#fb923c', '#f472b6', '#a78bfa', '#34d399'];
      for (let i = 0; i < 12; i++) {
        html += `<div class="ofd ofd-ember${A}" style="left:${(4 + r() * 92).toFixed(1)}%;${A ? '' : `top:${(-40 + r() * 30).toFixed(0)}px;`}--dur:${(4 + r() * 4).toFixed(2)}s;--delay:${(-r() * 8).toFixed(2)}s;--c:${ember[i % ember.length]}"></div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-diya { bottom:100%; margin-bottom:-5px; width:38px; margin-left:-19px; filter: drop-shadow(0 2px 2px rgba(0,0,0,.5)); }
        #of-deco .ofd-diya svg { width:100%; height:auto; }
        #of-deco .ofd-flame { transform-box: view-box; }
        #of-deco .ofd-diya.ofd-anim .ofd-flame { animation: ofdFlame var(--fd) ease-in-out infinite alternate; }
        #of-deco .ofd-diya.ofd-anim .ofd-diya-glow { animation: ofdDiyaGlow 1.9s ease-in-out infinite alternate; }
        @keyframes ofdFlame { 0% { transform: scale(1,1) skewX(0); } 40% { transform: scale(.92,1.12) skewX(4deg); } 70% { transform: scale(1.05,.94) skewX(-3deg); } 100% { transform: scale(.97,1.06) skewX(2deg); } }
        @keyframes ofdDiyaGlow { from { opacity:.65; } to { opacity:1; } }
        #of-deco .ofd-ember { bottom:100%; width:3px; height:3px; border-radius:50%; background: var(--c); box-shadow: 0 0 4px var(--c); opacity:.8; }
        #of-deco .ofd-ember.ofd-anim { animation: ofdEmber var(--dur) ease-out var(--delay) infinite; }
        @keyframes ofdEmber { 0% { transform: translate(0,0); opacity:0; } 15% { opacity:1; } 100% { transform: translate(10px,-70px); opacity:0; } }
      </style>${html}`;
    }

    // ---------- Kwanzaa: kinara with seven candles + kente-inspired band ----------
    function decoKwanzaa(A) {
      const colors = ['#dc2626', '#dc2626', '#dc2626', '#111827', '#16a34a', '#16a34a', '#16a34a'];
      let candles = '', flames = '';
      colors.forEach((c, i) => {
        const x = 9 + i * 10, h = i === 3 ? 16 : 13 - Math.abs(3 - i) * 0.6, top = 26 - h;
        candles += `<rect x="${x - 2.2}" y="${top}" width="4.4" height="${h}" rx="1" fill="${c}" stroke="${c === '#111827' ? '#4b5563' : 'none'}" stroke-width=".6"/>`;
        flames += decoFlame(x, top - 7.5, 7, 'ofd-flame');
      });
      const kinara = `
        <svg viewBox="0 0 88 40" aria-hidden="true">
          <defs><linearGradient id="ofdWood" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#a16207"/><stop offset="1" stop-color="#57300d"/></linearGradient></defs>
          ${candles}
          <path d="M4,26 H84 L80,31 H8 Z" fill="url(#ofdWood)"/>
          <path d="M20,31 L16,39 H72 L68,31 Z" fill="url(#ofdWood)" opacity=".92"/>
          <path d="M8,28.5 H80" stroke="rgba(0,0,0,.25)" stroke-width=".8"/>
          ${flames}
        </svg>`;
      let band = '';
      const bc = ['#dc2626', '#111827', '#16a34a', '#eab308'];
      for (let x = 0, k = 0; x < 1000; x += 25, k++) {
        band += `<rect x="${x}" y="0" width="25" height="5" fill="${bc[k % 4]}"/><rect x="${x + 7}" y="1.5" width="11" height="2" fill="${bc[(k + 2) % 4]}"/>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-kente { left:0; right:0; top:0; width:100%; height:5px; opacity:.9; }
        #of-deco .ofd-kinara { left:12px; bottom:100%; margin-bottom:-4px; width:82px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); }
        #of-deco .ofd-kinara svg { width:100%; height:auto; }
        #of-deco .ofd-flame { transform-box: view-box; }
        #of-deco .ofd-kinara.ofd-anim .ofd-flame { animation: ofdFlame var(--fd) ease-in-out infinite alternate; }
        @keyframes ofdFlame { 0% { transform: scale(1,1) skewX(0); } 40% { transform: scale(.92,1.12) skewX(4deg); } 70% { transform: scale(1.05,.94) skewX(-3deg); } 100% { transform: scale(.97,1.06) skewX(2deg); } }
      </style>
      <svg class="ofd ofd-kente" viewBox="0 0 1000 5" preserveAspectRatio="none" aria-hidden="true">${band}</svg>
      <div class="ofd ofd-kinara${A}">${kinara}</div>`;
    }

    // ---------- Lunar New Year: red lanterns on a gold cord + blossom petals ----------
    function decoLunarNewYear(A) {
      const N = 7;
      let cord = 'M0,2 ';
      for (let i = 0; i < N; i++) cord += `Q${((i + 0.5) / N) * 1000},12 ${((i + 1) / N) * 1000},2 `;
      const r = decoRand(88);
      let lanterns = '';
      for (let i = 0; i < N; i++) {
        lanterns += `<div class="ofd ofd-lantern${A}" style="left:${((i + 0.5) / N) * 100}%;--dur:${(2.8 + r() * 1.6).toFixed(2)}s;--delay:${(-r() * 3).toFixed(2)}s">
          <svg viewBox="0 0 24 40" width="17" height="28" aria-hidden="true">
            <defs><radialGradient id="ofdLan${i}" cx="40%" cy="45%" r="65%"><stop offset="0" stop-color="#ff6b5b"/><stop offset=".6" stop-color="#dc2626"/><stop offset="1" stop-color="#7f1d1d"/></radialGradient></defs>
            <path d="M12,0 V5" stroke="#eab308" stroke-width="1"/>
            <rect x="7" y="4" width="10" height="3" rx="1" fill="#eab308"/>
            <ellipse cx="12" cy="17" rx="10" ry="10.5" fill="url(#ofdLan${i})"/>
            <path d="M12,6.5 C7,10 7,24 12,27.5 M12,6.5 C17,10 17,24 12,27.5 M4,12 C8,15 16,15 20,12 M4,22 C8,19 16,19 20,22" stroke="rgba(120,20,20,.55)" stroke-width=".8" fill="none"/>
            <rect x="7" y="26.5" width="10" height="3" rx="1" fill="#eab308"/>
            <path d="M10,29.5 V39 M12,29.5 V40 M14,29.5 V39" stroke="#eab308" stroke-width="1" stroke-linecap="round"/>
          </svg></div>`;
      }
      let petals = '';
      for (let i = 0; i < 10; i++) {
        const s = 7 + Math.round(r() * 4);
        petals += `<div class="ofd ofd-bloom${A}" style="left:${(3 + r() * 94).toFixed(1)}%;${A ? '' : `top:${(20 + r() * 50).toFixed(0)}%;`}--dur:${(8 + r() * 5).toFixed(2)}s;--delay:${(-r() * 13).toFixed(2)}s;--sway:${(2 + r() * 1.5).toFixed(2)}s">
          <div class="ofd-bloom-sway"><svg viewBox="0 0 10 10" width="${s}" height="${s}" aria-hidden="true"><path d="M5,0.5 C8,1.5 9.5,5 5,9.5 C0.5,5 2,1.5 5,0.5 Z" fill="${i % 2 ? '#fbcfe8' : '#f9a8d4'}"/></svg></div></div>`;
      }
      return `<style>${decoBase}
        #of-deco .ofd-lcord { left:0; right:0; top:0; width:100%; height:14px; }
        #of-deco .ofd-lantern { top:4px; margin-left:-8.5px; transform-origin: 50% 0; filter: drop-shadow(0 0 5px rgba(239,68,68,.55)); }
        #of-deco .ofd-lantern.ofd-anim { animation: ofdLantern var(--dur) ease-in-out var(--delay) infinite alternate; }
        @keyframes ofdLantern { from { transform: rotate(-6deg); } to { transform: rotate(6deg); } }
        #of-deco .ofd-bloom { top:-18px; }
        #of-deco .ofd-bloom.ofd-anim { animation: ofdBloomFall var(--dur) linear var(--delay) infinite; }
        #of-deco .ofd-bloom.ofd-anim .ofd-bloom-sway { animation: ofdBloomSway var(--sway) ease-in-out infinite alternate; }
        @keyframes ofdBloomFall { 0% { transform: translateY(0) rotate(0); opacity:0; } 8% { opacity:1; } 88% { opacity:1; } 100% { transform: translateY(150px) rotate(220deg); opacity:0; } }
        @keyframes ofdBloomSway { from { transform: translateX(-11px); } to { transform: translateX(11px); } }
      </style>
      <svg class="ofd ofd-lcord" viewBox="0 0 1000 14" preserveAspectRatio="none" aria-hidden="true"><path d="${cord}" fill="none" stroke="#eab308" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>
      ${lanterns}${petals}`;
    }

    // ---------- Mardi Gras: draped beads, a feathered mask, confetti ----------
    function decoMardiGras(A) {
      const beadColors = ['#7e22ce', '#16a34a', '#eab308'];
      let beads = '';
      const strands = 4;
      for (let s = 0; s < strands; s++) {
        const x0 = (s / strands) * 1000, x1 = ((s + 1) / strands) * 1000, sag = 16 + (s % 2) * 4;
        for (let k = 0; k <= 26; k++) {
          const t = k / 26, x = x0 + (x1 - x0) * t, y = 3 + sag * 4 * t * (1 - t);
          beads += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="4.2" ry="3.2" fill="${beadColors[(s + k) % 3]}"/><ellipse cx="${(x - 1.2).toFixed(1)}" cy="${(y - 1).toFixed(1)}" rx="1.2" ry=".9" fill="rgba(255,255,255,.6)"/>`;
        }
      }
      const mask = `
        <svg viewBox="0 0 56 40" aria-hidden="true">
          <defs><linearGradient id="ofdMask" x1="0" x2="1"><stop offset="0" stop-color="#7e22ce"/><stop offset=".5" stop-color="#a855f7"/><stop offset="1" stop-color="#7e22ce"/></linearGradient></defs>
          <path class="ofd-plume" d="M40,18 C44,6 50,1 54,0 C52,6 49,12 43,19 Z" fill="#16a34a"/>
          <path class="ofd-plume" d="M38,18 C39,7 43,2 47,-1 C46,6 45,12 41,19 Z" fill="#eab308"/>
          <path d="M4,22 C8,14 20,14 28,19 C36,14 48,14 52,22 C50,32 38,34 28,27 C18,34 6,32 4,22 Z" fill="url(#ofdMask)" stroke="#eab308" stroke-width="1.2"/>
          <path fill="#1f0f2e" d="M11,22 C14,18.5 20,18.5 22.5,22.5 C19,25.5 14,25.5 11,22 Z M45,22 C42,18.5 36,18.5 33.5,22.5 C37,25.5 42,25.5 45,22 Z"/>
          <g fill="#fde68a"><circle cx="28" cy="23" r="1.2"/><circle cx="8" cy="20" r=".9"/><circle cx="48" cy="20" r=".9"/></g>
        </svg>`;
      const confetti = decoConfetti(A, ['#7e22ce', '#16a34a', '#eab308', '#a855f7', '#22c55e', '#facc15'], 14, 202, 'ofdmg');
      return `<style>${decoBase}${decoConfettiCss('ofdmg')}
        #of-deco .ofd-beads { left:0; right:0; top:0; width:100%; height:26px; }
        #of-deco .ofd-mask { right:16px; bottom:100%; margin-bottom:-4px; width:54px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); }
        #of-deco .ofd-mask svg { width:100%; height:auto; }
        #of-deco .ofd-mask .ofd-plume { transform-box: view-box; transform-origin: 42px 19px; }
        #of-deco .ofd-mask.ofd-anim .ofd-plume { animation: ofdPlume 3s ease-in-out infinite alternate; }
        @keyframes ofdPlume { from { transform: rotate(-4deg); } to { transform: rotate(5deg); } }
      </style>
      <svg class="ofd ofd-beads" viewBox="0 0 1000 26" preserveAspectRatio="none" aria-hidden="true">${beads}</svg>
      <div class="ofd ofd-mask${A}">${mask}</div>${confetti}`;
    }
  })();
})();
