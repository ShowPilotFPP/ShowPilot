// ShowPilot Cockpit tile catalog (main v0.33.214 / Lite v0.5.61).
//
// One definition of every tile the Cockpit can show. The Cockpit layout is
// a per-user list of { id, size } (PUT /api/admin/me/cockpit-layout); ids
// here, plus 'cat:<category name>' generated from the show's categories.
// Unknown ids in a saved layout are skipped, so tiles can be added or
// retired without breaking anyone's layout.
//
// Every setting a tile changes is already on the admin's PUT /config
// allow-list (routes/admin.js) — tiles never reach anything the admin
// itself can't. Kinds:
//   switch  on/off config key (or custom get/set)
//   seg     a few choices (buttons)        select  many choices (dropdown)
//   step    a number with − / +            action  button that asks to confirm
//   status  read-only value                now     current song panel
//   board   live standings / queue / song list
//   psa     Play now / Play next for one PSA (or any PSA), v0.33.287-master.1
(function () {
  'use strict';

  const GROUPS = ['Show control', 'Speak live', 'PSAs', 'Safeguards', 'Songs & categories', 'Viewer page', 'Visitors', 'Status', 'FPP', 'Layout'];

  // FPP tiles read the FPP Monitor's answer (ctx.fpp); its view is null
  // until the show player has reported.
  const fppV = (c) => (c.fpp && c.fpp.view) || null;
  const pct = (n) => (n === null || n === undefined || !isFinite(n) ? '—' : Math.round(n) + '%');
  // True when a layout uses any FPP tile, so the Cockpit only asks for FPP
  // data when it shows some.
  const usesFpp = (layout) => (layout || []).some((t) => /^fpp[A-Z]/.test(String(t && t.id)));
  // Same for the Visitor Messages tile: messages are only fetched while it's on the Cockpit.
  const usesMessages = (layout) => (layout || []).some((t) => t && t.id === 'messages');
  // Same for PSA tiles: PSA status is only fetched while one is on the Cockpit.
  // Saved-phrase tiles read the Speak live status (ctx.live); fetched only
  // while one is on the Cockpit (or while editing, to list them).
  const usesPhrases = (layout) => (layout || []).some((t) => t && /^phrase:/.test(String(t.id)));
  const usesPsa = (layout) => (layout || []).some((t) => t && (t.id === 'psaAny' || /^psa:/.test(String(t.id))));

  const cfgSwitch = (id, group, label, key, hint) =>
    ({ id, group, label, kind: 'switch', key, hint, size: 1 });

  const STATIC = [
    // ---- Show control ----
    { id: 'nowPlaying', group: 'Show control', label: 'Now playing', kind: 'now', size: 4, hint: 'Current song, time left and what\u2019s next' },
    { id: 'viewerControl', group: 'Show control', label: 'Viewer control', kind: 'switch', size: 1, hint: 'Let visitors vote or request',
      get: (c) => (c.cfg.viewer_control_mode || 'OFF') !== 'OFF',
      set: (c, on) => SP.put('/config', { viewer_control_mode: on ? (c.cfg.last_active_mode && c.cfg.last_active_mode !== 'OFF' ? c.cfg.last_active_mode : 'VOTING') : 'OFF' }) },
    { id: 'mode', group: 'Show control', label: 'Mode', kind: 'seg', size: 2, hint: 'Off, Voting, Jukebox or Race',
      options: [['OFF', 'Off'], ['VOTING', 'Voting'], ['JUKEBOX', 'Jukebox'], ['RACE', 'Race'], ['LISTEN', 'Listen only']],
      get: (c) => c.cfg.viewer_control_mode || 'OFF',
      set: (c, v) => SP.put('/config', { viewer_control_mode: v }) },
    { id: 'liveBoard', group: 'Show control', label: 'Live standings', kind: 'board', board: 'live', size: 2, hint: 'Vote counts, queue or race taps' },
    { id: 'queueBoard', group: 'Show control', label: 'Request queue', kind: 'board', board: 'queue', size: 2, hint: 'Pending requests, with remove' },
    { id: 'resetVotes', group: 'Show control', label: 'Reset votes', kind: 'action', size: 1, path: '/reset-votes', done: 'Votes reset' },
    { id: 'purgeQueue', group: 'Show control', label: 'Purge queue', kind: 'action', size: 1, path: '/purge-queue', done: 'Queue purged' },
    { id: 'resetRace', group: 'Show control', label: 'Reset race', kind: 'action', size: 1, path: '/race/reset', done: 'Race reset' },

    // ---- PSAs (v0.33.287-master.1) ----
    // Send a PSA to the show (POST /psas/play, lib/psa-now.js). One tile per
    // PSA is generated in catalog() ('psa:<sequence name>'); this one plays
    // whichever PSA has gone longest without playing.
    { id: 'psaAny', group: 'PSAs', label: 'Any PSA', kind: 'psa', psa: '', size: 2, hint: 'The PSA that has gone longest without playing' },
    // Live announcements: type or tap a saved phrase and the show speakers
    // say it over the show (public/admin/live-announce.js, compact mode).
    { id: 'speak', group: 'Speak live', label: 'Speak', kind: 'speak', size: 2, hint: 'Type or tap a saved phrase; the show speakers say it' },

    // ---- Safeguards ----
    cfgSwitch('gate', 'Safeguards', 'Location check', 'check_viewer_present', 'Only nearby visitors can interact'),
    cfgSwitch('locationCode', 'Safeguards', 'Location code', 'location_code_enabled', 'Visitors enter the posted code'),
    cfgSwitch('oneVote', 'Safeguards', 'One vote per round', 'prevent_multiple_votes'),
    cfgSwitch('changeVote', 'Safeguards', 'Viewers can change vote', 'allow_vote_change'),
    cfgSwitch('tiebreak', 'Safeguards', 'Tiebreak rounds', 'tiebreak_enabled'),
    cfgSwitch('oneRequest', 'Safeguards', 'One request at a time', 'prevent_multiple_requests'),
    cfgSwitch('blockPlaying', 'Safeguards', 'Block requests for the playing song', 'block_request_currently_playing'),
    cfgSwitch('blockNext', 'Safeguards', 'Block requests for the next song', 'block_request_next_up'),
    { id: 'queueDepth', group: 'Safeguards', label: 'Queue depth', kind: 'step', size: 1, key: 'jukebox_queue_depth', min: 1, max: 50, hint: 'Most requests waiting at once' },
    { id: 'perViewer', group: 'Safeguards', label: 'Requests per viewer', kind: 'step', size: 1, key: 'viewer_request_limit', min: 1, max: 20 },

    // ---- Songs & categories ----
    { id: 'songList', group: 'Songs & categories', label: 'Songs', kind: 'board', board: 'songs', size: 2, hint: 'Show or hide each song' },
    cfgSwitch('cooldownFpp', 'Songs & categories', 'Skip cooled-down songs in playlist', 'cooldown_suppress_fpp_playlist', 'Also in the show player\u2019s normal playlist'),

    // ---- Viewer page ----
    { id: 'template', group: 'Viewer page', label: 'Viewer page template', kind: 'seg', size: 2, hint: 'Switch the active page',
      optionsFrom: (c) => (c.templates || []).slice(0, 4).map(t => [String(t.id), t.name]),
      get: (c) => { const a = (c.templates || []).find(t => t.is_active); return a ? String(a.id) : ''; },
      set: (c, v) => SP.post('/templates/' + encodeURIComponent(v) + '/activate') },
    { id: 'pageEffect', group: 'Viewer page', label: 'Page effect', kind: 'select', size: 1, key: 'page_effect',
      options: [['none', 'None'], ['snow', 'Snow'], ['leaves', 'Leaves'], ['fireworks', 'Fireworks'], ['hearts', 'Hearts'], ['stars', 'Stars'],
        ['bats', 'Bats'], ['confetti', 'Confetti'], ['petals', 'Petals'], ['embers', 'Embers'], ['bubbles', 'Bubbles'], ['rain', 'Rain']] },
    cfgSwitch('progressBar', 'Viewer page', 'Song progress bar', 'viewer_progress_bar'),
    cfgSwitch('translation', 'Viewer page', 'Translation', 'translation_enabled'),

    // ---- Visitors (v0.33.284-master.6) ----
    // Visitor messages, newest first, with Mark read / Delete (the same
    // GET /messages, POST /messages/read and /messages/delete the admin's
    // Messages tab uses). Drawn by messagesHtml() in cockpit.html.
    { id: 'messages', group: 'Visitors', label: 'Visitor messages', kind: 'messages', size: 2, hint: 'Read, mark read and delete messages from visitors' },

    // ---- Status (read-only) ----
    { id: 'sWatching', group: 'Status', label: 'Watching now', kind: 'status', size: 1, value: (c) => String(c.stats.activeViewers ?? 0) },
    { id: 'sVotes', group: 'Status', label: 'Votes this round', kind: 'status', size: 1, value: (c) => String(c.stats.totalVotes ?? 0) },
    { id: 'sQueue', group: 'Status', label: 'Requests waiting', kind: 'status', size: 1, value: (c) => String(c.stats.queueLength ?? 0) },
    { id: 'sLeft', group: 'Status', label: 'Time left in song', kind: 'status', size: 1, live: true,
      value: (c) => { const v = c.vstate; if (!c.stats.nowPlaying || !v || !v.nowPlayingStartedAtIso || !v.nowPlayingDurationSeconds) return '--:--';
        return SP.fmtTime(v.nowPlayingDurationSeconds - (SP.serverNow() - Date.parse(v.nowPlayingStartedAtIso)) / 1000); } },
    { id: 'sFpp', group: 'Status', label: 'Player', kind: 'status', size: 1, value: (c) => (c.fppOnline ? 'Online' : 'Offline') },

    // ---- FPP (v0.33.278-master.15) ----
    // The FPP Monitor's cards as tiles (kind 'fpp', drawn by fppHtml() in
    // cockpit.html from GET /api/admin/fpp), plus single numbers as status
    // tiles. c.fpp is that answer, or null before the first one arrives.
    { id: 'fppState', group: 'FPP', label: 'FPP status', kind: 'fpp', panel: 'state', size: 2, hint: 'Playing or idle, and any problems' },
    { id: 'fppNow', group: 'FPP', label: 'Now playing on FPP', kind: 'fpp', panel: 'now', size: 2, hint: 'Sequence, playlist and what the scheduler plays next' },
    { id: 'fppHealth', group: 'FPP', label: 'FPP health', kind: 'fpp', panel: 'health', size: 2, hint: 'Temperature, CPU, memory, disk and uptime' },
    { id: 'fppSystem', group: 'FPP', label: 'FPP system', kind: 'fpp', panel: 'system', size: 2, hint: 'Mode, version, hardware and IP address' },
    { id: 'fppControls', group: 'FPP', label: 'FPP controls', kind: 'fpp', panel: 'controls', size: 2, hint: 'Start a playlist, run a preset, stop, restart FPPD' },
    { id: 'fppRemotes', group: 'FPP', label: 'MultiSync', kind: 'fpp', panel: 'remotes', size: 4, hint: 'Each remote with its temperature, CPU, memory and uptime' },
    { id: 'fppTemp', group: 'FPP', label: 'FPP CPU temperature', kind: 'status', size: 1, value: (c) => (fppV(c) && fppV(c).cpuTemp != null ? Math.round(fppV(c).cpuTemp) + '°C' : '—') },
    { id: 'fppCpu', group: 'FPP', label: 'FPP CPU', kind: 'status', size: 1, value: (c) => pct(fppV(c) && fppV(c).cpuPercent) },
    { id: 'fppMem', group: 'FPP', label: 'FPP memory', kind: 'status', size: 1, value: (c) => pct(fppV(c) && fppV(c).memoryPercent) },
    { id: 'fppDisk', group: 'FPP', label: 'FPP disk free', kind: 'status', size: 1, value: (c) => (fppV(c) && fppV(c).disk ? Math.round(fppV(c).disk.freeFraction * 100) + '%' : '—') },
    { id: 'fppUptime', group: 'FPP', label: 'FPP uptime', kind: 'status', size: 1, value: (c) => (fppV(c) && fppV(c).uptime) || '—' },

    // ---- Layout (v0.33.249) ----
    // Empty space to arrange the other tiles. Can be added any number of
    // times (each copy gets its own id, spacer1, spacer2, ...); width S/W/L
    // and height 1-4 rows are set in edit mode. Invisible outside edit mode.
    { id: 'spacer', group: 'Layout', label: 'Spacer', kind: 'spacer', size: 4, rows: 1, repeatable: true, hint: 'Empty space between tiles' },
  ];

  function parseCategories(cfg) {
    try { const c = JSON.parse(cfg.sequence_categories || '[]'); return Array.isArray(c) ? c : []; } catch (_) { return []; }
  }

  // The full catalog for the current show: static tiles + one per category.
  function catalog(ctx) {
    const cats = parseCategories(ctx.cfg || {}).map(c => ({
      id: 'cat:' + c.name, group: 'Songs & categories', label: c.name, kind: 'switch', size: 1, hint: 'Song category on the viewer page',
      // The server stores enabled as 1/0. Checking only "!== false" read 0 as
      // on, so the tile never showed Off and tapping it kept turning it off
      // (v0.33.249).
      get: (cx) => { const x = parseCategories(cx.cfg).find(y => y.name === c.name); return !!x && x.enabled !== false && Number(x.enabled) !== 0; },
      set: (cx, on) => SP.post('/categories/enabled', { name: c.name, enabled: on }),
    }));
    // One tile per PSA (marked on the PSAs or Sequences page).
    const psas = (ctx.seqs || []).filter(s => s.is_psa).map(s => ({
      id: 'psa:' + s.name, group: 'PSAs', label: s.display_name || s.name, kind: 'psa', psa: s.name, size: 2, hint: 'Send this PSA to the show',
    }));
    // One tile per saved Speak live phrase (Tools → Announcements): one tap says it.
    const live = ctx.live && ctx.live.settings;
    const phrases = (live && Array.isArray(live.phrases) ? live.phrases : []).map(p => ({
      id: 'phrase:' + p.label, group: 'Speak live', label: p.label, kind: 'phrase', phrase: p.label, size: 1, hint: p.text,
    }));
    return STATIC.concat(phrases, psas, cats);
  }

  const DEFAULT_LAYOUT = [
    { id: 'nowPlaying', size: 4 },
    { id: 'viewerControl', size: 1 }, { id: 'mode', size: 2 }, { id: 'sWatching', size: 1 },
    { id: 'liveBoard', size: 2 }, { id: 'queueBoard', size: 2 },
    { id: 'gate', size: 1 }, { id: 'resetVotes', size: 1 }, { id: 'purgeQueue', size: 1 }, { id: 'sLeft', size: 1 },
  ];

  // Layout ids that are copies of a repeatable tile ('spacer3' -> 'spacer').
  function baseId(id) { const m = /^(spacer)\d+$/.exec(String(id || '')); return m ? m[1] : id; }

  window.SPTiles = { GROUPS, catalog, DEFAULT_LAYOUT, parseCategories, baseId, usesFpp, usesMessages, usesPsa, usesPhrases };
})();
