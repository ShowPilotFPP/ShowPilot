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
  function sequences() {
    // First time in this layout: compact rows and icon switches, so the
    // table fits. Later the user's own choice (the boxes above the table) stands.
    let first = false;
    try { first = SPPrefs.get('sp_studio_seq_defaults') !== '1'; } catch (_) { first = false; }
    if (!first) return;
    try { SPPrefs.set('sp_studio_seq_defaults', '1'); } catch (_) {}
    if (typeof window.setSeqCompact === 'function') { window.setSeqCompact(true); const c = document.getElementById('seqCompact'); if (c) c.checked = true; }
    if (typeof window.setSeqFlagIcons === 'function') { window.setSeqFlagIcons(true); const c = document.getElementById('seqFlagIcons'); if (c) c.checked = true; }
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
