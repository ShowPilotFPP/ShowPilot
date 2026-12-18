// ShowPilot Triggers page (v0.33.288-beta.9+, GitHub #117).
//
// Custom Triggers: short web addresses (https://<show>/Santa) that run
// something on the show when a phone opens them, made for QR codes on signs
// and props. This page has the settings for all triggers and a table of
// triggers (address, name, what it runs, cooldown, when, expiry, uses, enabled)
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
  let data = { triggers: [], actions: [], songs: [], categories: [], baseUrl: '' };
  let fpp = { effects: [], presets: [], scripts: [], error: '', loaded: false };   // names from the show player (GET /fpp-names)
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
#trgRoot .trg-url { overflow-wrap: anywhere; }
#trgRoot input#trgIcon { width: 5.5rem; text-align: center; font-size: 1.15rem; }
#trgRoot .trg-pick { display: flex; gap: 0.35rem; }
#trgRoot .trg-pick input { flex: 1; min-width: 0; }
#trgRoot .trg-pick button { padding: 0.3rem 0.6rem; flex: none; }
#trgRoot a.trg-code { color: inherit; text-decoration: none; border-bottom: 1px dotted var(--text-muted); }
#trgRoot button:disabled { opacity: 0.45; cursor: not-allowed; }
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
        'Triggers enabled')),
      h('div', { class: 'trg-settings' },
        h('div', { class: 'trg-field' }, h('label', { for: 'trgCooldown' }, 'Default cooldown for each trigger (seconds)'),
          h('input', { type: 'number', id: 'trgCooldown', min: '0', max: '86400', onchange: (e) => saveCfg('custom_triggers_cooldown_seconds', e.target.value) }),
          h('div', { class: 'trg-help' }, 'After a trigger is used, it doesn’t work again for anyone until this runs out. A trigger can set its own.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgGap' }, 'Individual viewer cooldown (seconds)'),
          h('input', { type: 'number', id: 'trgGap', min: '0', max: '600', onchange: (e) => saveCfg('custom_triggers_viewer_gap_seconds', e.target.value) }),
          h('div', { class: 'trg-help' }, 'How long one phone waits between any two triggers.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgWhen' }, 'Triggers work'),
          h('select', { id: 'trgWhen', onchange: (e) => saveCfg('custom_triggers_when', e.target.value) },
            h('option', { value: 'show' }, 'Only while the show runs'),
            h('option', { value: 'always' }, 'Any time, even off hours')),
          h('div', { class: 'trg-help' }, '“While the show runs” = viewer control is on and a song is playing. A trigger can set its own.'))),

      h('div', { class: 'trg-help', id: 'trgBaseHelp', style: 'margin-top:0.75rem;' })));

    root.appendChild(h('div', { class: 'card' },
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem;' },
        h('h2', { style: 'margin:0;' }, 'Triggers'),
        h('button', { type: 'button', id: 'trgAdd', onclick: () => { if (editing) return; editing = { enabled: true, action: 'effect', when: 'default' }; qrFor = null; render(); } }, '+ Add trigger')),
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
        h('td', {}, h('a', { class: 'trg-code', href: urlFor(t), target: '_blank', rel: 'noopener', title: urlFor(t) }, '/' + t.code), expired ? h('span', { class: 'trg-tag' }, 'Ended') : null),
        h('td', {}, (t.icon ? t.icon + ' ' : '') + t.name),
        h('td', {}, actionLabel(t.action), h('div', { class: 'trg-help', style: 'margin:0;' }, t.target)),
        h('td', {}, t.cooldownSeconds == null ? 'Default (' + waitText(defWait) + ')' : waitText(t.cooldownSeconds)),
        h('td', {}, whenText(t)),
        h('td', {}, t.expiresAt ? new Date(t.expiresAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never'),
        h('td', {}, String(t.fireCount)),
        h('td', { class: 'trg-on' }, h('label', { class: 'toggle', title: t.enabled ? 'Enabled' : 'Disabled' },
          h('input', { type: 'checkbox', checked: t.enabled, 'aria-label': 'Enabled', onchange: (e) => setEnabled(t, e.target.checked) }),
          h('span', { class: 'slider' }))),
        h('td', {}, h('div', { class: 'trg-btns' },
          h('button', { type: 'button', class: 'secondary', onclick: () => { qrFor = qrFor === t.id ? null : t.id; renderQr(); } }, 'QR'),
          h('button', { type: 'button', class: 'secondary', title: 'Run it now, ignoring cooldowns and show hours', onclick: () => test(t) }, 'Test'),
          h('button', { type: 'button', class: 'secondary', disabled: !!editing, title: editing ? 'Save or cancel the trigger you’re editing first' : null, onclick: () => { if (editing) return; editing = Object.assign({}, t); render(); } }, 'Edit'),
          h('button', { type: 'button', class: 'secondary', disabled: !!editing, onclick: () => del(t) }, 'Delete'))));
    });
    box.appendChild(h('table', { class: 'trg-table' },
      h('thead', {}, h('tr', {}, ['Address', 'Name', 'Runs', 'Cooldown', 'Works', 'Expires', 'Used', 'Enabled', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, rows)));
  }

  function targetField(t) {
    const kind = actionKind(t.action);
    if (kind === 'song' || kind === 'category') {
      const opts = kind === 'song' ? data.songs : data.categories;
      const sel = h('select', { id: 'trgTarget' },
        h('option', { value: '' }, opts.length ? (kind === 'song' ? 'Pick a song…' : 'Pick a category…') : (kind === 'song' ? 'No songs synced yet' : 'No categories yet')),
        opts.map(n => h('option', { value: n }, n)));
      if (t.target && !opts.includes(t.target)) sel.appendChild(h('option', { value: t.target }, t.target + ' (not found)'));
      sel.value = t.target || '';
      return h('div', { class: 'trg-field' }, h('label', { for: 'trgTarget' }, kind === 'song' ? 'Song' : 'Category'), sel,
        h('div', { class: 'trg-help' }, kind === 'song'
          ? 'Plays through ShowPilot, like a PSA sent from the PSAs page: votes and requests wait and play after it. It must be in your Remote Playlist. Only works while a song is playing, even when the trigger works any time.'
          : 'A random song from this category (not the one playing, and not the last two played when there’s enough to choose from). Votes and requests wait and play after it. Only works while a song is playing, even when the trigger works any time.'));
    }
    const word = t.action === 'effect' ? 'Effect (.eseq or .fseq)' : t.action === 'preset' ? 'Command preset' : 'Script';
    const names = t.action === 'effect' ? fpp.effects : t.action === 'preset' ? fpp.presets : fpp.scripts;
    const help = t.action === 'preset'
      ? 'Make the preset in FPP (Content Setup → Command Presets). For a playlist, use Insert Playlist Immediate (cuts in) or Insert Playlist After Current.'
      : t.action === 'effect'
        ? 'An .eseq effect, or a sequence (.fseq) played as an effect. An .fseq needs the ShowPilot plugin 0.14.46 or newer.'
        : 'A script in FPP’s scripts folder.';
    const status = !fpp.loaded ? 'Reading the list from your show player…'
      : fpp.error ? fpp.error
      : names.length ? 'Pick from the list (from your show player) or type a name.'
      : 'Your show player has none of these yet. You can type a name.';
    return h('div', { class: 'trg-field' }, h('label', { for: 'trgTarget' }, word),
      h('div', { class: 'trg-pick' },
        h('input', { type: 'text', id: 'trgTarget', maxlength: '200', value: t.target || '', list: 'trgTargetList', autocomplete: 'off', spellcheck: 'false' }),
        h('button', { type: 'button', class: 'secondary', title: 'Read the list from your show player again', 'aria-label': 'Refresh the list', onclick: () => loadFpp(true) }, '↻')),
      h('datalist', { id: 'trgTargetList' }, names.map(n => h('option', { value: n }))),
      h('div', { class: 'trg-help' }, help),
      h('div', { class: 'trg-help' }, status));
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
          h('input', { type: 'text', id: 'trgCode', maxlength: '40', value: t.code || '', autocapitalize: 'off', spellcheck: 'false', oninput: (e) => { const u = $('trgCodeUrl'); if (u) u.textContent = base + (e.target.value.trim().replace(/^\/+/, '') || '…'); } }),
          h('div', { class: 'trg-help' }, 'Opens as ', h('span', { class: 'trg-url', id: 'trgCodeUrl' }, base + (t.code || '…'))),
          h('div', { class: 'trg-help' }, 'Letters, numbers, - and _. Capitals don’t matter when someone opens it.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgName' }, 'Name'),
          h('input', { type: 'text', id: 'trgName', maxlength: '60', value: t.name || '' }),
          h('div', { class: 'trg-help' }, 'Shown in the pop-up on the show page.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgIcon' }, 'Icon (optional)'),
          h('input', { type: 'text', id: 'trgIcon', maxlength: '8', value: t.icon || '', list: 'trgIconList', autocomplete: 'off' }),
          h('datalist', { id: 'trgIconList' }, usedIcons().map(i => h('option', { value: i }))),
          h('div', { class: 'trg-help' }, 'One emoji. The list has the ones your other triggers use.')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgAction' }, 'What it does'),
          h('select', { id: 'trgAction', onchange: (e) => { editing = readEditor(); editing.action = e.target.value; editing.target = ''; renderEditor(); } },
            data.actions.map(a => h('option', { value: a.value }, a.label)))),
        targetField(t),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgWait' }, 'Cooldown (seconds)'),
          h('input', { type: 'number', id: 'trgWait', min: '0', max: '86400', value: t.cooldownSeconds == null ? '' : String(t.cooldownSeconds) }),
          h('div', { class: 'trg-help' }, 'Empty = the default cooldown (' + (cfg.custom_triggers_cooldown_seconds ?? 60) + ' s).')),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgWhen2' }, 'Works'),
          h('select', { id: 'trgWhen2' },
            h('option', { value: 'default' }, 'Default'),
            h('option', { value: 'show' }, 'Only while the show runs'),
            h('option', { value: 'always' }, 'Any time, even off hours'))),
        h('div', { class: 'trg-field' }, h('label', { for: 'trgExpires' }, 'Expires (optional)'),
          h('input', { type: 'datetime-local', id: 'trgExpires', value: localInput(t.expiresAt) }),
          h('div', { class: 'trg-help' }, 'After this it stops working (the page says it has ended). Empty = never.')),
        h('div', { class: 'trg-wide' }, h('label', { for: 'trgMessage' }, 'Message after it fires (optional)'),
          h('input', { type: 'text', id: 'trgMessage', maxlength: '140', value: t.message || '' }),
          h('div', { class: 'trg-help' }, 'What the pop-up says when it worked. Empty = “Sent! Watch the lights.”')),
        h('div', { class: 'trg-wide' }, h('label', { style: 'display:flex;gap:0.5rem;align-items:center;' },
          h('input', { type: 'checkbox', id: 'trgOn', checked: t.enabled !== false }), 'Enabled'))),
      h('div', { style: 'display:flex;gap:0.5rem;margin-top:1rem;flex-wrap:wrap;' },
        h('button', { type: 'button', onclick: saveEditor }, 'Save'),
        h('button', { type: 'button', class: 'secondary', onclick: () => { editing = null; render(); } }, 'Cancel'))));
    $('trgAction').value = t.action || 'effect';
    $('trgWhen2').value = t.when || 'default';
  }

  function readEditor() {
    const v = (id) => { const e = $(id); return e ? e.value : ''; };
    const wait = v('trgWait').trim();
    const exp = v('trgExpires');
    return {
      id: editing && editing.id, code: v('trgCode').trim(), name: v('trgName').trim(), icon: v('trgIcon').trim(),
      action: v('trgAction') || (editing && editing.action), target: v('trgTarget'), cooldownSeconds: wait === '' ? null : Number(wait),
      when: v('trgWhen2'), expiresAt: exp ? new Date(exp).getTime() : null, message: v('trgMessage'),
      enabled: !!($('trgOn') && $('trgOn').checked),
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
    const add = $('trgAdd');
    if (add) { add.disabled = !!editing; add.title = editing ? 'Save or cancel the trigger you’re editing first' : ''; }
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
    if (r.data.pluginConnected === false) return say('Queued, but your show player isn’t connected, so nothing will happen.', true);
    say('Sent to your show player.');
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
  function usedIcons() {
    const seen = new Set();
    data.triggers.forEach(t => { if (t.icon) seen.add(t.icon); });
    ['🎅', '🎄', '⭐', '❄️', '🦌', '🎁', '🔔', '⛄', '🧝', '🎃', '👻'].forEach(i => seen.add(i));
    return [...seen];
  }
  async function loadFpp(fresh) {
    const r = await call('/fpp-names' + (fresh ? '?fresh=1' : ''));
    fpp = Object.assign({ effects: [], presets: [], scripts: [], error: '' }, r.ok && r.data ? r.data : { error: 'Couldn’t read the lists. You can still type a name.' }, { loaded: true });
    if (editing) { const keep = readEditor(); editing = Object.assign(editing, keep); renderEditor(); }
  }

  function open() { build(); load(); loadFpp(false); }
  function close() { editing = null; qrFor = null; }

  window.SPTriggers = { open, close };
})();
