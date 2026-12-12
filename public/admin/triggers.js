// ShowPilot Triggers page (v0.33.288-beta.9+, GitHub #117).
//
// Custom Triggers: short web addresses (https://<show>/Santa) that run
// something on the show when a phone opens them, made for QR codes on signs
// and props. This page has the settings for all triggers and a table of
// triggers (address, name, what it runs, wait, when, expiry, uses, on/off)
// with an editor, a QR code for each, and Test.
//
//   SPTriggers.open()    the Triggers tab was shown
//   SPTriggers.close()   it was hidden
//
// Server: GET/POST /api/admin/triggers, /triggers/delete, /triggers/enabled,
// /triggers/test, /triggers/:id/qr (lib/custom-triggers.js); settings via
// GET/PUT /api/admin/config (custom_triggers_*).
//
// Everything visible is built with textContent, never innerHTML with data.
(function () {
  'use strict';

  let built = false;
  let data = { triggers: [], actions: [], songs: [], categories: [], baseUrl: '', hunt: { total: 0, phones: 0, completed: 0 } };
  let cfg = {};
  let editing = null;   // trigger being edited ({} = new)
  let note = null;      // { text, bad }
  let noteTimer = null;
  let qrFor = null;     // trigger id whose QR code is showing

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
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  async function call(path, opts) {
    try {
      const o = Object.assign({ credentials: 'include' }, opts || {});
      if (o.body && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {}); }
      const r = await fetch('/api/admin' + path, o);
      let d = null;
      try { d = await r.json(); } catch (_) { d = null; }
      return { ok: r.ok, status: r.status, data: d };
    } catch (_) { return { ok: false, status: 0, data: null }; }
  }
  function say(text, bad) {
    note = { text, bad: !!bad };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note = null; renderNote(); }, bad ? 12000 : 6000);
    renderNote();
  }
  const actionLabel = (v) => (data.actions.find(a => a.value === v) || { label: v }).label;
  const actionKind = (v) => (data.actions.find(a => a.value === v) || { kind: 'fpp' }).kind;
  const urlFor = (t) => (data.baseUrl || location.origin) + '/' + t.code;
  function waitText(sec) {
    if (sec === 0) return 'none';
    if (sec < 60) return sec + ' s';
    if (sec < 3600) return Math.round(sec / 60) + ' min';
    return Math.round(sec / 360) / 10 + ' h';
  }
  function localInput(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function css() {
    if ($('trgStyle')) return;
    document.head.appendChild(h('style', { id: 'trgStyle' }, `
#trgRoot .trg-settings { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.75rem 1.25rem; align-items: start; }
#trgRoot .trg-settings label { margin: 0 0 0.25rem; display: block; }
/* Every field's label takes the same height (two lines, text at the bottom),
   so the boxes line up across the row whether a label wraps or not. */
#trgRoot .trg-settings .trg-field > label, #trgRoot .trg-editor .trg-field > label { min-height: 2.6em; display: flex; align-items: flex-end; }
#trgRoot input[type="datetime-local"] { width: 100%; padding: 0.55rem 0.75rem; background: var(--bg-input); color: var(--text); border: 1px solid var(--border); border-radius: 9px; min-height: 40px; font-size: 0.9rem; font-family: inherit; box-sizing: border-box; color-scheme: dark light; }
#trgRoot .trg-note { padding: 0.6rem 0.8rem; border-radius: 8px; margin: 0 0 0.75rem; }
#trgRoot .trg-note[data-bad="1"] { background: var(--status-danger-soft); color: var(--status-danger); }
#trgRoot .trg-note[data-bad="0"] { background: var(--status-success-soft); color: var(--status-success); }
#trgRoot .trg-table-wrap { overflow-x: auto; }
#trgRoot table.trg-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
#trgRoot table.trg-table th, #trgRoot table.trg-table td { text-align: left; padding: 0.5rem 0.5rem; border-bottom: 1px solid var(--border); vertical-align: middle; }
#trgRoot table.trg-table th { font-size: 0.78rem; color: var(--text-muted); font-weight: 600; white-space: nowrap; }
#trgRoot tr.trg-off td { opacity: 0.55; }
#trgRoot tr.trg-off td.trg-on { opacity: 1; }
#trgRoot .trg-code { font-family: ui-monospace, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
#trgRoot .trg-tag { display: inline-block; padding: 1px 8px; border-radius: 99px; font-size: 0.72rem; background: var(--status-warning-soft); color: var(--status-warning); margin-left: 0.3rem; white-space: nowrap; }
#trgRoot .trg-btns { display: flex; gap: 0.35rem; flex-wrap: nowrap; }
#trgRoot .trg-btns button { padding: 0.3rem 0.6rem; font-size: 0.8rem; white-space: nowrap; }
#trgRoot .trg-editor { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0.75rem 1.25rem; }
#trgRoot .trg-editor label { margin: 0 0 0.25rem; display: block; }
#trgRoot .trg-editor .trg-wide { grid-column: 1 / -1; }
#trgRoot .trg-help { color: var(--text-muted); font-size: 0.8rem; margin-top: 0.25rem; }
#trgRoot .trg-prefix { display: flex; align-items: center; gap: 0.25rem; }
#trgRoot .trg-prefix span { color: var(--text-muted); white-space: nowrap; font-size: 0.85rem; }
#trgRoot .trg-qr { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; padding: 0.75rem; border: 1px solid var(--border); border-radius: 8px; margin-top: 0.75rem; }
#trgRoot .trg-qr img { width: 180px; height: 180px; background: #fff; border-radius: 6px; padding: 6px; }
#trgRoot .trg-empty { color: var(--text-muted); padding: 1rem 0; }
`));
  }

  function build() {
    const root = $('trgRoot');
    if (!root || built) return;
    built = true;
    css();
    root.textContent = '';
    root.appendChild(h('div', { class: 'card card-accent-red' },
      h('h2', { style: 'margin-top:0;' }, 'Custom Triggers'),
      h('p', { class: 'muted', style: 'font-size:0.85rem;margin:0 0 1rem;' },
        'A trigger is a short web address for your show, like ', h('code', {}, '/Santa'), ', that runs something when a phone opens it. ',
        'Put its QR code on a sign or a prop. A trigger can start an FPP effect, a command preset (anything FPP can do, playlists included) or a script, or play a song next or right away. ',
        'Set the effect, preset or playlist up in FPP; here you pick the address, what it calls, and how often it can be used. ',
        'Opening a trigger’s address loads your normal show page and shows a small pop-up saying whether it worked.'),
      h('div', { style: 'margin:0 0 0.75rem;' }, h('label', { class: 'toggle-label', style: 'display:flex;gap:0.5rem;align-items:center;font-weight:600;' },
        h('input', { type: 'checkbox', id: 'trgEnabled', onchange: (e) => saveCfg('custom_triggers_enabled', e.target.checked ? 1 : 0) }),
        'Triggers are on')),
      h('div', { class: 'trg-settings' },
        h('div', { class: 'trg-field' }, h('label', { for: 'trgCooldown' }, 'Default wait after a trigger (seconds)'),
          h('input', { type: 'number', id: 'trgCooldown', min: '0', max: '86400', onchange: (e) => saveCfg('custom_triggers_cooldown_seconds', e.target.value) }),
          h('div', { class: 'trg-help' }, 'Everyone waits this long before the same trigger works again. A trigger can set its own.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgGap' }, 'Each visitor waits (seconds)'),
          h('input', { type: 'number', id: 'trgGap', min: '0', max: '600', onchange: (e) => saveCfg('custom_triggers_viewer_gap_seconds', e.target.value) }),
          h('div', { class: 'trg-help' }, 'Between any two triggers from the same phone.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgWhen' }, 'Triggers work'),
          h('select', { id: 'trgWhen', onchange: (e) => saveCfg('custom_triggers_when', e.target.value) },
            h('option', { value: 'show' }, 'Only while the show runs'),
            h('option', { value: 'always' }, 'Any time, even off hours')),
          h('div', { class: 'trg-help' }, '“While the show runs” = viewer control is on and a song is playing. A trigger can set its own.'))),

      h('div', { class: 'trg-help', id: 'trgBaseHelp', style: 'margin-top:0.75rem;' })));

    root.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0;' }, 'Scavenger Hunt'),
      h('p', { class: 'muted', style: 'font-size:0.85rem;margin:0 0 1rem;' },
        'Hide QR codes around your display. Each trigger marked “Part of the scavenger hunt” is one thing to find. Visitors scan them with their phone’s camera; each phone keeps its own progress and gets your reward message when it has found them all. ',
        'Show progress on your page with the Scavenger Hunt block, or ', h('code', {}, '{SCAVENGER_HUNT}'), ' in a template. A hunt code can also run something on the show, or nothing at all.'),
      h('div', { style: 'margin:0 0 0.75rem;' }, h('label', { class: 'toggle-label', style: 'display:flex;gap:0.5rem;align-items:center;font-weight:600;' },
        h('input', { type: 'checkbox', id: 'trgHuntOn', onchange: (e) => saveCfg('custom_hunt_enabled', e.target.checked ? 1 : 0) }),
        'The hunt is on')),
      h('div', { class: 'trg-settings' },
        h('div', { class: 'trg-field' }, h('label', { for: 'trgHuntTitle' }, 'Title'),
          h('input', { type: 'text', id: 'trgHuntTitle', maxlength: '60', placeholder: 'Scavenger Hunt', onchange: (e) => saveCfg('custom_hunt_title', e.target.value) })),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgHuntIntro' }, 'Instructions (optional)'),
          h('input', { type: 'text', id: 'trgHuntIntro', maxlength: '300', placeholder: 'Find the 5 elves hiding in the yard!', onchange: (e) => saveCfg('custom_hunt_intro', e.target.value) })),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgHuntReward' }, 'Reward when all are found'),
          h('input', { type: 'text', id: 'trgHuntReward', maxlength: '300', placeholder: 'You found them all!', onchange: (e) => saveCfg('custom_hunt_reward', e.target.value) }))),
      h('div', { style: 'display:flex;align-items:center;gap:1rem;flex-wrap:wrap;margin-top:1rem;' },
        h('div', { id: 'trgHuntStats', class: 'trg-help', style: 'margin:0;' }),
        h('button', { type: 'button', class: 'secondary', onclick: huntReset }, 'Start over'))));

    root.appendChild(h('div', { class: 'card' },
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;' },
        h('h2', { style: 'margin:0;' }, 'Triggers'),
        h('button', { type: 'button', id: 'trgAdd', onclick: () => { editing = { enabled: true, action: 'effect', when: 'default' }; qrFor = null; render(); } }, '+ Add trigger')),
      h('div', { id: 'trgNote' }),
      h('div', { id: 'trgEditor' }),
      h('div', { class: 'trg-table-wrap', id: 'trgList' }),
      h('div', { id: 'trgQr' })));
  }

  function renderNote() {
    const el = $('trgNote');
    if (!el) return;
    el.textContent = '';
    if (note) el.appendChild(h('div', { class: 'trg-note', 'data-bad': note.bad ? '1' : '0', role: 'status' }, note.text));
  }

  function renderSettings() {
    const set = (id, v) => { const e = $(id); if (e && document.activeElement !== e) { if (e.type === 'checkbox') e.checked = !!v; else e.value = v; } };
    set('trgEnabled', cfg.custom_triggers_enabled === 1);
    set('trgCooldown', cfg.custom_triggers_cooldown_seconds ?? 60);
    set('trgGap', cfg.custom_triggers_viewer_gap_seconds ?? 10);
    set('trgWhen', cfg.custom_triggers_when === 'always' ? 'always' : 'show');
    set('trgHuntOn', cfg.custom_hunt_enabled === 1);
    set('trgHuntTitle', cfg.custom_hunt_title || '');
    set('trgHuntIntro', cfg.custom_hunt_intro || '');
    set('trgHuntReward', cfg.custom_hunt_reward || '');
    const hs = $('trgHuntStats');
    if (hs) {
      const st = data.hunt || {};
      hs.textContent = st.total
        ? st.total + ' code' + (st.total === 1 ? '' : 's') + ' to find · ' + st.phones + ' phone' + (st.phones === 1 ? '' : 's') + ' playing · ' + st.completed + ' found them all'
        : 'No triggers are in the hunt yet. Tick “Part of the scavenger hunt” on a trigger.';
    }
    const help = $('trgBaseHelp');
    if (help) {
      help.textContent = data.baseUrl
        ? 'Addresses start with ' + data.baseUrl + '/'
        : 'Set your show’s public web address in Settings → General so QR codes point to the right place. Until then, addresses use this browser’s address.';
    }
  }

  function whenText(t) {
    if (t.when === 'show') return 'While the show runs';
    if (t.when === 'always') return 'Any time';
    return 'Default (' + (cfg.custom_triggers_when === 'always' ? 'any time' : 'while the show runs') + ')';
  }

  function renderList() {
    const box = $('trgList');
    if (!box) return;
    box.textContent = '';
    if (!data.triggers.length) {
      box.appendChild(h('div', { class: 'trg-empty' }, 'No triggers yet. Press “+ Add trigger”.'));
      return;
    }
    const now = Date.now();
    const defWait = cfg.custom_triggers_cooldown_seconds ?? 60;
    const rows = data.triggers.map(t => {
      const expired = t.expiresAt && now >= t.expiresAt;
      return h('tr', { class: t.enabled && !expired ? '' : 'trg-off' },
        h('td', {}, h('span', { class: 'trg-code' }, '/' + t.code), expired ? h('span', { class: 'trg-tag' }, 'Ended') : null),
        h('td', {}, (t.icon ? t.icon + ' ' : '') + t.name, t.hunt ? h('span', { class: 'trg-tag', style: 'background:var(--status-success-soft);color:var(--status-success);' }, 'Hunt') : null),
        h('td', {}, t.action === 'none' ? 'Nothing (hunt only)' : actionLabel(t.action), t.target ? h('div', { class: 'trg-help', style: 'margin:0;' }, t.target) : null),
        h('td', {}, t.cooldownSeconds == null ? 'Default (' + waitText(defWait) + ')' : waitText(t.cooldownSeconds)),
        h('td', {}, whenText(t)),
        h('td', {}, t.expiresAt ? new Date(t.expiresAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never'),
        h('td', {}, String(t.fireCount)),
        h('td', { class: 'trg-on' }, h('label', { class: 'toggle', title: t.enabled ? 'On' : 'Off' },
          h('input', { type: 'checkbox', checked: t.enabled, 'aria-label': 'Trigger on', onchange: (e) => setEnabled(t, e.target.checked) }),
          h('span', { class: 'slider' }))),
        h('td', {}, h('div', { class: 'trg-btns' },
          h('button', { type: 'button', class: 'secondary', onclick: () => { qrFor = qrFor === t.id ? null : t.id; renderQr(); } }, 'QR'),
          h('button', { type: 'button', class: 'secondary', onclick: () => copy(t) }, 'Copy link'),
          h('button', { type: 'button', class: 'secondary', title: 'Run it now, ignoring waits and show hours', onclick: () => test(t) }, 'Test'),
          h('button', { type: 'button', class: 'secondary', onclick: () => { editing = Object.assign({}, t); render(); } }, 'Edit'),
          h('button', { type: 'button', class: 'secondary', onclick: () => del(t) }, 'Delete'))));
    });
    box.appendChild(h('table', { class: 'trg-table' },
      h('thead', {}, h('tr', {}, ['Address', 'Name', 'Runs', 'Wait', 'Works', 'Expires', 'Used', 'On', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, rows)));
  }

  function targetField(t) {
    const kind = actionKind(t.action);
    if (kind === 'none') return h('div', { class: 'trg-field' }, h('label', {}, ' '), h('div', { class: 'trg-help' }, 'Nothing runs on the show; scanning it only counts toward the scavenger hunt.'));
    if (kind === 'song' || kind === 'category') {
      const opts = kind === 'song' ? data.songs : data.categories;
      const sel = h('select', { id: 'trgTarget' },
        h('option', { value: '' }, opts.length ? (kind === 'song' ? 'Pick a song…' : 'Pick a category…') : (kind === 'song' ? 'No songs synced yet' : 'No categories yet')),
        opts.map(n => h('option', { value: n }, n)));
      if (t.target && !opts.includes(t.target)) sel.appendChild(h('option', { value: t.target }, t.target + ' (not found)'));
      sel.value = t.target || '';
      return h('div', { class: 'trg-field' }, h('label', { for: 'trgTarget' }, kind === 'song' ? 'Song' : 'Category'), sel,
        h('div', { class: 'trg-help' }, kind === 'song'
          ? 'Plays through ShowPilot, like a PSA sent from the PSAs page: votes and requests wait and play after it. It must be in your Remote Playlist.'
          : 'A random song from this category (not the one playing, and not the last two played when there’s enough to choose from). Votes and requests wait and play after it.'));
    }
    const word = t.action === 'effect' ? 'Effect name (.eseq)' : t.action === 'preset' ? 'Command preset name' : 'Script name';
    return h('div', { class: 'trg-field' }, h('label', { for: 'trgTarget' }, word),
      h('input', { type: 'text', id: 'trgTarget', maxlength: '200', value: t.target || '', placeholder: t.action === 'effect' ? 'HoHoHo.eseq' : t.action === 'preset' ? 'Rock Playlist' : 'fog.sh' }),
      h('div', { class: 'trg-help' }, t.action === 'preset'
        ? 'Make the preset in FPP (Content Setup → Command Presets). For a playlist, use Insert Playlist Immediate (cuts in) or Insert Playlist After Current.'
        : 'Spelled exactly as in FPP.'));
  }

  function renderEditor() {
    const box = $('trgEditor');
    if (!box) return;
    box.textContent = '';
    if (!editing) return;
    const t = editing;
    const base = (data.baseUrl || location.origin) + '/';
    box.appendChild(h('div', { class: 'card', style: 'background:var(--surface-elevated, var(--bg-tertiary));margin:0 0 1rem;' },
      h('h3', { style: 'margin-top:0;' }, t.id ? 'Edit trigger' : 'New trigger'),
      h('div', { class: 'trg-editor' },
        h('div', { class: 'trg-field' }, h('label', { for: 'trgCode' }, 'Address'),
          h('div', { class: 'trg-prefix' }, h('span', {}, base), h('input', { type: 'text', id: 'trgCode', maxlength: '40', value: t.code || '', placeholder: 'Santa', autocapitalize: 'off', spellcheck: 'false' })),
          h('div', { class: 'trg-help' }, 'Letters, numbers, - and _. Capitals don’t matter when someone opens it.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgName' }, 'Name'),
          h('input', { type: 'text', id: 'trgName', maxlength: '60', value: t.name || '', placeholder: 'Ho Ho Ho' }),
          h('div', { class: 'trg-help' }, 'Shown in the pop-up on the show page.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgIcon' }, 'Icon (optional)'),
          h('input', { type: 'text', id: 'trgIcon', maxlength: '8', value: t.icon || '', placeholder: '🎅' })),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgAction' }, 'What it does'),
          h('select', { id: 'trgAction', onchange: (e) => { editing = readEditor(); editing.action = e.target.value; editing.target = ''; renderEditor(); } },
            data.actions.map(a => h('option', { value: a.value }, a.label)))),
        targetField(t),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgWait' }, 'Wait after it’s used (seconds)'),
          h('input', { type: 'number', id: 'trgWait', min: '0', max: '86400', value: t.cooldownSeconds == null ? '' : String(t.cooldownSeconds), placeholder: 'Default (' + (cfg.custom_triggers_cooldown_seconds ?? 60) + ')' }),
          h('div', { class: 'trg-help' }, 'Leave empty to use the default.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgWhen2' }, 'Works'),
          h('select', { id: 'trgWhen2' },
            h('option', { value: 'default' }, 'Default'),
            h('option', { value: 'show' }, 'Only while the show runs'),
            h('option', { value: 'always' }, 'Any time, even off hours'))),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgExpires' }, 'Expires (optional)'),
          h('input', { type: 'datetime-local', id: 'trgExpires', value: localInput(t.expiresAt) }),
          h('div', { class: 'trg-help' }, 'After this it stops working (the page says it has ended). Empty = never.')),
        h('div', { class: 'trg-wide' }, h('label', { for: 'trgMessage' }, 'Message after it fires (optional)'),
          h('input', { type: 'text', id: 'trgMessage', maxlength: '140', value: t.message || '', placeholder: 'Ho ho ho! Look at the roof!' })),
        h('div', { class: 'trg-wide' }, h('label', { style: 'display:flex;gap:0.5rem;align-items:center;' },
          h('input', { type: 'checkbox', id: 'trgHunt', checked: !!t.hunt }), 'Part of the scavenger hunt'),
          h('div', { class: 'trg-help' }, 'Each phone that scans it counts it as found, even while the show isn’t running or the trigger is waiting. Visitors don’t see its name until they find it.')),
        h('div', { class: 'trg-wide' }, h('label', { style: 'display:flex;gap:0.5rem;align-items:center;' },
          h('input', { type: 'checkbox', id: 'trgOn', checked: t.enabled !== false }), 'On'))),
      h('div', { style: 'display:flex;gap:0.5rem;margin-top:1rem;flex-wrap:wrap;' },
        h('button', { type: 'button', onclick: saveEditor }, 'Save'),
        h('button', { type: 'button', class: 'secondary', onclick: () => { editing = null; renderEditor(); } }, 'Cancel'))));
    $('trgAction').value = t.action || 'effect';
    $('trgWhen2').value = t.when || 'default';
  }

  function readEditor() {
    const v = (id) => { const e = $(id); return e ? e.value : ''; };
    const wait = v('trgWait').trim();
    const exp = v('trgExpires');
    return {
      id: editing && editing.id, code: v('trgCode').trim(), name: v('trgName').trim(), icon: v('trgIcon').trim(),
      action: v('trgAction'), target: v('trgTarget'), cooldownSeconds: wait === '' ? null : Number(wait),
      when: v('trgWhen2'), expiresAt: exp ? new Date(exp).getTime() : null, message: v('trgMessage'),
      enabled: !!($('trgOn') && $('trgOn').checked),
      hunt: !!($('trgHunt') && $('trgHunt').checked),
    };
  }

  function renderQr() {
    const box = $('trgQr');
    if (!box) return;
    box.textContent = '';
    const t = data.triggers.find(x => x.id === qrFor);
    if (!t) return;
    if (!data.baseUrl) {
      box.appendChild(h('div', { class: 'trg-qr' }, 'Set your show’s public web address in Settings → General first, so the QR code points somewhere phones can reach.'));
      return;
    }
    const src = '/api/admin/triggers/' + t.id + '/qr?t=' + Date.now();
    box.appendChild(h('div', { class: 'trg-qr' },
      h('img', { src, alt: 'QR code for /' + t.code }),
      h('div', {},
        h('div', { style: 'font-weight:700;' }, (t.icon ? t.icon + ' ' : '') + t.name),
        h('div', { class: 'trg-code', style: 'margin:0.25rem 0 0.75rem;' }, urlFor(t)),
        h('div', { style: 'display:flex;gap:0.5rem;flex-wrap:wrap;' },
          h('button', { type: 'button', class: 'secondary', onclick: () => { location.href = '/api/admin/triggers/' + t.id + '/qr?download=1'; } }, 'Download (SVG)'),
          h('button', { type: 'button', class: 'secondary', onclick: () => { qrFor = null; renderQr(); } }, 'Close')))));
  }

  function render() {
    build();
    renderSettings();
    renderNote();
    renderEditor();
    renderList();
    renderQr();
  }

  async function load() {
    const [a, b] = await Promise.all([call('/triggers'), call('/config')]);
    if (a.ok && a.data) data = Object.assign({ songs: [], categories: [] }, a.data);
    if (b.ok && b.data) cfg = b.data;
    render();
  }
  async function saveCfg(key, value) {
    const r = await call('/config', { method: 'PUT', body: { [key]: value } });
    if (!r.ok) return say('That setting didn’t save. Try again.', true);
    const c = await call('/config');
    if (c.ok && c.data) cfg = c.data;
    render();
  }
  async function saveEditor() {
    const t = readEditor();
    const r = await call('/triggers', { method: 'POST', body: t });
    if (!r.ok) return say((r.data && r.data.error) || 'That didn’t save. Try again.', true);
    editing = null;
    say('Saved /' + r.data.trigger.code + '.');
    await load();
  }
  async function setEnabled(t, on) {
    const r = await call('/triggers/enabled', { method: 'POST', body: { id: t.id, enabled: on } });
    if (!r.ok) say('That didn’t save. Try again.', true);
    await load();
  }
  async function test(t) {
    const r = await call('/triggers/test', { method: 'POST', body: { id: t.id } });
    if (!r.ok) return say((r.data && r.data.error) || 'That didn’t work.', true);
    if (r.data.song) return say('Sent “' + r.data.song + '” to the show.');
    if (t.action === 'none') return say('This one runs nothing on the show; it only counts in the scavenger hunt.');
    if (r.data.pluginConnected === false) return say('Queued, but your show player isn’t connected, so nothing will happen.', true);
    say('Sent to your show player.');
  }
  async function huntReset() {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Forget what every phone has found? Everyone starts the hunt from zero.', { title: 'Start the hunt over', okLabel: 'Start over', danger: true })
      : true;
    if (!ok) return;
    const r = await call('/triggers/hunt-reset', { method: 'POST', body: {} });
    if (!r.ok) return say('That didn’t work. Try again.', true);
    say('The hunt starts over: every phone is back to zero.');
    await load();
  }
  async function del(t) {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Delete the trigger /' + t.code + '? QR codes that point to it will stop working.', { title: 'Delete trigger', okLabel: 'Delete', danger: true })
      : true;
    if (!ok) return;
    const r = await call('/triggers/delete', { method: 'POST', body: { id: t.id } });
    if (!r.ok) say('That didn’t delete. Try again.', true);
    if (qrFor === t.id) qrFor = null;
    await load();
  }
  async function copy(t) {
    const url = urlFor(t);
    try { await navigator.clipboard.writeText(url); say('Copied ' + url); }
    catch (_) { say(url); }
  }

  function open() { build(); load(); }
  function close() { editing = null; qrFor = null; }

  window.SPTriggers = { open, close };
})();
