// The Show Display page (v0.33.290-beta.6+, lib/show-display.js; under Settings until beta.50).
//
// A full-screen page for a TV or monitor in the window (/display): QR code,
// now playing, the live board, messages, a custom slide, a countdown, and
// "someone just voted" pop-ups. This page sets it up, with a live preview
// (/display?demo=1 in a frame, pretend data, settings sent by postMessage).
//
//   SPShowDisplay.open()   the page was shown
//
// Server: GET/PUT /api/admin/display, POST /display/key, /display/reset,
// POST/DELETE /display/background, GET /display/setup-qr.svg.
// Changes save by themselves (PUT /display, 0.7 s after the last change).
// Everything visible is built with textContent.
(function () {
  'use strict';
  let data = null;      // { settings, url, base, hasBaseUrl, defaults }
  let s = null;         // settings being edited
  let dirty = false;
  let note = null;
  let noteTimer = null;
  let demo = { mode: 'VOTING', off: false };
  let built = false;
  let showSetupQr = false;

  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else if (k === 'selected') e.selected = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  async function call(path, opts) {
    try {
      const o = Object.assign({ credentials: 'include' }, opts || {});
      if (o.body && typeof o.body !== 'string' && !(o.body instanceof Blob)) { o.body = JSON.stringify(o.body); o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {}); }
      const r = await fetch('/api/admin' + path, o);
      let d = null; try { d = await r.json(); } catch (_) { d = null; }
      return { ok: r.ok, data: d };
    } catch (_) { return { ok: false, data: null }; }
  }
  function say(text, bad) {
    note = { text, bad: !!bad };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note = null; renderNote(); }, bad ? 12000 : 6000);
    renderNote();
  }
  function renderNote() {
    const el = $('sdNote'); if (!el) return;
    el.textContent = note ? note.text : '';
    el.style.display = note ? '' : 'none';
    el.setAttribute('data-bad', note && note.bad ? '1' : '0');
  }
  function css() {
    if ($('sdStyle')) return;
    document.head.appendChild(h('style', { id: 'sdStyle' }, `
#sdRoot .sd-grid { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-start; }
#sdRoot .sd-col { flex: 1 1 460px; min-width: 0; display: flex; flex-direction: column; gap: 1rem; }
#sdRoot .sd-col > .card { margin: 0; }
/* beta.51: the preview no longer sticks while scrolling: it slid over the cards under it in its column. */
#sdRoot .sd-sticky { position: static; }
@media (max-width: 1100px) { #sdRoot .sd-sticky { position: static; } }
#sdRoot .sd-hide { display: none !important; }
main:has(.tab-pane.active #sdRoot) { max-width: none !important; }
/* beta.22 redesign: one header line with the tabs; Screens has a bar, then the preview (sticky) beside what that screen shows. */
#sdRoot .sd-head { margin-bottom: 1rem; }
#sdRoot .sd-head-line { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
#sdRoot .sd-head-line .sd-tabs { margin: 0 0 0 auto; border-bottom: 0; background: var(--bg-input, rgba(127,127,127,.1)); border-radius: 10px; padding: 0.2rem; }
#sdRoot .sd-head-line .sd-tab { border-radius: 8px !important; border-bottom: 0 !important; padding: 0.45rem 1rem !important; }
#sdRoot .sd-head-line .sd-tab[aria-selected="true"] { background: var(--bg-card, var(--bg)) !important; box-shadow: 0 1px 3px rgba(0,0,0,.25); }
#sdRoot.sd-editing .sd-head p { display: none; }
#sdRoot .sd-bar { display: flex; flex-wrap: wrap; gap: 0.6rem 0.9rem; align-items: center; margin: 0 0 1rem; padding: 0.7rem 1rem; }
#sdRoot .sd-bar select { width: auto; max-width: 16rem; margin: 0; }
#sdRoot .sd-seg { display: inline-flex; padding: 2px; border-radius: 9px; border: 1px solid var(--border); background: var(--bg-input); }
#sdRoot .sd-seg button { background: transparent !important; border: 0 !important; color: var(--text-muted) !important; padding: 0.3rem 0.75rem !important; border-radius: 7px !important; font-size: 0.82rem; }
#sdRoot .sd-seg button[aria-checked="true"] { background: var(--bg-card, var(--bg)) !important; color: var(--text) !important; font-weight: 600; }
#sdRoot .sd-screens-grid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(420px, 1fr); gap: 1rem; align-items: start; }
#sdRoot .sd-screens-grid > .sd-col { min-width: 0; }
#sdRoot #sdScreensPv { position: sticky; top: 76px; }
#sdRoot #sdScreensPv .card, #sdRoot #sdEditorPv .card { margin: 0; }
#sdRoot .sd-pv-ctl { display: flex; flex-wrap: wrap; gap: 0.45rem; align-items: center; margin-top: 0.7rem; }
#sdRoot .sd-pv-ctl button { padding: 0.35rem 0.8rem; }
#sdRoot #sdViewScreens .sd-pv.sd-pv-tall { width: min(100%, calc(58vh * 9 / 16)); }
#sdRoot #sdViewScreens .sd-pv:not(.sd-pv-tall) { width: min(100%, calc(52vh * 16 / 9)); margin: 0 auto; }
@media (max-width: 1100px) { #sdRoot .sd-screens-grid { grid-template-columns: 1fr; } #sdRoot #sdScreensPv { position: static; } }
#sdRoot .sd-tabs { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border); margin: 0 0 1rem; }
#sdRoot .sd-tab { background: transparent !important; border: 0 !important; border-bottom: 2px solid transparent !important; border-radius: 0 !important; padding: 0.6rem 1rem !important; color: var(--text-muted) !important; font-weight: 600; }
#sdRoot .sd-tab[aria-selected="true"] { color: var(--text) !important; border-bottom-color: var(--accent, #6366f1) !important; }
#sdRoot .sd-editor-grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(380px, 1fr); gap: 1rem; align-items: start; }
#sdRoot .sd-editor-grid > div > .card { margin: 0; }
#sdRoot .sd-editor-pv { position: sticky; top: 76px; }
#sdRoot .sd-editor-pv .sd-sticky { position: static; }
#sdRoot #sdViewEditor .sd-code { min-height: max(520px, calc(100vh - 330px)); }
/* The page heading and on/off card shrink to one line while editing. */
#sdRoot.sd-editing #sdHead p { display: none; }
@media (max-width: 1100px) { #sdRoot .sd-editor-grid { grid-template-columns: 1fr; } #sdRoot .sd-editor-pv { position: static; } }
#sdRoot .sd-row { display: flex; align-items: center; gap: 0.75rem; padding: 0.55rem 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
#sdRoot .sd-row:last-child { border-bottom: 0; }
#sdRoot .sd-row .l { flex: 1 1 220px; min-width: 0; }
#sdRoot .sd-row .l b { display: block; font-weight: 600; }
#sdRoot .sd-help { color: var(--text-muted); font-size: 0.8rem; }
    #sdRoot .sd-over { color: var(--status-danger); font-weight: 600; } #sdRoot .sd-near { color: var(--status-warning); }
#sdRoot .sd-row select, #sdRoot .sd-row input[type=text], #sdRoot .sd-row input[type=time] { width: auto; max-width: 100%; }
#sdRoot .sd-pv { width: 100%; aspect-ratio: 16 / 9; position: relative; overflow: hidden; border-radius: 10px; background: #000; outline: 5px solid #000; }
#sdRoot .sd-pv.sd-pv-tall { aspect-ratio: 9 / 16; width: min(100%, calc(70vh * 9 / 16)); margin: 0 auto; }
#sdRoot .sd-pv iframe { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; border: 0; transform-origin: 0 0; pointer-events: none; }
#sdRoot .sd-chips { display: flex; gap: 0.35rem; flex-wrap: wrap; }
#sdRoot .sd-chips button { padding: 0.25rem 0.7rem; font-size: 0.8rem; border-radius: 99px; }
#sdRoot [data-sections] select { width: auto !important; min-width: 0; flex: none; }
#sdRoot .sd-help a { color: var(--accent, #6366f1); text-decoration: underline; }
#sdRoot .sd-codetabs { display: flex; gap: 0.3rem; align-items: center; border-bottom: 1px solid var(--border); margin: 0.4rem 0 0.5rem; }
#sdRoot .sd-codetab { background: transparent !important; border: 0 !important; border-bottom: 2px solid transparent !important; border-radius: 0 !important; padding: 0.45rem 0.8rem !important; color: var(--text-muted) !important; font-weight: 600; }
#sdRoot .sd-codetab[aria-selected="true"] { color: var(--text) !important; border-bottom-color: var(--accent, #6366f1) !important; }
#sdRoot .sd-code { width: 100%; min-height: 460px; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.82rem; line-height: 1.5; tab-size: 2; white-space: pre; overflow: auto; resize: vertical; background: var(--bg-input); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 0.7rem; box-sizing: border-box; }
#sdRoot .sd-times { display: grid; gap: 0.25rem; padding: 0.4rem 0; }
#sdRoot .sd-times-head, #sdRoot .sd-times-row { display: grid; grid-template-columns: 7rem 3.5rem minmax(0, 1fr) minmax(0, 1fr); gap: 0.5rem; align-items: center; }
#sdRoot .sd-times-head { font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
#sdRoot .sd-times-row input[type=time] { width: 100%; min-width: 0; margin: 0; }
#sdRoot .sd-date-row input { margin: 0; }
#sdRoot .sd-times-row input:disabled { opacity: 0.4; }
#sdRoot .sd-date-row { display: flex; flex-direction: column; gap: 0.35rem; padding: 0.5rem 0; border-bottom: 1px solid var(--border); }
#sdRoot .sd-date-line { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
#sdRoot .sd-date-row input[type=date] { width: 10.5rem; flex: none; }
#sdRoot .sd-date-row input[type=time] { width: 8.5rem; flex: none; }
#sdRoot .sd-date-line > button { margin-left: auto; }
#sdRoot input[type=time], #sdRoot input[type=date] { color-scheme: dark; background: var(--bg-input); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 0.35rem 0.5rem; }
body.theme-light #sdRoot input[type=time], body.theme-light #sdRoot input[type=date] { color-scheme: light; }
#sdRoot .sd-inline { display: inline-flex; gap: 0.3rem; align-items: center; margin: 0; font-weight: 500; white-space: nowrap; font-size: 0.85rem; }
#sdRoot .sd-ph { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.74rem !important; }
#sdRoot .sd-chips button[aria-pressed="true"] { background: var(--accent, #6366f1); color: #fff; border-color: transparent; }
#sdRoot .sd-panel { display: flex; align-items: center; gap: 0.6rem; padding: 0.5rem 0; border-bottom: 1px solid var(--border); }
#sdRoot #sdScreens select { width: auto; max-width: 100%; }
#sdRoot #sdScreens .sd-screen input[type=text] { flex: 1 1 100% !important; }
#sdRoot .sd-grip { flex-shrink: 0; width: 2.2rem; min-height: 2.4rem; height: auto; padding: 0; border: 0; background: transparent; color: var(--text-muted); cursor: grab; touch-action: none; font-size: 1rem; letter-spacing: -0.15em; border-radius: 6px; }
#sdRoot .sd-grip:hover { color: var(--text); background: var(--bg-input, rgba(127,127,127,.12)); }
#sdRoot .sd-grip:focus-visible { outline: 2px solid var(--accent, #6366f1); outline-offset: 1px; }
#sdRoot .sd-panel.sd-dragging { position: relative; z-index: 5; background: var(--bg-card, var(--bg)); box-shadow: 0 6px 20px rgba(0,0,0,.3); border-radius: 8px; cursor: grabbing; }
#sdRoot .sd-panel.sd-dragging .sd-grip { cursor: grabbing; }
#sdRoot .sd-panel .l { flex: 1; min-width: 0; }
#sdRoot .sd-panel button { padding: 0.2rem 0.5rem; font-size: 0.8rem; }
#sdRoot .sd-mono { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.82rem; word-break: break-all; }
#sdRoot .sd-note { padding: 0.6rem 0.8rem; border-radius: 8px; margin: 0 0 0.75rem; }
#sdRoot .sd-note[data-bad="1"] { background: var(--status-danger-soft); color: var(--status-danger); }
#sdRoot .sd-note[data-bad="0"] { background: var(--status-success-soft); color: var(--status-success); }
#sdRoot .sd-pops { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.3rem 1rem; padding: 0.5rem 0; }
#sdRoot .sd-pops label { display: flex; gap: 0.45rem; align-items: center; margin: 0; font-weight: 500; }
#sdRoot .sd-save { position: sticky; bottom: 0; display: flex; gap: 0.5rem; justify-content: flex-end; align-items: center; padding: 0.75rem 0; background: var(--bg, transparent); }
#sdRoot .sd-qr { background: #fff; padding: 12px; border-radius: 10px; display: inline-block; line-height: 0; }
`));
  }

  const PANEL_INFO = {
    qr: ['QR code', 'Big QR code for the show page, with your own line under it (like your FM station).'],
    now: ['Now playing', 'Song, artist, cover art, progress and what’s next.'],
    board: ['Live board', 'Follows the mode: votes in Voting, the queue in Jukebox, taps in Race.'],
    messages: ['Message wall', 'Approved public visitor messages, without names.'],
    custom: ['Custom slide', 'Your own words: donations, sponsors, thank-yous.'],
    countdown: ['Countdown', 'Only between shows: time until the show starts (set the start time below).'],
  };
  const POP_INFO = [['votes', 'Votes'], ['requests', 'Requests'], ['race', 'Race taps (every 25)'], ['buttons', 'Show buttons and triggers'], ['messages', 'New messages on the wall'], ['song', 'A new song starts']];

  // Every change saves by itself (like the rest of the admin), a moment after
  // the last one so typing or dragging a slider isn't a save per key.
  let saveTimer = null;
  function set(k, v) { s[k] = v; changed(); }
  function changed() { dirty = true; push(); renderSaveBar(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 700); }
  // The preview shows the screen picked on the Screens tab (beta.22): its
  // look over the main one and its layout. In the editor, the layout being
  // edited, in that screen's shape.
  function push() {
    const f = $('sdFrame');
    if (!f || !f.contentWindow || !s) return;
    const sc = selScreen(), L = lookOf(sc), lay = shows(sc);
    const custom = view === 'editor' ? shownLayout(curLayout()) : lay !== 'sections' ? shownLayout((s.layouts || []).find(l => l.id === lay) || null) : null;
    f.contentWindow.postMessage({ type: 'sp-display-demo', demo: { settings: Object.assign({}, L, { design: custom ? 'code' : 'sections', hasBackground: !!s.background, bgVersion: s.background || '', layouts: undefined, screens: undefined }), custom, mode: demo.mode, off: demo.off, showName: (window.config && window.config.show_name) || data.showName || 'Your Show', url: data.base } }, location.origin);
  }
  // The preview takes the screen's shape (beta.48): a portrait screen shows
  // upright in a tall box instead of turned on its side in a wide one.
  function fitPreview() {
    const box = $('sdPv'), f = $('sdFrame');
    if (!box || !f) return;
    const o = s ? lookOf(selScreen()).orientation : '';
    const tall = o && o !== 'landscape';
    box.classList.toggle('sd-pv-tall', !!tall);
    const W = tall ? 1080 : 1920, H = tall ? 1920 : 1080;
    if (f.style.width !== W + 'px') { f.style.width = W + 'px'; f.style.height = H + 'px'; }
    f.style.transform = 'scale(' + (box.clientWidth / W) + ')';
  }

  function sw(on, label, onchange, id) {
    return h('label', { class: 'toggle-label', style: 'display:flex;gap:0.45rem;align-items:center;margin:0;font-weight:500;' },
      h('input', { type: 'checkbox', checked: on, id: id || null, 'aria-label': label, onchange: (e) => onchange(e.target.checked) }), label);
  }
  function row(title, help, ctl) {
    return h('div', { class: 'sd-row' }, h('div', { class: 'l' }, h('b', {}, title), help ? h('span', { class: 'sd-help' }, help) : null), ctl);
  }
  function select(value, opts, onchange, label) {
    return h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, opts.map(([v, t]) => h('option', { value: String(v), selected: String(value) === String(v) }, t)));
  }
  function chips(value, opts, onpick) {
    return h('div', { class: 'sd-chips' }, opts.map(([v, t]) => h('button', { type: 'button', class: 'secondary', 'aria-pressed': value === v ? 'true' : 'false', onclick: () => onpick(v) }, t)));
  }

  // ---- The page (beta.22 redesign, approved mockup) ----
  // Three tabs: Settings (the whole display), Screens (pick a screen, preview
  // it, set what it shows and how it looks) and Layout editor (your own
  // HTML/CSS). The preview card moves between Screens and the editor.
  function build() {
    const root = $('sdRoot');
    if (!root) return;
    css();
    root.textContent = '';
    root.appendChild(h('div', { id: 'sdNote', class: 'sd-note', style: 'display:none' }));
    root.appendChild(h('div', { class: 'card sd-head', id: 'sdHead' },
      h('div', { class: 'sd-head-line' },
        h('h2', { style: 'margin:0;' }, 'Show display'),
        sw(s.enabled, 'Show display on', (v) => set('enabled', v), 'sdEnabled'),
        h('div', { class: 'sd-tabs', role: 'tablist' },
          [['settings', 'Settings'], ['screens', 'Screens'], ['editor', 'Layout editor']].map(([k, t]) => h('button', { type: 'button', role: 'tab', class: 'sd-tab', 'data-view': k, onclick: () => showView(k) }, t)))),
      h('p', { class: 'muted', style: 'margin:0.45rem 0 0;font-size:0.88rem;' }, 'A full-screen page for a TV or monitor in your window: the QR code, what’s playing, live votes and “someone just voted” pop-ups. Open its address in the screen’s browser and leave it running.')));

    // Settings: what every screen shares.
    const viewSettings = h('div', { id: 'sdViewSettings', 'data-sd-view': 'settings', class: 'sd-grid' },
      h('div', { class: 'sd-col' },
        h('div', { class: 'card', id: 'sdAddr' }), h('div', { class: 'card', id: 'sdTimes' }), h('div', { class: 'card', id: 'sdOff' }), h('div', { class: 'card', id: 'sdPops' })),
      h('div', { class: 'sd-col' },
        h('div', { class: 'card', id: 'sdQr' }), h('div', { class: 'card', id: 'sdEmbed' }),
        h('div', { class: 'card' },
          h('h3', { style: 'margin-top:0;' }, 'Good to know'),
          h('ul', { class: 'muted', style: 'margin:0;padding-left:1.1rem;line-height:1.6;font-size:0.88rem;' },
            h('li', {}, 'Works in any browser: a smart TV, a streaming stick, an old laptop or a Raspberry Pi. Make it full screen (F11 on a computer).'),
            h('li', {}, 'Pop-ups never say who did something: no names, no visitor IDs, no message authors.'),
            h('li', {}, 'The display isn’t counted as a viewer and can’t vote or request.')))));
    // Screens: one screen at a time.
    const viewScreens = h('div', { id: 'sdViewScreens', 'data-sd-view': 'screens' },
      h('div', { class: 'card sd-bar', id: 'sdScrBar' }),
      h('div', { class: 'sd-screens-grid' },
        h('div', { class: 'sd-pv-home', id: 'sdScreensPv' }),
        h('div', { class: 'sd-col' },
          h('div', { class: 'card', id: 'sdWhat' }), h('div', { class: 'card', id: 'sdCodeLink' }),
          h('div', { class: 'card', id: 'sdPanels' }), h('div', { class: 'card', id: 'sdSections' }), h('div', { class: 'card', id: 'sdLook' }))));
    const viewEditor = h('div', { id: 'sdViewEditor', 'data-sd-view': 'editor', class: 'sd-editor-grid' },
      h('div', { class: 'sd-editor-code' }, h('div', { class: 'card', id: 'sdCode' })),
      h('div', { class: 'sd-pv-home', id: 'sdEditorPv' }));
    root.append(viewSettings, viewScreens, viewEditor, h('div', { class: 'sd-save', id: 'sdSave' }));

    $('sdScreensPv').appendChild(h('div', { class: 'card', id: 'sdPvCard' },
      h('div', { style: 'display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.6rem;' },
        h('h3', { style: 'margin:0;flex:1;', id: 'sdPvTitle' }, 'Preview'),
        h('span', { id: 'sdModeChips' }),
        h('span', { id: 'sdOffSw' })),
      h('div', { class: 'sd-pv', id: 'sdPv' }, h('iframe', { id: 'sdFrame', title: 'Show display preview', src: '/display?demo=1', tabindex: '-1' })),
      h('div', { class: 'sd-pv-ctl' },
        h('button', { type: 'button', class: 'secondary', id: 'sdPvPrev', title: 'Previous panel', 'aria-label': 'Previous panel', onclick: () => ctl({ step: -1 }) }, '◀'),
        h('button', { type: 'button', id: 'sdPvPause', onclick: () => { pvPaused = !pvPaused; ctl({ pause: pvPaused }); pvLabel(); } }, '⏸ Pause'),
        h('button', { type: 'button', class: 'secondary', id: 'sdPvNext', title: 'Next panel', 'aria-label': 'Next panel', onclick: () => ctl({ step: 1 }) }, '▶'),
        h('span', { class: 'sd-help', id: 'sdPvPanel', style: 'margin:0;' }),
        h('span', { class: 'sd-help', style: 'margin:0 0 0 auto;' }, 'Pausing is only here; your screens keep turning.')),
      h('p', { class: 'sd-help', style: 'margin:0.5rem 0 0;' }, 'Votes, requests and pop-ups here are pretend, so you can see how it moves. Changes save by themselves and reach your screens within a few seconds.')));

    const f = $('sdFrame');
    f.addEventListener('load', () => { fitPreview(); push(); if (pvPaused) ctl({ pause: true }); });
    if (window.ResizeObserver) new ResizeObserver(fitPreview).observe($('sdPv'));
    if (!window.__sdMsg) {
      window.__sdMsg = true;
      window.addEventListener('message', (e) => {
        if (e.origin !== location.origin || !e.data) return;
        if (e.data.type === 'sp-display-ready') push();
        if (e.data.type === 'sp-display-panel') { pvAt = e.data; pvLabel(); }
      });
    }
    built = true;
    renderAll();
    showView(view);
    fitPreview();
  }
  // The preview's turns (beta.22): pause, back and forward, here only.
  let pvPaused = false, pvAt = null;
  function ctl(o) { const f = $('sdFrame'); if (f && f.contentWindow) f.contentWindow.postMessage(Object.assign({ type: 'sp-display-ctl' }, o), location.origin); }
  const PANEL_NAMES = { qr: 'QR code', now: 'Now playing', board: 'Live board', messages: 'Message wall', custom: 'Custom slide', countdown: 'Countdown' };
  function pvLabel() {
    const b = $('sdPvPause'); if (b) b.textContent = pvPaused ? '▶ Resume' : '⏸ Pause';
    const l = $('sdPvPanel'); if (!l) return;
    if (!pvAt || !pvAt.n) { l.textContent = ''; return; }
    l.textContent = pvAt.n < 2 ? 'One panel' : 'Panel ' + (pvAt.i + 1) + ' of ' + pvAt.n + (PANEL_NAMES[pvAt.name] ? ': ' + PANEL_NAMES[pvAt.name] : '');
    ['sdPvPrev', 'sdPvNext'].forEach(id => { const x = $(id); if (x) x.disabled = pvAt.n < 2; });
  }
  let view = 'screens';
  function showView(k) {
    view = ['settings', 'screens', 'editor'].includes(k) ? k : 'screens';
    document.querySelectorAll('#sdRoot .sd-tab').forEach(b => b.setAttribute('aria-selected', b.dataset.view === view ? 'true' : 'false'));
    document.querySelectorAll('#sdRoot [data-sd-view]').forEach(v => v.classList.toggle('sd-hide', v.dataset.sdView !== view));
    $('sdRoot').classList.toggle('sd-editing', view === 'editor');
    const pv = $('sdPvCard');
    const home = view === 'editor' ? $('sdEditorPv') : $('sdScreensPv');
    if (pv && home && pv.parentNode !== home) home.appendChild(pv);
    if (view === 'editor') renderCode();
    const t = $('sdPvTitle'); if (t) t.textContent = view === 'editor' ? 'Preview' : 'Preview: ' + selScreen().name;
    setTimeout(() => { fitPreview(); push(); }, 50);
  }

  function renderAll() {
    const mc = $('sdModeChips'); mc.textContent = '';
    mc.appendChild(chips(demo.mode, [['VOTING', 'Voting'], ['JUKEBOX', 'Jukebox'], ['RACE', 'Race']], (v) => { demo.mode = v; renderAll(); push(); }));
    const os = $('sdOffSw'); os.textContent = '';
    os.appendChild(sw(demo.off, 'Show off', (v) => { demo.off = v; push(); }));
    const en = $('sdEnabled'); if (en) en.checked = !!s.enabled;
    renderAddr(); renderScreen(); renderCode(); renderPops(); renderQr(); renderOff(); renderTimes(); renderEmbed(); renderSaveBar();
  }
  function card(id, title, help, ...kids) {
    const c = $(id); if (!c) return;
    c.textContent = '';
    c.appendChild(h('h3', { style: 'margin:0 0 0.2rem;' }, title));
    if (help) c.appendChild(h('div', { class: 'sd-help', style: 'margin-bottom:0.3rem;' }, help));
    kids.forEach(k => k && c.appendChild(k));
  }
  function copy(text, btn) {
    const done = (ok) => { btn.textContent = ok ? '✓ Copied' : 'Select it and copy'; setTimeout(() => { btn.textContent = 'Copy link'; }, 2500); };
    const old = () => { const t = h('textarea', { style: 'position:fixed;opacity:0;' }); t.value = text; document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (_) { /* no */ } t.remove(); done(ok); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), old); else old();
  }
  // Settings → the key, and a QR code to set up a screen.
  function renderAddr() {
    card('sdAddr', 'Screens and keys', 'Each screen’s own address is on the Screens tab.',
      data.settings.enabled ? null : h('div', { id: 'sdOffNote', style: 'margin:0.3rem 0 0.5rem;padding:0.5rem 0.7rem;border-radius:8px;background:var(--status-warning-soft, rgba(234,179,8,.15));color:var(--status-warning, #b45309);font-size:0.85rem;' }, 'The show display is off, so its addresses show a note instead. Turn on “Show display on” at the top.'),
      data.hasBaseUrl ? null : h('div', { class: 'sd-help', style: 'margin-bottom:0.4rem;' }, 'Tip: set your show’s public address in Settings → General so the QR codes point there.'),
      row('Require a display key', 'Only screens with the key in their link can open the display.', sw(s.keyRequired, 'Require a display key', (v) => { set('keyRequired', v); }, 'sdKeyReq')),
      row('Set up a screen', 'Scan this with the TV’s or stick’s browser instead of typing the main screen’s address.', h('button', { type: 'button', class: 'secondary', onclick: () => { showSetupQr = !showSetupQr; renderAddr(); } }, showSetupQr ? 'Hide QR' : 'Show QR')),
      showSetupQr ? h('div', { style: 'padding:0.5rem 0;' }, h('div', { class: 'sd-qr' }, h('img', { src: '/api/admin/display/setup-qr.svg?t=' + Date.now(), width: '220', height: '220', alt: 'QR code for the display address' }))) : null);
  }
  // Settings → where the QR code goes and what the address says.
  function renderQr() {
    card('sdQr', 'QR code and web address', 'Used by the QR code and {VIEWER_LINK} on every screen.',
      row('QR code goes to', 'Leave empty for your viewer page. Any web address works, like a short link.',
        textBox(s.qrUrl, 'https://…', 'QR code goes to', 'sdQrUrl', (v) => set('qrUrl', v))),
      row('Address shown as', 'What people read under the QR code and in {VIEWER_LINK}. Empty: the viewer page’s name.',
        textBox(s.linkText, 'e.g. yourshow.com', 'Address shown as', 'sdLinkText', (v) => set('linkText', v))));
  }

  // ---- Screens ----
  // The main screen's settings are the top level; other screens are in
  // s.screens with a layout ('main' | 'sections' | a layout id) and maybe
  // their own look (lib/show-display.js forScreen()).
  let scrSel = 'main';
  const LOOK_KEYS = ['look', 'accent', 'orientation', 'margin', 'textSize', 'showName', 'clock', 'cornerQr'];
  function screens() { return [{ id: 'main', name: 'Main screen', main: true }].concat(s.screens || []); }
  function selScreen() { return screens().find(x => x.id === scrSel) || (scrSel = 'main', screens()[0]); }
  // What a screen shows: 'sections' or a layout id.
  function shows(sc) {
    const mainShows = s.design === 'code' && mainLayout() ? s.activeLayout : 'sections';
    if (!sc || sc.main) return mainShows;
    const l = sc.layout || 'main';
    if (l === 'main') return mainShows;
    if (l === 'sections') return 'sections';
    return (s.layouts || []).some(x => x.id === l) ? l : 'sections';
  }
  // The settings a screen sees (its own look over the main one).
  function lookOf(sc) { return sc && !sc.main && sc.look ? Object.assign({}, s, sc.look) : s; }
  function putScreen(id, fn) { s.screens = (s.screens || []).map(x => x.id === id ? fn(x) : x); changed(); }
  // Shape and edges belong to the look: on a screen that shares the main
  // screen's look, changing them gives it its own (a copy of the main one).
  function setLook(sc, k, v) {
    if (sc.main) { set(k, v); return; }
    putScreen(sc.id, (x) => ({ ...x, look: { ...(x.look || Object.fromEntries(LOOK_KEYS.map(n => [n, s[n]]))), [k]: v } }));
  }
  function renderScreen() {
    const sc = selScreen();
    const L = lookOf(sc);
    const list = screens();
    const shape = h('div', { class: 'sd-seg', role: 'radiogroup', 'aria-label': 'Screen shape for ' + sc.name },
      [['landscape', 'Landscape'], ['portrait-left', 'Portrait ⟲'], ['portrait', 'Portrait ⟳']].map(([v, t]) =>
        h('button', { type: 'button', role: 'radio', 'aria-checked': (L.orientation || 'landscape') === v ? 'true' : 'false', 'data-shape': v, title: v === 'portrait' ? 'TV turned right' : v === 'portrait-left' ? 'TV turned left' : '16:9',
          onclick: () => { setLook(sc, 'orientation', v); renderScreen(); fitPreview(); } }, t)));
    const bar = $('sdScrBar'); bar.textContent = '';
    bar.append(
      h('label', { for: 'sdScreenPick', class: 'sd-help', style: 'margin:0;' }, 'Screen'),
      h('select', { id: 'sdScreenPick', 'aria-label': 'Screen', onchange: (e) => { scrSel = e.target.value; renderScreen(); push(); fitPreview(); } },
        list.map(x => h('option', { value: x.id, selected: x.id === sc.id }, x.name))),
      shape,
      h('label', { class: 'sd-inline' }, 'Away from edges', select(L.margin || 0, [[0, 'Normal'], [1, 'A little more'], [2, 'A lot more']], (v) => { setLook(sc, 'margin', Number(v)); renderScreen(); }, 'Edge margin for ' + sc.name)),
      h('span', { style: 'margin-left:auto;display:flex;gap:0.4rem;' },
        list.length - 1 < (data.maxScreens || 10) ? h('button', { type: 'button', class: 'secondary', id: 'sdAddScreen', onclick: () => {
          const n = { id: newId(), name: 'Screen ' + (list.length + 1), layout: 'main' };
          s.screens = (s.screens || []).concat([n]); scrSel = n.id; changed(); renderScreen(); push();
        } }, '+ Add screen') : null,
        h('button', { type: 'button', class: 'secondary', id: 'sdRemoveScreen', disabled: !!sc.main, title: sc.main ? 'The main screen stays' : '', onclick: () => {
          if (!confirm('Remove “' + sc.name + '”? Its link stops working.')) return;
          s.screens = (s.screens || []).filter(x => x.id !== sc.id); scrSel = 'main'; changed(); renderScreen(); push(); fitPreview();
        } }, 'Remove')));
    renderWhat(sc);
    const own = shows(sc) !== 'sections';
    ['sdPanels', 'sdSections'].forEach(id => $(id).classList.toggle('sd-hide', own));
    $('sdCodeLink').classList.toggle('sd-hide', !own);
    if (own) {
      const lay = (s.layouts || []).find(x => x.id === shows(sc));
      card('sdCodeLink', 'My layout: ' + (lay ? lay.name : ''), 'Everything else comes from the layout itself: its colors and text sizes are in its CSS. Pop-ups, the screen shape and the edges still apply.',
        h('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;padding:0.3rem 0;' }, h('button', { type: 'button', id: 'sdEditThis', onclick: () => { editId = shows(sc); showView('editor'); } }, 'Edit this layout')));
    } else { renderPanels(); renderSections(); }
    renderLook(sc, own);
    const t = $('sdPvTitle'); if (t) t.textContent = 'Preview: ' + sc.name;
  }
  function renderWhat(sc) {
    let opened = false;   // a new layout opens in the editor
    const lays = (s.layouts || []).map(l => [l.id, 'My layout: ' + l.name]);
    const opts = (sc.main ? [] : [['main', 'Same as the main screen']]).concat([['sections', 'Built-in panels']], lays, [['new', '+ A new layout of my own…']]);
    const cur = sc.main ? shows(sc) : (sc.layout || 'main');
    const pick = (v) => {
      if (v === 'new') {
        if ((s.layouts || []).length >= 20) { say('There are already 20 layouts. Delete one first.', true); renderScreen(); return; }
        const n = example('Layout ' + ((s.layouts || []).length + 1));
        s.layouts = (s.layouts || []).concat([n]); v = n.id; editId = n.id; opened = true;
      }
      if (sc.main) { if (v === 'sections') s.design = 'sections'; else { s.design = 'code'; s.activeLayout = v; } changed(); }
      else putScreen(sc.id, (x) => ({ ...x, layout: v }));
      renderScreen(); renderCode(); push();
      if (editId && v === editId && view !== 'editor' && opened) { opened = false; showView('editor'); }
    };
    const builtIn = shows(sc) === 'sections';
    const url = sc.main ? data.url : (data.screenUrls || {})[sc.id];
    const addr = url ? h('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;' },
        h('button', { type: 'button', class: 'secondary', onclick: (e) => copy(url, e.target) }, 'Copy link'),
        h('a', { class: 'btn secondary', href: url, target: '_blank', rel: 'noopener', style: 'text-decoration:none;padding:0.35rem 0.7rem;border:1px solid var(--border);border-radius:8px;color:var(--text);' }, 'Open'),
        sc.main ? (s.keyRequired ? h('button', { type: 'button', class: 'secondary', onclick: newKey }, 'Make a new key') : null)
          : h('button', { type: 'button', class: 'secondary', onclick: () => screenKey(sc) }, 'Make a new key'))
      : h('span', { class: 'sd-help' }, 'Saving… its link appears in a moment.');
    card('sdWhat', 'What ' + (sc.main ? 'the main screen' : '“' + sc.name + '”') + ' shows', null,
      sc.main ? null : row('Name', null, h('input', { type: 'text', value: sc.name, maxlength: '40', 'aria-label': 'Screen name', id: 'sdScreenName',
        onchange: (e) => { const v = e.target.value.trim() || sc.name; putScreen(sc.id, (x) => ({ ...x, name: v })); renderScreen(); } })),
      row('Layout', sc.main ? 'A show player’s “Set Show Display Layout” changes this, and screens set to “Same as the main screen”.' : null,
        select(cur, opts, pick, 'Layout for ' + sc.name)),
      builtIn ? row('Panels', 'Shared by every screen with the built-in panels.', select(s.layout, [['cycle', 'Take turns, one at a time'], ['combined', 'Everything at once']], (v) => { set('layout', v); renderScreen(); }, 'Panels take turns or all at once')) : null,
      !builtIn || s.layout === 'cycle' ? secsRow(builtIn ? 'Next panel every' : 'Next part every', builtIn ? null : 'For a layout whose parts take turns (data-sp-screen).') : null,
      builtIn && s.layout === 'cycle' ? row('Change between panels with', null, select(s.transition, [['fade', 'A soft fade'], ['slide', 'A slide'], ['none', 'No animation']], (v) => set('transition', v), 'Transition')) : null,
      row('Address for this screen', 'Open it in the screen’s browser.', addr),
      url ? h('div', { class: 'sd-mono', id: sc.main ? 'sdUrl' : null, style: 'margin:-0.2rem 0 0.4rem;font-size:0.78rem;' }, url) : null);
  }
  function secsRow(label, help) {
    return row(label, help, h('span', { style: 'display:flex;gap:0.5rem;align-items:center;' },
      h('input', { type: 'range', min: '4', max: '30', value: String(s.seconds), 'aria-label': label, oninput: (e) => { $('sdSecs').textContent = e.target.value + ' s'; }, onchange: (e) => set('seconds', Number(e.target.value)) }),
      h('span', { id: 'sdSecs', style: 'width:3rem;' }, s.seconds + ' s')));
  }
  function renderPanels() {
    const list = h('div');
    s.panels.forEach((p, i) => {
      const info = PANEL_INFO[p.id];
      const move = (d) => { const a = s.panels.slice(); const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set('panels', a); renderPanels(); };
      list.appendChild(h('div', { class: 'sd-panel', 'data-panel': p.id },
        h('input', { type: 'checkbox', checked: p.on, 'aria-label': info[0], onchange: (e) => { set('panels', s.panels.map(x => x.id === p.id ? { id: x.id, on: e.target.checked } : x)); } }),
        h('div', { class: 'l' }, h('b', {}, info[0]), h('div', { class: 'sd-help' }, info[1])),
        h('button', { type: 'button', class: 'sd-grip', title: 'Drag to move (or use the arrow keys)', 'aria-label': 'Move ' + info[0] + ': drag, or press the up and down arrow keys', 'aria-roledescription': 'drag handle',
          onpointerdown: (e) => dragSection(e, list, s.panels, (a) => { set('panels', a); renderPanels(); }),
          onkeydown: (e) => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); const d = e.key === 'ArrowUp' ? -1 : 1; if (i + d < 0 || i + d >= s.panels.length) return; move(d); const g = $('sdPanels').querySelectorAll('.sd-grip')[i + d]; if (g) g.focus(); } },
          h('span', { 'aria-hidden': 'true' }, '⋮⋮'))));
      list.lastChild.dataset.idx = String(i);
    });
    card('sdPanels', 'Panels', 'What the built-in panels show, in this order, on every screen that uses them. Panels with nothing to show (no song playing, no messages) are skipped. Change what’s on each one under Sections.', list);
  }

  // ---- Sections (beta.19+): the parts of each panel, their order and words ----
  const SEC_NAMES = {
    qr: { code: ['QR code', 'First: left of the words; last: right of them. Anywhere else, or on a portrait screen, it sits in its place in the column.'], headline: ['Headline', 'Leave empty to match the mode (“Scan to vote for the next song”).'], address: ['Show address', 'The show page’s address, for people who’d rather type it.'], line: ['Line under it', 'e.g. Sound on 98.9 FM'] },
    now: { cover: ['Cover art', 'First: left of the words; last: right of them. Anywhere else, or on a portrait screen, it sits in its place in the column.'], kicker: ['Label', ''], title: ['Song title', ''], artist: ['Artist', ''], progress: ['Progress bar', ''], lyrics: ['Live lyrics', 'The line being sung, with the next one under it, when the song has lyrics and they’re on (Lyrics page).'], upnext: ['Up next', 'Hidden when nothing is up next.'] },
    board: { title: ['Heading', 'Leave empty for “Live vote”, “Coming up” or “Tap race”.'], sub: ['Second line', 'Leave empty for the vote or request count.'], rows: ['The board', 'Votes, the queue or race taps, by mode.'] },
    messages: { title: ['Heading', ''], cards: ['Messages', 'The three newest approved ones, without names.'] },
    custom: { text: ['Big text', 'e.g. Thanks for visiting!'], sub: ['Second line', 'e.g. Donations go to the local food bank'] },
    countdown: { lead: ['Line above', ''], count: ['The countdown', 'Needs Show times (on the left).'], hours: ['Line under', ''] },
  };
  const PLACEHOLDERS = ['{SHOW_NAME}', '{NOW_PLAYING}', '{NOW_PLAYING_ARTIST}', '{NOW_PLAYING_TIMER}', '{NEXT_PLAYLIST}', '{MODE}', '{VIEWER_LINK}', '{WATCHING}', '{LISTENING}', '{VOTES_TOTAL}', '{QUEUE_SIZE}', '{SHOW_HOURS}', '{SHOW_START}', '{COUNTDOWN}', '{SHOW_END}', '{COUNTDOWN_END}', '{CLOCK}', '{LYRICS_LINE}', '{LYRICS_NEXT}'];
  let secPanel = 'now';
  let lastText = null;   // the text box a placeholder chip types into
  function renderSections() {
    const c = $('sdSections'); if (!c) return;
    const all = s.sections || data.defaultSections;
    s.sections = all;
    const list = all[secPanel] || [];
    const put = (arr) => { s.sections = Object.assign({}, s.sections, { [secPanel]: arr }); changed(); };
    const tabs = chips(secPanel, s.panels.map(p => [p.id, PANEL_INFO[p.id][0]]), (v) => { secPanel = v; renderSections(); });
    const rows = h('div', { 'data-sections': secPanel });
    list.forEach((x, i) => {
      const isLine = /^line-/.test(x.id);
      const name = isLine ? ['Your line', ''] : (SEC_NAMES[secPanel][x.id] || [x.id, '']);
      const move = (d) => { const a = list.slice(); const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; put(a); renderSections(); };
      const hasText = isLine || 'text' in x;
      const input = hasText ? h('input', { type: 'text', value: x.text || '', maxlength: '140', placeholder: name[1] || 'Words, with {placeholders} if you like', 'aria-label': name[0] + ' text', style: 'width:100%;margin-top:0.3rem;',
        onfocus: (e) => { lastText = { el: e.target, i }; },
        oninput: (e) => { const a = list.slice(); a[i] = Object.assign({}, a[i], { text: e.target.value }); s.sections = Object.assign({}, s.sections, { [secPanel]: a }); list[i] = a[i]; changed(); } }) : null;
      rows.appendChild(h('div', { class: 'sd-panel', 'data-section': x.id, style: 'align-items:flex-start;' },
        h('input', { type: 'checkbox', checked: x.on, 'aria-label': 'Show ' + name[0], style: 'margin-top:0.25rem;', onchange: (e) => { const a = list.slice(); a[i] = Object.assign({}, a[i], { on: e.target.checked }); put(a); } }),
        h('div', { class: 'l' }, h('b', {}, name[0]), !hasText && name[1] ? h('div', { class: 'sd-help' }, name[1]) : null, input,
          x.id === 'lyrics' && secPanel === 'now' ? h('label', { style: 'display:flex;gap:0.4rem;align-items:center;margin-top:0.35rem;font-size:0.85rem;' },
            h('input', { type: 'checkbox', checked: !!x.highlight, 'data-lyrics-highlight': '', onchange: (e) => { const a = list.slice(); a[i] = Object.assign({}, a[i], { highlight: e.target.checked }); put(a); } }),
            'Highlight each word as it’s sung (in the accent color), like the phone') : null,
          isLine ? h('div', { style: 'display:flex;gap:0.5rem;align-items:center;margin-top:0.3rem;' }, h('span', { class: 'sd-help' }, 'Size'),
            select(x.size || 'm', [['s', 'Small'], ['m', 'Medium'], ['ml', 'Large'], ['mxl', 'Extra large'], ['l', 'Huge']], (v) => { const a = list.slice(); a[i] = Object.assign({}, a[i], { size: v }); put(a); }, 'Line size'),
            h('button', { type: 'button', class: 'secondary', onclick: () => { put(list.filter((_, j) => j !== i)); renderSections(); } }, 'Remove')) : null),
        h('button', { type: 'button', class: 'sd-grip', title: 'Drag to move (or use the arrow keys)', 'aria-label': 'Move ' + name[0] + ': drag, or press the up and down arrow keys', 'aria-roledescription': 'drag handle',
          onpointerdown: (e) => dragSection(e, rows, list, (a) => { put(a); renderSections(); }),
          onkeydown: (e) => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); const d = e.key === 'ArrowUp' ? -1 : 1; if (i + d < 0 || i + d >= list.length) return; move(d); const g = $('sdSections').querySelectorAll('.sd-grip')[i + d]; if (g) g.focus(); } },
          h('span', { 'aria-hidden': 'true' }, '⋮⋮'))));
      rows.lastChild.dataset.idx = String(i);
    });
    const lines = list.filter(x => /^line-/.test(x.id)).length;
    const add = h('button', { type: 'button', class: 'secondary', disabled: lines >= 4, onclick: () => { put(list.concat([{ id: 'line-' + Date.now().toString(36), on: true, text: '', size: 'm' }])); renderSections(); const ins = $('sdSections').querySelectorAll('input[type=text]'); const last = ins[ins.length - 1]; if (last) last.focus(); } }, lines >= 4 ? 'Up to 4 lines' : '+ Add a line');
    const resetBtn = h('button', { type: 'button', class: 'secondary', onclick: () => { put(data.defaultSections[secPanel]); renderSections(); } }, 'Put this panel back');
    const ph = h('div', { class: 'sd-chips', style: 'margin-top:0.4rem;' }, PLACEHOLDERS.map(t => h('button', { type: 'button', class: 'secondary sd-ph', title: 'Type ' + t + ' into the last text box you clicked', onmousedown: (e) => e.preventDefault(), onclick: () => {
      const el = lastText && lastText.el;
      if (!el || !document.body.contains(el)) return say('Click into a text box first, then pick a placeholder.', true);
      const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? el.value.length;
      el.value = el.value.slice(0, a) + t + el.value.slice(b);
      el.setSelectionRange(a + t.length, a + t.length);
      el.dispatchEvent(new Event('input'));
      el.focus();
    } }, t)));
    card('sdSections', 'Sections', 'The parts of each panel: tick to show, drag ⋮⋮ to move, and your own words. Text can use {placeholders} that fill in live.',
      h('div', { style: 'padding:0.4rem 0;' }, tabs), rows,
      h('div', { style: 'display:flex;gap:0.5rem;flex-wrap:wrap;padding:0.6rem 0 0.2rem;' }, add, resetBtn),
      h('div', { style: 'margin-top:0.6rem;' }, h('b', { style: 'font-size:0.85rem;' }, 'Placeholders'), h('div', { class: 'sd-help' }, 'Click a text box above, then a placeholder to put it there. A line whose placeholder has nothing to show right now (no song playing) is hidden. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); if (window.SPHelp && SPHelp.open) SPHelp.open({ doc: 'settings-show-display', anchor: 'placeholders' }); } }, 'What each one shows')), ph));
  }
  // Drag a part by its handle (beta.46: replaces the ↑ ↓ buttons). Pointer
  // events, so it works with a mouse, a finger or a pen; the row follows the
  // pointer and the others make way; the new order saves on release.
  function dragSection(e, rows, list, apply) {
    if (e.button !== undefined && e.button !== 0) return;
    const row = e.currentTarget.closest('.sd-panel');
    if (!row) return;
    e.preventDefault();
    const grip = e.currentTarget;
    try { grip.setPointerCapture(e.pointerId); } catch (_) {}
    let lastY = e.clientY, offset = 0;
    row.classList.add('sd-dragging');
    const onMove = (ev) => {
      offset += ev.clientY - lastY; lastY = ev.clientY;
      const prev = row.previousElementSibling, next = row.nextElementSibling;
      if (prev && offset < 0 && ev.clientY < prev.getBoundingClientRect().top + prev.offsetHeight / 2) { const h0 = prev.offsetHeight; rows.insertBefore(row, prev); offset += h0; }
      else if (next && offset > 0 && ev.clientY > next.getBoundingClientRect().top + next.offsetHeight / 2) { const h0 = next.offsetHeight; rows.insertBefore(next, row); offset -= h0; }
      row.style.transform = 'translateY(' + offset + 'px)';
    };
    const onUp = () => {
      grip.removeEventListener('pointermove', onMove); grip.removeEventListener('pointerup', onUp); grip.removeEventListener('pointercancel', onUp);
      row.classList.remove('sd-dragging'); row.style.transform = '';
      const order = [...rows.children].map(r => Number(r.dataset.idx));
      if (order.some((n, k) => n !== k)) apply(order.map(n => list[n]));
    };
    grip.addEventListener('pointermove', onMove); grip.addEventListener('pointerup', onUp); grip.addEventListener('pointercancel', onUp);
  }
  // ---- My own layout (beta.20+): HTML + CSS with placeholders ----
  const PICTURE_PH = ['{QR_CODE}', '{NOW_PLAYING_IMAGE}', '{NOW_PLAYING_PROGRESS}', '{LIVE_BOARD}', '{VOTE_BOARD}', '{JUKEBOX_QUEUE}', '{RACE_BOARD}', '{MESSAGES}', '{POPUP_AREA}'];
  const EXAMPLE_HTML = `<div class="wrap">
  <header>
    <span class="name">{SHOW_NAME}</span>
    <span class="clock">{CLOCK}</span>
  </header>

  <!-- While a song plays -->
  <main data-sp-when="playing">
    {NOW_PLAYING_IMAGE}
    <div class="info">
      <div class="label">Now playing</div>
      <h1>{NOW_PLAYING}</h1>
      <div class="artist">{NOW_PLAYING_ARTIST}</div>
      {NOW_PLAYING_PROGRESS}
      <div class="next" data-sp-when="next">Up next: {NEXT_PLAYLIST}</div>
    </div>
    <aside data-sp-when="voting,jukebox,race">{LIVE_BOARD}</aside>
  </main>

  <!-- Between songs and between shows -->
  <main class="idle" data-sp-when="!playing">
    <h1>{SHOW_NAME}</h1>
    <div class="soon" data-sp-when="countdown">The show starts in {COUNTDOWN}</div>
  </main>

  <footer>
    {QR_CODE}
    <div>
      <b>Scan to join in</b>
      <div>{VIEWER_LINK} · {WATCHING} watching</div>
    </div>
    {POPUP_AREA}
  </footer>
</div>`;
  const EXAMPLE_CSS = `/* The screen is 1920 × 1080 (1080 × 1920 turned on its side).
   --accent, --f-label, --f-big, --f-huge and --m (the edge margin)
   follow the Look settings. */
.wrap { position: absolute; inset: var(--m); display: flex; flex-direction: column; gap: 40px; }
header { display: flex; justify-content: space-between; font-size: var(--f-label); font-weight: 700; }
main { flex: 1; display: flex; align-items: center; gap: 70px; min-height: 0; }
main .info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 18px; }
.label { color: var(--accent); font-size: var(--f-label); font-weight: 700; text-transform: uppercase; letter-spacing: .12em; }
h1 { margin: 0; font-size: calc(var(--f-huge) * .72); line-height: 1.05; overflow-wrap: anywhere; }
.artist, .next { font-size: var(--f-big); opacity: .8; }
.sp-cover { width: 420px; height: 420px; flex: none; }
aside { width: 560px; flex: none; }
.idle { flex-direction: column; justify-content: center; text-align: center; }
.soon { font-size: var(--f-big); color: var(--accent); }
footer { display: flex; align-items: center; gap: 36px; font-size: var(--f-label); }
footer .sp-qr img { width: 200px; height: 200px; }
#sp-popup-area { margin-left: auto; }`;
  function newId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function example(name) { return { id: newId(), name: name || 'My layout', html: EXAMPLE_HTML, css: EXAMPLE_CSS }; }
  // The layout open in the editor (beta.22: its own choice; picking one to
  // edit no longer changes what the main screen shows).
  let editId = '';
  function curLayout() { const L = s.layouts || []; return L.find(l => l.id === editId) || L.find(l => l.id === s.activeLayout) || L[0] || null; }
  function mainLayout() { return (s.layouts || []).find(l => l.id === s.activeLayout) || null; }
  // Lengths (beta.22): the same limits as the server (lib/show-display.js).
  const LIMIT = { html: 250000, css: 100000, all: 1500000 };
  function overLimit() {
    let all = 0;
    for (const l of s.layouts || []) { if ((l.html || '').length > LIMIT.html || (l.css || '').length > LIMIT.css) return true; all += (l.html || '').length + (l.css || '').length; }
    return all > LIMIT.all;
  }
  // What the preview shows: what the screens get. A layout too long to save
  // shows as it was last saved, so the preview never shows more than they do.
  function shownLayout(cur) {
    cur = cur === undefined ? curLayout() : cur;
    if (!cur || !overLimit()) return cur;
    return ((data && data.settings && data.settings.layouts) || []).find(l => l.id === cur.id) || null;
  }
  let codeTab = 'html';
  function setLayouts(list, active) { s.layouts = list; if (active !== undefined) editId = active; changed(); }
  // Which screens show a layout (beta.22): it can't be deleted while one does.
  function usedBy(id) {
    const main = s.design === 'code' && s.activeLayout === id;
    const out = main ? ['the main screen'] : [];
    for (const sc of s.screens || []) if (sc.layout === id || (main && (sc.layout || 'main') === 'main')) out.push('“' + sc.name + '”');
    return out;
  }
  function renderCode() {
    const c = $('sdCode'); if (!c) return;
    const list = s.layouts || [];
    const cur = curLayout();
    const pick = h('select', { 'aria-label': 'Layout to edit', style: 'min-width:200px;width:auto;', onchange: (e) => { editId = e.target.value; renderCode(); push(); } },
      list.map(l => h('option', { value: l.id, selected: cur && l.id === cur.id }, l.name + (usedBy(l.id).length ? '' : ' (not on a screen)'))));
    const btn = (t, fn, dis, title) => h('button', { type: 'button', class: 'secondary', disabled: !!dis, title: title || null, onclick: fn }, t);
    const used = cur ? usedBy(cur.id) : [];
    const onMain = cur && s.design === 'code' && s.activeLayout === cur.id;
    const bar = h('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;padding:0.4rem 0;' },
      list.length ? pick : null,
      btn('+ New', () => { const n = example('Layout ' + (list.length + 1)); setLayouts(list.concat([n]), n.id); renderCode(); push(); }, list.length >= 20),
      btn('Duplicate', () => { const n = { id: newId(), name: (cur.name + ' copy').slice(0, 60), html: cur.html, css: cur.css }; setLayouts(list.concat([n]), n.id); renderCode(); }, !cur || list.length >= 20),
      btn('Rename', () => { const v = prompt('Name for this layout', cur.name); if (v === null || !v.trim()) return; setLayouts(list.map(l => l.id === cur.id ? Object.assign({}, l, { name: v.trim().slice(0, 60) }) : l)); renderCode(); renderAll(); }, !cur),
      // Not while a screen shows it (beta.22): pick another layout there first.
      btn('Delete', () => { if (!confirm('Delete the layout “' + cur.name + '”? This can’t be undone.')) return; const rest = list.filter(l => l.id !== cur.id); setLayouts(rest, rest[0] ? rest[0].id : ''); renderCode(); renderAll(); push(); }, !cur || used.length, used.length ? 'Shown on ' + used.join(', ') + '. Pick another layout there first.' : ''),
      cur && !onMain ? btn('Show it on the main screen', () => { s.design = 'code'; set('activeLayout', cur.id); renderAll(); renderCode(); }) : null,
      // Files: one .html file holds both parts, the CSS in a <style> block at
      // the top. A file with the name of one of your layouts replaces that
      // layout (beta.22: it used to add a new one every time); any other
      // makes a new one. On the CSS tab, Save to file saves the CSS alone.
      h('input', { type: 'file', id: 'sdLayoutFile', accept: '.html,.htm,.css,text/html,text/css', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadLayoutFile(f); } }),
      btn('Load from file…', () => $('sdLayoutFile').click()),
      btn(codeTab === 'css' ? 'Save the CSS to a file…' : 'Save to file…', () => saveLayoutFile(cur, codeTab === 'css'), !cur));
    const tabs = h('div', { class: 'sd-codetabs', role: 'tablist' },
      [['html', 'HTML'], ['css', 'CSS']].map(([k, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': codeTab === k ? 'true' : 'false', class: 'sd-codetab', onclick: () => { codeTab = k; renderCode(); } }, t)),
      h('span', { style: 'flex:1' }),
      btn('Start again from the example', () => { if (!confirm('Replace this layout’s HTML and CSS with the example?')) return; setLayouts(list.map(l => l.id === cur.id ? Object.assign({}, l, { html: EXAMPLE_HTML, css: EXAMPLE_CSS }) : l)); renderCode(); }, !cur));
    const area = cur ? h('textarea', { class: 'sd-code', spellcheck: 'false', 'aria-label': codeTab === 'html' ? 'Layout HTML' : 'Layout CSS', id: 'sdCodeArea',
      oninput: (e) => { const v = e.target.value; const k = codeTab, id = cur.id; s.layouts = (s.layouts || []).map(l => l.id === id ? Object.assign({}, l, { [k]: v }) : l); changed(); countLines(); },
      onkeydown: (e) => { if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); insertAt(e.target, '  '); } } }) : null;
    if (area) area.value = cur[codeTab] || '';
    const chipsFor = (list2) => h('div', { class: 'sd-chips', style: 'margin-top:0.35rem;' }, list2.map(t => h('button', { type: 'button', class: 'secondary sd-ph', onmousedown: (e) => e.preventDefault(), onclick: () => { if (codeTab !== 'html') { codeTab = 'html'; renderCode(); } insertAt($('sdCodeArea'), t); } }, t)));
    card('sdCode', 'My own layouts', 'Write a display in HTML and CSS. Placeholders fill in live; pop-ups, fitting to the screen and the Look settings still work. Scripts are left out. The preview here shows the layout you’re editing.',
      bar,
      cur ? h('div', { class: 'sd-help', style: 'margin:0 0 0.3rem;' }, used.length ? 'Shown on ' + used.join(', ') + '.' : 'Not shown on any screen yet.') : null,
      cur ? tabs : h('p', { class: 'sd-help' }, 'No layouts yet. + New starts one from an example, or load one from a file.'),
      area,
      cur ? h('div', { class: 'sd-help', id: 'sdCodeFoot', style: 'margin-top:0.3rem;' }) : null,
      cur ? h('div', { style: 'margin-top:0.6rem;' },
        h('b', { style: 'font-size:0.85rem;' }, 'Insert'),
        h('div', { class: 'sd-help' }, 'Words and numbers (they work in Sections too):'), chipsFor(PLACEHOLDERS),
        h('div', { class: 'sd-help', style: 'margin-top:0.5rem;' }, 'Pictures and boards (a whole part goes in their place):'), chipsFor(PICTURE_PH),
        h('div', { class: 'sd-help', style: 'margin-top:0.6rem;' },
          'Show a part only sometimes with ', h('code', {}, 'data-sp-when="playing"'), ' (or on, off, next, messages, countdown, voting, jukebox, race, listen, queue-empty, queue-populated; ', h('code', {}, '!playing'), ' means “not playing”). Parts with ', h('code', {}, 'data-sp-screen'), ' take turns. ', h('code', {}, 'data-sp-fit-text'), ' makes text as big as fits its box (', h('code', {}, 'data-sp-fit-min'), ' and ', h('code', {}, 'data-sp-fit-max'), ' in pixels). ',
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); if (window.SPHelp && SPHelp.open) SPHelp.open({ doc: 'settings-show-display', anchor: 'my-own-layout' }); } }, 'Everything in the help'))) : null);
    countLines();
  }
  function stamp() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + p(d.getMinutes()); }
  function saveLayoutFile(cur, cssOnly) {
    if (!cur) return;
    if (cssOnly) {   // the CSS alone (beta.22), from the CSS tab
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([cur.css || ''], { type: 'text/css' }));
      a.download = (cur.name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'Layout') + ' ' + stamp() + '.css';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return;
    }
    const text = '<!-- ShowPilot show display layout: ' + cur.name.replace(/--/g, '-') + ' -->\n' + (cur.css && cur.css.trim() ? '<style>\n' + cur.css.replace(/<\/style/gi, '<\\/style') + '\n</style>\n' : '') + (cur.html || '');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
    a.download = (cur.name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'Layout') + ' ' + stamp() + '.html';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function loadLayoutFile(f) {
    if (f.size > 1500000) return say('That file is too big for a layout (1.5 MB at most).', true);
    const text = await f.text();
    const list = s.layouts || [];
    if (/\.css$/i.test(f.name)) {
      const cur = curLayout();
      if (!cur) return say('Make or pick a layout first; a .css file replaces its CSS.', true);
      if (!confirm('Replace the CSS of “' + cur.name + '” with ' + f.name + '?')) return;
      setLayouts(list.map(l => l.id === cur.id ? Object.assign({}, l, { css: text }) : l), cur.id);
      codeTab = 'css'; renderCode(); return say('Loaded the CSS from ' + f.name + '.');
    }
    let css = '';
    const html = text.replace(/^\s*<!--\s*ShowPilot show display layout:[\s\S]*?-->\s*/i, '').replace(/<style[^>]*>([\s\S]*?)<\/style>\s*/gi, (m, c) => { css += (css ? '\n' : '') + c.trim(); return ''; }).trim();
    const name = (text.match(/^\s*<!--\s*ShowPilot show display layout:\s*([\s\S]*?)\s*-->/i) || [])[1] || f.name.replace(/\.html?$/i, '').replace(/ \d{4}-\d\d-\d\d \d{4}$/, '');
    // A layout with this name already: the file replaces it (beta.22), so
    // editing in your own program and loading again doesn't pile up copies.
    const nm = name.slice(0, 60) || 'Loaded layout', same = list.find(l => l.name.trim().toLowerCase() === nm.trim().toLowerCase());
    if (same) {
      setLayouts(list.map(l => l.id === same.id ? Object.assign({}, l, { html, css }) : l), same.id);
      codeTab = 'html'; renderCode(); push();
      setTimeout(() => say('Loaded ' + f.name + ' into “' + same.name + '” (it replaced what was there)' + (usedBy(same.id).length ? '; ' + usedBy(same.id).join(', ') + ' show' + (usedBy(same.id).length === 1 ? 's' : '') + ' it now.' : '.')), 0);
      return true;
    }
    if (list.length >= 20) return say('There are already 20 layouts. Delete one first.', true);
    const n = { id: newId(), name: nm, html, css };
    setLayouts(list.concat([n]), n.id);
    codeTab = 'html'; renderCode(); push();
    setTimeout(() => say('Loaded “' + n.name + '” as a new layout. Pick it for a screen to show it there.'), 0);
    return true;
  }
  // Lines, and how long each part is against its limit (beta.22).
  function countLines() {
    const f = $('sdCodeFoot'), a = $('sdCodeArea'), cur = curLayout(); if (!f || !a || !cur) return;
    const n = (v) => (v || '').length, fmt = (v) => v.toLocaleString('en-US');
    const part = (k, t) => { const v = n(cur[k]), max = LIMIT[k], cls = v > max ? 'sd-over' : v > max * 0.9 ? 'sd-near' : ''; return h('span', { class: cls }, t + ' ' + fmt(v) + ' / ' + fmt(max)); };
    f.textContent = '';
    f.append(a.value.split('\n').length + ' lines · ', part('html', 'HTML'), ' · ', part('css', 'CSS'), overLimit() ? h('b', { class: 'sd-over' }, ' · too long, not saved') : ' · saves by itself');
    renderSaveBar();
  }
  function insertAt(el, t) {
    if (!el) return;
    const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, a) + t + el.value.slice(b);
    el.setSelectionRange(a + t.length, a + t.length);
    el.dispatchEvent(new Event('input'));
    el.focus();
  }

  function renderPops() {
    const kinds = h('div', { class: 'sd-pops' }, POP_INFO.map(([k, t]) => h('label', {}, h('input', { type: 'checkbox', checked: !!s.popKinds[k], onchange: (e) => set('popKinds', Object.assign({}, s.popKinds, { [k]: e.target.checked })) }), t)));
    card('sdPops', 'Live pop-ups', 'A short note when something happens, like “Someone just voted for Carol of the Bells”. Never says who.',
      row('Show pop-ups', null, sw(s.popups, 'Show pop-ups', (v) => set('popups', v))),
      kinds,
      row('Group busy moments', '“3 people just voted” instead of three pop-ups in a row.', sw(s.popBatch, 'Group busy moments', (v) => set('popBatch', v))),
      row('Where', null, select(s.popPos, [['bottom', 'Bottom middle'], ['top', 'Top middle'], ['corner', 'Top right corner']], (v) => set('popPos', v), 'Pop-up position')),
      row('On screen for', null, select(s.popSeconds, [[3, '3 seconds'], [4, '4 seconds'], [5, '5 seconds'], [8, '8 seconds']], (v) => set('popSeconds', Number(v)), 'Pop-up length')));
  }
  // A screen's look (beta.22: on the Screens tab). The main screen's is the
  // top level; another screen shares it or has its own. With your own layout
  // only the colors behind it and the picture matter: its CSS does the rest.
  function renderLook(sc, own) {
    sc = sc || selScreen();
    const shared = !sc.main && !sc.look;
    const L = lookOf(sc);
    const put = (k, v, again) => { setLook(sc, k, v); if (again) renderScreen(); };
    const file = h('input', { type: 'file', id: 'sdBgFile', accept: 'image/jpeg,image/png,image/webp', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadBg(f); } });
    const whose = sc.main ? null : row('Look', 'Its own colors and text, or the main screen’s.', select(shared ? 'main' : 'own', [['main', 'Same as the main screen'], ['own', 'Its own']], (v) => {
      putScreen(sc.id, (x) => v === 'own' ? { ...x, look: Object.fromEntries(LOOK_KEYS.map(n => [n, s[n]])) } : (({ look, ...rest }) => rest)(x));
      renderScreen(); push(); fitPreview();
    }, 'Look for ' + sc.name));
    const colors = [
      row('Colors', own ? 'Behind your layout; its CSS can cover them.' : null, select(L.look, [['night', 'Night blue'], ['dark', 'Plain dark'], ['evergreen', 'Evergreen'], ['candy', 'Candy red'], ['custom', 'From the accent color']], (v) => put('look', v), 'Colors for ' + sc.name)),
      row('Accent color', null, h('input', { type: 'color', value: L.accent, 'aria-label': 'Accent color for ' + sc.name, style: 'width:64px;padding:2px;', oninput: (e) => put('accent', e.target.value) }))];
    const pic = sc.main ? row('Background picture', 'Optional, for every screen. Darkened a little so the words stay readable.', h('span', { style: 'display:flex;gap:0.4rem;' }, file,
      h('button', { type: 'button', class: 'secondary', onclick: () => file.click() }, s.background ? 'Change picture…' : 'Choose picture…'),
      s.background ? h('button', { type: 'button', class: 'secondary', onclick: clearBg }, 'Remove') : null)) : null;
    const text = own ? [] : [
      row('Text size', 'Bigger for a screen people read from the street.', chips(L.textSize, [['m', 'Large'], ['l', 'Larger'], ['xl', 'Huge']], (v) => put('textSize', v, true))),
      row('Show name at the top', null, sw(L.showName, 'Show name at the top', (v) => put('showName', v))),
      row('Clock', null, sw(L.clock, 'Clock', (v) => put('clock', v))),
      row('Small QR code on every panel', null, sw(L.cornerQr, 'Small QR code on every panel', (v) => put('cornerQr', v)))];
    card('sdLook', 'Look', sc.main ? 'The main screen’s, and every screen that shares it.' : null,
      whose,
      ...(shared ? [h('p', { class: 'sd-help', style: 'margin:0.4rem 0;' }, 'Changing the shape or edges above gives this screen its own look, starting from the main screen’s.')] : [...colors, ...text]),
      pic);
  }
  function textBox(v, ph, label, id, put) {
    return h('input', { type: 'text', id, value: v || '', placeholder: ph, 'aria-label': label, maxlength: '300', style: 'width:min(22rem,100%);',
      onchange: (e) => put(e.target.value.trim()) });
  }
  function renderOff() {
    const helpOn = { playing: 'On while the mode isn’t Off and a song has played in the last 10 minutes. A sequence before the show counts too.', times: 'On only between the start and end of Show times (and never while the mode is Off), even if a sequence plays before the show.', on: 'Always shows the “on” panels, whatever plays.', off: 'Always shows what’s picked below, whatever plays.' };
    card('sdOff', 'When the show is off', null,
      row('The show counts as on', helpOn[s.onWhen || 'playing'] + ' An FPP command can change this.', select(s.onWhen || 'playing', [['playing', 'While songs play'], ['times', 'During show times'], ['on', 'Always on'], ['off', 'Always off']], (v) => { set('onWhen', v); renderOff(); }, 'The show counts as on')),
      row('Show', null, select(s.offAction, [['countdown', 'A countdown to the next show'], ['qr', 'Just the QR code'], ['custom', 'The custom slide'], ['dim', 'The display, dimmed'], ['black', 'A black screen']], (v) => set('offAction', v), 'When the show is off')),
      row('Protect the screen', 'Moves everything a few pixels now and then so nothing burns into the TV.', sw(s.burnProtect, 'Protect the screen', (v) => set('burnProtect', v))),
      row('Reload the page every night', 'At 4 a.m., to keep a screen that runs for weeks fresh.', sw(s.nightlyReload, 'Reload the page every night', (v) => set('nightlyReload', v))),
      // beta.22: the screen keeps the last picture with "Reconnecting…" for a
      // minute when ShowPilot can't be reached, then shows this.
      row('If ShowPilot can’t be reached', 'For a minute the screen keeps what it had with “Reconnecting…” on top. After that it shows this, so nobody reads numbers that are out of date.',
        textBox(s.offlineText, 'We’ll be right back.', 'Message when ShowPilot can’t be reached', 'sdOfflineText', (v) => set('offlineText', v))),
      row('…with the QR code', null, sw(s.offlineQr !== false, 'Show the QR code when ShowPilot can’t be reached', (v) => set('offlineQr', v))));
  }
  // ---- Showing it inside another page (beta.91, GitHub #157) ----
  function renderEmbed() {
    if (!$('sdEmbed')) return;
    const list = h('textarea', { id: 'sdEmbedOrigins', rows: '3', spellcheck: 'false', placeholder: 'http://localhost', 'aria-label': 'Sites allowed to show it', style: 'width:100%;font-family:var(--font-mono, monospace);font-size:0.85rem;', disabled: !s.embed,
      onchange: (e) => { s.embedOrigins = e.target.value.split(/[\s,]+/).map(x => x.trim()).filter(Boolean); changed(); } });
    list.value = (s.embedOrigins || []).join('\n');
    card('sdEmbed', 'Show it inside another page', 'For a kiosk, sign or dashboard page that shows the display in a frame, like a kiosk plugin on your show player. Other pages of ShowPilot can never be framed.',
      row('Allow other sites to show it', null, sw(!!s.embed, 'Allow other sites to show it', (v) => { s.embed = v; changed(); renderEmbed(); }, 'sdEmbedOn')),
      h('div', { style: 'margin-top:0.4rem;' },
        h('div', { class: 'sd-help', style: 'margin-bottom:0.3rem;' }, 'Only these sites, one per line, as the address starts: http:// or https://, the name, and a port if it has one. For a page on the show player itself, http://localhost.'),
        list,
        s.embed && !(s.embedOrigins || []).length ? h('div', { class: 'sd-help', style: 'color:var(--status-warning, #b45309);margin-top:0.3rem;' }, 'Add at least one site: until then, no other site can show it.') : null),
      // beta.22: postMessage status for the page around it.
      row('Tell that page how the display is doing', 'Sends a short message (connected, lost, restored, out of date, and one every 30 seconds) to the sites above only. No keys or show details.',
        sw(!!s.embedStatus && !!s.embed, 'Tell that page how the display is doing', (v) => set('embedStatus', v), 'sdEmbedStatus')));
  }
  // ---- Show times (beta.26+): each day of the week, and special dates ----
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function renderTimes() {
    if (!$('sdTimes')) return;
    const week = (s.week && s.week.length === 7) ? s.week.map(d => Object.assign({}, d)) : DAYS.map(() => ({ on: false, start: '', end: '' }));
    const putWeek = (w) => { s.week = w; changed(); };
    const tbl = h('div', { class: 'sd-times' },
      h('div', { class: 'sd-times-head' }, h('span', {}, 'Day'), h('span', {}, 'Show'), h('span', {}, 'Starts'), h('span', {}, 'Ends')),
      week.map((d, i) => h('div', { class: 'sd-times-row', 'data-day': String(i) },
        h('span', {}, DAYS[i]),
        h('input', { type: 'checkbox', checked: d.on, 'aria-label': 'Show on ' + DAYS[i], onchange: (e) => { week[i].on = e.target.checked; if (e.target.checked && !week[i].start) { const ref = week.find(x => x.on && x.start); if (ref) { week[i].start = ref.start; week[i].end = ref.end; } } putWeek(week); renderTimes(); } }),
        h('input', { type: 'time', value: d.start, disabled: !d.on, 'aria-label': DAYS[i] + ' start', onchange: (e) => { week[i].start = e.target.value; putWeek(week); } }),
        h('input', { type: 'time', value: d.end, disabled: !d.on, 'aria-label': DAYS[i] + ' end', onchange: (e) => { week[i].end = e.target.value; putWeek(week); } }))));
    const sameBtn = h('button', { type: 'button', class: 'secondary', onclick: () => {
      const ref = week.find(x => x.on && x.start); if (!ref) return say('Set one day’s times first.', true);
      putWeek(week.map(() => ({ on: true, start: ref.start, end: ref.end }))); renderTimes();
    } }, 'Same times every day');
    const dates = (s.dates || []).map(d => Object.assign({}, d));
    const putDates = (a) => { s.dates = a; changed(); };
    const yr = new Date().getFullYear();
    const toInput = (d) => d.length === 5 ? yr + '-' + d : d;
    const dateRows = dates.map((d, i) => {
      const every = d.date.length === 5;
      return h('div', { class: 'sd-date-row', 'data-date': d.date },
        h('div', { class: 'sd-date-line' },
          h('input', { type: 'date', value: toInput(d.date), 'aria-label': 'Date', onchange: (e) => { const v = e.target.value; if (!v) return; dates[i].date = every ? v.slice(5) : v; putDates(dates); renderTimes(); } }),
          h('label', { class: 'sd-inline' }, h('input', { type: 'checkbox', checked: every, onchange: (e) => { const full = toInput(dates[i].date); dates[i].date = e.target.checked ? full.slice(5) : full; putDates(dates); renderTimes(); } }), 'Every year'),
          h('button', { type: 'button', class: 'secondary', 'aria-label': 'Remove this date', onclick: () => { putDates(dates.filter((_, j) => j !== i)); renderTimes(); } }, 'Remove')),
        h('div', { class: 'sd-date-line' },
          h('label', { class: 'sd-inline' }, h('input', { type: 'checkbox', checked: d.on, onchange: (e) => { dates[i].on = e.target.checked; putDates(dates); renderTimes(); } }), d.on ? 'Show' : 'No show'),
          d.on ? h('input', { type: 'time', value: d.start, 'aria-label': 'Start', onchange: (e) => { dates[i].start = e.target.value; putDates(dates); } }) : null,
          d.on ? h('span', { class: 'sd-help' }, 'to') : null,
          d.on ? h('input', { type: 'time', value: d.end, 'aria-label': 'End', onchange: (e) => { dates[i].end = e.target.value; putDates(dates); } }) : null));
    });
    const addDate = h('button', { type: 'button', class: 'secondary', disabled: dates.length >= 40, onclick: () => {
      const ref = week.find(x => x.on && x.start) || { start: '17:30', end: '22:00' };
      let md = '12-24'; for (let k = 0; dates.some(d => d.date === md) && k < 31; k++) md = '12-' + String(25 + k > 31 ? 1 : 25 + k).padStart(2, '0');
      putDates(dates.concat([{ date: md, on: true, start: ref.start, end: ref.end }])); renderTimes();
    } }, '+ Add a date');
    card('sdTimes', 'Show times', 'In the show’s time zone. The countdown counts down to the next show, and {SHOW_HOURS} and {SHOW_START} follow the day.',
      tbl, h('div', { style: 'padding:0.5rem 0;' }, sameBtn),
      h('h4', { style: 'margin:0.8rem 0 0.1rem;' }, 'Special dates'),
      h('div', { class: 'sd-help', style: 'margin-bottom:0.3rem;' }, 'A night that’s different from its weekday: a later show on Christmas Eve, or no show at all. Tick Every year for a date that repeats.'),
      h('div', { class: 'sd-dates' }, dateRows.length ? dateRows : h('div', { class: 'sd-help' }, 'None.')),
      h('div', { style: 'padding:0.5rem 0;' }, addDate));
  }
  function renderSaveBar() {
    const el = $('sdSave'); if (!el) return;
    el.textContent = '';
    const over = overLimit();
    el.appendChild(h('span', { class: 'sd-help', id: 'sdSaved', style: 'margin-right:auto;' + (over ? 'color:var(--status-danger);' : '') }, over ? 'Not saved: a layout is too long (see the Layout editor). Your screens show the last saved version.' : dirty ? 'Saving…' : 'All changes saved.'));
    el.appendChild(h('button', { type: 'button', class: 'secondary', onclick: resetAll }, 'Reset to defaults'));
  }

  async function load() {
    const r = await call('/display');
    if (!r.ok || !r.data) return say('Couldn’t load the show display settings. Try again.', true);
    data = r.data;
    s = JSON.parse(JSON.stringify(data.settings));
    dirty = false;
    if (!built) build(); else { renderAll(); push(); }
  }
  async function save() {
    clearTimeout(saveTimer);
    const sent = JSON.stringify(s);
    if (overLimit()) { renderSaveBar(); return; }   // said in the editor; the screens keep the last saved version
    const r = await call('/display', { method: 'PUT', body: s });
    if (!r.ok && r.data && r.data.tooLong) { renderSaveBar(); return say(r.data.error, true); }
    if (!r.ok || !r.data) return say('That didn’t save. Check the connection; the next change tries again.', true);
    const wasOn = data.settings.enabled, keyWas = data.url, urlsBefore = data.screenUrls;
    data = r.data;
    // Something changed again while this was saving: that save comes next.
    if (JSON.stringify(s) !== sent) return;
    dirty = false;
    s.key = data.settings.key;
    renderSaveBar();
    if (wasOn !== data.settings.enabled || keyWas !== data.url) { renderAddr(); renderWhat(selScreen()); }
    // New screens get their key (and link) from this save.
    const urlsWere = JSON.stringify(Object.keys(urlsBefore || {}).sort());
    s.screens = (s.screens || []).map(x => { const y = (data.settings.screens || []).find(z => z.id === x.id); return y ? { ...x, key: y.key, layout: y.layout, ...(y.look ? { look: y.look } : {}) } : x; });
    if (urlsWere !== JSON.stringify(Object.keys(data.screenUrls || {}).sort())) renderWhat(selScreen());
    // Sites the server didn't accept (beta.91): say which, and show the list it kept.
    const gave = s.embedOrigins || [], kept = data.settings.embedOrigins || [];
    if (JSON.stringify(gave) !== JSON.stringify(kept)) {
      const bad = gave.filter(x => !kept.includes(String(x).trim().toLowerCase().replace(/\/+$/, '')));
      s.embedOrigins = kept; renderEmbed();
      if (bad.length) say('Left out ' + bad.join(', ') + ': write each site as http:// or https://, its name, and a port if it has one, like http://localhost or https://signs.example.com.', true);
    }
    if (wasOn !== data.settings.enabled) say(data.settings.enabled ? 'The show display is on. Open its address on your screen.' : 'The show display is off. Screens show a note saying so.');
  }
  async function screenKey(sc) {
    if (!confirm('Make a new key for “' + sc.name + '”? It stops working until you open its new link on it.')) return;
    const r = await call('/display/screens/' + encodeURIComponent(sc.id) + '/key', { method: 'POST' });
    if (!r.ok) return say('That didn’t work. Try again.', true);
    data = r.data; s.screens = JSON.parse(JSON.stringify(data.settings.screens || [])); renderScreen();
    say('New key made for “' + sc.name + '”. Open its new link on that screen.');
  }
  async function newKey() {
    if (!confirm('Make a new key? Screens using the old link stop working until you open the new one on them.')) return;
    const r = await call('/display/key', { method: 'POST' });
    if (!r.ok) return say('That didn’t work. Try again.', true);
    data = r.data; s.key = data.settings.key; renderAddr(); renderScreen();
    say('New key made. Open the new link on your screens.');
  }
  async function resetAll() {
    if (!confirm('Put every show display setting back to the default? The on/off switch, the key and the picture stay.')) return;
    const r = await call('/display/reset', { method: 'POST' });
    if (!r.ok) return say('That didn’t work. Try again.', true);
    data = r.data; s = JSON.parse(JSON.stringify(data.settings)); dirty = false; renderAll(); push();
    say('Back to the defaults.');
  }
  async function uploadBg(f) {
    say('Uploading the picture…');
    const r = await call('/display/background', { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
    if (!r.ok) return say((r.data && r.data.error) || 'That picture didn’t upload.', true);
    data = r.data; s.background = data.settings.background; renderScreen(); push();
    say('Picture saved.');
  }
  async function clearBg() {
    const r = await call('/display/background', { method: 'DELETE' });
    if (!r.ok) return say('That didn’t work. Try again.', true);
    data = r.data; s.background = ''; renderScreen(); push();
  }

  function open() { load(); }
  window.SPShowDisplay = { open };
})();
