// Settings → Home Assistant (v0.33.288-beta.22+).
//
// Makes and deletes the keys the ShowPilot Home Assistant integration
// (github.com/ShowPilotFPP/showpilot-ha) signs in with.
//
//   SPHomeAssistant.open()   the page was shown
//
// Server: GET /api/admin/integrations, POST /keys, DELETE /keys/:id
// (lib/integrations.js). Everything visible is built with textContent.
(function () {
  'use strict';
  const REPO = 'https://github.com/ShowPilotFPP/showpilot-ha';
  let keys = [];
  let fresh = null;     // { id, key } just made; shown until the page is left
  let note = null;      // { text, bad }
  let timer = null;

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
    return e;
  }
  async function call(path, method, body) {
    try {
      const r = await fetch('/api/admin/integrations' + path, {
        method: method || 'GET', credentials: 'include',
        headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
      });
      let d = null;
      try { d = await r.json(); } catch (_) { /* not JSON */ }
      return { ok: r.ok, data: d || {} };
    } catch (_) { return { ok: false, data: {} }; }
  }
  function ago(iso) {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 90) return 'just now';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    if (s < 129600) return Math.round(s / 3600) + ' hours ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function copy(text, btn) {
    const done = (ok) => { btn.textContent = ok ? '✓ Copied' : 'Select it and copy'; setTimeout(() => { btn.textContent = 'Copy'; }, 2500); };
    const old = () => {   // plain-HTTP pages have no clipboard API
      const t = h('textarea', { style: 'position: fixed; opacity: 0;' });
      t.value = text; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (_) { /* refused */ }
      t.remove(); done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), old); else old();
  }
  function valueRow(id, label, value) {
    const btn = h('button', { type: 'button', class: 'secondary', onclick: () => copy(value, btn) }, 'Copy');
    return h('div', { style: 'margin: 0 0 0.6rem;' },
      h('div', { class: 'muted', style: 'font-size: 0.8rem; margin: 0 0 0.2rem;' }, label),
      h('div', { class: 'row', style: 'gap: 0.5rem; align-items: center; flex-wrap: wrap;' },
        h('code', { id, style: 'overflow-wrap: anywhere; user-select: all;' }, value), btn));
  }

  async function make() {
    const name = document.getElementById('haKeyName').value.trim();
    const r = await call('/keys', 'POST', { name });
    if (!r.ok) { note = { text: r.data.error || 'Could not make a key. Try again.', bad: true }; return render(); }
    fresh = { id: r.data.id, key: r.data.key }; note = null;
    document.getElementById('haKeyName').value = 'Home Assistant';
    await load();
  }
  async function remove(k) {
    const yes = await window.showConfirm('Home Assistant can’t connect with “' + k.name + '” any more once it’s deleted. You can make a new key any time.',
      { title: 'Delete this key?', okLabel: 'Delete', danger: true });
    if (!yes) return;
    const r = await call('/keys/' + k.id, 'DELETE');
    note = r.ok ? { text: 'Deleted “' + k.name + '”.' } : { text: r.data.error || 'Could not delete the key. Try again.', bad: true };
    if (r.ok && fresh && fresh.id === k.id) fresh = null;
    await load();
  }

  function render() {
    const root = document.getElementById('haRoot');
    if (!root) return;
    const typed = (document.getElementById('haKeyName') || {}).value;
    const name = h('input', { type: 'text', id: 'haKeyName', maxlength: '60', style: 'max-width: 260px;' });
    name.value = typed === undefined ? 'Home Assistant' : typed;
    const addr = location.origin;
    root.replaceChildren(...[
      h('h3', { style: 'margin: 0 0 0.25rem;' }, 'Home Assistant'),
      h('p', { class: 'muted', style: 'font-size: 0.85rem; margin: 0 0 1rem;' },
        'See your show in Home Assistant, start automations from it, and change the viewer page from an automation. It needs the ',
        h('a', { class: 'sp-page-link', href: REPO, target: '_blank', rel: 'noopener noreferrer' }, 'ShowPilot integration'), ' in Home Assistant.'),

      fresh && h('div', { id: 'haFresh', style: 'border: 1px solid var(--border); border-left: 4px solid var(--status-success); border-radius: 6px; background: var(--surface-elevated); padding: 0.8rem 1rem; margin: 0 0 1rem;' },
        h('div', { style: 'font-weight: 600; margin: 0 0 0.5rem;' }, 'Enter these in Home Assistant'),
        valueRow('haAddress', 'ShowPilot address', addr),
        valueRow('haNewKey', 'Key', fresh.key),
        h('div', { class: 'muted', style: 'font-size: 0.8rem;' }, 'Copy the key now. It isn’t shown again after you leave this page.')),

      h('h3', { style: 'margin: 1rem 0 0.5rem;' }, 'Keys'),
      keys.length
        ? h('table', { id: 'haKeys', style: 'width: 100%; max-width: 640px;' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Last used'), h('th', {}))),
          h('tbody', {}, keys.map((k) => h('tr', {},
            h('td', {}, k.name),
            h('td', { class: 'muted' }, k.lastUsedAt ? ago(k.lastUsedAt) : 'never'),
            h('td', { style: 'text-align: right;' }, h('button', { type: 'button', class: 'danger', onclick: () => remove(k) }, 'Delete'))))))
        : h('p', { class: 'muted', id: 'haNoKeys', style: 'font-size: 0.85rem; margin: 0 0 0.5rem;' }, 'No keys yet.'),
      h('div', { style: 'margin-top: 0.75rem;' },
        h('label', { for: 'haKeyName' }, 'Name for a new key'),
        h('div', { class: 'row', style: 'gap: 0.5rem; align-items: center; flex-wrap: wrap;' },
          name, h('button', { type: 'button', id: 'haMake', onclick: make }, 'Make a key'))),
      note && h('p', { id: 'haNote', style: 'font-size: 0.85rem; margin: 0.6rem 0 0; color: ' + (note.bad ? 'var(--status-error)' : 'var(--status-success)') + ';' }, note.text),
      h('p', { class: 'muted', style: 'font-size: 0.8rem; margin: 1rem 0 0;' },
        'A key can read the show’s status and change the live viewer page. It can’t open the admin or control the show player.'),
    ].filter(Boolean));
  }
  async function load() {
    const r = await call('');
    if (r.ok) keys = r.data.keys || []; else note = { text: 'Could not load the keys.', bad: true };
    render();
  }
  const visible = () => { const el = document.getElementById('haRoot'); return !!(el && el.offsetParent); };
  function open() {
    fresh = null; note = null;
    load();
    // Keep "Last used" current while the page is open, without disturbing typing.
    clearInterval(timer);
    timer = setInterval(() => {
      if (!visible()) { clearInterval(timer); fresh = null; return; }
      if (document.activeElement && document.activeElement.id === 'haKeyName') return;
      if (String(window.getSelection && window.getSelection())) return;
      load();
    }, 10000);
  }
  window.SPHomeAssistant = { open };
})();
