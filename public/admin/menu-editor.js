// ShowPilot admin — the menu you arrange yourself (v0.33.291-beta.7+).
//
// "Customize menu", at the bottom of the menu in the standard layout, turns
// the menu into an editable list (drag, rename, remove, groups) next to a
// list of everything that can go in it: pages, single sub-pages ("parts"),
// a few controls, and your own links. Changes save as you go, on the
// signed-in user only (SPPrefs 'sp_menu').
//
// Ids in a saved menu:
//   dashboard, fpp, … cockpit   a page
//   part:<sub-page id>          one sub-page (the page's own .sub-tab)
//   do:<name>                   a control (ACTIONS below)
//   link:<random>               the user's own link
//
// Saved as { v:1, g:[[group name,[ids]]], n:{id:name}, l:{id:[name,url]},
// off:[pages taken out] }, or nothing while it's the standard menu, so the
// standard one can change in an update. A page that is in neither the groups
// nor `off` is newer than the saved menu and is put in where it belongs.
//
// The page buttons are the ones ui-new.js made. Pages that aren't in the
// menu are kept in #spmPark, out of sight, so the scripts that update their
// badges and names keep working and they come back as they were.
//
//   SPMenu.start({ groups })   called by ui-studio.js, after its own changes
(function () {
  'use strict';
  const KEY = 'sp_menu', MAX = { groups: 20, items: 80, links: 20, name: 40, url: 500, saved: 19000 };
  const DOC = 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5', BOLT = 'M13 3L5 14h6l-1 7 8-11h-6z';
  const LINK = 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1';
  const X = 'M6 6l12 12M18 6L6 18', PEN = 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4';
  const ACTIONS = {
    'do:open': { label: 'Open viewer page', href: '/' },
    'do:control': { label: 'Viewer control', state: true, run: () => window.toggleViewerControl() },
    'do:votes': { label: 'Reset votes', run: () => window.resetVotes() },      // these three ask first
    'do:race': { label: 'Reset race', run: () => window.resetRace() },
    'do:purge': { label: 'Purge queue', run: () => window.purgeQueue() },
  };
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
  const icon = (d, n) => '<svg width="' + (n || 20) + '" height="' + (n || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (n ? 2.2 : 1.8) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>';
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  let nav, park, standard = [], pages = new Map();
  let S = null;                 // { groups: [{ name, items }], names, links }
  let editing = false, panel = null, list = null, sel = null, past = [], query = '', at = { tab: '', sub: '' };

  // ---------- What can be in the menu ----------
  const partTab = (id) => {
    const t = document.querySelector('.sub-tab[data-subtab="' + CSS.escape(id.slice(5)) + '"]');
    const pane = t && t.closest('.tab-pane[data-pane]');
    return pane && pages.has(pane.dataset.pane) ? { t, page: pane.dataset.pane } : null;
  };
  const allParts = () => [...document.querySelectorAll('.tab-pane[data-pane] .sub-tabs .sub-tab[data-subtab]')].map(t => 'part:' + t.dataset.subtab).filter(partTab);
  const exists = (id, links) => pages.has(id) || own(ACTIONS, id) || own(links, id) || (/^part:/.test(id) && !!partTab(id));
  const goodUrl = (u) => {
    if (typeof u !== 'string' || u.length > MAX.url) return '';
    try { const x = new URL(u.trim()); return /^https?:$/.test(x.protocol) && x.hostname ? x.href : ''; } catch (_) { return ''; }
  };
  const ownLabel = (id) => {
    if (pages.has(id)) { const l = pages.get(id).querySelector('.spn-label'); return l ? l.textContent.trim() : id; }
    if (own(ACTIONS, id)) return ACTIONS[id].label;
    if (own(S.links, id)) return S.links[id].name;
    const p = partTab(id); return p ? p.t.textContent.trim() : id;
  };
  const labelOf = (id) => S.names[id] || ownLabel(id);
  const iconOf = (id) => {
    if (pages.has(id)) { const s = pages.get(id).querySelector('svg'); return s ? s.outerHTML : icon(DOC); }
    return icon(own(ACTIONS, id) ? BOLT : own(S.links, id) ? LINK : DOC);
  };
  const hostedOnly = (id) => { const p = /^part:/.test(id) && partTab(id); return p && p.t.hasAttribute('data-hosted-hide') ? ' data-hosted-hide' : ''; };

  // ---------- The saved menu ----------
  const standardGroups = () => {
    const seen = new Set();
    const g = standard.map(([name, ids]) => ({ name, items: ids.filter(id => pages.has(id) && !seen.has(id) && seen.add(id)) })).filter(x => x.items.length);
    pages.forEach((_, id) => { if (!seen.has(id)) g[g.length - 1].items.push(id); });
    return g;
  };
  // Where something goes when it's added: a page next to its usual
  // neighbours, a sub-page after its page, anything else at the end.
  function place(groups, id) {
    if (!groups.length) groups.push({ name: 'Menu', items: [] });
    const p = /^part:/.test(id) && partTab(id);
    const std = p ? [p.page] : (standardGroups().find(g => g.items.includes(id)) || { items: [] }).items;
    const before = p ? std : std.slice(0, std.indexOf(id)).reverse();
    for (const n of before) for (const g of groups) { const i = g.items.indexOf(n); if (i >= 0) { g.items.splice(i + 1, 0, id); return; } }
    for (const n of std.slice(std.indexOf(id) + 1)) for (const g of groups) { const i = g.items.indexOf(n); if (i >= 0) { g.items.splice(i, 0, id); return; } }
    groups[groups.length - 1].items.push(id);
  }
  function read(raw) {
    let o = null;
    try { o = JSON.parse(raw || 'null'); } catch (_) { o = null; }
    if (!o || typeof o !== 'object' || !Array.isArray(o.g)) return { groups: standardGroups(), names: {}, links: {} };
    const links = {}, names = {}, seen = new Set();
    const text = (v) => (typeof v === 'string' ? v.slice(0, MAX.name) : '');
    Object.entries(o.l && typeof o.l === 'object' ? o.l : {}).slice(0, MAX.links).forEach(([id, v]) => {
      const url = Array.isArray(v) && goodUrl(v[1]);
      if (/^link:[a-z0-9]{1,20}$/.test(id) && url) links[id] = { name: text(v[0]) || url, url };
    });
    const groups = o.g.slice(0, MAX.groups).filter(Array.isArray).map(([name, items]) => ({
      name: text(name),
      items: (Array.isArray(items) ? items : []).filter(id => typeof id === 'string' && !seen.has(id) && seen.size < MAX.items && exists(id, links) && seen.add(id)),
    }));
    Object.entries(o.n && typeof o.n === 'object' ? o.n : {}).forEach(([id, v]) => { if (exists(id, links) && !own(links, id) && text(v).trim()) names[id] = text(v); });
    const off = new Set(Array.isArray(o.off) ? o.off : []);
    pages.forEach((_, id) => { if (!seen.has(id) && !off.has(id)) place(groups, id); });
    return { groups, names, links };
  }
  function write() {
    const inMenu = new Set(S.groups.flatMap(g => g.items));
    if (JSON.stringify(S.groups) === JSON.stringify(standardGroups()) && !Object.keys(S.names).length && !Object.keys(S.links).length) return null;
    return JSON.stringify({ v: 1, g: S.groups.map(g => [g.name, g.items]), n: S.names,
      l: Object.fromEntries(Object.entries(S.links).map(([id, x]) => [id, [x.name, x.url]])), off: [...pages.keys()].filter(id => !inMenu.has(id)) });
  }
  function save() { SPPrefs.set(KEY, write()); }

  // ---------- The menu itself ----------
  function closeDrawer() {
    document.body.classList.remove('spn-drawer-open');
    const b = document.getElementById('spnMenuBtn'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  function openPart(id) {
    const p = partTab(id);
    if (!p) return;
    window.switchMainTab(p.page);
    p.t.click();                 // the page's own tab, so whatever it starts, starts
  }
  function itemFor(id) {
    if (pages.has(id)) {
      const b = pages.get(id), old = b.querySelector('.spm-name');
      if (old) old.remove();
      b.classList.toggle('spm-renamed', !!S.names[id]);
      if (S.names[id]) { const n = el('<span class="spm-name"></span>'); n.textContent = S.names[id]; b.querySelector('.spn-label').after(n); }
      b.title = labelOf(id);
      return b;
    }
    const a = ACTIONS[id], link = S.links[id], href = link ? link.url : a && a.href;
    const inside = iconOf(id) + '<span class="spn-label">' + esc(labelOf(id)) + '</span>';
    if (href) {
      const n = el('<a class="spn-item" target="_blank" rel="noopener noreferrer" data-menu="' + esc(id) + '" href="' + esc(href) + '" title="' + esc(labelOf(id)) + ' (opens in a new tab)">' + inside + '<span class="spm-out" aria-hidden="true">↗</span></a>');
      n.addEventListener('click', closeDrawer);
      return n;
    }
    const b = el('<button type="button" class="spn-item" data-menu="' + esc(id) + '"' + hostedOnly(id) + ' title="' + esc(labelOf(id)) + '">' + inside + (a && a.state ? '<span class="spm-state"></span>' : '') + '</button>');
    b.addEventListener('click', async () => {
      closeDrawer();
      if (!a) return openPart(id);
      if (b.disabled) return;
      b.disabled = true;
      try { await a.run(); } finally { b.disabled = false; }
    });
    return b;
  }
  function showControl() {
    const pill = document.getElementById('modePill');
    const on = !!pill && !/\boff\b/.test(pill.className);
    nav.querySelectorAll('.spm-state').forEach(s => { s.textContent = on ? 'On' : 'Off'; s.parentNode.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  }
  // A sub-page in the menu is marked instead of its page while it's open.
  function mark() {
    if (editing) return;
    const id = 'part:' + at.sub;
    const part = at.sub ? [...nav.querySelectorAll('[data-menu]')].find(b => b.dataset.menu === id) : null;
    nav.querySelectorAll('[data-menu]').forEach(b => { if (b === part) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    pages.forEach((b, tab) => { if (!b.dataset.tab) return; if (tab === at.tab && !part) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  }
  function draw() {
    pages.forEach(b => park.appendChild(b));
    nav.textContent = '';
    let rows = 0;
    S.groups.forEach(g => {
      if (!g.items.length) return;
      if (g.name.trim()) { const h = el('<div class="sps-group"></div>'); h.textContent = g.name; nav.appendChild(h); }
      else if (rows) nav.appendChild(el('<div class="spm-gap" aria-hidden="true"></div>'));
      g.items.forEach(id => { nav.appendChild(itemFor(id)); rows++; });
    });
    nav.style.setProperty('--spm-rows', Math.max(18, rows));
    showControl(); mark();
  }

  // ---------- Changing it ----------
  const say = (t, bad) => { const s = panel && panel.querySelector('#spmSaid'); if (s) { s.textContent = t; s.classList.toggle('bad', !!bad); } };
  function keepPast() { past.push(JSON.stringify(S)); if (past.length > 50) past.shift(); }
  function change(fn, said) {
    const was = JSON.stringify(S);
    fn();
    const now = JSON.stringify(S);
    if (now === was) return drawEdit();
    if ((write() || '').length > MAX.saved) { S = JSON.parse(was); drawEdit(); return say('That’s more than one menu can hold. Remove something first.', true); }
    past.push(was); if (past.length > 50) past.shift();
    save(); drawEdit();
    if (said) say(said);
  }
  const takeOut = (id) => S.groups.forEach(g => { g.items = g.items.filter(x => x !== id); });
  const groupOf = (id) => S.groups.findIndex(g => g.items.includes(id));
  function step(id, by) {
    change(() => {
      const gi = groupOf(id), g = S.groups[gi], i = g.items.indexOf(id), j = i + by;
      if (j >= 0 && j < g.items.length) { g.items.splice(i, 1); g.items.splice(j, 0, id); return; }
      const to = S.groups[gi + by];
      if (!to) return;
      g.items.splice(i, 1);
      if (by < 0) to.items.push(id); else to.items.unshift(id);
    });
  }
  function shiftGroup(gi, by) {
    if (gi + by < 0 || gi + by >= S.groups.length) return;
    change(() => { const [x] = S.groups.splice(gi, 1); S.groups.splice(gi + by, 0, x); });
  }
  // Alt+↑ / Alt+↓ moves the row or group that has the focus.
  function moveKey(e) {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const by = e.key === 'ArrowUp' ? -1 : 1, row = e.target.closest('.spm-row'), gh = e.target.closest('.spm-gh');
    if (!row && !gh) return;
    e.preventDefault();
    const key = e.target.dataset.f;
    if (row) { step(row.dataset.id, by); focus(key); return; }
    const gi = Number(gh.parentNode.dataset.g), to = Math.max(0, Math.min(S.groups.length - 1, gi + by));
    shiftGroup(gi, by);
    focus('g' + to + ':name');
  }
  function toggle(id) {
    if (groupOf(id) >= 0) return change(() => takeOut(id), labelOf(id) + ' removed');
    if (S.groups.reduce((n, g) => n + g.items.length, 0) >= MAX.items) return say('The menu is full. Remove something first.', true);
    change(() => place(S.groups, id), labelOf(id) + ' added');
    const row = [...list.querySelectorAll('.spm-row')].find(r => r.dataset.id === id);
    if (row) { row.classList.add('spm-new'); if (!inDrawer()) row.scrollIntoView({ block: 'nearest' }); }
  }
  // Typing: one undo for the whole edit, and no redraw under the cursor.
  function typing(input, put) {
    let kept = false;
    input.addEventListener('input', () => { if (!kept) { keepPast(); kept = true; } put(input.value); save(); undoState(); });
    input.addEventListener('blur', () => { kept = false; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); if (sel) { sel = null; drawEdit(); } } });
  }
  function undoState() { const u = panel.querySelector('#spmUndo'); u.disabled = !past.length; }

  // ---------- The editor ----------
  const inDrawer = () => document.body.classList.contains('spn-drawer');
  const small = (key, d, label, title) => '<button type="button" class="spm-b" data-f="' + esc(key) + '" aria-label="' + esc(label) + '" title="' + esc(title) + '">' + icon(d, 14) + '</button>';
  const GRIP = '<span class="spm-grip" title="Drag to move"><svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg></span>';
  function drawList() {
    list.textContent = '';
    const on = (root, key, fn) => { const b = [...root.querySelectorAll('[data-f]')].find(x => x.dataset.f === key); if (b) b.addEventListener('click', fn); };
    S.groups.forEach((g, gi) => {
      const name = g.name || 'this group';
      // Groups move by dragging their heading too (beta.14: no more ↑ ↓
      // buttons); from the keyboard, Alt+↑ / Alt+↓ in the name.
      const box = el('<div class="spm-g" data-g="' + gi + '"><div class="spm-gh" title="Drag to move the group">' + GRIP + '<input class="spm-gn" data-f="g' + gi + ':name" maxlength="' + MAX.name + '" aria-label="Group name (Alt+Up or Alt+Down moves it)" placeholder="No heading" value="' + esc(g.name) + '">' +
        small('g' + gi + ':x', X, 'Remove the group ' + name, 'Remove group') + '</div></div>');
      typing(box.querySelector('.spm-gn'), v => { g.name = v; });
      on(box, 'g' + gi + ':x', () => change(() => S.groups.splice(gi, 1), 'Group removed. What was in it is in the list, to add back.'));
      g.items.forEach(id => {
        const label = labelOf(id), open = sel === id;
        const row = el('<div class="spm-row" data-id="' + esc(id) + '"' + hostedOnly(id) + '>' + GRIP + '<span class="spm-i">' + iconOf(id) + '</span>' +
          (open ? '<input class="spm-in" data-f="' + esc(id) + ':name" maxlength="' + MAX.name + '" aria-label="Name in the menu (Alt+Up or Alt+Down moves it)" placeholder="' + esc(ownLabel(id)) + '" value="' + esc(label) + '">'
            : '<button type="button" class="spm-n" data-f="' + esc(id) + ':pick" title="Click to rename, drag to move" aria-label="' + esc(label) + ' (Alt+Up or Alt+Down moves it)">' + esc(label) + '</button>') +
          small(id + ':x', X, 'Remove ' + label + ' from the menu', 'Remove from menu') + '</div>');
        const input = row.querySelector('.spm-in');
        if (input) typing(input, v => {
          if (own(S.links, id)) { if (v.trim()) S.links[id].name = v; }
          else if (!v.trim() || v.trim() === ownLabel(id)) delete S.names[id]; else S.names[id] = v;
        });
        on(row, id + ':pick', () => { sel = id; drawEdit(); focus(id + ':name'); });
        on(row, id + ':x', () => { if (sel === id) sel = null; change(() => takeOut(id), label + ' removed'); });
        box.appendChild(row);
      });
      if (!g.items.length) box.appendChild(el('<div class="spm-empty">Drag something here</div>'));
      list.appendChild(box);
    });
    const add = el('<button type="button" class="spm-addg" data-f="addg">+ Add a group</button>');
    add.disabled = S.groups.length >= MAX.groups;
    add.addEventListener('click', () => { change(() => S.groups.push({ name: 'New group', items: [] })); focus('g' + (S.groups.length - 1) + ':name', true); });
    list.appendChild(add);
  }
  function drawLibrary() {
    const root = panel.querySelector('#spmLib'), q = query.trim().toLowerCase();
    root.textContent = '';
    const sections = [['Pages', [...pages.keys()]], ['Straight to one part', allParts()], ['Controls', Object.keys(ACTIONS)], ['Your links', Object.keys(S.links)]];
    sections.forEach(([title, ids]) => {
      const p = (id) => (/^part:/.test(id) ? ownLabel(partTab(id).page) : own(S.links, id) ? S.links[id].url.replace(/^https?:\/\/|\/$/g, '') : '');
      const hits = ids.filter(id => !q || (ownLabel(id) + ' ' + labelOf(id) + ' ' + p(id)).toLowerCase().includes(q));
      if (!hits.length) return;
      const sec = el('<section><h2>' + esc(title) + '</h2><div class="spm-cards"></div></section>');
      hits.forEach(id => {
        const used = groupOf(id) >= 0, sub = p(id);
        const wrap = el('<div class="spm-cardwrap"' + hostedOnly(id) + '><button type="button" class="spm-card' + (used ? ' used' : '') + '" data-id="' + esc(id) + '" data-f="lib:' + esc(id) + '" aria-pressed="' + used + '"><span class="spm-i">' + iconOf(id) + '</span><span class="spm-t">' + esc(ownLabel(id)) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span><span class="spm-tag">' + (used ? 'In menu' : '+ Add') + '</span></button></div>');
        wrap.firstChild.addEventListener('click', () => toggle(id));
        if (own(S.links, id)) {
          const x = el(small('del:' + id, X, 'Delete the link ' + ownLabel(id), 'Delete link'));
          x.addEventListener('click', () => change(() => { takeOut(id); delete S.links[id]; }, 'Link deleted'));
          wrap.appendChild(x);
        }
        sec.lastChild.appendChild(wrap);
      });
      root.appendChild(sec);
    });
    if (!root.childNodes.length) root.appendChild(el('<p class="spm-p">Nothing matches that. You can add it as your own link below.</p>'));
  }
  function focus(key, select) {
    const n = [...document.querySelectorAll('#spmList [data-f], #spmPanel [data-f]')].find(x => x.dataset.f === key);
    if (n) { n.focus({ preventScroll: true }); if (select && n.select) n.select(); }
  }
  function drawEdit() {
    const a = document.activeElement, key = a && a.dataset ? a.dataset.f : '', top = nav.scrollTop;
    // On a phone the menu slides away, so there the list is on the page.
    const home = inDrawer() ? panel.querySelector('#spmHere') : nav;
    if (list.parentNode !== home) home.appendChild(list);
    drawList(); drawLibrary(); undoState();
    nav.scrollTop = top;
    if (key) focus(key);
  }
  function addLink() {
    const n = panel.querySelector('#spmLinkName'), u = panel.querySelector('#spmLinkUrl'), note = panel.querySelector('#spmLinkNote');
    const name = n.value.trim(), url = goodUrl(u.value);
    note.textContent = !name ? 'Give the link a name.' : !url ? 'The address needs to start with http:// or https://' : Object.keys(S.links).length >= MAX.links ? 'That’s the most links you can have (' + MAX.links + '). Delete one first.' : '';
    if (note.textContent) return;
    const id = 'link:' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    change(() => { S.links[id] = { name: name.slice(0, MAX.name), url }; place(S.groups, id); }, name + ' added');
    n.value = u.value = ''; n.focus();
  }

  // ---------- Dragging (mouse, pen and touch) ----------
  let drag = null, watch = null;
  function dragFrom(e) {
    if (e.button || drag) return;
    const src = e.target.closest('.spm-row, .spm-card, .spm-gh');
    if (!src || e.target.closest('input, .spm-b')) return;
    // A finger scrolls the list; it drags only by the dots.
    if (e.pointerType === 'touch' && !e.target.closest('.spm-grip')) return;
    const g = src.classList.contains('spm-gh') ? Number(src.parentNode.dataset.g) : -1;
    drag = { id: src.dataset.id, g, src: g >= 0 ? src.parentNode : src, x: e.clientX, y: e.clientY, pid: e.pointerId, ghost: null, to: null };
    window.addEventListener('pointermove', dragMove, { passive: false });
    window.addEventListener('pointerup', dragEnd);
    window.addEventListener('pointercancel', dragStop);
    window.addEventListener('keydown', dragKey, true);
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    drag.cx = e.clientX; drag.cy = e.clientY;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.ghost = el('<div class="spm-ghost"></div>'); drag.ghost.textContent = drag.g >= 0 ? (S.groups[drag.g].name || 'Group') : labelOf(drag.id);
      document.body.appendChild(drag.ghost);
      document.body.classList.add('spm-dragging');
      drag.src.classList.add('spm-moving');
      drag.timer = setInterval(dragScroll, 30);
    }
    e.preventDefault();
    aim();
  }
  function aim() {
    drag.ghost.style.transform = 'translate(' + (drag.cx + 12) + 'px,' + (drag.cy - 16) + 'px)';
    list.querySelectorAll('.spm-before, .spm-after').forEach(n => n.classList.remove('spm-before', 'spm-after'));
    drag.to = null;
    const r = list.getBoundingClientRect();
    if (drag.cx < r.left - 40 || drag.cx > r.right + 40) return;
    const boxes = [...list.querySelectorAll('.spm-g')];
    if (!boxes.length) return;
    if (drag.g >= 0) {   // a whole group: it goes before the group the pointer is above the middle of
      const others = boxes.filter(b => b !== drag.src);
      const next = others.find(b => { const r = b.getBoundingClientRect(); return drag.cy < r.top + r.height / 2; });
      drag.to = { before: next ? Number(next.dataset.g) : -1 };
      const mark = next || others[others.length - 1];
      if (mark) mark.classList.add(next ? 'spm-before' : 'spm-after');
      return;
    }
    let gi = boxes.findIndex(b => drag.cy < b.getBoundingClientRect().bottom + 4);
    if (gi < 0) gi = boxes.length - 1;
    const rows = [...boxes[gi].querySelectorAll('.spm-row')].filter(n => n.dataset.id !== drag.id && n.getClientRects().length);
    const next = rows.find(n => { const b = n.getBoundingClientRect(); return drag.cy < b.top + b.height / 2; });
    drag.to = { g: gi, before: next ? next.dataset.id : null };
    if (next) next.classList.add('spm-before'); else (rows[rows.length - 1] || boxes[gi].lastChild).classList.add('spm-after');
  }
  function dragScroll() {
    const box = inDrawer() ? document.scrollingElement : nav;
    const r = inDrawer() ? { top: 0, bottom: window.innerHeight } : nav.getBoundingClientRect();
    const by = drag.cy < r.top + 40 ? -9 : drag.cy > r.bottom - 40 ? 9 : 0;
    if (by) { box.scrollTop += by; aim(); }
  }
  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const { id, g, to, ghost } = drag;
    dragStop();
    if (!ghost) return;
    // Letting go also clicks what was picked up; that isn't a click.
    const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    window.addEventListener('click', eat, true);
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
    if (!to) return;
    if (g >= 0) {
      const moved = S.groups[g], before = to.before >= 0 ? S.groups[to.before] : null;
      if (before === moved) return;
      return change(() => { S.groups.splice(g, 1); const i = before ? S.groups.indexOf(before) : -1; S.groups.splice(i < 0 ? S.groups.length : i, 0, moved); }, (moved.name || 'Group') + ' moved');
    }
    if (groupOf(id) < 0 && S.groups.reduce((n, g) => n + g.items.length, 0) >= MAX.items) return say('The menu is full. Remove something first.', true);
    change(() => {
      takeOut(id);
      const items = S.groups[to.g].items, i = to.before ? items.indexOf(to.before) : -1;
      items.splice(i < 0 ? items.length : i, 0, id);
    }, labelOf(id) + ' moved');
  }
  function dragStop() {
    if (!drag) return;
    clearInterval(drag.timer);
    if (drag.ghost) drag.ghost.remove();
    drag.src.classList.remove('spm-moving');
    list.querySelectorAll('.spm-before, .spm-after').forEach(n => n.classList.remove('spm-before', 'spm-after'));
    document.body.classList.remove('spm-dragging');
    window.removeEventListener('pointermove', dragMove);
    window.removeEventListener('pointerup', dragEnd);
    window.removeEventListener('pointercancel', dragStop);
    window.removeEventListener('keydown', dragKey, true);
    drag = null;
  }
  function dragKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dragStop(); } }

  function edit() {
    if (editing) return;
    editing = true; sel = null; past = []; query = '';
    closeDrawer();
    pages.forEach(b => park.appendChild(b));
    nav.textContent = '';
    list = el('<div id="spmList"></div>');
    list.addEventListener('keydown', moveKey);
    panel = el('<section id="spmPanel" aria-labelledby="spmTitle">' +
      '<div class="spm-head"><div class="spm-headt"><h1 id="spmTitle" tabindex="-1">Customize your menu</h1><p class="spm-p">Drag a page or a group heading to move it (or Alt+↑ / Alt+↓). Click a name to rename it. Changes save as you go, on your sign-in only.</p></div>' +
      '<button type="button" class="spm-btn" id="spmUndo">Undo</button><button type="button" class="spm-btn" id="spmStd">Standard menu</button><button type="button" class="spm-btn spm-go" id="spmDone">Done</button></div>' +
      '<p id="spmSaid" class="spm-p" role="status"></p><div id="spmHere"></div>' +
      '<label class="spm-l spm-find">Add to your menu<input type="search" id="spmFind" placeholder="Search pages, settings and controls"></label><div id="spmLib"></div>' +
      '<section><h2>Your own link</h2><div class="spm-link"><label class="spm-l">Name<input type="text" id="spmLinkName" maxlength="' + MAX.name + '" placeholder="My FPP"></label>' +
      '<label class="spm-l spm-wide">Address<input type="url" id="spmLinkUrl" maxlength="' + MAX.url + '" placeholder="http://fpp.local"></label><button type="button" class="spm-btn" id="spmLinkAdd">Add link</button></div>' +
      '<p class="spm-p" id="spmLinkNote" role="status"></p></section></section>');
    const $ = (id) => panel.querySelector('#' + id);
    $('spmUndo').addEventListener('click', () => { if (!past.length) return; S = JSON.parse(past.pop()); sel = null; save(); drawEdit(); say('Undone'); });
    $('spmStd').addEventListener('click', () => { sel = null; change(() => { S.groups = standardGroups(); S.names = {}; }, 'Back to the standard menu. Undo brings yours back.'); });
    $('spmDone').addEventListener('click', () => done(true));
    $('spmFind').addEventListener('input', (e) => { query = e.target.value; drawLibrary(); });
    $('spmLinkAdd').addEventListener('click', addLink);
    ['spmLinkName', 'spmLinkUrl'].forEach(id => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }));
    panel.addEventListener('pointerdown', dragFrom);
    list.addEventListener('pointerdown', (e) => { if (!panel.contains(list)) dragFrom(e); });
    const main = document.querySelector('main');
    main.parentNode.insertBefore(panel, main);
    document.body.classList.add('spm-editing');
    // ui-new.js switches between the menu and the phone's slide-out one.
    watch = new MutationObserver(moved); watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    drawEdit();
    window.scrollTo(0, 0);
    $('spmTitle').focus({ preventScroll: true });
  }
  function moved() { if (list.parentNode !== (inDrawer() ? panel.querySelector('#spmHere') : nav)) { dragStop(); drawEdit(); } }
  function done(back) {
    if (!editing) return;
    dragStop();
    editing = false;
    watch.disconnect();
    document.body.classList.remove('spm-editing');
    panel.remove(); panel = list = null;
    draw();
    const b = document.getElementById('spmOpen');
    if (back && b && !inDrawer()) b.focus({ preventScroll: true });
  }

  window.SPMenu = {
    start(opts) {
      nav = document.querySelector('.spn-rail .spn-nav');
      const foot = document.querySelector('.spn-rail .spn-foot');
      if (!nav || !foot || park) return;
      standard = opts.groups;
      nav.querySelectorAll('.spn-item[data-tab]').forEach(b => pages.set(b.dataset.tab, b));
      const cockpit = nav.querySelector('a.spn-item[href*="cockpit"]');
      if (cockpit) pages.set('cockpit', cockpit);
      park = el('<div id="spmPark" hidden></div>');
      document.body.appendChild(park);
      const b = el('<button type="button" class="spn-item" id="spmOpen">' + icon(PEN) + '<span class="spn-label">Customize menu</span></button>');
      b.addEventListener('click', edit);
      foot.insertBefore(b, foot.querySelector('.spn-status') ? foot.querySelector('.spn-status').nextSibling : foot.firstChild);
      S = read(SPPrefs.get(KEY));
      // ui-new.js says where you are after every page change.
      document.addEventListener('sp-nav', (e) => { at = e.detail; if (editing) done(false); else mark(); });
      document.addEventListener('sp-prefs-saved', (e) => { if (editing && !e.detail.ok) say('Your changes couldn’t be saved. Check the connection; the next change tries again.', true); });
      const pill = document.getElementById('modePill');
      if (pill) new MutationObserver(() => { if (!editing) showControl(); }).observe(pill, { attributes: true, attributeFilter: ['class'] });
      const cur = nav.querySelector('.spn-item[aria-current="page"]');
      at = { tab: cur ? cur.dataset.tab : 'dashboard', sub: '' };
      draw();
    },
  };
})();
