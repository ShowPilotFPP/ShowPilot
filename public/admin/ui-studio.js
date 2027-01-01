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
    ['Audience', ['stats', 'visitors', 'messages']],
    ['Look', ['viewer', 'display', 'virtual']],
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
  // The top bar's height as --sps-topbar (beta.53), for parts that stay put
  // under it while the page scrolls (Settings' side list). It can wrap.
  function trackTopbar() {
    const top = document.querySelector('.spn-top');
    if (!top) return;
    const put = () => document.body.style.setProperty('--sps-topbar', Math.round(top.getBoundingClientRect().height) + 'px');
    put();
    if (window.ResizeObserver) new ResizeObserver(put).observe(top);
  }
  // Your name at the bottom of the menu opens a small menu: theme, classic
  // view, Log out (beta.93; before, a drop-down and a button for each).
  function accountButton(me) {
    const name = String(me.username || 'Account');
    const shown = name.charAt(0).toUpperCase() + name.slice(1);
    const btn = el('<button type="button" class="sps-acct" aria-haspopup="true" aria-expanded="false" title="Theme, classic view and log out"><span class="sps-ava" aria-hidden="true">' + esc(shown.charAt(0)) + '</span><span class="sps-acct-name">' + esc(shown) + '</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 9l4-4 4 4M8 15l4 4 4-4"/></svg></button>');
    let menu = null;
    const close = (focus) => {
      if (!menu) return;
      menu.remove(); menu = null;
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close0);
      if (focus) btn.focus();
    };
    const close0 = () => close(false);
    const outside = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) close(false); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } };
    const open = () => {
      const sel = document.getElementById('themeSelect');
      menu = el('<div class="sps-menu" role="group" aria-label="Account"></div>');
      if (sel) {
        menu.appendChild(el('<div class="sps-menu-head">Theme</div>'));
        const marks = [];
        [...sel.options].forEach(o => {
          const b = el('<button type="button"><span class="sps-swatch theme-' + esc(o.value) + '" aria-hidden="true"></span><span>' + esc(o.textContent.replace(/^[^A-Za-z]+/, '')) + '</span></button>');
          marks.push(() => b.setAttribute('aria-pressed', sel.value === o.value ? 'true' : 'false'));
          // Stays open, so you can try a few.
          b.addEventListener('click', () => { sel.value = o.value; window.setTheme(o.value); marks.forEach(f => f()); });
          menu.appendChild(b);
        });
        marks.forEach(f => f());
        menu.appendChild(el('<hr>'));
      }
      const classic = el('<button type="button">Switch to classic view</button>');
      classic.addEventListener('click', () => setLayout('classic'));
      menu.appendChild(classic);
      const out = el('<button type="button">Log out</button>');
      out.addEventListener('click', () => { close(false); window.logout(); });
      menu.appendChild(out);
      document.body.appendChild(menu);
      const r = btn.getBoundingClientRect();
      menu.style.left = Math.max(8, r.left) + 'px';
      menu.style.bottom = (window.innerHeight - r.top + 6) + 'px';
      menu.style.maxHeight = Math.max(160, r.top - 14) + 'px';
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', key, true);
      window.addEventListener('resize', close0);
    };
    btn.addEventListener('click', (e) => {
      if (menu) return close(false);
      open();
      if (e.detail === 0) menu.querySelector('button').focus();   // opened with the keyboard
    });
    return btn;
  }
  function groupRail(me) {
    const nav = document.querySelector('.spn-rail .spn-nav');
    if (!nav) return;
    const items = new Map();
    nav.querySelectorAll(':scope > .spn-item[data-tab]').forEach(b => items.set(b.dataset.tab, b));
    const cockpit = nav.querySelector(':scope > a.spn-item');
    const used = new Set();
    const frag = document.createDocumentFragment();
    GROUPS.forEach(([label, tabs]) => {
      const present = tabs.filter(t => items.has(t));
      if (!present.length) return;
      frag.appendChild(el('<div class="sps-group">' + esc(label) + '</div>'));
      present.forEach(t => { frag.appendChild(items.get(t)); used.add(t); });
      if (label === 'Show' && cockpit) frag.appendChild(cockpit);
    });
    // Anything new that isn't in a group yet goes at the end of System.
    items.forEach((b, t) => { if (!used.has(t)) frag.appendChild(b); });
    // Sub-page lists in the menu aren't used here (the pages show their own tabs).
    nav.querySelectorAll(':scope > .spn-sub, :scope > .spn-sep').forEach(n => n.remove());
    nav.textContent = '';
    nav.appendChild(frag);
    // Sections with sub-pages open on the page they were last on (ui-new.js
    // did that through its sub lists; with those gone, open the page's own).
    nav.querySelectorAll('.spn-item[data-tab]').forEach(b => {
      b.removeAttribute('aria-expanded');
      const chev = b.querySelector('.spn-chev'); if (chev) chev.remove();
      // In the slide-out menu (phones, touch screens) the current layout opens
      // a section's sub-page list instead of the page, and those lists aren't
      // used here, so Settings, Sequences and the rest did nothing (beta.60).
      // Go to the page (it shows its own tabs) and close the menu.
      b.addEventListener('click', (e) => {
        if (!document.body.classList.contains('spn-drawer')) return;
        e.stopImmediatePropagation();
        if (typeof window.switchMainTab === 'function') window.switchMainTab(b.dataset.tab);
        document.body.classList.remove('spn-drawer-open');
        const mb = document.getElementById('spnMenuBtn'); if (mb) mb.setAttribute('aria-expanded', 'false');
      }, true);
    });
    const foot = document.querySelector('.spn-rail .spn-foot');
    if (foot) {
      // Two rows: the plugin's status, and the account menu.
      foot.querySelectorAll('.spn-item').forEach(b => b.remove());
      // These stay in the page, out of sight: index.html keeps them up to date.
      const park = el('<div hidden></div>');
      ['headerUserSlot', 'themeSelect'].forEach(id => { const n = document.getElementById(id); if (n) park.appendChild(n); });
      foot.appendChild(park);
      foot.appendChild(accountButton(me));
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
    if (show) { show.textContent = 'Open viewer page ↗'; show.setAttribute('aria-label', 'Open the viewer page'); }
    // Phones (beta.59): the mode buttons don't fit, so the mode is one
    // drop-down on a second, slim row with the viewer count; help moves into
    // the top row instead of floating over the page. Hidden on wider screens.
    const pick = el('<select class="sps-modepick" aria-label="Viewer mode"></select>');
    MODES.forEach(([v, label]) => pick.appendChild(el('<option value="' + v + '">' + label + '</option>')));
    pick.addEventListener('change', () => { const b = seg.querySelector('button[data-mode="' + pick.value + '"]'); if (b) b.click(); });
    const syncPick = () => { pick.value = current(); };
    syncPick();
    new MutationObserver(syncPick).observe(pill, { attributes: true, attributeFilter: ['class'] });
    seg.parentNode.insertBefore(el('<span class="sps-break" aria-hidden="true"></span>'), seg.nextSibling);
    seg.parentNode.insertBefore(pick, seg.nextSibling.nextSibling);
    const help = el('<button type="button" class="sps-help" aria-label="Help for this page" title="Help">?</button>');
    help.addEventListener('click', () => { const f = document.querySelector('.sph-fab'); if (f) f.click(); });
    vc.parentNode.insertBefore(help, vc);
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
    // The list of templates is back on the left (beta.16), so the bar shows
    // the chosen one's name instead of a picker.
    pick.classList.add('sps-hidden');
    bar.querySelector('label').classList.add('sps-hidden');
    const cur = el('<strong class="sps-tplcur" id="spsTplCur"></strong>');
    bar.insertBefore(cur, tags);
    // Editor and preview side by side, both taller.
    const split = document.getElementById('designerPaneCode') && document.getElementById('designerPaneCode').parentElement && document.getElementById('designerPaneCode').parentElement.parentElement;
    if (split) split.classList.add('sps-tpl-split');
    const mon = document.getElementById('monacoContainer'); if (mon) mon.classList.add('sps-tall');
    const pf = document.getElementById('designerPreview'); if (pf && pf.parentElement) pf.parentElement.classList.add('sps-tall');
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
      cur.textContent = sel >= 0 ? (items[sel].querySelector('span') || items[sel]).textContent.trim() : '';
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
      // The Aa lyrics mark (beta.36) sits after the name in this look too (beta.58).
      const lyr = disp.querySelector('.seq-lyr');
      if (lyr) top.appendChild(lyr);
      const sub = el('<div class="sps-song-sub"></div>');
      const artist = tr.querySelector(':scope > td.col-artist .editable');
      if (artist) { artist.classList.add('sps-artist'); artist.setAttribute('data-placeholder', 'Add artist'); sub.appendChild(artist); }
      const file = tr.querySelector(':scope > td.col-seqname code');
      if (file) { file.classList.add('sps-file'); sub.appendChild(file); }
      // Phones (beta.59): each song is a card; this opens its category,
      // label, cooldown and buttons. Hidden on wider screens.
      const open = el('<button type="button" class="sps-open" aria-expanded="false"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>');
      open.setAttribute('aria-label', 'More for ' + (name ? name.textContent : 'this song'));
      open.addEventListener('click', () => { const on = tr.classList.toggle('sps-expanded'); open.setAttribute('aria-expanded', on ? 'true' : 'false'); });
      top.appendChild(open);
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
    // Phones (beta.59): the list's buttons (Fetch covers, Sort, Import, …)
    // go behind a ⋯ button next to the search, and a round + jumps to Add.
    const card = t.closest('.card');
    const btnRow = card && card.querySelector(':scope > .row:first-child > .row');
    const search = document.getElementById('seqSearch');
    if (card && btnRow && search && !card.querySelector('.sps-more')) {
      btnRow.classList.add('sps-seq-actions');
      const more = el('<button type="button" class="secondary sps-more" aria-label="More for the list" aria-expanded="false"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>');
      more.addEventListener('click', () => { const on = card.classList.toggle('sps-more-open'); more.setAttribute('aria-expanded', on ? 'true' : 'false'); });
      search.parentNode.insertBefore(more, search.nextSibling);
    }
    const name = document.getElementById('newSeqName');
    if (name && !document.querySelector('.sps-add-fab')) {
      const add = el('<button type="button" class="sps-add-fab" aria-label="Add a sequence"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>');
      add.addEventListener('click', () => { name.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => name.focus(), 350); });
      const pane = t.closest('.tab-pane');
      (pane || document.body).appendChild(add);
    }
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
        { label: 'Categories & labels', match: ['categories', 'song badges'] },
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
      ['cockpit', 'Cockpit'], ['backup', 'Backup & restore'], ['updates', 'Updates'], ['debug', 'Debug']];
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
      const c = pane(n) && pane(n).querySelector(n === 'stats' ? ':scope > [data-subtab="stats-overview"] > .card' : ':scope > .card');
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
    set('viewer', 'Viewer page'); set('display', 'Show display'); set('virtual', 'Virtual show'); set('plugin', 'FPP plugin');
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


  // ---------- Dashboard, as in the redesign ----------
  // Now playing (with what plays next), six numbers, then Show control,
  // the live board (request queue / live vote / tap race), Top sequences and
  // the Viewer QR code. Same data and the page's own functions as the
  // current layout's dashboard (#spnDash, kept hidden).
  const fmt = (sec) => (sec == null || !isFinite(sec)) ? '--:--' : Math.floor(Math.max(0, sec) / 60) + ':' + String(Math.floor(Math.max(0, sec)) % 60).padStart(2, '0');
  let D = { cfg: {}, stats: {}, queue: [], state: null, off: 0 };
  function dashboard() {
    const pane = document.querySelector('.tab-pane[data-pane="dashboard"]');
    const old = document.getElementById('spnDash');
    if (!pane || !old || document.getElementById('spsDash')) return;
    old.classList.add('sps-hidden');
    const d = el('<div id="spsDash">' +
      '<section class="card sps-now"><div class="sps-now-main"><div class="sps-air" id="spsAir"></div><div class="sps-now-title" id="spsNowT">Nothing playing</div><div class="muted" id="spsNowA"></div>' +
      '<div class="sps-bar" id="spsBarW" hidden><i id="spsBar"></i></div><div class="sps-times muted" id="spsTimes" hidden><span id="spsEl"></span><span id="spsLeft"></span></div></div>' +
      '<div class="sps-now-side"><h3 id="spsSideT">Up next</h3><div id="spsSide"></div></div></section>' +
      '<div class="sps-tiles" id="spsTiles"></div>' +
      '<div class="sps-cols"><section class="card"><div class="sps-ch"><h2>Show control</h2></div><div id="spsCtl"></div></section>' +
      '<section class="card"><div class="sps-ch"><h2 id="spsBoardT">Request queue</h2><span class="sps-tag" id="spsBoardN"></span></div><div id="spsBoard"></div></section>' +
      '<section class="card"><div class="sps-ch"><h2>Top sequences (all time)</h2><label class="sps-hidepsa"><span class="muted">Hide PSAs</span><input type="checkbox" id="spsHidePsa" role="switch"></label></div><div id="spsTop"></div></section>' +
      '<section class="card" id="spsQr"><div class="sps-ch"><h2>Viewer QR code</h2></div></section></div></div>');
    old.parentNode.insertBefore(d, old);
    // The page's own QR cards (they show the code, copy and download it).
    const qr = old.querySelector('.spn-qr') || null;
    ['qrCard', 'qrNoUrlCard'].forEach(id => { const c = document.getElementById(id); if (c) { c.classList.add('sps-qr-inner'); d.querySelector('#spsQr').appendChild(c); } });
    if (qr) qr.remove();
    const hide = d.querySelector('#spsHidePsa');
    try { hide.checked = SPPrefs.get('sp_top_hide_psa') === '1'; } catch (_) {}
    hide.addEventListener('change', () => { try { SPPrefs.set('sp_top_hide_psa', hide.checked ? '1' : '0'); } catch (_) {} if (typeof window.toggleTopHidePsa === 'function') window.toggleTopHidePsa(hide.checked); paint(); });
    refresh(); setInterval(refresh, 4000); setInterval(tickProg, 1000);
  }
  const songName = (name) => {
    const list = (typeof sequencesCache !== 'undefined' && Array.isArray(sequencesCache)) ? sequencesCache : [];
    const x = list.find(s => s.name === name) || ((D.state && D.state.sequences) || []).find(s => s.name === name);
    return { title: (x && x.display_name) || name || '', artist: (x && x.artist) || '' };
  };
  let busyD = false;
  async function refresh() {
    const pane = document.querySelector('.tab-pane[data-pane="dashboard"]');
    if (busyD || !pane || !pane.classList.contains('active')) return;
    busyD = true;
    try {
      const sent = Date.now();
      const [c, st, q, vs] = await Promise.all([api('/config'), api('/stats'), api('/queue'),
        fetch('/api/state', { credentials: 'include' }).then(async r => ({ got: Date.now(), d: r.ok ? await r.json() : null })).catch(() => null)]);
      if (c.ok) D.cfg = c.data || {};
      if (st.ok) D.stats = st.data || {};
      if (q.ok) D.queue = (q.data && q.data.pending) || [];
      if (vs && vs.d) { D.state = vs.d; if (typeof vs.d.serverNowMs === 'number') D.off = vs.d.serverNowMs - (sent + vs.got) / 2; }
      paint();
    } finally { busyD = false; }
  }
  function tickProg() {
    const s = D.state; const st = D.stats;
    const start = s && s.nowPlayingStartedAtIso, dur = s && s.nowPlayingDurationSeconds;
    const w = document.getElementById('spsBarW'); if (!w) return;
    const on = !!(st.nowPlaying && start && dur);
    w.hidden = !on; document.getElementById('spsTimes').hidden = !on;
    const left = on ? dur - Math.max(0, (Date.now() + D.off - Date.parse(start)) / 1000) : null;
    if (on) {
      const el2 = Math.min(dur, dur - left);
      document.getElementById('spsBar').style.width = Math.min(100, el2 / dur * 100).toFixed(1) + '%';
      document.getElementById('spsEl').textContent = fmt(el2);
      document.getElementById('spsLeft').textContent = fmt(Math.max(0, left)) + ' left';
    }
    const t = document.querySelector('#spsTiles [data-k="left"]'); if (t) t.textContent = on ? fmt(Math.max(0, left)) : '—';
  }
  function paint() {
    const $ = (id) => document.getElementById(id);
    if (!$('spsDash')) return;
    const mode = D.cfg.viewer_control_mode || 'OFF';
    const st = D.stats;
    const MODE = { OFF: 'Viewers off', VOTING: 'Voting', JUKEBOX: 'Jukebox', RACE: 'Race', LISTEN: 'Listen only' }[mode] || mode;
    const air = $('spsAir');
    air.className = 'sps-air' + (st.nowPlaying ? ' on' : '');
    air.textContent = (st.nowPlaying ? 'ON AIR' : 'OFF AIR') + ' · ' + MODE.toUpperCase();
    if (st.nowPlaying) { const i = songName(st.nowPlaying); $('spsNowT').textContent = i.title; $('spsNowA').textContent = [i.artist, st.nextUpSource === 'queue' ? '' : ''].filter(Boolean).join(' · '); }
    else { $('spsNowT').textContent = 'Nothing playing'; $('spsNowA').textContent = 'The show is idle.'; }
    // Side: what plays next.
    const side = $('spsSide'); side.textContent = '';
    if ((mode === 'JUKEBOX' || mode === 'LISTEN') && D.queue.length) {
      $('spsSideT').textContent = 'Still to play from the queue';
      D.queue.slice(0, 4).forEach((q, i) => side.appendChild(el('<div class="sps-kv"><span class="muted">' + (i + 1) + '</span><span>' + esc(q.display_name || q.sequence_name) + '</span></div>')));
    } else {
      $('spsSideT').textContent = 'Up next';
      const src = st.nextUpSource === 'vote' ? 'vote leader' : st.nextUpSource === 'queue' ? 'from the queue' : 'scheduled';
      side.appendChild(el('<div class="sps-kv"><span>' + esc(st.nextUp ? songName(st.nextUp).title : '—') + '</span>' + (st.nextUp ? '<span class="muted">' + src + '</span>' : '') + '</div>'));
    }
    // Numbers.
    const plugin = (document.getElementById('headerPluginText') || {}).textContent || '';
    const online = /online|connected/i.test(plugin) && !/never|offline|not/i.test(plugin);
    const race = ((D.state && D.state.race && D.state.race.tapCounts) || []).reduce((n, r) => n + (r.count || 0), 0);
    const tiles = [['Watching now', st.activeViewers ?? 0], ['Listening on phones', st.listenersNow ?? 0], ['Requests waiting', st.queueLength ?? 0],
      mode === 'RACE' ? ['Taps this race', race] : ['Votes this round', st.totalVotes ?? 0], ['Time left in song', '—', 'left'], ['Show player', online ? 'Online' : 'Offline', 'player']];
    $('spsTiles').innerHTML = tiles.map(([l, v, k]) => '<div class="card sps-tile"' + (l === 'Listening on phones' ? ' data-open-listeners role="link" tabindex="0" style="cursor:pointer" title="See who’s listening"' : '') + '><div class="muted">' + esc(l) + '</div><div class="sps-tv' + (k === 'player' ? (online ? ' ok' : ' bad') : '') + '"' + (k ? ' data-k="' + k + '"' : '') + '>' + esc(v) + '</div></div>').join('');
    tickProg();
    // Show control: the actions for this mode.
    const acts = [['resetVotes', 'Reset votes', 'Clears every vote in the current round.'], ['purgeQueue', 'Purge queue', 'Removes every waiting request.'], ['resetRace', 'Reset race', 'Ends the tap race and clears its taps.']];
    const ctl = $('spsCtl'); ctl.textContent = '';
    acts.forEach(([fn, label, help]) => {
      const r = el('<div class="sps-row"><div><b>' + label + '</b><span class="muted">' + help + '</span></div><button type="button" class="secondary">' + label + '</button></div>');
      r.querySelector('button').addEventListener('click', async () => { if (typeof window[fn] === 'function') { await window[fn](); refresh(); } });
      ctl.appendChild(r);
    });
    // Live board.
    const board = $('spsBoard'); board.textContent = '';
    const bars = (rows) => { const max = Math.max(1, ...rows.map(r => r.n)); rows.forEach(r => board.appendChild(el('<div class="sps-bar-row"><span>' + esc(r.t) + '</span><div class="sps-bar"><i style="width:' + Math.round(r.n / max * 100) + '%"></i></div><span class="num">' + r.n + '</span></div>'))); };
    if (mode === 'VOTING') {
      const rows = ((D.state && D.state.voteCounts) || []).map(v => ({ t: songName(v.sequence_name).title, n: v.count })).sort((a, b) => b.n - a.n).slice(0, 8);
      $('spsBoardT').textContent = 'Live vote'; $('spsBoardN').textContent = rows.reduce((a, r) => a + r.n, 0) + ' votes';
      if (rows.length) bars(rows); else board.appendChild(el('<div class="muted sps-empty">No votes yet this round.</div>'));
    } else if (mode === 'RACE') {
      const rows = ((D.state && D.state.race && D.state.race.tapCounts) || []).map(r => ({ t: songName(r.sequence_name).title, n: r.count })).slice(0, 8);
      $('spsBoardT').textContent = 'Tap race'; $('spsBoardN').textContent = race + ' taps';
      if (rows.length) bars(rows); else board.appendChild(el('<div class="muted sps-empty">No taps yet.</div>'));
    } else {
      $('spsBoardT').textContent = 'Request queue'; $('spsBoardN').textContent = D.queue.length + ' waiting';
      if (!D.queue.length) board.appendChild(el('<div class="muted sps-empty">' + (mode === 'OFF' ? 'Viewer control is off.' : 'The queue is empty.') + '</div>'));
      D.queue.forEach(q => {
        const r = el('<div class="sps-kv"><span>' + esc(q.display_name || q.sequence_name) + (q.handed_off_at ? ' <span class="muted">· sent to the show player</span>' : '') + '</span></div>');
        if (!q.handed_off_at) { const b = el('<button type="button" class="secondary sps-q-btn">Remove</button>'); b.addEventListener('click', async () => { await window.removeQueueEntry(Number(q.id)); refresh(); }); r.appendChild(b); }
        board.appendChild(r);
      });
    }
    // Top sequences.
    let hidePsa = false; try { hidePsa = SPPrefs.get('sp_top_hide_psa') === '1'; } catch (_) {}
    const top = ((hidePsa ? st.topSequencesNoPsa : st.topSequences) || []).slice(0, 6);
    const tb = $('spsTop'); tb.textContent = '';
    const tmax = Math.max(1, ...top.map(t => t.plays));
    if (!top.length) tb.appendChild(el('<div class="muted sps-empty">No songs played by viewers yet.</div>'));
    top.forEach(t => tb.appendChild(el('<div class="sps-bar-row"><span>' + esc(songName(t.sequence_name).title) + '</span><div class="sps-bar"><i style="width:' + Math.round(t.plays / tmax * 100) + '%"></i></div><span class="num">' + t.plays + '</span></div>')));
  }

  // ---------- Users, as in the redesign ----------
  // The buttons above a table of users; Change password, Add user, Edit and
  // Reset password open as cards under it instead of pop-ups (the same
  // forms and functions). A forced password change still covers the page.
  function users() {
    const pane = document.querySelector('.tab-pane[data-pane="users"]');
    const card = pane && pane.querySelector(':scope > .card');
    const list = document.getElementById('usersList');
    if (!card || !list || pane.querySelector('.sps-users-bar')) return;
    const btns = card.querySelector('.row .row');
    if (btns) { const bar = el('<div class="sps-users-bar"></div>'); btns.querySelectorAll('button').forEach(b => { b.textContent = b.textContent.replace('🔑 ', '').replace('Change My Password', 'Change my password').replace('Add User', 'Add user'); bar.appendChild(b); }); pane.insertBefore(bar, card); }
    card.classList.add('sps-users');
    list.parentNode.insertBefore(el('<div class="sps-users-head"><span>Username</span><span>Last sign-in</span><span>Password</span><span></span></div>'), list);
    const shape = () => list.querySelectorAll(':scope > .row').forEach(r => {
      if (r.dataset.sps) return; r.dataset.sps = '1';
      const left = r.firstElementChild, acts = r.lastElementChild;
      if (!left || !acts || left === acts) return;
      const name = left.firstElementChild, login = left.lastElementChild;
      const must = name && [...name.querySelectorAll('span')].find(x => /MUST CHANGE/.test(x.textContent));
      const pw = el('<div class="sps-u-pw"></div>');
      if (must) { must.remove(); pw.appendChild(el('<span class="sps-tag warn">Must change at next sign-in</span>')); } else pw.textContent = 'Set';
      if (login) login.textContent = login.textContent.replace(/^\s*Last login:\s*/, '').trim();
      r.classList.add('sps-u-row');
      r.textContent = '';
      [name, login, pw, acts].forEach(x => x && r.appendChild(x));
    });
    new MutationObserver(shape).observe(list, { childList: true });
    shape();
    // The forms as cards under the table.
    const slot = el('<div class="sps-user-forms"></div>');
    pane.appendChild(slot);
    ['addUserModal', 'editUserModal', 'resetPwModal', 'changePasswordModal'].forEach(id => {
      const m = document.getElementById(id); if (!m) return;
      const home = m.parentNode, next = m.nextSibling;
      m.classList.add('sps-inline'); slot.appendChild(m);
      if (id === 'changePasswordModal') {
        // Forced at sign-in (no Cancel): back to covering the page, wherever you are.
        new MutationObserver(() => {
          const forced = !m.classList.contains('hidden') && (document.getElementById('cpw_cancel') || {}).style && document.getElementById('cpw_cancel').style.display === 'none';
          if (forced && m.parentNode === slot) { m.classList.remove('sps-inline'); home.insertBefore(m, next); }
          else if (!forced && m.classList.contains('hidden') && m.parentNode !== slot) { m.classList.add('sps-inline'); slot.appendChild(m); }
        }).observe(m, { attributes: true, attributeFilter: ['class'] });
      }
      // Opening one scrolls it into view.
      new MutationObserver(() => { if (!m.classList.contains('hidden') && m.parentNode === slot) m.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }).observe(m, { attributes: true, attributeFilter: ['class'] });
    });
  }

  // ---------- Viewer page: one template bar, as in the redesign ----------
  function viewerBar() {
    const bar = document.querySelector('.sps-tplbar');
    const wrap = document.getElementById('designerEditorWrap');
    if (!bar || !wrap || bar.dataset.full) return;
    bar.dataset.full = '1';
    const editorCard = wrap.closest('.card');
    if (!editorCard) return;
    // The page's buttons move into the bar, in the render's order.
    const head = editorCard.querySelector(':scope > .row');
    const pick = (sel) => editorCard.querySelector(sel);
    const spacer = el('<span class="sps-grow"></span>');
    bar.appendChild(spacer);
    const nb = pick('button[onclick^="newTemplate"]'), db = document.getElementById('tplDupBtn'), pb = document.getElementById('tplAdminPrevBtn'),
      lb = document.getElementById('tplLockBtn'), delb = document.getElementById('tplDeleteBtn'), ab = document.getElementById('tplActivateBtn');
    const fav = wrap.querySelector(':scope > details');
    const favBtn = el('<button type="button" class="secondary">Favicon</button>');
    if (fav) { fav.classList.add('sps-fav'); favBtn.addEventListener('click', () => { fav.open = !fav.open; favBtn.setAttribute('aria-expanded', fav.open ? 'true' : 'false'); }); }
    [nb, db, pb, lb, fav ? favBtn : null, delb, ab].forEach(b => { if (b) { b.classList.add('sps-bar-btn'); bar.appendChild(b); } });
    if (fav) bar.appendChild(fav);
    // One line as in the redesign: the name goes in the Favicon box (renaming
    // is rare), and the Saved state next to Save changes in the editor.
    const name = document.getElementById('tplName'), badge = document.getElementById('tplDraftBadge');
    const nameRow = name && name.parentNode;
    if (name && fav) { const n = el('<label class="sps-tplname"><span>Template name</span></label>'); n.appendChild(name); fav.insertBefore(n, fav.querySelector('summary').nextSibling); }
    const tabsRow = document.querySelector('.designer-tabs');
    if (badge && tabsRow) tabsRow.insertBefore(badge, document.getElementById('tplDiscardBtn') || null);
    if (nameRow && name.parentNode !== nameRow) nameRow.classList.add('sps-hidden');
    // Plain words on the editor's tabs and buttons (no icons), as in the redesign.
    const words = { code: 'Code', blocks: 'Blocks', sections: 'Sections · Beta', settings: 'Settings' };
    if (tabsRow) {
      Object.entries(words).forEach(([k, w]) => { const b = tabsRow.querySelector('[data-designer-tab="' + k + '"]'); if (b) b.textContent = w; });
      const up = document.getElementById('tplUploadBtn'); if (up) up.textContent = 'Load from file…';
      const sv = document.getElementById('tplSaveFileBtn'); if (sv) sv.textContent = 'Save to file…';
      const ref = tabsRow.querySelector('.tpl-ref-link'); if (ref) ref.textContent = 'Template reference';
      const dis = document.getElementById('tplDiscardBtn'); if (dis) dis.textContent = 'Discard';
      // The file buttons and Saved/Discard/Save changes sit together on the right.
      const grow = tabsRow.querySelector(':scope > span[style*="flex: 1"]');
      if (grow && up) tabsRow.insertBefore(grow, up);
      if (ref) { ref.classList.add('sps-ref'); }
    }
    // Insert: the placeholders a page uses most, typed in at the cursor.
    const codePane = document.getElementById('designerPaneCode');
    if (codePane && !document.getElementById('spsInsert')) {
      const row = el('<div class="sps-insert" id="spsInsert"><span class="muted">Insert</span><span class="sps-chips"></span></div>');
      const chips = row.querySelector('.sps-chips');
      ['{NOW_PLAYING}', '{NEXT_PLAYLIST}', '{PLAYLISTS}', '{JUKEBOX_QUEUE}', '{LISTEN_BUTTON}', '{HELP_BUTTON}'].forEach(ph => {
        const b = el('<button type="button" class="sps-chip">' + ph + '</button>');
        b.addEventListener('click', () => {
          const ed = (typeof monacoEditor !== 'undefined') ? monacoEditor : null;
          if (!ed) return;
          const sel = ed.getSelection();
          ed.executeEdits('sps-insert', [{ range: sel, text: ph, forceMoveMarkers: true }]);
          ed.focus();
        });
        chips.appendChild(b);
      });
      const ref = tabsRow && tabsRow.querySelector('.tpl-ref-link');
      if (ref) row.appendChild(ref);
      codePane.insertBefore(row, codePane.firstChild);
      // How long the page is, under the editor.
      const foot = el('<div class="sps-codefoot muted" id="spsCodeFoot"></div>');
      codePane.appendChild(foot);
      const count = () => { const ed = (typeof monacoEditor !== 'undefined') ? monacoEditor : null; if (!ed) return; foot.textContent = ed.getModel().getLineCount() + ' lines · HTML with ShowPilot placeholders'; };
      let tries = 0;
      const hook = setInterval(() => { const ed = (typeof monacoEditor !== 'undefined') ? monacoEditor : null; if (ed) { clearInterval(hook); ed.onDidChangeModelContent(count); count(); } else if (++tries > 60) clearInterval(hook); }, 500);
    }
    // The tags as in the redesign: Live (green), Admin preview, Locked, Built-in.
    const tagsEl = document.getElementById('spsTplTags');
    if (tagsEl) {
      const fixTags = () => tagsEl.querySelectorAll('.sps-tag').forEach(t => {
        const w = t.textContent.trim().toLowerCase();
        if (w === 'active') { t.textContent = 'Live'; t.className = 'sps-tag ok'; }
        else if (w === 'preview') { t.textContent = 'Admin preview'; t.className = 'sps-tag'; }
        else if (w === 'built-in') { t.textContent = 'Built-in'; t.className = 'sps-tag plain'; }
        else if (w.includes('🔒')) { t.textContent = 'Locked'; t.className = 'sps-tag warn'; }
      });
      new MutationObserver(fixTags).observe(tagsEl, { childList: true });
      fixTags();
    }
    // "Preview", not "LIVE PREVIEW".
    const pvLabel = [...document.querySelectorAll('#designerEditorWrap span')].find(x => /^Live Preview$/i.test(x.textContent.trim()));
    if (pvLabel) { pvLabel.textContent = 'Preview'; pvLabel.classList.add('sps-pvlabel'); }
    // The bar is a card of its own above the editor; the old heading row and
    // the long placeholder text go (Template reference is in the editor's tabs).
    const barCard = el('<div class="card sps-barcard"></div>');
    barCard.appendChild(bar);
    editorCard.parentNode.insertBefore(barCard, editorCard);
    if (head) head.classList.add('sps-hidden');
    const desc = editorCard.querySelector(':scope > p.muted'); if (desc) desc.classList.add('sps-hidden');
    // Phone / Desktop for the live preview.
    const frame = document.getElementById('designerPreview');
    const box = frame && frame.parentNode;
    const top = box && box.previousElementSibling;
    if (frame && box && top) {
      const dev = el('<div class="sps-dev" role="group" aria-label="Preview size"><button type="button" data-d="phone">Phone</button><button type="button" data-d="desktop">Desktop</button></div>');
      top.insertBefore(dev, top.lastElementChild);
      let mode = 'phone'; try { mode = SPPrefs.get('sp_studio_preview') || 'phone'; } catch (_) {}
      const apply = () => {
        dev.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.d === mode ? 'true' : 'false'));
        if (mode === 'desktop') {
          const k = box.clientWidth / 1280;
          frame.style.cssText = 'width:1280px;height:' + Math.round(box.clientHeight / (k || 1)) + 'px;border:0;background:#fff;transform:scale(' + k + ');transform-origin:0 0;';
        } else frame.style.cssText = 'width:390px;max-width:100%;height:100%;border:0;background:#fff;display:block;margin:0 auto;';
      };
      dev.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.d; try { SPPrefs.set('sp_studio_preview', mode); } catch (_) {} apply(); });
      if (window.ResizeObserver) new ResizeObserver(apply).observe(box);
      apply();
      // Hide / Show the preview so the code can use the whole width (beta.17).
      const hideBtn = el('<button type="button" class="sps-pv-toggle" title="Hide the preview so the code editor gets the whole width">Hide preview</button>');
      top.insertBefore(hideBtn, top.lastElementChild);
      const showBtn = el('<button type="button" class="secondary sps-pv-show" title="Bring the preview back">Show preview</button>');
      const tabsRow = document.querySelector('.designer-tabs');
      if (tabsRow) tabsRow.insertBefore(showBtn, document.getElementById('tplUploadBtn') || null);
      const setHidden = (h, save) => {
        document.body.classList.toggle('sps-pv-hidden', h);
        hideBtn.setAttribute('aria-expanded', h ? 'false' : 'true');
        showBtn.setAttribute('aria-expanded', h ? 'false' : 'true');
        if (save) { try { SPPrefs.set('sp_studio_pv_hidden', h ? '1' : '0'); } catch (_) {} }
        if (!h) { try { if (typeof refreshPreview === 'function') refreshPreview(); } catch (_) {} setTimeout(apply, 0); }
      };
      hideBtn.addEventListener('click', () => setHidden(true, true));
      showBtn.addEventListener('click', () => setHidden(false, true));
      let startHidden = false; try { startHidden = SPPrefs.get('sp_studio_pv_hidden') === '1'; } catch (_) {}
      setHidden(startHidden, false);
    }
  }

  // ---------- Notice ----------
  function notice(me) {
    let seen = false;
    try { seen = SPPrefs.get('sp_studio_notice') === '1'; } catch (_) { seen = false; }
    if (seen) return;
    const main = document.querySelector('main');
    if (!main) return;
    const n = el('<div class="sps-notice" role="status"><p><span class="sps-long"><strong>ShowPilot has a new look.</strong> Every page and setting is still here, just organized differently. Prefer the old one? Click your name at the bottom of the menu, then <em>Switch to classic view</em>.</span><span class="sps-short">ShowPilot has a new look. For the old one, tap your name in the menu.</span></p><button type="button">Got it</button></div>');
    n.querySelector('button').addEventListener('click', () => { n.remove(); try { SPPrefs.set('sp_studio_notice', '1'); } catch (_) {} });
    main.parentNode.insertBefore(n, main);
  }

  window.SPStudio = {
    // The setup wizard changed the username (setup.js).
    setName(username) {
      const old = document.querySelector('.sps-acct');
      if (old) old.replaceWith(accountButton({ username }));
    },
    apply(me) {
      if (applied || !me || me.adminLayout !== 'studio' || !document.body.classList.contains('ui-new')) return;
      applied = true;
      document.body.classList.add('ui-studio');
      groupRail(me);
      trackTopbar();
      modeButtons();
      templateBar();
      sequences();
      pages();
      dashboard();
      users();
      viewerBar();
      menuLabels();
      // The user's own arrangement of the menu (menu-editor.js, beta.7).
      if (window.SPMenu) window.SPMenu.start({ groups: GROUPS.map(([g, tabs]) => [g, g === 'Show' ? [...tabs, 'cockpit'] : tabs]) });
      followTitle();
      notice(me);
    },
  };
})();
