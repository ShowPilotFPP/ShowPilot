// ShowPilot admin — "new look" preview layout (v0.33.290-beta.10+).
//
// A third layout, per user and off unless chosen (Classic / current / new
// look). Built on top of the current layout (ui-new.js), which builds the
// rail and top bar from the page's own sections; this script then
// reorganizes them to match the redesign mockup, and ui-studio.css restyles
// everything under body.ui-studio. Like ui-new.js it never copies a setting
// or a button: every control is the page's own element, so every option
// keeps working exactly as in the other layouts.
//
// What it changes:
//   - the menu is always open and grouped (Show / Audience / Look / System);
//     sub-pages show as tabs on the page itself (a side list in Settings)
//   - the top bar's mode menu becomes Off / Voting / Jukebox / Race / Listen
//     buttons, next to the viewer control switch
//   - Viewer Page: the templates list becomes a template bar at the top, and
//     the editor opens on Code
//   - Sequences: fits the page without scrolling sideways (compact rows and
//     icon switches the first time, columns that wrap instead of widening)
//
//   SPStudio.apply(me)  after SPNew.apply(me), when me.adminLayout === 'studio'
(function () {
  'use strict';
  const GROUPS = [
    ['Show', ['dashboard', 'fpp', 'sequences', 'queue', 'psas', 'triggers', 'lyrics']],
    ['Audience', ['messages', 'visitors', 'stats']],
    ['Look', ['viewer']],
    ['System', ['settings', 'plugin', 'tools', 'users']],
  ];
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  let applied = false;

  async function setLayout(layout) {
    await api('/me/layout', { method: 'PUT', body: JSON.stringify({ layout }) });
    location.reload();
  }

  // ---------- Menu ----------
  function groupRail() {
    const nav = document.querySelector('.spn-rail .spn-nav');
    if (!nav) return;
    const items = new Map();
    nav.querySelectorAll(':scope > .spn-item[data-tab]').forEach(b => items.set(b.dataset.tab, b));
    const used = new Set();
    const frag = document.createDocumentFragment();
    GROUPS.forEach(([label, tabs]) => {
      const present = tabs.filter(t => items.has(t));
      if (!present.length) return;
      frag.appendChild(el('<div class="sps-group">' + esc(label) + '</div>'));
      present.forEach(t => { frag.appendChild(items.get(t)); used.add(t); });
    });
    // Anything new that isn't in a group yet goes at the end of System.
    items.forEach((b, t) => { if (!used.has(t)) frag.appendChild(b); });
    // Sub-page lists in the menu aren't used here (the pages show their own tabs).
    nav.querySelectorAll(':scope > .spn-sub, :scope > .spn-sep').forEach(n => n.remove());
    const cockpit = nav.querySelector(':scope > a.spn-item');
    nav.textContent = '';
    nav.appendChild(frag);
    // Sections with sub-pages open on the page they were last on (ui-new.js
    // did that through its sub lists; with those gone, open the page's own).
    nav.querySelectorAll('.spn-item[data-tab]').forEach(b => {
      b.removeAttribute('aria-expanded');
      const chev = b.querySelector('.spn-chev'); if (chev) chev.remove();
    });
    const foot = document.querySelector('.spn-rail .spn-foot');
    if (foot) {
      if (cockpit) { cockpit.classList.add('sps-cockpit'); foot.insertBefore(cockpit, foot.firstChild); }
      // One menu for the layout instead of two buttons, to leave room for the pages.
      foot.querySelectorAll('.spn-item').forEach(b => { if (/Classic layout/.test(b.textContent)) b.remove(); });
      const lay = el('<label class="sps-layout"><span>Layout</span><select aria-label="Admin layout"><option value="studio">New look (preview)</option><option value="new">Current</option><option value="classic">Classic</option></select></label>');
      lay.querySelector('select').addEventListener('change', (e) => setLayout(e.target.value));
      foot.appendChild(lay);
      const pin = document.getElementById('spnPin'); if (pin) pin.remove();
      // Who's signed in, and Log out, at the bottom of the menu (as in the mockup).
      const user = document.getElementById('headerUserSlot');
      const theme = document.getElementById('themeSelect');
      if (theme) { const w = el('<label class="sps-theme" title="Admin theme"></label>'); w.appendChild(theme); foot.appendChild(w); }
      if (user) { const w = el('<div class="sps-user"></div>'); w.appendChild(user); foot.appendChild(w); }
    }
    document.body.classList.add('rail-pinned');
  }

  // ---------- Top bar: mode buttons ----------
  function modeButtons() {
    const vc = document.querySelector('.spn-top .spn-vc');
    const pill = document.getElementById('modePill');
    if (!vc || !pill || typeof window.updateMode !== 'function') return;
    const seg = el('<div class="sps-seg" role="radiogroup" aria-label="Viewer mode"></div>');
    const MODES = [['OFF', 'Off'], ['VOTING', 'Voting'], ['JUKEBOX', 'Jukebox'], ['RACE', 'Race'], ['LISTEN', 'Listen only']];
    MODES.forEach(([v, label]) => {
      const b = el('<button type="button" role="radio" data-mode="' + v + '">' + label + '</button>');
      b.addEventListener('click', async () => {
        if (seg.dataset.busy) return;
        seg.dataset.busy = '1';
        try {
          const cur = current();
          if (v === 'OFF') { if (cur !== 'OFF') await window.toggleViewerControl(); }
          else { const ms = document.getElementById('modeSelect'); if (ms) ms.value = v; await window.updateMode(v); }
        } finally { delete seg.dataset.busy; sync(); }
      });
      seg.appendChild(b);
    });
    const current = () => {
      const cls = (pill.className.match(/\b(voting|jukebox|race|listen|off)\b/) || [])[1] || 'off';
      return cls.toUpperCase();
    };
    const sync = () => {
      const cur = current();
      seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', b.dataset.mode === cur ? 'true' : 'false'));
    };
    sync();
    new MutationObserver(sync).observe(pill, { attributes: true, attributeFilter: ['class'] });
    vc.parentNode.insertBefore(seg, vc.nextSibling);
    const modeLabel = vc.querySelector('.spn-vc-mode'); if (modeLabel) modeLabel.classList.add('sps-hidden');
    const sep = vc.querySelector('.spn-vc-sep'); if (sep) sep.classList.add('sps-hidden');
    const show = document.querySelector('.spn-top .header-show-btn');
    if (show) show.textContent = 'Open viewer page ↗';
  }

  // ---------- Viewer Page ----------
  function templateBar() {
    const list = document.getElementById('templateList');
    const wrap = document.getElementById('designerEditorWrap');
    if (!list || !wrap) return;
    const grid = wrap.parentElement;            // the 240px | 1fr grid
    grid.classList.add('sps-tpl-grid');
    const bar = el('<div class="sps-tplbar"><label for="spsTplPick">Template</label><select id="spsTplPick" aria-label="Template"></select><span class="sps-tpltags" id="spsTplTags"></span></div>');
    wrap.insertBefore(bar, wrap.firstChild);
    const pick = bar.querySelector('select');
    const tags = bar.querySelector('#spsTplTags');
    const build = () => {
      const items = [...list.querySelectorAll('.tpl-item')];
      const sel = items.findIndex(i => i.classList.contains('selected'));
      pick.textContent = '';
      items.forEach((it, i) => {
        const name = (it.querySelector('span') || it).textContent.trim();
        const flags = [...it.querySelectorAll('.tpl-badge')].map(b => b.textContent.trim()).filter(Boolean);
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = name + (flags.length ? '  ·  ' + flags.join(' · ').toLowerCase() : '');
        pick.appendChild(o);
      });
      if (sel >= 0) pick.value = String(sel);
      tags.textContent = '';
      if (sel >= 0) items[sel].querySelectorAll('.tpl-badge').forEach(b => tags.appendChild(el('<span class="sps-tag">' + esc(b.textContent.trim().toLowerCase()) + '</span>')));
    };
    pick.addEventListener('change', () => {
      const it = list.querySelectorAll('.tpl-item')[Number(pick.value)];
      if (it) it.click();
      setTimeout(build, 50);
    });
    new MutationObserver(build).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    build();
    // Code first, and open on it.
    const tabs = document.querySelector('.designer-tabs');
    const code = tabs && tabs.querySelector('[data-designer-tab="code"]');
    if (code) tabs.insertBefore(code, tabs.firstChild);
    let opened = false;
    const firstOpen = () => {
      if (opened || typeof window.switchDesignerTab !== 'function') return;
      const active = tabs && tabs.querySelector('.designer-tab.active');
      if (active && active.dataset.designerTab === 'settings') { opened = true; try { window.switchDesignerTab('code'); } catch (_) { /* leave it */ } }
    };
    new MutationObserver(() => setTimeout(firstOpen, 0)).observe(list, { childList: true });
  }

  // ---------- Sequences ----------
  // One "Song" column as in the mockup: the status dot and the name on top,
  // the artist and the sequence (file) name under it. The cells' own
  // elements are moved in (so editing, titles and handlers stay the page's),
  // and the emptied Status / Sequence Name / Artist columns are hidden.
  // Rows are rebuilt by the page whenever the list changes, so each new row
  // is reshaped as it arrives.
  function songColumn() {
    const t = document.getElementById('sequencesTable');
    const body = document.getElementById('sequencesBody');
    if (!t || !body) return;
    t.classList.add('sps-song');
    const th = t.querySelector('thead th.col-display');
    if (th) { for (const n of [...th.childNodes]) if (n.nodeType === 3) n.textContent = ''; th.insertBefore(document.createTextNode('Song'), th.firstChild); }
    const shape = (tr) => {
      if (tr.dataset.spsSong) return;
      const disp = tr.querySelector(':scope > td.col-display');
      if (!disp) return;
      tr.dataset.spsSong = '1';
      const name = disp.querySelector('.editable');
      const top = el('<div class="sps-song-top"></div>');
      const dot = tr.querySelector(':scope > td.col-status .seq-dot');
      if (dot) top.appendChild(dot);
      if (name) top.appendChild(name);
      const sub = el('<div class="sps-song-sub"></div>');
      const artist = tr.querySelector(':scope > td.col-artist .editable');
      if (artist) { artist.classList.add('sps-artist'); artist.setAttribute('data-placeholder', 'Add artist'); sub.appendChild(artist); }
      const file = tr.querySelector(':scope > td.col-seqname code');
      if (file) { file.classList.add('sps-file'); sub.appendChild(file); }
      disp.textContent = '';
      disp.appendChild(top); disp.appendChild(sub);
    };
    // One "Switches" heading over the Visible / Vote / Jukebox / PSA icons,
    // spanning however many of them the Columns menu leaves showing.
    const FLAGS = ['visible', 'vote', 'jukebox', 'psa'];
    const heads = FLAGS.map(k => t.querySelector('thead th.col-' + k)).filter(Boolean);
    const switchHead = () => {
      const shown = heads.filter(h => !t.classList.contains('hide-' + FLAGS[heads.indexOf(h)]));
      heads.forEach(h => { h.classList.remove('sps-sw-head', 'sps-sw-rest'); h.colSpan = 1; });
      if (!shown.length) return;
      shown[0].classList.add('sps-sw-head'); shown[0].colSpan = shown.length;
      shown.slice(1).forEach(h => h.classList.add('sps-sw-rest'));
    };
    new MutationObserver(switchHead).observe(t, { attributes: true, attributeFilter: ['class'] });
    switchHead();
    const all = () => body.querySelectorAll(':scope > tr').forEach(shape);
    new MutationObserver(all).observe(body, { childList: true });
    all();
  }
  function sequences() {
    songColumn();
    // First time in this layout: compact rows and icon switches, so the
    // table fits. Later the user's own choice (the boxes above the table) stands.
    let first = false;
    try { first = SPPrefs.get('sp_studio_seq_defaults') !== '1'; } catch (_) { first = false; }
    if (!first) return;
    try { SPPrefs.set('sp_studio_seq_defaults', '1'); } catch (_) {}
    if (typeof window.setSeqCompact === 'function') { window.setSeqCompact(true); const c = document.getElementById('seqCompact'); if (c) c.checked = true; }
    if (typeof window.setSeqFlagIcons === 'function') { window.setSeqFlagIcons(true); const c = document.getElementById('seqFlagIcons'); if (c) c.checked = true; }
  }

  // ---------- Page tabs, as in the redesign ----------
  // Tabs over cards a page already has: each tab shows the cards whose
  // heading starts with one of its names. The cards stay where they are (the
  // page's scripts keep filling them); the others are hidden. Pages built by
  // a script re-check whenever their content changes.
  const heading = (card) => { const h = card.querySelector(':scope h2'); return h ? h.textContent.trim().toLowerCase() : ''; };
  function pageTabs(pane, root, tabs, opts) {
    if (!pane || !root || pane.querySelector(':scope > .sps-pagetabs')) return;
    opts = opts || {};
    const key = 'sp_studio_tab_' + pane.dataset.pane;
    let cur = 0;
    try { cur = Math.min(tabs.length - 1, Math.max(0, Number(SPPrefs.get(key)) || 0)); } catch (_) { cur = 0; }
    const bar = el('<div class="sub-tabs sps-pagetabs" role="tablist"></div>');
    const which = (card) => {
      const t = heading(card);
      const i = tabs.findIndex(tab => tab.match.some(m => t.startsWith(m)));
      return i < 0 ? (opts.rest !== undefined ? opts.rest : 0) : i;
    };
    const apply = () => {
      [...root.children].forEach(c => { if (c.classList.contains('card') || c.dataset.spsTab) c.classList.toggle('sps-off', which(c) !== cur); });
      bar.querySelectorAll('.sub-tab').forEach((b, i) => { b.classList.toggle('active', i === cur); b.setAttribute('aria-selected', i === cur ? 'true' : 'false'); });
    };
    tabs.forEach((tab, i) => {
      const b = el('<div class="sub-tab" role="tab" tabindex="0">' + esc(tab.label) + '</div>');
      const go = () => { cur = i; try { SPPrefs.set(key, String(i)); } catch (_) {} apply(); };
      b.addEventListener('click', go);
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      bar.appendChild(b);
    });
    pane.insertBefore(bar, pane.firstChild);
    new MutationObserver(apply).observe(root, { childList: true });
    apply();
  }
  // Renamed sub-pages; the page title (from the current layout) follows.
  const renamed = new Map();
  function relabel(map) {
    Object.entries(map).forEach(([id, label]) => {
      document.querySelectorAll('.sub-tab[data-subtab="' + id + '"]').forEach(t => {
        const old = t.textContent.trim();
        if (old && old !== label) renamed.set(old, label);
        t.textContent = label;
      });
    });
  }
  function followTitle() {
    const title = document.getElementById('spnTitle');
    if (!title) return;
    const fix = () => { const n = renamed.get(title.textContent.trim()); if (n) title.textContent = n; };
    new MutationObserver(fix).observe(title, { childList: true, characterData: true, subtree: true });
    fix();
  }
  function pages() {
    const pane = (n) => document.querySelector('.tab-pane[data-pane="' + n + '"]');
    // Sequences: Sequences | Categories & labels | Snapshots; "Add a sequence" as its own card.
    const sq = pane('sequences');
    if (sq) {
      const first = sq.querySelector(':scope > .card');
      const add = first && [...first.querySelectorAll(':scope > h3')].find(h => /add sequence/i.test(h.textContent));
      if (add && add.nextElementSibling) {
        const card = el('<div class="card"><h2>Add a sequence</h2></div>');
        const row = add.nextElementSibling;
        add.remove(); card.appendChild(row);
        first.parentNode.insertBefore(card, first.nextSibling);
      }
      pageTabs(sq, sq, [
        { label: 'Sequences', match: ['sequences', 'add a sequence'] },
        { label: 'Categories & labels', match: ['categories'] },
        { label: 'Snapshots', match: ['sequence snapshots', 'snapshots'] },
      ]);
    }
    // Messages: Inbox | Message box | Message wall
    const ms = pane('messages');
    if (ms) pageTabs(ms, ms, [
      { label: 'Inbox', match: ['visitor messages'] },
      { label: 'Message box', match: ['settings'] },
      { label: 'Message wall', match: ['message wall'] },
    ]);
    // Visitors: Visitors | Blocked | Spam guard (visitors.js builds the cards)
    const vs = pane('visitors'), vr = document.getElementById('visRoot');
    if (vs && vr) pageTabs(vs, vr, [
      { label: 'Visitors', match: ['visitors'] },
      { label: 'Blocked', match: ['blocked', 'block '] },
      { label: 'Spam guard', match: ['spam guard'] },
    ]);
    // Tools: Audio normalizer | Announcements | Speak live (its own tab here)
    const live = document.getElementById('spLiveRoot');
    const annTab = document.querySelector('.sub-tab[data-subtab="tools-announcer"]');
    const annPane = document.querySelector('.sub-tab-pane[data-subtab="tools-announcer"]');
    if (live && annTab && annPane && !document.querySelector('[data-subtab="tools-speak"]')) {
      const t = el('<div class="sub-tab" data-subtab="tools-speak">Speak live</div>');
      t.addEventListener('click', () => { window.switchTab('tools-speak'); if (window.SPLive) window.SPLive.open(); });
      annTab.parentNode.insertBefore(t, annTab.nextSibling);
      const p = el('<div class="sub-tab-pane" data-subtab="tools-speak"></div>');
      p.appendChild(live);
      annPane.parentNode.insertBefore(p, annPane.nextSibling);
    }
    relabel({ 'tools-normalizer': 'Audio normalizer' });
    // Viewer page: the render's names; the editor's tabs Code, Blocks, Sections, Settings.
    relabel({ 'viewer-editor': 'Templates & editor', 'viewer-effects': 'Page effects', 'viewer-phone': 'Phone player', 'viewer-schedule': 'Scheduled switches' });
    const dt = document.querySelector('.designer-tabs');
    if (dt) ['code', 'blocks', 'sections', 'settings'].reverse().forEach(k => { const b = dt.querySelector('[data-designer-tab="' + k + '"]'); if (b) dt.insertBefore(b, dt.firstChild); });
    // Settings: the render's order and names; each part of a section is its own card.
    const ORDER = [['general', 'General'], ['jukebox', 'Jukebox'], ['voting', 'Voting'], ['race', 'Race'], ['show-buttons', 'Show buttons'], ['audio', 'Phone audio'],
      ['safeguards', 'Safeguards'], ['public-access', 'Public access'], ['app', 'Install as app'], ['showpilot-app', 'ShowPilot app'], ['home-assistant', 'Home Assistant'],
      ['cockpit', 'Cockpit'], ['show-display', 'Show display'], ['backup', 'Backup & restore'], ['updates', 'Updates'], ['debug', 'Debug']];
    const st = pane('settings');
    const bar = st && st.querySelector('.sub-tabs');
    if (bar) {
      ORDER.forEach(([id]) => { const t = bar.querySelector('[data-subtab="' + id + '"]'); if (t) bar.appendChild(t); });
      relabel(Object.fromEntries(ORDER));
      // Anything not in the list (added later) stays, after these.
      [...bar.children].filter(t => !ORDER.some(([id]) => id === t.dataset.subtab)).forEach(t => bar.appendChild(t));
      st.querySelectorAll('.sub-tab-pane').forEach(p => splitCards(p));
    }
    // Stats, Queue and Users: one long card each in the other layouts; here
    // a card per part, as in the redesign (the outer card loses its frame).
    [['stats', null], ['queue', null], ['users', null]].forEach(([n, t]) => {
      const c = pane(n) && pane(n).querySelector(':scope > .card');
      if (!c) return;
      splitCards(c, t);
      if (c.dataset.spsCards) c.classList.add('sps-bare');
    });
  }
  // A settings section's parts as cards: a new card at each sub-heading (h3).
  const FIRST = { general: 'Show', jukebox: 'Requests', voting: 'Voting', race: 'Race', 'show-buttons': 'Show buttons', audio: 'Phone audio', safeguards: 'Location check',
    'public-access': 'Public access', app: 'Install as app', 'showpilot-app': 'Show in the ShowPilot app', backup: 'Backup & restore', updates: 'Updates', debug: 'Debug', cockpit: 'Cockpit' };
  function splitCards(p, firstTitle) {
    // A part starts at a sub-heading, or at a block that opens with one.
    // (one or two levels down: Stats wraps its headings in a row).
    const opener = (n) => {
      if (n.nodeType !== 1) return null;
      if (n.tagName === 'H3') return n;
      const a = n.firstElementChild;
      if (a && a.tagName === 'H3') return a;
      const b = a && a.firstElementChild;
      if (b && b.tagName === 'H3' && a.tagName === 'DIV') return b;
      return null;
    };
    if (p.dataset.spsCards || ![...p.children].some(opener)) return;
    p.dataset.spsCards = '1';
    const kids = [...p.childNodes];
    let card = null;
    const start = (title, h3) => {
      card = el('<section class="sps-card"></section>');
      if (h3) { const h = el('<h2></h2>'); h.textContent = h3.textContent; card.appendChild(h); h3.classList.add('sps-hidden'); card.appendChild(h3); }
      else if (title) { const h = el('<h2></h2>'); h.textContent = title; card.appendChild(h); }
      p.appendChild(card);
    };
    kids.forEach(n => {
      if (n.nodeType === 1 && n.classList.contains('song-req-card')) { start('Songs'); card.appendChild(n); return; }
      const h3 = opener(n);
      if (h3 && n === h3) { start(null, n); return; }
      if (h3) { start(null, null); const h = el('<h2></h2>'); h.textContent = h3.textContent; card.appendChild(h); h3.classList.add('sps-hidden'); card.appendChild(n); return; }
      if (!card) { if (n.nodeType === 8 || (n.nodeType === 3 && !n.textContent.trim())) return; start(firstTitle || FIRST[p.dataset.subtab] || ''); }
      card.appendChild(n);
    });
  }

  // ---------- Menu labels and counts, as in the redesign ----------
  function menuLabels() {
    const set = (tab, label) => { const b = document.querySelector('.spn-rail .spn-item[data-tab="' + tab + '"] .spn-label'); if (b) b.textContent = label; };
    set('viewer', 'Viewer page'); set('plugin', 'FPP plugin');
    // Requests waiting, next to Queue (Messages already has its unread count).
    const q = document.querySelector('.spn-rail .spn-item[data-tab="queue"]');
    if (!q) return;
    const badge = el('<span class="sps-count" hidden></span>');
    q.appendChild(badge);
    const tick = async () => {
      try {
        const r = await api('/stats');
        const n = r && r.ok && r.data ? Number(r.data.queueLength) || 0 : 0;
        badge.textContent = String(n); badge.hidden = !n;
      } catch (_) { /* next time */ }
    };
    tick(); setInterval(tick, 15000);
  }

  // ---------- Notice ----------
  function notice(me) {
    let seen = false;
    try { seen = SPPrefs.get('sp_studio_notice') === '1'; } catch (_) { seen = false; }
    if (seen) return;
    const main = document.querySelector('main');
    if (!main) return;
    const n = el('<div class="sps-notice" role="status"><p><strong>You’re trying the new look.</strong> Every page and setting is the same as before, just organized differently. Go back any time with <em>Layout</em> at the bottom of the menu.</p><button type="button">Got it</button></div>');
    n.querySelector('button').addEventListener('click', () => { n.remove(); try { SPPrefs.set('sp_studio_notice', '1'); } catch (_) {} });
    main.parentNode.insertBefore(n, main);
  }

  window.SPStudio = {
    apply(me) {
      if (applied || !me || me.adminLayout !== 'studio' || !document.body.classList.contains('ui-new')) return;
      applied = true;
      document.body.classList.add('ui-studio');
      document.querySelectorAll('.spn-notice').forEach(n => n.remove());   // the current layout's own notice
      groupRail();
      modeButtons();
      templateBar();
      sequences();
      pages();
      menuLabels();
      followTitle();
      notice(me);
    },
    // For the current layout's menu: "Try the new look".
    offer() {
      const foot = document.querySelector('.spn-rail .spn-foot');
      if (!foot || document.getElementById('spsTry')) return;
      const b = el('<button type="button" class="spn-item" id="spsTry" title="Try the new look (preview)"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5z"/></svg><span class="spn-label">Try the new look</span></button>');
      b.addEventListener('click', () => setLayout('studio'));
      foot.insertBefore(b, foot.querySelector('#spnPin'));
    },
  };
})();
