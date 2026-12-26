// ShowPilot admin — new layout (v0.33.209+).
//
// The new layout is a redesign of the one admin page, not a separate page:
// every section, setting and button is the classic admin's own markup and
// code, restyled by ui-new.css and reorganized here. SPNew.apply(me) is
// called by index.html after sign-in; users whose preference is 'classic'
// get nothing added, so the page renders exactly as before.
//
// What this script does, all additively:
//   - builds the sidebar rail from the page's real sections (.tab-btn) and
//     sub-pages (.sub-tab), so new sections appear automatically
//   - wraps switchMainTab()/switchTab() to keep the rail and title in sync
//   - moves the existing header controls (theme, account, viewer count,
//     FPP status, viewer page link) into the rail/top bar — same elements
//     and ids, so the classic code keeps updating them
//   - renders the new dashboard inside the dashboard pane, using the
//     classic page's own functions for every action
//   - shows the one-time "how to switch back" notice
(function () {
  'use strict';

  const ICON = {
    dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
    sequences: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
    queue: 'M4 6h16M4 12h10M4 18h7M17 15v6M14 18h6',
    psas: 'M3 10v4h3l6 4V6L6 10zM16 9a3 3 0 0 1 0 6M19 6a7 7 0 0 1 0 12',
    triggers: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2',
    lyrics: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zM19 10v1a7 7 0 0 1-14 0v-1M12 18v4M8 22h8',
    messages: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
    visitors: 'M12 3l8 3v6c0 5-3.4 8.3-8 9-4.6-.7-8-4-8-9V6zM9 12l2 2 4-4',
    stats: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    viewer: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
    display: 'M3 5h18v11H3zM8 20h8M12 16v4',
    virtual: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V4a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    plugin: 'M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4',
    fpp: 'M3 12h4l3-8 4 16 3-8h4',
    users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
    tools: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z',
    cockpit: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 12h8M12 8v8',
    classic: 'M4 5h16v14H4zM4 9h16M9 9v10',
    pin: 'M9 6l6 6-6 6',
    unpin: 'M15 6l-6 6 6 6',
    fallback: 'M5 12h14',
  };
  const svg = (d) => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>';
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

  let sections = [];      // [{ tab, label, subs: [{ id, label }] }]

  // Phones and touch-only devices (v0.33.212+): no hover, so the rail is a
  // slide-out menu instead. Must match the media query in ui-new.css.
  //
  // v0.33.247-beta.4: decided here and applied as body.spn-drawer (ui-new.css
  // keys off that class). A media query alone got touchscreen PCs wrong:
  // Chrome on some of them reports no hover at all even with a mouse or
  // trackpad attached, so they got the phone menu (and its hover flicker).
  // Rule: narrow screens always get the drawer; wider screens get it only
  // when the browser reports no hover AND no mouse has been used here. The
  // first real mouse movement (pointerType "mouse") switches to the desktop
  // rail, and that's remembered in this browser.
  const NARROW_QUERY = '(max-width: 760px)';
  const NO_HOVER_QUERY = '(any-hover: none)';
  const mq = (q) => { try { return window.matchMedia(q).matches; } catch (_) { return false; } };
  let sawMouse = (() => { try { return localStorage.getItem('sp_saw_mouse') === '1'; } catch (_) { return false; } })();
  const isDrawerMode = () => document.body.classList.contains('spn-drawer');
  function updateDrawerMode() {
    const on = mq(NARROW_QUERY) || (mq(NO_HOVER_QUERY) && !sawMouse);
    if (!on) closeDrawer(false);
    document.body.classList.toggle('spn-drawer', on);
  }
  function watchDrawerMode() {
    updateDrawerMode();
    [NARROW_QUERY, NO_HOVER_QUERY].forEach(q => {
      try { window.matchMedia(q).addEventListener('change', updateDrawerMode); } catch (_) {}
    });
    window.addEventListener('pointermove', (e) => {
      if (sawMouse || e.pointerType !== 'mouse') return;
      sawMouse = true;
      try { localStorage.setItem('sp_saw_mouse', '1'); } catch (_) {}
      updateDrawerMode();
    }, { passive: true });
  }
  function openDrawer() {
    document.body.classList.add('spn-drawer-open');
    const b = document.getElementById('spnMenuBtn');
    if (b) b.setAttribute('aria-expanded', 'true');
    const first = document.querySelector('.spn-rail .spn-item');
    if (first) first.focus({ preventScroll: true });
  }
  function closeDrawer(returnFocus) {
    if (!document.body.classList.contains('spn-drawer-open')) return;
    document.body.classList.remove('spn-drawer-open');
    const b = document.getElementById('spnMenuBtn');
    if (b) { b.setAttribute('aria-expanded', 'false'); if (returnFocus) b.focus({ preventScroll: true }); }
  }
  let currentTab = 'dashboard';
  let currentSub = null;
  let applied = false;

  // ---------- Rail ----------
  function readSections() {
    return Array.from(document.querySelectorAll('.tab-nav .tab-btn')).map(btn => {
      const tab = btn.dataset.tab;
      const pane = document.querySelector('.tab-pane[data-pane="' + tab + '"]');
      const subs = pane ? Array.from(pane.querySelectorAll('.sub-tabs .sub-tab')).map(s => ({ id: s.dataset.subtab, label: s.textContent.trim(), tag: s.dataset.tag || '', hostedHide: s.hasAttribute('data-hosted-hide') })) : [];
      return { tab, label: btn.textContent.trim(), subs };
    });
  }

  function buildRail() {
    const version = (document.querySelector('.app-version') || {}).textContent || '';
    const rail = el('<aside class="spn-rail" id="spnRail" aria-label="Main"></aside>');
    rail.appendChild(el('<div class="spn-brand"><a class="spn-mark spn-mark-link" href="https://github.com/ShowPilotFPP/ShowPilot" target="_blank" rel="noopener noreferrer" title="ShowPilot on GitHub" aria-label="ShowPilot on GitHub (opens in a new tab)">' + '<span></span>'.repeat(9) + '</a>' +
      '<div class="spn-label"><div class="spn-brand-name">' + esc(document.querySelector('.app-brand-text') ? document.querySelector('.app-brand-text').textContent : 'ShowPilot') + '</div>' +
      '<div class="spn-brand-version">' + esc(version) + '</div></div></div>'));
    const nav = el('<nav class="spn-nav"></nav>');
    sections.forEach(sec => {
      const item = el('<button type="button" class="spn-item" data-tab="' + esc(sec.tab) + '" title="' + esc(sec.label) + '">' +
        svg(ICON[sec.tab] || ICON.fallback) + '<span class="spn-label">' + esc(sec.label) + '</span>' +
        (sec.subs.length ? '<svg class="spn-chev spn-label" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>' : '') +
        '</button>');
      if (sec.subs.length) item.setAttribute('aria-expanded', 'false');
      item.addEventListener('click', () => {
        // In the slide-out menu, a section with sub-pages expands/collapses
        // instead of navigating, so its pages can be reached by touch.
        if (isDrawerMode() && sec.subs.length) {
          const list = document.querySelector('.spn-sub[data-parent="' + sec.tab + '"]');
          const open = !list.classList.contains('open');
          list.classList.toggle('open', open);
          item.setAttribute('aria-expanded', open ? 'true' : 'false');
          return;
        }
        go(sec.tab, sec.subs.length ? (currentTab === sec.tab ? currentSub : sec.subs[0].id) : null);
      });
      nav.appendChild(item);
      if (sec.subs.length) {
        const sub = el('<div class="spn-sub" data-parent="' + esc(sec.tab) + '"></div>');
        sec.subs.forEach(s => {
          const b = el('<button type="button" class="spn-subitem" data-sub="' + esc(s.id) + '"' + (s.hostedHide ? ' data-hosted-hide' : '') + '>' + esc(s.label) + (s.tag ? ' <span class="sp-soon-tag">' + esc(s.tag) + '</span>' : '') + '</button>');
          b.addEventListener('click', () => go(sec.tab, s.id));
          sub.appendChild(b);
        });
        nav.appendChild(sub);
      }
    });
    nav.appendChild(el('<div class="spn-sep" aria-hidden="true"></div>'));
    nav.appendChild(el('<a class="spn-item" href="/admin/cockpit.html" title="Cockpit (tablet mode)">' + svg(ICON.cockpit) + '<span class="spn-label">Cockpit (tablet)</span></a>'));
    rail.appendChild(nav);

    const foot = el('<div class="spn-foot"></div>');
    const status = el('<div class="spn-status" title="Show player connection"></div>');
    const dot = document.getElementById('headerPluginDot');
    const txt = document.getElementById('headerPluginText');
    if (dot) status.appendChild(dot);
    const lbl = el('<span class="spn-label"></span>');
    if (txt) lbl.appendChild(txt);
    status.appendChild(lbl);
    foot.appendChild(status);
    const classic = el('<button type="button" class="spn-item" title="Switch to classic layout">' + svg(ICON.classic) + '<span class="spn-label">Classic layout</span></button>');
    classic.addEventListener('click', useClassic);
    foot.appendChild(classic);
    const pin = el('<button type="button" class="spn-item" id="spnPin" aria-pressed="false">' + svg(ICON.pin) + '<span class="spn-label">Keep menu open</span></button>');
    pin.addEventListener('click', () => setPinned(!document.body.classList.contains('rail-pinned')));
    foot.appendChild(pin);
    rail.appendChild(foot);
    // A mouse click leaves the clicked button focused; release it so the rail
    // collapses as soon as the pointer leaves. Keyboard activation (detail 0)
    // keeps focus, so keyboard users stay in the menu.
    rail.addEventListener('click', (e) => {
      if (e.detail > 0) {
        const b = e.target.closest('button');
        if (b) b.blur();
      }
    });
    document.body.appendChild(rail);
  }

  function setPinned(on) {
    document.body.classList.toggle('rail-pinned', on);
    const pin = document.getElementById('spnPin');
    if (pin) {
      pin.setAttribute('aria-pressed', on ? 'true' : 'false');
      pin.querySelector('.spn-label').textContent = on ? 'Collapse menu' : 'Keep menu open';
      pin.querySelector('path').setAttribute('d', on ? ICON.unpin : ICON.pin);
    }
    try { SPPrefs.set('sp_rail_pinned', on ? '1' : '0'); } catch (_) {}
  }

  // ---------- Top bar ----------
  function buildTopbar() {
    const main = document.querySelector('main');
    if (!main) return;
    const top = el('<div class="spn-top"><div><h1 id="spnTitle">Dashboard</h1><div class="spn-crumb" id="spnCrumb"></div></div><span class="spn-spacer"></span></div>');
    // Menu button (shown only on phones/touch devices by ui-new.css)
    const menuBtn = el('<button type="button" class="spn-menu-btn" id="spnMenuBtn" aria-label="Open menu" aria-expanded="false" aria-controls="spnRail">' +
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>');
    menuBtn.addEventListener('click', () => (document.body.classList.contains('spn-drawer-open') ? closeDrawer(true) : openDrawer()));
    top.insertBefore(menuBtn, top.firstChild);
    const backdrop = el('<div class="spn-backdrop" aria-hidden="true"></div>');
    backdrop.addEventListener('click', () => closeDrawer(true));
    document.body.appendChild(backdrop);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(true); });
    // Viewer control + show mode (v0.33.258): always in the top bar, and
    // usable from any page — a switch for on/off and a menu for the mode, so
    // testing the viewer page doesn't mean going back to the Dashboard. Both
    // call the Dashboard's own functions (toggleViewerControl / updateMode)
    // and follow the classic header's #modePill, which every mode change
    // already updates.
    const modePill = document.getElementById('modePill');
    if (modePill && typeof window.updateMode === 'function') {
      const st = el('<div class="spn-vc" role="group" aria-label="Viewer control">' +
        '<button type="button" class="spn-vc-switch" role="switch" aria-checked="false" title="Turn viewer control on or off">' +
          '<span class="spn-vc-knob" aria-hidden="true"></span><span class="spn-vc-state">Off</span></button>' +
        '<span class="spn-vc-sep" aria-hidden="true"></span>' +
        '<label class="spn-vc-mode"><span class="spn-vc-label">Mode</span>' +
          '<select aria-label="Viewer mode">' +
            '<option value="VOTING">Voting</option><option value="JUKEBOX">Jukebox</option>' +
            '<option value="RACE">Race</option><option value="LISTEN">Listen only</option>' +
          '</select></label></div>');
      const sw = st.querySelector('.spn-vc-switch');
      const sel = st.querySelector('select');
      const MODES = { voting: 'VOTING', jukebox: 'JUKEBOX', race: 'RACE', listen: 'LISTEN' };
      let busy = false;
      const sync = () => {
        const cls = (modePill.className.match(/\b(voting|jukebox|race|listen|off)\b/) || [])[1] || 'off';
        const on = cls !== 'off';
        st.classList.toggle('is-on', on);
        sw.setAttribute('aria-checked', on ? 'true' : 'false');
        sw.querySelector('.spn-vc-state').textContent = on ? 'Viewers on' : 'Viewers off';
        if (on) sel.value = MODES[cls];
        sel.title = on ? 'Change the viewer mode' : 'Viewer control is off. Picking a mode turns it on.';
      };
      sync();
      new MutationObserver(sync).observe(modePill, { attributes: true, attributeFilter: ['class'] });
      sw.addEventListener('click', async () => {
        if (busy) return; busy = true; sw.disabled = true;
        try { await window.toggleViewerControl(); } finally { busy = false; sw.disabled = false; }
      });
      sel.addEventListener('change', async () => {
        if (busy) return; busy = true; sel.disabled = true;
        try {
          const ms = document.getElementById('modeSelect');
          if (ms) ms.value = sel.value;
          await window.updateMode(sel.value);
        } finally { busy = false; sel.disabled = false; }
      });
      // When off, show the mode it will come back on in.
      (async () => {
        try {
          const r = await api('/config');
          const last = r && r.ok && r.data && r.data.last_active_mode;
          if (!st.classList.contains('is-on') && last && /^(VOTING|JUKEBOX|RACE|LISTEN)$/.test(last)) sel.value = last;
        } catch (_) {}
      })();
      top.appendChild(st);
    }
    const count = document.getElementById('headerViewerCount');
    if (count) {
      const chip = el('<span class="spn-chip"></span>');
      chip.appendChild(count);
      // Phones listening (ShowPilot only; Lite has no phone audio).
      const listening = document.getElementById('headerListenerWrap');
      if (listening) chip.appendChild(listening);
      top.appendChild(chip);
    }
    const show = document.querySelector('.app-header .header-show-btn[href]');
    if (show) top.appendChild(show);
    const theme = document.getElementById('themeSelect');
    if (theme) top.appendChild(theme);
    const user = document.getElementById('headerUserSlot');
    if (user) top.appendChild(user);
    main.parentNode.insertBefore(top, main);
  }

  function showNotice(me) {
    if (me.layoutNoticeSeen) return;
    const main = document.querySelector('main');
    const n = el('<div class="spn-notice" role="status"><p><strong>This is the new ShowPilot admin.</strong> Everything from the original is still here, now in the menu on the left. Prefer the original layout? Choose <em>Classic layout</em> at the bottom of the menu. You can switch back and forth anytime.</p>' +
      '<button type="button" class="secondary" id="spnNoticeClassic">Switch to classic now</button><button type="button" id="spnNoticeOk">Got it</button></div>');
    main.parentNode.insertBefore(n, main);
    const seen = () => api('/me/layout-notice-seen', { method: 'PUT' });
    document.getElementById('spnNoticeOk').addEventListener('click', async () => { n.remove(); await seen(); });
    document.getElementById('spnNoticeClassic').addEventListener('click', async () => { await seen(); useClassic(); });
  }

  async function useClassic() {
    await api('/me/layout', { method: 'PUT', body: JSON.stringify({ layout: 'classic' }) });
    location.reload();
  }

  // ---------- Navigation sync ----------
  function go(tab, sub) {
    window.switchMainTab(tab);
    if (sub) window.switchTab(sub);
    if (isDrawerMode()) closeDrawer(false);
  }
  function syncRail() {
    const sec = sections.find(s => s.tab === currentTab);
    document.querySelectorAll('.spn-item[data-tab]').forEach(b => {
      const on = b.dataset.tab === currentTab;
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      if (b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    document.querySelectorAll('.spn-sub').forEach(s => s.classList.toggle('open', s.dataset.parent === currentTab));
    document.querySelectorAll('.spn-subitem').forEach(b => {
      const on = sec && sec.subs.some(x => x.id === b.dataset.sub) && b.dataset.sub === currentSub;
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const title = document.getElementById('spnTitle');
    const crumb = document.getElementById('spnCrumb');
    if (title && sec) {
      const s = sec.subs.find(x => x.id === currentSub);
      title.textContent = s ? s.label : sec.label;
      crumb.textContent = s ? sec.label : '';
    }
    // (The address bar is kept in step by index.html's writeAdminUrl(), v0.33.222+.)
    if (currentTab === 'dashboard') refreshDash();
  }
  function wrapNavigation() {
    const origMain = window.switchMainTab;
    const origSub = window.switchTab;
    window.switchMainTab = function (name) {
      origMain.apply(this, arguments);
      currentTab = name;
      const sec = sections.find(s => s.tab === name);
      if (sec && sec.subs.length) {
        const active = document.querySelector('.tab-pane[data-pane="' + name + '"] .sub-tab.active');
        currentSub = active ? active.dataset.subtab : sec.subs[0].id;
      } else currentSub = null;
      syncRail();
    };
    window.switchTab = function (name) {
      origSub.apply(this, arguments);
      currentSub = name;
      syncRail();
    };
  }

  // ---------- Dashboard ----------
  let dashCfg = {}, dashStats = {}, dashState = null, dashQueue = [];
  let clockOffset = 0, bestRtt = Infinity;
  const serverNow = () => Date.now() + clockOffset;
  const fmt = (sec) => (sec == null || !isFinite(sec)) ? '--:--' : Math.floor(Math.max(0, sec) / 60) + ':' + String(Math.floor(Math.max(0, sec)) % 60).padStart(2, '0');
  function seqInfo(name) {
    const list = (typeof sequencesCache !== 'undefined' && Array.isArray(sequencesCache)) ? sequencesCache : [];
    const s = list.find(x => x.name === name) || ((dashState && dashState.sequences) || []).find(x => x.name === name);
    return { title: (s && s.display_name) || name || '', artist: (s && s.artist) || '' };
  }

  function buildDash() {
    const pane = document.querySelector('.tab-pane[data-pane="dashboard"]');
    if (!pane || document.getElementById('spnDash')) return;
    pane.insertBefore(el(
      '<div id="spnDash">' +
      '<section class="spn-strip" aria-label="Show control">' +
        '<div class="spn-group"><span>Viewer control</span><button type="button" class="spn-toggle" id="spnVc" aria-pressed="false"><span class="t" aria-hidden="true"><i></i></span><span id="spnVcLabel">Off</span></button></div>' +
        '<span class="spn-vsep" aria-hidden="true"></span>' +
        '<div class="spn-group"><span id="spnModeLabel">Mode</span><div class="spn-seg" role="group" aria-labelledby="spnModeLabel" id="spnModes"></div></div>' +
        '<div class="spn-actions" id="spnActions"></div>' +
      '</section>' +
      '<div class="spn-row">' +
        '<section class="spn-panel spn-onair" aria-label="Now playing">' +
          '<span class="spn-tally" id="spnTally"><i aria-hidden="true"></i><span id="spnTallyText">ON AIR</span></span>' +
          '<div><h2 class="spn-title" id="spnNow">Nothing playing</h2><div class="spn-artist" id="spnArtist"></div></div>' +
          '<div id="spnProg" hidden><div class="spn-track" role="progressbar" aria-label="Song progress" aria-valuemin="0" aria-valuemax="100" id="spnBar"><div class="spn-fill" id="spnFill"></div></div>' +
          '<div class="spn-times"><span id="spnEl">0:00</span><span id="spnRem">-0:00</span></div></div>' +
          '<div class="spn-next"><span class="spn-muted">Up next</span><b id="spnNext">—</b><span class="spn-pill" id="spnNextSrc" hidden></span></div>' +
        '</section>' +
        '<section class="spn-stats" aria-label="Show numbers">' +
          '<div class="spn-stat"><span class="spn-muted">Watching now</span><span class="v" id="spnS1">0</span><small id="spnS1H">on the viewer page</small></div>' +
          '<div class="spn-stat"><span class="spn-muted" id="spnS2L">Votes this round</span><span class="v" id="spnS2">0</span><small id="spnS2H">for the next song</small></div>' +
          '<div class="spn-stat"><span class="spn-muted">Played by viewers</span><span class="v" id="spnS3">0</span><small>votes and requests, all time</small></div>' +
          '<div class="spn-stat"><span class="spn-muted">Sequences</span><span class="v" id="spnS4">0</span><small>on the viewer page</small></div>' +
        '</section>' +
      '</div>' +
      '<div class="spn-row">' +
        '<section class="spn-panel" aria-labelledby="spnLiveT"><div class="spn-head"><h2 id="spnLiveT">Live vote</h2><span class="spn-muted" id="spnLiveS"></span></div><div id="spnLive"></div></section>' +
        '<section class="spn-panel" aria-labelledby="spnTopT"><div class="spn-head"><h2 id="spnTopT">Top sequences</h2><span class="spn-muted">all time</span><label class="spn-muted" style="margin-left:auto;display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer"><input type="checkbox" id="spnTopHidePsa"> Hide PSAs</label></div><ol class="spn-top-list" id="spnTop"></ol></section>' +
      '</div>' +
      '</div>'), pane.firstChild);

    document.getElementById('spnVc').addEventListener('click', () => window.toggleViewerControl());
    // The update banners (beta.18+) stay visible, above the new dashboard.
    Array.from(pane.querySelectorAll(':scope > .dash-banner')).reverse().forEach((b) => pane.insertBefore(b, pane.firstChild));
    // The Viewer QR Code (v0.33.278-master.4): the classic dashboard's own
    // cards, moved under the new dashboard so the same code keeps showing,
    // copying and downloading it. Before this they were hidden with the
    // rest of the classic dashboard.
    const qr = ['qrCard', 'qrNoUrlCard'].map((id) => document.getElementById(id)).filter(Boolean);
    if (qr.length) {
      const wrap = el('<section class="spn-qr" aria-label="Viewer QR code"></section>');
      qr.forEach((c) => wrap.appendChild(c));
      document.getElementById('spnDash').appendChild(wrap);
    }
  }

  const MODES = [['OFF', 'Off'], ['VOTING', 'Voting'], ['JUKEBOX', 'Jukebox'], ['RACE', 'Race'], ['LISTEN', 'Listen only']];
  function renderDash() {
    const $ = (id) => document.getElementById(id);
    if (!$('spnDash')) return;
    const mode = dashCfg.viewer_control_mode || 'OFF';
    $('spnVc').setAttribute('aria-pressed', mode !== 'OFF' ? 'true' : 'false');
    $('spnVcLabel').textContent = mode !== 'OFF' ? 'On' : 'Off';
    $('spnModes').innerHTML = MODES.map(m => '<button type="button" data-mode="' + m[0] + '" aria-pressed="' + (m[0] === mode) + '">' + m[1] + '</button>').join('');
    $('spnModes').querySelectorAll('button').forEach(b => b.addEventListener('click', async () => {
      const sel = document.getElementById('modeSelect');
      if (sel) sel.value = b.dataset.mode;
      await window.updateMode(b.dataset.mode);
      refreshDash();
    }));
    // Listen only (v0.33.278-master.10+): no votes or taps to reset; requests
    // already queued still play, so only Purge queue applies.
    const acts = mode === 'RACE' ? [['resetRace', 'Reset race']] : mode === 'JUKEBOX' || mode === 'LISTEN' ? [['purgeQueue', 'Purge queue']] : [['resetVotes', 'Reset votes'], ['purgeQueue', 'Purge queue']];
    $('spnActions').innerHTML = acts.map(a => '<button type="button" data-fn="' + a[0] + '">' + a[1] + '</button>').join('');
    $('spnActions').querySelectorAll('button').forEach(b => b.addEventListener('click', async () => { await window[b.dataset.fn](); refreshDash(); }));

    const now = dashStats.nowPlaying;
    const tally = $('spnTally');
    if (now) { const i = seqInfo(now); $('spnNow').textContent = i.title; $('spnArtist').textContent = i.artist; tally.classList.remove('off'); $('spnTallyText').textContent = 'ON AIR'; }
    else { $('spnNow').textContent = 'Nothing playing'; $('spnArtist').textContent = 'The show is idle.'; tally.classList.add('off'); $('spnTallyText').textContent = 'OFF AIR'; }
    const next = dashStats.nextUp;
    $('spnNext').textContent = next ? seqInfo(next).title : '—';
    $('spnNextSrc').hidden = !next;
    $('spnNextSrc').textContent = dashStats.nextUpSource === 'vote' ? 'Vote leader' : dashStats.nextUpSource === 'queue' ? 'From the queue' : 'Scheduled';
    paintProgress();

    $('spnS1').textContent = dashStats.activeViewers ?? 0;
    $('spnS1H').textContent = 'on the viewer page' + (dashStats.listenersNow ? ' · ' : '');
    if (dashStats.listenersNow) {
      const b = el('<a href="#" data-open-listeners title="See who’s listening"></a>');
      b.textContent = dashStats.listenersNow + ' listening on phones';
      $('spnS1H').appendChild(b);
    }
    if (mode === 'JUKEBOX' || mode === 'LISTEN') { $('spnS2L').textContent = 'Requests waiting'; $('spnS2').textContent = dashStats.queueLength ?? 0; $('spnS2H').textContent = 'in the jukebox queue'; }
    else if (mode === 'RACE') { const t = ((dashState && dashState.race && dashState.race.tapCounts) || []).reduce((n, r) => n + (r.count || 0), 0); $('spnS2L').textContent = 'Taps this race'; $('spnS2').textContent = t; $('spnS2H').textContent = 'for the next song'; }
    else { $('spnS2L').textContent = 'Votes this round'; $('spnS2').textContent = dashStats.totalVotes ?? 0; $('spnS2H').textContent = 'for the next song'; }
    $('spnS3').textContent = dashStats.totalPlays ?? 0;
    $('spnS4').textContent = ((dashState && dashState.sequences) || []).length;
    // "Hide PSAs" — same saved choice as the classic layout's box (sp_top_hide_psa).
    let hidePsa = false;
    try { hidePsa = SPPrefs.get('sp_top_hide_psa') === '1'; } catch (e) {}
    const hideBox = $('spnTopHidePsa');
    hideBox.checked = hidePsa;
    hideBox.onchange = () => {
      try { SPPrefs.set('sp_top_hide_psa', hideBox.checked ? '1' : '0'); } catch (e) {}
      if (typeof window.toggleTopHidePsa === 'function') window.toggleTopHidePsa(hideBox.checked);
      renderDash();
    };
    const top = (hidePsa ? dashStats.topSequencesNoPsa : dashStats.topSequences) || [];
    $('spnTop').innerHTML = top.length ? top.slice(0, 6).map((s, i) => '<li><span class="n">' + (i + 1) + '</span><span>' + esc(seqInfo(s.sequence_name).title) + '</span><span class="p">' + s.plays + '</span></li>').join('')
      : '<li class="spn-muted">' + (hidePsa ? 'No songs other than PSAs played by viewers yet.' : 'No songs played by viewers yet.') + '</li>';

    const live = $('spnLive');
    const bars = (rows) => {
      const max = Math.max(1, ...rows.map(r => r.count));
      return '<div class="spn-bars">' + rows.map((r, i) => { const inf = seqInfo(r.name);
        return '<div class="spn-bar-row"><span class="spn-muted num">' + (i + 1) + '</span><div><b>' + esc(inf.title) + '</b> <span class="spn-muted">' + esc(inf.artist) + '</span>' +
          '<div class="spn-bar"><div style="width:' + Math.round(r.count / max * 100) + '%"></div></div></div><span class="c">' + r.count + '</span></div>'; }).join('') + '</div>';
    };
    if (mode === 'OFF') {
      $('spnLiveT').textContent = 'Viewer control is off'; $('spnLiveS').textContent = '';
      live.innerHTML = '<div class="spn-empty"><strong>Viewers can watch, but not vote or request.</strong><span class="spn-muted">Turn viewer control on to open voting, the jukebox or a race.</span><button type="button" id="spnTurnOn">Turn on viewer control</button></div>';
      $('spnTurnOn').addEventListener('click', () => window.toggleViewerControl());
    } else if (mode === 'VOTING') {
      const rows = ((dashState && dashState.voteCounts) || []).map(v => ({ name: v.sequence_name, count: v.count })).sort((a, b) => b.count - a.count).slice(0, 8);
      $('spnLiveT').textContent = 'Live vote'; $('spnLiveS').textContent = rows.length ? 'Round closes when the current song ends' : '';
      live.innerHTML = rows.length ? bars(rows) : '<div class="spn-empty"><strong>No votes yet this round.</strong><span class="spn-muted">Votes show up here the moment viewers cast them.</span></div>';
    } else if (mode === 'LISTEN' && !dashQueue.length) {
      // Before v0.33.278-master.10 Listen only fell through to the race view.
      $('spnLiveT').textContent = 'Listen only'; $('spnLiveS').textContent = '';
      live.innerHTML = '<div class="spn-empty"><strong>Viewers can watch and listen, but not vote or request.</strong><span class="spn-muted">Switch to Voting, Jukebox or Race to let them pick songs.</span></div>';
    } else if (mode === 'JUKEBOX' || mode === 'LISTEN') {
      // Every request that hasn't played, including those already handed to
      // the show player (they wait in its queue). Before v0.33.249 those were
      // left out, so the list emptied while songs were still waiting (#37).
      const pending = dashQueue.slice();
      // Listen only: no new requests, but ones already queued still play.
      $('spnLiveT').textContent = mode === 'LISTEN' ? 'Still to play from the queue' : 'Request queue'; $('spnLiveS').textContent = mode === 'LISTEN' ? 'No new requests in Listen only' : pending.length ? pending.length + ' waiting' : '';
      live.innerHTML = pending.length ? pending.map((q, i) => '<div class="spn-q"><span class="spn-muted">' + (i + 1) + '</span><div><div style="font-weight:600">' + esc(q.display_name || q.sequence_name) + '</div><div class="spn-muted" style="font-size:13px">' + esc(q.artist || '') + (q.handed_off_at ? (q.artist ? ' · ' : '') + 'sent to the show player' : '') + '</div></div><span></span>' +
        (q.handed_off_at ? '<span></span></div>' : '<button type="button" class="spn-x" data-id="' + esc(q.id) + '" aria-label="Remove ' + esc(q.display_name || q.sequence_name) + ' from the queue"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>')).join('')
        : '<div class="spn-empty"><strong>The queue is empty.</strong><span class="spn-muted">Requests from viewers appear here in the order they will play.</span></div>';
      live.querySelectorAll('.spn-x').forEach(b => b.addEventListener('click', async () => { await window.removeQueueEntry(Number(b.dataset.id)); refreshDash(); }));
    } else {
      const race = dashState && dashState.race;
      const rows = ((race && race.tapCounts) || []).map(r => ({ name: r.sequence_name, count: r.count })).slice(0, 8);
      $('spnLiveT').textContent = 'Tap race';
      // How this race ends (no end time = it ends with the song).
      const ends = race && race.active ? (race.endsAt ? 'the leader when the timer runs out' : 'the leader when the song ends') : '';
      $('spnLiveS').textContent = race && race.winner ? 'Decided: plays next' : race && race.targetTaps ? 'First to ' + race.targetTaps + ' taps plays next' + (ends ? ', or ' + ends : '') : ends ? 'Plays next: ' + ends : '';
      live.innerHTML = rows.length ? bars(rows) : '<div class="spn-empty"><strong>No taps yet.</strong><span class="spn-muted">Race standings show up here as viewers tap.</span></div>';
    }
  }

  function paintProgress() {
    const wrap = document.getElementById('spnProg');
    if (!wrap) return;
    const start = dashState && dashState.nowPlayingStartedAtIso;
    const dur = dashState && dashState.nowPlayingDurationSeconds;
    if (!dashStats.nowPlaying || !start || !dur) { wrap.hidden = true; return; }
    const elapsed = Math.max(0, (serverNow() - Date.parse(start)) / 1000);
    const frac = Math.min(1, elapsed / dur);
    wrap.hidden = false;
    document.getElementById('spnFill').style.width = (frac * 100).toFixed(1) + '%';
    document.getElementById('spnBar').setAttribute('aria-valuenow', String(Math.round(frac * 100)));
    document.getElementById('spnEl').textContent = fmt(Math.min(elapsed, dur));
    document.getElementById('spnRem').textContent = '-' + fmt(dur - elapsed);
  }

  let dashBusy = false;
  async function refreshDash() {
    if (!applied || dashBusy || currentTab !== 'dashboard') return;
    dashBusy = true;
    try {
      const sent = Date.now();
      const [c, s, q, st] = await Promise.all([
        api('/config'), api('/stats'), api('/queue'),
        fetch('/api/state', { credentials: 'include' }).then(async r => ({ r, got: Date.now(), d: r.ok ? await r.json() : null })).catch(() => null),
      ]);
      if (c.ok && c.data) dashCfg = c.data;
      if (s.ok && s.data) dashStats = s.data;
      if (s.ok && s.data && typeof window.updateMessageBadge === 'function') window.updateMessageBadge(s.data);
      if (q.ok && q.data) dashQueue = q.data.pending || [];
      if (st && st.d) {
        dashState = st.d;
        if (typeof st.d.serverNowMs === 'number' && st.got - sent <= bestRtt * 1.5) {
          bestRtt = Math.min(bestRtt, st.got - sent);
          clockOffset = st.d.serverNowMs - (sent + st.got) / 2;
        }
      }
      renderDash();
    } finally { dashBusy = false; }
  }

  // ---------- Entry point ----------
  window.SPNew = {
    apply(me) {
      if (applied || !me || me.adminLayout === 'classic') return;
      applied = true;
      document.body.classList.add('ui-new');
      watchDrawerMode();
      sections = readSections();
      buildRail();
      buildTopbar();
      buildDash();
      showNotice(me);
      wrapNavigation();
      setPinned((() => { try { return SPPrefs.get('sp_rail_pinned') === '1'; } catch (_) { return false; } })());
      // Refresh the dashboard whenever the classic page refreshes its stats
      // (socket events, actions), and on a slow timer as a backstop.
      if (typeof window.loadStats === 'function') {
        const origStats = window.loadStats;
        window.loadStats = function () { const r = origStats.apply(this, arguments); refreshDash(); return r; };
      }
      setInterval(refreshDash, 5000);
      setInterval(paintProgress, 1000);
      const active = document.querySelector('.tab-btn.active');
      currentTab = active ? active.dataset.tab : 'dashboard';
      const sec = sections.find(s => s.tab === currentTab);
      if (sec && sec.subs.length) {
        const a = document.querySelector('.tab-pane[data-pane="' + currentTab + '"] .sub-tab.active');
        currentSub = a ? a.dataset.subtab : sec.subs[0].id;
      }
      syncRail();
      refreshDash();
    },
  };
})();
