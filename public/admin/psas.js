// ShowPilot PSAs page (main v0.33.287-master.1+ / Lite v0.5.141+).
//
// Every PSA in one place: send one to the show right now ("Play now" cuts
// in, the interrupted song carries on afterwards) or after the current song
// ("Play next"), in any viewer mode; mark sequences as PSAs or unmark them.
// The automatic PSA settings (PSA injection) sit below, in index.html.
//
//   SPPsas.open()    the PSAs tab was shown (loads, polls every 3 s)
//   SPPsas.close()   it was hidden (stops polling)
//
// Server: GET /api/admin/psas, POST /api/admin/psas/play {name, when},
// POST /api/admin/psas/cancel (lib/psa-now.js); marking uses the Sequences
// page's PUT /api/admin/sequences/:id {is_psa}.
//
// Everything visible is built with textContent, never innerHTML with data.
// This file is identical between ShowPilot and ShowPilot-Lite.
(function () {
  'use strict';

  const POLL_MS = 3000;
  const ARM_MS = 4000;
  let timer = null;
  let built = false;
  let busy = false;
  let data = { psas: [], status: null };
  let allSeqs = [];
  let armed = null;       // 'now|<name>' — a button waiting for its second tap
  let armTimer = null;
  let note = null;        // { text, bad } shown under the status after a press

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
      const r = await fetch('/api/admin' + path, o);
      let d = null;
      try { d = await r.json(); } catch (_) { d = null; }
      return { ok: r.ok, status: r.status, data: d };
    } catch (_) { return { ok: false, status: 0, data: null }; }
  }
  const clock = (sec) => {
    if (!sec || !isFinite(sec)) return '';
    sec = Math.round(sec);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  };
  function utc(s) { const d = new Date(String(s || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s || '')) ? '' : 'Z')); return isNaN(d) ? null : d; }
  function ago(d) {
    if (!d) return 'never played';
    const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (s < 60) return 'played just now';
    if (s < 3600) return 'played ' + Math.floor(s / 60) + ' min ago';
    if (s < 86400) return 'played ' + Math.floor(s / 3600) + ' h ago';
    return 'played ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  const title = (p) => p.display_name || p.name;

  function css() {
    if ($('psaStyle')) return;
    document.head.appendChild(h('style', { id: 'psaStyle' }, `
#psaRoot .psa-status { padding: 0.7rem 0.9rem; border-radius: 8px; background: var(--surface-elevated, var(--bg-tertiary)); margin: 0 0 1rem; display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
#psaRoot .psa-status[data-level="bad"] { background: var(--status-danger-soft); color: var(--status-danger); }
#psaRoot .psa-status[data-level="warn"] { background: var(--status-warning-soft); color: var(--status-warning); }
#psaRoot .psa-status[data-level="ok"] { background: var(--status-success-soft); color: var(--status-success); }
#psaRoot .psa-status .psa-status-text { flex: 1; min-width: 200px; }
#psaRoot .psa-list { display: flex; flex-direction: column; gap: 0.5rem; }
#psaRoot .psa-row { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; padding: 0.7rem 0.8rem; border: 1px solid var(--border); border-radius: 8px; }
#psaRoot .psa-row.psa-any { border-style: dashed; }
#psaRoot .psa-row.psa-off { opacity: 0.7; }
#psaRoot .psa-name { flex: 1; min-width: 180px; }
#psaRoot .psa-name b { display: block; overflow-wrap: anywhere; }
#psaRoot .psa-meta { color: var(--text-muted); font-size: 0.82rem; }
#psaRoot .psa-tag { display: inline-block; margin: 0.25rem 0.35rem 0 0; padding: 1px 8px; border-radius: 99px; font-size: 0.75rem; background: var(--status-warning-soft); color: var(--status-warning); }
#psaRoot .psa-btns { display: flex; gap: 0.4rem; flex-wrap: wrap; }
#psaRoot .psa-btns button { white-space: nowrap; }
#psaRoot button.psa-armed { background: var(--status-danger); border-color: var(--status-danger); color: #fff; }
#psaRoot .psa-add { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; margin-top: 1rem; }
#psaRoot .psa-add select { flex: 1; min-width: 200px; width: auto; }
`));
  }

  function build() {
    const root = $('psaRoot');
    if (!root || built) return;
    built = true;
    css();
    root.textContent = '';
    root.appendChild(h('div', { class: 'card card-accent-red' },
      h('h2', { style: 'margin-top:0;' }, 'Send a PSA'),
      h('p', { class: 'muted', style: 'font-size:0.85rem;margin:0 0 1rem;' },
        'Send a PSA to the show while a song is playing, in any viewer mode. ',
        h('b', {}, 'Play now'), ' cuts in right away, and the song it interrupted carries on from where it stopped (if a visitor’s request is playing, the PSA plays right after it instead). ',
        h('b', {}, 'Play next'), ' plays it when the current song ends. Votes and requests wait and play after the PSA. ',
        'A PSA has to be in the playlist your show player takes requests from (the Remote Playlist). Each button asks for a second tap.'),
      h('div', { class: 'psa-status', id: 'psaStatus', role: 'status', 'aria-live': 'polite' }),
      h('div', { class: 'psa-list', id: 'psaList' }),
      h('div', { class: 'psa-add' },
        h('label', { for: 'psaAddSel', style: 'margin:0;' }, 'Mark a sequence as a PSA:'),
        h('select', { id: 'psaAddSel' }),
        h('button', { type: 'button', class: 'secondary', id: 'psaAddBtn', onclick: addPsa }, 'Add')),
      h('p', { class: 'muted', style: 'font-size:0.8rem;margin:0.5rem 0 0;' },
        'PSAs never show on the viewer page and can’t be voted for or requested. You can also mark them with the PSA switch on the Sequences page.')));
  }

  function statusBox() {
    const box = $('psaStatus');
    if (!box) return;
    const st = data.status || {};
    let level = '', text = '', cancel = false;
    if (st.pending) {
      const w = st.pending.when === 'now' ? 'Play now' : 'Play next';
      text = st.pending.stage === 'sent'
        ? '“' + st.pending.title + '” (' + w + ') was sent to your show player' + (st.pending.when === 'next' ? '; it plays when the current song ends.'
          : st.pending.afterRequest ? '. A viewer’s request is playing, so it plays right after that song. No need to press again.'
          : '; waiting for it to start.')
        : 'Sending “' + st.pending.title + '” (' + w + ') to your show player…';
      level = 'warn'; cancel = true;
    } else if (note) {
      text = note.text; level = note.bad ? 'bad' : 'ok';
    } else if (st.last && Date.now() - st.last.at < 10 * 60 * 1000) {
      const t = new Date(st.last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      if (st.last.result === 'started') { text = '“' + st.last.title + '” started at ' + t + '.'; level = 'ok'; }
      else if (st.last.result === 'failed') { text = '“' + st.last.title + '” didn’t play: ' + st.last.reason; level = 'bad'; }
      else { text = st.last.reason; level = ''; }
    } else if (st.support && st.support.ok === false) {
      text = 'Play now and Play next need ' + st.support.need + ' or newer. Update it to use them.'; level = 'warn';
    } else if (!st.showPlaying) {
      text = 'The show isn’t playing right now. PSAs can be sent while a song is playing.'; level = '';
    } else {
      text = 'The show is playing. Pick a PSA below.'; level = '';
    }
    box.setAttribute('data-level', level);
    box.textContent = '';
    box.appendChild(h('span', { class: 'psa-status-text' }, text));
    if (cancel) box.appendChild(h('button', { type: 'button', class: 'secondary', onclick: cancelPending }, 'Cancel'));
  }

  function btn(name, when, disabled) {
    const key = when + '|' + name;
    const isArmed = armed === key;
    const label = isArmed ? (when === 'now' ? 'Tap again to play now' : 'Tap again to play next') : (when === 'now' ? 'Play now' : 'Play next');
    return h('button', { type: 'button', class: (when === 'now' ? '' : 'secondary') + (isArmed ? ' psa-armed' : ''), disabled: disabled || busy,
      onclick: () => press(name, when) }, label);
  }

  function renderList() {
    const list = $('psaList');
    if (!list) return;
    const st = data.status || {};
    const cannot = !st.showPlaying || (st.support && st.support.ok === false);
    list.textContent = '';
    const usable = data.psas.filter(p => p.active !== 0);
    if (data.psas.length) {
      list.appendChild(h('div', { class: 'psa-row psa-any' },
        h('div', { class: 'psa-name' }, h('b', {}, 'Any PSA'),
          h('span', { class: 'psa-meta' }, 'The one that has gone longest without playing')),
        h('div', { class: 'psa-btns' }, btn('', 'now', cannot || !usable.length), btn('', 'next', cannot || !usable.length))));
    } else {
      list.appendChild(h('div', { class: 'muted' }, 'No PSAs yet. Mark a sequence as a PSA below.'));
    }
    for (const p of data.psas) {
      const off = p.active === 0;
      const meta = [p.artist, clock(p.duration_seconds), ago(utc(p.last_played_at))].filter(Boolean).join(' · ');
      const tags = [];
      if (off) tags.push(h('span', { class: 'psa-tag' }, 'Not in your show player’s playlist'));
      if (!off && p.visible === 0) tags.push(h('span', { class: 'psa-tag', title: 'Turned off with the Visible switch on the Sequences page. You can still send it from here.' }, 'Automatic PSAs skip it (Visible is off)'));
      list.appendChild(h('div', { class: 'psa-row' + (off ? ' psa-off' : '') },
        h('div', { class: 'psa-name' }, h('b', {}, title(p)), h('span', { class: 'psa-meta' }, meta), h('div', {}, tags)),
        h('div', { class: 'psa-btns' }, btn(p.name, 'now', cannot || off), btn(p.name, 'next', cannot || off),
          h('button', { type: 'button', class: 'secondary', title: 'Stop treating this sequence as a PSA', disabled: busy, onclick: () => setPsa(p.id, false) }, 'Remove'))));
    }
  }

  function renderAdd() {
    const sel = $('psaAddSel');
    if (!sel) return;
    const keep = sel.value;
    const options = allSeqs.filter(s => !s.is_psa).sort((a, b) => title(a).localeCompare(title(b)));
    const sig = options.map(s => s.id).join(',');
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;
    sel.textContent = '';
    if (!options.length) sel.appendChild(h('option', { value: '' }, 'No other sequences'));
    for (const s of options) sel.appendChild(h('option', { value: String(s.id) }, title(s) + (s.active === 0 ? ' (not in playlist)' : '')));
    if (keep && options.some(s => String(s.id) === keep)) sel.value = keep;
    $('psaAddBtn').disabled = !options.length;
  }

  function render() {
    build();
    statusBox();
    renderList();
    renderAdd();
  }

  async function load() {
    const r = await call('/psas');
    if (r.ok && r.data) data = r.data;
    render();
  }
  async function loadSeqs() {
    const r = await call('/sequences');
    if (r.ok && Array.isArray(r.data)) allSeqs = r.data;
    renderAdd();
  }

  function disarm() { armed = null; clearTimeout(armTimer); }
  async function press(name, when) {
    const key = when + '|' + name;
    if (armed !== key) {
      armed = key; note = null;
      clearTimeout(armTimer);
      armTimer = setTimeout(() => { armed = null; render(); }, ARM_MS);
      return render();
    }
    disarm();
    busy = true; render();
    const r = await call('/psas/play', { method: 'POST', body: { name, when } });
    busy = false;
    if (r.data && r.data.status) data.status = r.data.status;
    note = r.ok ? null : { text: (r.data && r.data.error) || 'That didn’t work. Try again.', bad: true };
    if (note) setTimeout(() => { note = null; render(); }, 15000);
    render();
  }
  async function cancelPending() {
    const r = await call('/psas/cancel', { method: 'POST', body: {} });
    if (r.data && r.data.status) data.status = r.data.status;
    render();
  }
  async function setPsa(id, on) {
    busy = true; render();
    const r = await call('/sequences/' + encodeURIComponent(id), { method: 'PUT', body: { is_psa: on ? 1 : 0 } });
    busy = false;
    if (!r.ok) note = { text: 'That didn’t save. Try again.', bad: true };
    await Promise.all([load(), loadSeqs()]);
    if (typeof window.loadSequences === 'function') { try { window.loadSequences(); } catch (_) {} }
  }
  function addPsa() {
    const v = $('psaAddSel') && $('psaAddSel').value;
    if (v) setPsa(v, true);
  }

  let socketHooked = false;
  function hookSocket() {
    const s = window.__showpilotSocket;
    if (socketHooked || !s) return;
    socketHooked = true;
    s.on('psaNow', (st) => { if (st && timer) { data.status = st; if (st.pending || (st.last && st.last.result)) note = null; render(); } });
    s.on('sequencesSynced', () => { if (timer) { load(); loadSeqs(); } });
  }

  function open() {
    build();
    hookSocket();
    load(); loadSeqs();
    clearInterval(timer);
    timer = setInterval(() => { hookSocket(); if (!document.hidden) load(); }, POLL_MS);
  }
  function close() { clearInterval(timer); timer = null; disarm(); }

  window.SPPsas = { open, close };
})();
