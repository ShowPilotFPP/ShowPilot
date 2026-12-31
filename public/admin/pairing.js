// Connecting a show player from the admin (lib/pairing.js):
//   - a pop-up when one asks to connect, wherever you are in the admin
//   - "Make a setup code" on the FPP plugin page
//   SPPairing.start()             begin watching (after sign-in)
//   SPPairing.watch(fn)           fn(status) on every change; returns "stop".
//                                 While someone watches, no pop-up: they show it.
//   SPPairing.answer(id, yes), SPPairing.makeCode(), SPPairing.codeBox(status)
// Everything visible is built with textContent: names come from the network.
(function () {
  'use strict';
  let last = null, timer = null, popup = null;
  const watchers = new Set();

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
    return e;
  }
  async function call(path, method) {
    try {
      const r = await fetch('/api/admin/pairing' + path, { method: method || 'GET', credentials: 'include' });
      const d = await r.json().catch(() => null);
      return { ok: r.ok, status: r.status, data: d || {} };
    } catch (_) { return { ok: false, status: 0, data: {} }; }
  }
  const signedIn = () => { const v = document.getElementById('appView'); return v && !v.classList.contains('hidden'); };
  function got(d) { last = d; watchers.forEach((f) => f(d)); showPopup(); renderCard(); }

  async function poll() {
    clearTimeout(timer);
    if (signedIn() && !document.hidden) {
      const r = await call('');
      if (r.ok) got(r.data);
      else if (r.status === 404) return;   // hosted or demo: nothing to watch
    }
    timer = setTimeout(poll, watchers.size || popup ? 1500 : 4000);
  }
  async function answer(id, yes) {
    const r = await call('/requests/' + encodeURIComponent(id) + '/' + (yes ? 'approve' : 'deny'), 'POST');
    if (r.ok) got(r.data); else { poll(); if (window.showAlert) window.showAlert(r.data.error || 'That didn’t work. Try again.'); }
    return r.ok;
  }
  async function makeCode() { const r = await call('/code', 'POST'); if (r.ok) got(r.data); return r; }

  const waiting = (d) => ((d && d.requests) || []).filter((x) => x.state === 'waiting');
  function closePopup() { if (popup) { popup.el.remove(); popup = null; } }
  function showPopup() {
    const x = watchers.size ? null : waiting(last)[0];
    if (!x || !signedIn()) return closePopup();
    if (popup && popup.id === x.id) return;
    closePopup();
    const no = h('button', { type: 'button', class: 'secondary', onclick: () => answer(x.id, false) }, 'Not mine');
    const el = h('div', { class: 'sp-modal-backdrop' }, h('div', { class: 'spw-ask', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'spwAskT', 'aria-describedby': 'spwAskD' },
      h('h2', { id: 'spwAskT' }, '“' + x.name + '” wants to connect'),
      h('div', { class: 'spw-number' }, x.number),
      h('p', { id: 'spwAskD' }, 'Approve it only if you just pressed Connect in FPP and it shows this number. It will be able to control your show.'),
      h('p', { class: 'spw-small' }, 'From ' + x.ip + ' on your network'),
      h('div', { class: 'spw-row' }, no, h('button', { type: 'button', onclick: () => answer(x.id, true) }, 'Approve'))));
    popup = { id: x.id, el };
    document.body.appendChild(el);
    no.focus();   // not Approve: a stray Enter must never let something in
  }

  function codeBox(d) {
    const c = d && d.code;
    if (c && c.usedBy) return h('p', { class: 'spw-good', role: 'status' }, '✓ “' + c.usedBy + '” used the code and is connecting.');
    if (!c) return null;
    const m = Math.ceil(c.secondsLeft / 60);
    return h('div', { class: 'spw-code' }, h('div', { class: 'spw-number' }, c.value),
      h('p', {}, 'In FPP, open Content Setup, then ShowPilot, and type this under “Use a setup code”. It works once, for ' + m + ' more minute' + (m === 1 ? '' : 's') + '.'));
  }
  function renderCard() {
    const root = document.getElementById('pairingCard');
    if (!root || !last) return;
    const key = JSON.stringify(last.code && [last.code.value, last.code.usedBy, Math.ceil(last.code.secondsLeft / 60)]);
    if (root.dataset.key === key) return;
    root.dataset.key = key;
    root.replaceChildren(
      h('h2', {}, 'Connect FPP'),
      h('p', { class: 'muted' }, 'With the plugin installed, open Content Setup, then ShowPilot in FPP and press Find ShowPilot. Then approve it here. Nothing to copy.'),
      codeBox(last) || '',
      h('div', { class: 'spw-row spw-left' },
        h('button', { type: 'button', class: 'secondary', id: 'pairingMakeCode', onclick: makeCode }, last.code && !last.code.usedBy ? 'Make a new code' : 'Make a setup code'),
        h('button', { type: 'button', class: 'secondary', onclick: () => window.SPSetup && window.SPSetup.open() }, 'Open the setup wizard')),
      h('p', { class: 'muted' }, 'Use a setup code when FPP can’t find ShowPilot, or ShowPilot runs somewhere else.'));
    root.style.display = '';
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden && timer) poll(); });
  window.SPPairing = { start() { if (!timer) poll(); }, watch(f) { watchers.add(f); closePopup(); if (last) f(last); poll(); return () => { watchers.delete(f); showPopup(); }; }, answer, makeCode, codeBox, waiting, h };
})();
