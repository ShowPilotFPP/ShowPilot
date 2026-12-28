// ShowPilot Visitors page (v0.33.288-beta.1+).
//
// Who has been using the viewer page lately, what they did, and blocking:
// a visitor ID, an IP (or range), or both; for 1 hour, until 6 AM, or
// forever; actions only (the page still works) or the whole page. Plus the
// spam guard settings. The server side is lib/visitor-guard.js.
//
//   SPVisitors.open()    the Visitors tab was shown (loads, polls every 10 s)
//   SPVisitors.close()   it was hidden (stops polling)
//
// Server: GET /api/admin/visitors?hours=, GET /api/admin/visitors/activity
// ?key=|ip=, POST /api/admin/visitors/block, DELETE .../block/:id,
// PUT .../settings.
//
// Everything visible is built with textContent, never innerHTML with data.
(function () {
  'use strict';

  const POLL_MS = 10000;
  let timer = null;
  let built = false;
  let data = null;
  let hours = 6;
  let onlyActive = true;
  let query = '';
  let country = null;       // country code picked in the summary ('' = unknown), null = all
  let openForm = null;      // visitor key (or 'ip:<ip>') with its block form open
  let openActivity = null;  // same, with its activity list open
  let activity = {};        // that key → rows
  let note = null;

  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  async function call(path, opts) {
    try {
      const o = Object.assign({ credentials: 'include' }, opts || {});
      if (o.body && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {}); }
      const r = await fetch('/api/admin/visitors' + path, o);
      let d = null;
      try { d = await r.json(); } catch (_) { d = null; }
      return { ok: r.ok, status: r.status, data: d };
    } catch (_) { return { ok: false, status: 0, data: null }; }
  }
  function ago(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function clock(ms) { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  function until(b) {
    if (b.until === null) return 'forever';
    const d = new Date(b.until);
    const sameDay = d.toDateString() === new Date().toDateString();
    return 'until ' + (sameDay ? '' : d.toLocaleDateString([], { weekday: 'short' }) + ' ') + clock(b.until);
  }
  const WORD = { vote: ['vote', 'votes'], tiebreak: ['tie-break vote', 'tie-break votes'], race: ['race tap', 'race taps'], request: ['request', 'requests'], cancel: ['removal', 'removals'], message: ['message', 'messages'], button: ['button press', 'button presses'], trigger: ['trigger', 'triggers'] };
  function counts(c) {
    const parts = Object.keys(WORD).filter(k => c[k]).map(k => c[k] + ' ' + WORD[k][c[k] === 1 ? 0 : 1]);
    return parts.length ? parts.join(' · ') : 'viewing only';
  }

  // Country flags. Windows has no flag emoji (it shows the two letters), so
  // the flags come from a small font shipped with ShowPilot.
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(undefined, { type: 'region' }); } catch (_) { regionNames = null; }
  function countryName(code) {
    if (!code) return 'Unknown';
    try { return (regionNames && regionNames.of(code)) || code; } catch (_) { return code; }
  }
  function flag(code) {
    if (!/^[A-Z]{2}$/.test(code || '')) return null;
    const name = countryName(code);
    return h('span', { class: 'vis-flag', role: 'img', title: name, 'aria-label': name },
      String.fromCodePoint(...[...code].map(c => 0x1F1E6 + c.charCodeAt(0) - 65)));
  }
  function countryOf(ip) { return (data && data.countries && data.countries[ip]) || ''; }
  // "🇺🇸 1.2.3.4, 🇨🇦 5.6.7.8"
  function ipList(ips) {
    return ips.flatMap((ip, i) => { const f = flag(countryOf(ip)); return [i ? ', ' : null, f, (f ? ' ' : '') + ip]; });
  }
  function rowKey(v) { return v.key || ('ip:' + (v.ips[0] || '')); }

  function css() {
    if ($('visStyle')) return;
    document.head.appendChild(h('style', { id: 'visStyle' }, `
@font-face { font-family: 'SP Flags'; src: url('/vendor/TwemojiCountryFlags.woff2') format('woff2'); unicode-range: U+1F1E6-1F1FF; font-display: swap; }
#visRoot .vis-flag { font-family: 'SP Flags', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif; font-size: 1.1em; cursor: help; }
#visRoot .vis-countries { display: flex; gap: 0.4rem; flex-wrap: wrap; margin: 0 0 0.8rem; }
#visRoot .vis-countries button { font-size: 0.82rem; padding: 0.25rem 0.65rem; border-radius: 99px; font-weight: normal; }
#visRoot .vis-countries button[aria-pressed=true] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
#visRoot .vis-countries .vis-flag { cursor: inherit; }
#visRoot .vis-bar { display: flex; gap: 0.6rem; flex-wrap: wrap; align-items: center; margin: 0 0 0.8rem; }
#visRoot .vis-bar input[type=text] { flex: 1; min-width: 180px; width: auto; }
#visRoot .vis-bar select { width: auto; }
#visRoot .vis-note { padding: 0.6rem 0.8rem; border-radius: 8px; margin: 0 0 0.8rem; background: var(--status-warning-soft); color: var(--status-warning); }
#visRoot .vis-note[data-level="ok"] { background: var(--status-success-soft); color: var(--status-success); }
#visRoot .vis-note[data-level="bad"] { background: var(--status-danger-soft); color: var(--status-danger); }
#visRoot .vis-list { display: flex; flex-direction: column; gap: 0.5rem; }
#visRoot .vis-row { border: 1px solid var(--border); border-radius: 8px; padding: 0.65rem 0.8rem; }
#visRoot .vis-row.vis-blocked { border-color: var(--status-danger); }
#visRoot .vis-top { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
#visRoot .vis-who { flex: 1; min-width: 200px; }
#visRoot .vis-id { font-family: ui-monospace, Menlo, Consolas, monospace; font-weight: 600; }
#visRoot .vis-meta { color: var(--text-muted); font-size: 0.82rem; overflow-wrap: anywhere; }
#visRoot .vis-tag { display: inline-block; margin: 0.25rem 0.35rem 0 0; padding: 1px 8px; border-radius: 99px; font-size: 0.75rem; background: var(--status-warning-soft); color: var(--status-warning); }
#visRoot .vis-tag.bad { background: var(--status-danger-soft); color: var(--status-danger); }
#visRoot .vis-btns { display: flex; gap: 0.4rem; flex-wrap: wrap; }
#visRoot .vis-btns button { white-space: nowrap; }
#visRoot .vis-form { margin-top: 0.7rem; padding-top: 0.7rem; border-top: 1px dashed var(--border); display: grid; gap: 0.6rem; }
#visRoot .vis-form fieldset { border: 0; padding: 0; margin: 0; display: flex; gap: 0.9rem; flex-wrap: wrap; align-items: center; }
#visRoot .vis-form legend { font-size: 0.82rem; color: var(--text-muted); padding: 0; margin: 0 0 0.25rem; width: 100%; }
#visRoot .vis-form label { margin: 0; display: inline-flex; gap: 0.35rem; align-items: center; font-weight: normal; }
#visRoot .vis-act { margin-top: 0.6rem; font-size: 0.82rem; max-height: 260px; overflow: auto; }
#visRoot .vis-act div { padding: 2px 0; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
#visRoot .vis-act .bad { color: var(--status-danger); }
#visRoot .vis-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.6rem; }
#visRoot .vis-grid input { width: 100%; }
`));
  }

  function build() {
    const root = $('visRoot');
    if (!root || built) return;
    built = true;
    css();
    root.textContent = '';
    root.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0;' }, 'Visitors'),
      h('p', { class: 'muted', style: 'font-size:0.85rem;margin:0 0 0.8rem;' },
        'Phones that used your viewer page lately and what they did. Each phone has a visitor ID that stays the same when the page is reloaded. ',
        'Block a visitor ID, an IP address, or both. ', h('b', {}, 'Actions only'), ' keeps the page and audio working but turns away their votes, requests, messages and button presses. ',
        h('b', {}, 'Whole page'), ' also stops the page and its audio. A blocked visitor just sees “That isn’t available right now.”'),
      h('div', { class: 'vis-note', id: 'visNote', role: 'status', 'aria-live': 'polite', hidden: true }),
      h('div', { class: 'vis-bar' },
        h('input', { type: 'text', id: 'visSearch', placeholder: 'Find a visitor ID, IP, country, song or message', 'aria-label': 'Find a visitor', oninput: (e) => { query = e.target.value.trim().toLowerCase(); renderList(); } }),
        h('select', { id: 'visHours', 'aria-label': 'Time range', onchange: (e) => { hours = Number(e.target.value); load(); } },
          [1, 3, 6, 24, 72].map(n => h('option', { value: n, selected: n === hours }, n === 1 ? 'Last hour' : 'Last ' + n + ' hours'))),
        h('label', { style: 'margin:0;display:inline-flex;gap:0.35rem;align-items:center;font-weight:normal;' },
          h('input', { type: 'checkbox', id: 'visOnlyActive', checked: onlyActive, onchange: (e) => { onlyActive = e.target.checked; renderList(); } }),
          'Only visitors who did something')),
      h('div', { class: 'vis-countries', id: 'visCountries', role: 'group', 'aria-label': 'Countries', hidden: true }),
      h('div', { class: 'vis-list', id: 'visList' })));
    root.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0;' }, 'Blocked'),
      h('div', { class: 'vis-list', id: 'visBlocks' }),
      h('form', { class: 'vis-form', style: 'border-top:0;margin-top:0.5rem;', onsubmit: blockManualIp },
        h('label', { for: 'visManualIp', style: 'font-weight:600;' }, 'Block an IP address or range'),
        h('input', { type: 'text', id: 'visManualIp', placeholder: 'e.g. 203.0.113.7 or 203.0.113.0/24', autocomplete: 'off' }),
        durationAndScope('visManual'),
        h('div', {}, h('button', { type: 'submit' }, 'Block IP'))),
      h('p', { class: 'muted', id: 'visLegacy', style: 'font-size:0.8rem;margin:0.6rem 0 0;', hidden: true })));
    root.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0;' }, 'Spam guard'),
      h('p', { class: 'muted', style: 'font-size:0.85rem;margin:0 0 0.8rem;' },
        'Blocks a visitor’s actions for a while when it sends far more than a person would. Tap races don’t count. Auto-blocks show in the list above, and you can unblock them there.'),
      h('label', { style: 'margin:0 0 0.6rem;display:flex;gap:0.4rem;align-items:center;font-weight:normal;' },
        h('input', { type: 'checkbox', id: 'visGuardOn', onchange: (e) => saveGuard({ enabled: e.target.checked }) }), 'Turn on the spam guard'),
      h('div', { class: 'vis-grid' },
        numField('visGuardActions', 'More than this many actions', 'actions'),
        numField('visGuardWindow', '…in this many seconds', 'windowSec'),
        numField('visGuardBlock', 'Blocks them for (minutes)', 'blockMin')),
      h('label', { style: 'margin:1rem 0 0.6rem;display:flex;gap:0.4rem;align-items:center;font-weight:normal;' },
        h('input', { type: 'checkbox', id: 'visGuardIpOn', onchange: (e) => saveGuard({ ipEnabled: e.target.checked }) }), 'Also block an IP that shows up as many different visitors'),
      h('p', { class: 'muted', style: 'font-size:0.8rem;margin:0 0 0.6rem;' },
        'Catches someone clearing cookies or running a script to look like many phones. Off by default: a school, a phone carrier or a business network can put many real people behind one IP, so keep the number generous.'),
      h('div', { class: 'vis-grid' },
        numField('visGuardIpIds', 'More than this many visitors in 10 minutes', 'ipIds'),
        numField('visGuardIpBlock', 'Blocks that IP for (minutes)', 'ipBlockMin'))));
  }

  function numField(id, label, key) {
    return h('div', {},
      h('label', { for: id, style: 'font-size:0.82rem;' }, label),
      h('input', { type: 'number', id, min: 1, onchange: (e) => saveGuard({ [key]: Number(e.target.value) }) }));
  }

  let radioSeq = 0;
  function durationAndScope(prefix) {
    const n = prefix + (++radioSeq);
    const radio = (name, value, text, checked) => h('label', {}, h('input', { type: 'radio', name, value, checked }), text);
    return [
      h('fieldset', {}, h('legend', {}, 'How long'),
        radio(n + 'd', '1h', '1 hour', false), radio(n + 'd', 'tonight', 'Until 6 AM', true), radio(n + 'd', 'forever', 'Forever', false)),
      h('fieldset', {}, h('legend', {}, 'What it blocks'),
        radio(n + 's', 'actions', 'Actions only', true), radio(n + 's', 'page', 'Whole page', false)),
    ];
  }
  function picked(form, suffix) {
    const el = Array.from(form.querySelectorAll('input[type=radio]')).find(r => r.name.endsWith(suffix) && r.checked);
    return el ? el.value : null;
  }

  function showNote(text, level) {
    note = text ? { text, level } : null;
    const box = $('visNote');
    if (!box) return;
    const t = note ? note.text : (data && data.ipHint) || '';
    box.hidden = !t;
    box.textContent = t;
    box.dataset.level = note ? note.level : '';
  }

  async function load() {
    const r = await call('?hours=' + hours);
    if (!r.ok || !r.data) { if (!note) showNote('Couldn’t load visitors. Retrying…', 'bad'); return; }
    data = r.data;
    if (!note) showNote('');
    renderList();
    renderBlocks();
    renderGuard();
  }

  function matches(v) {
    if (onlyActive && !v.actions && !v.blocked) return false;
    if (country !== null && !(v.ips.length ? v.ips : ['']).some(ip => countryOf(ip) === country)) return false;
    if (!query) return true;
    return [v.id, ...v.ips, ...v.ips.map(ip => countryOf(ip) && countryName(countryOf(ip))), v.lastDetail || '', v.ua || ''].some(s => String(s).toLowerCase().includes(query));
  }

  // Where the visitors are: one button per country, busiest first. Pressing
  // one lists only its visitors; pressing it again lists everyone.
  function renderCountries() {
    const box = $('visCountries');
    if (!box) return;
    const all = data.byCountry || [];
    const some = all.filter(c => c.actions || !onlyActive);
    if (country !== null && !some.some(c => c.code === country)) country = null;
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.code : null;
    box.textContent = '';
    box.hidden = !some.some(c => c.code);
    if (box.hidden) return;
    for (const c of some) {
      const b = h('button', { type: 'button', class: 'secondary', 'data-code': c.code || 'none', 'aria-pressed': String(country === c.code),
        title: c.code ? '' : 'Home network addresses, and addresses no country is known for',
        onclick: () => { country = country === c.code ? null : c.code; forceList(); } },
        flag(c.code), (c.code ? ' ' : '') + countryName(c.code) + ' · ' + c.visitors + (c.visitors === 1 ? ' visitor' : ' visitors') + ', ' + c.actions + (c.actions === 1 ? ' action' : ' actions'));
      box.appendChild(b);
      if (focused === b.dataset.code) b.focus();
    }
  }

  function renderList() {
    const list = $('visList');
    if (!list || !data) return;
    renderCountries();
    // Don't rebuild under an open block form (it would lose what was picked).
    if (openForm && list.querySelector('.vis-form')) return;
    const rows = data.visitors.filter(matches);
    list.textContent = '';
    if (!rows.length) {
      list.appendChild(h('p', { class: 'muted', style: 'margin:0;' }, data.visitors.length ? 'No visitors match.' : 'No visitors in this time range yet.'));
      return;
    }
    for (const v of rows) list.appendChild(row(v));
  }

  function row(v) {
    const k = rowKey(v);
    const b = v.blocked;
    const el = h('div', { class: 'vis-row' + (b ? ' vis-blocked' : '') },
      h('div', { class: 'vis-top' },
        h('div', { class: 'vis-who' },
          h('div', {}, v.id ? h('span', { class: 'vis-id' }, v.id) : h('span', { class: 'muted' }, 'No visitor ID'),
            h('span', { class: 'vis-meta' }, '  ·  ', v.ips.length ? ipList(v.ips) : 'no IP', '  ·  ' + ago(v.last))),
          h('div', { class: 'vis-meta' }, counts(v.counts) + (v.lastDetail ? '  ·  last: “' + v.lastDetail + '”' : '')),
          b ? h('span', { class: 'vis-tag bad' }, (b.source === 'auto' ? 'Auto-blocked' : 'Blocked') + (b.kind === 'ip' ? ' (IP)' : '') + (b.scope === 'page' ? ', whole page' : '') + ', ' + until(b)) : null,
          v.turnedAway ? h('span', { class: 'vis-tag bad' }, v.turnedAway + ' turned away') : null,
          v.sharedIp > 1 ? h('span', { class: 'vis-tag' }, v.sharedIp + ' visitors share this IP') : null),
        h('div', { class: 'vis-btns' },
          h('button', { type: 'button', class: 'secondary', onclick: () => toggleActivity(v) }, openActivity === k ? 'Hide activity' : 'Activity'),
          b && b.id ? h('button', { type: 'button', class: 'secondary', onclick: () => unblock(b.id) }, 'Unblock')
            : h('button', { type: 'button', class: 'danger', onclick: () => { openForm = openForm === k ? null : k; forceList(); } }, openForm === k ? 'Cancel' : 'Block…'),
          h('button', { type: 'button', class: 'secondary', title: 'Take this visitor off the list (deletes what it did). A block stays.', onclick: () => removeVisitor(v) }, 'Remove'))));
    if (openForm === k) el.appendChild(blockForm(v));
    if (openActivity === k) el.appendChild(activityList(k));
    return el;
  }
  function forceList() {
    const list = $('visList');
    if (list) list.textContent = '';
    renderList();
  }

  function blockForm(v) {
    const n = 'visW' + (++radioSeq);
    const ip = v.ips[0] || '';
    const choice = (value, text, checked, disabled) => h('label', {}, h('input', { type: 'radio', name: n + 'w', value, checked, disabled }), text);
    const form = h('form', { class: 'vis-form', onsubmit: async (e) => {
      e.preventDefault();
      const what = picked(form, 'w') || 'visitor';
      const body = { duration: picked(form, 'd'), scope: picked(form, 's'), reason: form.querySelector('input[name=reason]').value };
      if (what !== 'ip' && v.key) body.visitor = v.key;
      if (what !== 'visitor' && ip) body.ip = ip;
      const r = await call('/block', { method: 'POST', body });
      if (!r.ok) { showNote((r.data && r.data.error) || 'Couldn’t block.', 'bad'); return; }
      openForm = null;
      showNote('Blocked ' + (body.visitor ? v.id : '') + (body.visitor && body.ip ? ' and ' : '') + (body.ip || '') + '.', 'ok');
      setTimeout(() => { if (note && note.level === 'ok') showNote(''); }, 5000);
      await load();
      forceList();
    } },
      h('fieldset', {}, h('legend', {}, 'Block'),
        choice('visitor', 'This visitor ID (' + (v.id || 'none') + ')', !!v.key, !v.key),
        choice('ip', 'This IP (' + (ip || 'none') + ')', !v.key && !!ip, !ip),
        choice('both', 'Both', false, !v.key || !ip)),
      durationAndScope('visB'),
      h('input', { type: 'text', name: 'reason', placeholder: 'Note for yourself (optional)', maxlength: 200, autocomplete: 'off' }),
      v.sharedIp > 1 ? h('p', { class: 'muted', style: 'margin:0;font-size:0.8rem;' }, v.sharedIp + ' visitors used this IP lately. Blocking the IP blocks all of them.') : null,
      h('div', {}, h('button', { type: 'submit', class: 'danger' }, 'Block')));
    return form;
  }

  async function toggleActivity(v) {
    const k = rowKey(v);
    if (openActivity === k) { openActivity = null; forceList(); return; }
    openActivity = k;
    activity[k] = null;
    forceList();
    const r = await call('/activity?' + (v.key ? 'key=' + encodeURIComponent(v.key) : 'ip=' + encodeURIComponent(v.ips[0] || '')));
    activity[k] = r.ok && r.data ? r.data.activity : [];
    forceList();
  }
  function activityList(k) {
    const rows = activity[k];
    const box = h('div', { class: 'vis-act' });
    if (!rows) { box.appendChild(h('div', { class: 'muted' }, 'Loading…')); return box; }
    if (!rows.length) { box.appendChild(h('div', { class: 'muted' }, 'Nothing recorded.')); return box; }
    for (const a of rows) {
      box.appendChild(h('div', { class: a.outcome === 'ok' ? '' : 'bad' },
        clock(a.at_ms) + '  ' + (a.action === 'page' ? 'opened the page' : (WORD[a.action] || [a.action])[0]) +
        (a.detail ? ': “' + a.detail + '”' : '') + (a.ip ? '  (' : ''), a.ip ? flag(a.country) : null, (a.ip ? (a.country ? ' ' : '') + a.ip + ')' : '') +
        (a.outcome === 'blocked' ? '  turned away' : a.outcome === 'auto-blocked' ? '  spam guard blocked' : '')));
    }
    return box;
  }

  function renderBlocks() {
    const box = $('visBlocks');
    if (!box || !data) return;
    box.textContent = '';
    const blocks = data.blocks;
    if (!blocks.length) box.appendChild(h('p', { class: 'muted', style: 'margin:0;' }, 'Nobody is blocked.'));
    for (const b of blocks) {
      box.appendChild(h('div', { class: 'vis-row' + (b.expired ? '' : ' vis-blocked'), style: b.expired ? 'opacity:0.6;' : '' },
        h('div', { class: 'vis-top' },
          h('div', { class: 'vis-who' },
            h('div', {}, b.kind === 'ip' ? flag(countryOf(b.value.split('/')[0])) : null, b.kind === 'ip' && countryOf(b.value.split('/')[0]) ? ' ' : null, h('span', { class: 'vis-id' }, b.value), h('span', { class: 'vis-meta' }, '  ·  ' + (b.kind === 'ip' ? 'IP' : 'visitor ID') + '  ·  ' + (b.scope === 'page' ? 'whole page' : 'actions only'))),
            h('div', { class: 'vis-meta' },
              (b.expired ? 'Ended ' + ago(b.until) : (b.source === 'auto' ? 'Spam guard, ' : '') + until(b)) +
              (b.reason ? '  ·  ' + b.reason : '') + (b.hits ? '  ·  turned away ' + b.hits + ' time' + (b.hits === 1 ? '' : 's') : ''))),
          h('div', { class: 'vis-btns' }, h('button', { type: 'button', class: 'secondary', onclick: () => unblock(b.id) }, b.expired ? 'Remove' : 'Unblock')))));
    }
    const legacy = $('visLegacy');
    if (legacy) {
      legacy.hidden = !data.legacy.length;
      legacy.textContent = data.legacy.length ? 'Also blocked from Settings → Interaction Safeguards → IP blocking: ' + data.legacy.map(l => l.value).join(', ') + '.' : '';
    }
  }

  async function removeVisitor(v) {
    const k = rowKey(v);
    const r = await call('/activity?' + (v.key ? 'key=' + encodeURIComponent(v.key) : 'ip=' + encodeURIComponent(v.ips[0] || '')), { method: 'DELETE' });
    if (!r.ok) { showNote('Couldn’t remove that visitor.', 'bad'); return; }
    if (openForm === k) openForm = null;
    if (openActivity === k) openActivity = null;
    showNote('Removed ' + (v.id || v.ips[0] || 'the visitor') + ' from the list.' + (v.blocked ? ' The block stays; unblock it under Blocked.' : ''), 'ok');
    setTimeout(() => { if (note && note.level === 'ok') showNote(''); }, 5000);
    await load();
    forceList();
  }

  async function unblock(id) {
    const r = await call('/block/' + encodeURIComponent(id), { method: 'DELETE' });
    showNote(r.ok ? 'Unblocked.' : 'Couldn’t unblock.', r.ok ? 'ok' : 'bad');
    setTimeout(() => { if (note && note.level === 'ok') showNote(''); }, 4000);
    await load();
    forceList();
  }

  async function blockManualIp(e) {
    e.preventDefault();
    const form = e.target;
    const ip = $('visManualIp').value.trim();
    if (!ip) return;
    const r = await call('/block', { method: 'POST', body: { ip, duration: picked(form, 'd'), scope: picked(form, 's') } });
    if (!r.ok) { showNote((r.data && r.data.error) || 'Couldn’t block.', 'bad'); return; }
    $('visManualIp').value = '';
    showNote('Blocked ' + ip + '.', 'ok');
    setTimeout(() => { if (note && note.level === 'ok') showNote(''); }, 5000);
    load();
  }

  function renderGuard() {
    const s = data && data.settings;
    if (!s) return;
    const set = (id, v, prop) => { const el = $(id); if (el && document.activeElement !== el) el[prop || 'value'] = v; };
    set('visGuardOn', s.enabled, 'checked');
    set('visGuardActions', s.actions);
    set('visGuardWindow', s.windowSec);
    set('visGuardBlock', s.blockMin);
    set('visGuardIpOn', s.ipEnabled, 'checked');
    set('visGuardIpIds', s.ipIds);
    set('visGuardIpBlock', s.ipBlockMin);
    ['visGuardActions', 'visGuardWindow', 'visGuardBlock'].forEach(id => { const el = $(id); if (el) el.disabled = !s.enabled; });
    ['visGuardIpIds', 'visGuardIpBlock'].forEach(id => { const el = $(id); if (el) el.disabled = !s.enabled || !s.ipEnabled; });
    const ipOn = $('visGuardIpOn');
    if (ipOn) ipOn.disabled = !s.enabled;
  }

  async function saveGuard(patch) {
    const r = await call('/settings', { method: 'PUT', body: patch });
    if (r.ok && r.data && data) { data.settings = r.data.settings; renderGuard(); }
    else showNote('Couldn’t save the spam guard setting.', 'bad');
  }

  window.SPVisitors = {
    open() {
      build();
      load();
      if (!timer) timer = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    },
    close() {
      if (timer) { clearInterval(timer); timer = null; }
    },
  };
})();
