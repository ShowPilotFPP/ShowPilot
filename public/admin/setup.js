// The setup wizard (lib/setup.js). Opens by itself on a brand-new ShowPilot.
//   SPSetup.start()   after sign-in: opens it, or offers to finish it
//   SPSetup.open(n)   opens it (on step n)
// Every step saves as you go through the same endpoints the normal pages use.
(function () {
  'use strict';
  const h = window.SPPairing.h;
  // The plugin's card in FPP's own list. The browser scrolls to its name and
  // highlights it; that needs a plain link with rel=noopener (not window.open).
  // Browsers that can't do that just open the list.
  const installUrl = (at) => 'http://' + at + '/plugins.php#row-showpilot-plugin:~:text=ShowPilot%20Blackbox';
  const pluginUrl = (at) => 'http://' + at + '/plugin.php?plugin=showpilot-plugin&page=showpilot_ui.html';
  const NAMES = ['Your account', 'Your show', 'Connect FPP', 'Your songs', 'Visitor page', 'Get online', 'Try it'];
  const MODES = [['VOTING', 'Voting', 'Visitors vote. The most votes plays next.'], ['JUKEBOX', 'Jukebox', 'Visitors request songs, played in order.'],
    ['RACE', 'Race', 'Visitors tap fast for their favorite.'], ['LISTEN', 'Listen only', 'Visitors hear the music, no picking.']];
  let root = null, st = null, step = 1, timer = null, live = null, stopWatch = null, since = 0, before = null, save = null;

  async function call(path, method, body) {
    try {
      const r = await fetch('/api/admin' + path, { method: method || 'GET', credentials: 'include',
        headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      const d = await r.json().catch(() => null);
      return { ok: r.ok, status: r.status, data: d || {} };
    } catch (_) { return { ok: false, status: 0, data: { error: 'ShowPilot didn’t answer. Check that it’s running and try again.' } }; }
  }
  const post = (p, b) => call(p, 'POST', b || {});
  const err = (r) => r.data.error || 'That didn’t work. Try again.';

  async function refresh() {
    const r = await call('/setup' + (since ? '?since=' + since : ''));
    if (r.ok) st = r.data;
    return r.ok;
  }
  // Which steps are really done, not just visited.
  function done(n) {
    return [!st.account.needsPassword, !!st.showName, st.player.everSeen, st.songs > 0, step > 5, !!st.publicUrl, st.phoneOpened][n - 1];
  }

  // ---- Frame --------------------------------------------------------
  function build() {
    before = document.activeElement;
    root = h('div', { class: 'spw', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up your show', id: 'setupWizard' },
      h('nav', { class: 'spw-nav', 'aria-label': 'Setup steps' }, h('div', { class: 'spw-brand' }, h('strong', {}, 'ShowPilot'), h('span', {}, 'Set up your show')), h('ol', { id: 'spwSteps' }),
        h('p', { class: 'spw-small' }, 'Everything saves as you go. Leave any time and pick it up again from the Dashboard.')),
      h('div', { class: 'spw-main', role: 'main' }, h('div', { class: 'spw-body', id: 'spwBody', tabindex: '-1' }), h('footer', { class: 'spw-foot', id: 'spwFoot' })));
    root.addEventListener('keydown', (e) => {   // keep Tab inside
      if (e.key !== 'Tab') return;
      const f = [...root.querySelectorAll('button, input, a[href], select')].filter((x) => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
    document.body.appendChild(root);
    document.body.classList.add('spw-open');
  }
  function drawSteps() {
    const locked = st.account.needsPassword;
    root.querySelector('#spwSteps').replaceChildren(...NAMES.map((name, i) => {
      const n = i + 1, ok = done(n);
      return h('li', {}, h('button', { type: 'button', class: 'spw-step' + (n === step ? ' is-now' : '') + (ok ? ' is-done' : ''), 'aria-current': n === step ? 'step' : null, disabled: locked && n > 1, onclick: () => go(n) },
        h('span', { class: 'spw-dot', 'aria-hidden': 'true' }, ok ? '✓' : String(n)), h('span', { class: 'spw-name' }, name), ok ? h('span', { class: 'spw-hide' }, '(done)') : null));
    }));
  }
  // save(): runs before Continue; false or a message keeps you on the step.
  function drawFoot() {
    const last = step === NAMES.length, foot = root.querySelector('#spwFoot'), locked = st.account.needsPassword;
    const next = h('button', { type: 'button', id: 'spwNext', onclick: async () => {
      next.disabled = true;
      try { if (save && !(await save())) return; if (last) await finish(true); else await go(step + 1); } finally { next.disabled = false; }
    } }, last ? 'Turn on for visitors' : 'Continue');
    foot.replaceChildren(...[step > 1 ? h('button', { type: 'button', class: 'secondary', onclick: () => go(step - 1) }, 'Back') : null, h('span', { class: 'spw-gap' }),
      locked ? null : h('button', { type: 'button', class: 'spw-plain', id: 'spwLater', onclick: () => (last ? finish(false) : later()) }, last ? 'Not yet' : 'Finish later'), next].filter(Boolean));
  }
  async function go(n) {
    if (stopWatch) { stopWatch(); stopWatch = null; }
    clearTimeout(timer);
    step = Math.max(1, Math.min(NAMES.length, n)); live = null; save = null;
    if (step === 7) since = Date.now() - 1000;
    call('/setup', 'PUT', { state: 'open', step });
    await refresh();
    if (!root) return;
    if (st.account.needsPassword) step = 1;
    const body = root.querySelector('#spwBody');
    body.replaceChildren(...[STEPS[step - 1]()].flat().filter(Boolean));
    body.scrollTop = 0;
    drawSteps(); drawFoot();
    if (live) live();
    (body.querySelector('[data-first]') || body).focus({ preventScroll: true });
    tick();
  }
  function tick() {
    clearTimeout(timer);
    timer = setTimeout(async () => { if (!root) return; const at = step; if (!document.hidden && await refresh() && root && at === step) { drawSteps(); if (live) live(); } if (root) tick(); }, 2500);
  }
  function close() {
    clearTimeout(timer); if (stopWatch) { stopWatch(); stopWatch = null; }
    if (root) root.remove(); root = null; since = 0;
    document.body.classList.remove('spw-open');
    if (before && before.isConnected) before.focus();
    if (typeof window.loadAll === 'function') window.loadAll();
  }
  async function later() { await call('/setup', 'PUT', { state: 'later', step }); close(); banner(); }
  async function finish(on) {
    const isOn = st.mode !== 'OFF';
    if (on !== isOn && typeof window.toggleViewerControl === 'function') await window.toggleViewerControl();
    await call('/setup', 'PUT', { state: 'done' });
    close(); banner();
  }
  function banner() {
    const dash = document.querySelector('.tab-pane[data-pane="dashboard"]');
    let b = document.getElementById('setupBanner');
    if (b) b.remove();
    refresh().then((ok) => {
      if (!ok || !st.unfinished || !dash) return;
      b = h('div', { id: 'setupBanner', class: 'dash-banner spw-banner', role: 'status' }, h('span', {}, h('strong', {}, 'Your show isn’t fully set up yet. '), 'Pick up where you left off.'),
        h('span', { class: 'spw-row' }, h('button', { type: 'button', class: 'secondary', onclick: async () => { await call('/setup', 'PUT', { state: 'done' }); b.remove(); } }, 'I’m all set'),
          h('button', { type: 'button', onclick: () => open(st.step) }, 'Finish setup')));
      dash.prepend(b);
    });
  }

  // ---- Bits ---------------------------------------------------------
  const title = (t, sub) => [h('h1', {}, t), h('p', { class: 'spw-sub' }, sub)];
  const field = (label, input, hint) => h('div', { class: 'spw-field' }, h('label', { for: input.id }, label), input, hint ? h('p', { class: 'spw-small' }, hint) : null);
  const note = () => h('p', { class: 'spw-note', role: 'alert' });
  const say = (el, text, good) => { el.textContent = text || ''; el.classList.toggle('spw-good', !!good); return !good && !text; };
  const choice = (on, cls, pick, ...kids) => h('button', { type: 'button', class: 'spw-pick ' + cls + (on ? ' is-on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick: pick }, ...kids);

  // ---- 1. Account ---------------------------------------------------
  function account() {
    const n = note(), first = st.account.needsPassword;
    const user = h('input', { id: 'spwUser', type: 'text', autocomplete: 'username', maxlength: '32', autocapitalize: 'none', spellcheck: 'false', 'data-first': true });
    if (!first) user.value = st.account.username;
    const pw = h('input', { id: 'spwPw', type: 'password', autocomplete: 'new-password' }), pw2 = h('input', { id: 'spwPw2', type: 'password', autocomplete: 'new-password' });
    const cur = first ? null : h('input', { id: 'spwCur', type: 'password', autocomplete: 'current-password' });
    save = async () => {
      if (!first && user.value.trim() === st.account.username && !pw.value) return true;   // nothing to change
      if (pw.value !== pw2.value) return say(n, 'The two passwords don’t match.');
      const r = await post('/setup/account', { username: user.value.trim(), password: pw.value, currentPassword: cur ? cur.value : undefined });
      if (!r.ok) return say(n, err(r));
      if (window._ofCurrentUser) { window._ofCurrentUser.username = r.data.username; window._ofCurrentUser.mustChangePassword = false; }
      if (typeof window.renderHeaderUser === 'function') window.renderHeaderUser();
      if (window.SPStudio && window.SPStudio.setName) window.SPStudio.setName(r.data.username);
      return true;
    };
    // Someone who helps run the show gets their own sign-in.
    const hn = note(), hu = h('input', { id: 'spwHelpUser', type: 'text', autocomplete: 'off', maxlength: '32', autocapitalize: 'none', spellcheck: 'false' }), hp = h('input', { id: 'spwHelpPw', type: 'text', autocomplete: 'off' });
    const add = h('button', { type: 'button', class: 'secondary', id: 'spwHelpAdd', onclick: async () => {
      if (hp.value.length < 8) return say(hn, 'Use at least 8 characters for the password.');
      const r = await post('/users', { username: hu.value.trim(), password: hp.value, mustChangePassword: true });
      if (!r.ok) return say(hn, err(r));
      say(hn, '✓ Added ' + hu.value.trim() + '. Give them that password; they pick their own when they first sign in.', true); hu.value = ''; hp.value = '';
    } }, 'Add them');
    return [...title(first ? 'Make your sign-in' : 'Your sign-in', first ? 'You just used the starter one. Pick your own, so nobody else can get in with it.' : 'Change it here, or leave the passwords empty to keep what you have.'),
      field('Username', user), cur ? field('Current password', cur) : null, h('div', { class: 'spw-two' }, field(first ? 'Password' : 'New password', pw, 'At least 8 characters.'), field('Same password again', pw2)), n,
      first ? null : h('details', { class: 'spw-card' }, h('summary', {}, 'Does someone help run the show?'), h('p', { class: 'spw-sub' }, 'They get their own sign-in with the same access as you.'),
        h('div', { class: 'spw-two' }, field('Their username', hu), field('Starter password', hp)), hn, add)];
  }

  // ---- 2. Show ------------------------------------------------------
  function show() {
    const n = note(), name = h('input', { id: 'spwName', type: 'text', maxlength: '80', placeholder: 'Maple Street Lights', 'data-first': true });
    name.value = st.showName;
    save = async () => {
      if (!name.value.trim()) return say(n, 'Give your show a name. You can change it later.');
      const r = await call('/config', 'PUT', { show_name: name.value.trim() });
      return r.ok || say(n, err(r));
    };
    return [...title('What’s your show called?', 'Visitors see this name on their page.'), field('Show name', name), n,
      h('div', { class: 'spw-card spw-line' }, h('div', {}, h('strong', {}, 'Moving from another ShowPilot?'), h('p', { class: 'spw-small' }, 'Load your backup and skip the rest. Your songs, pages and settings come with it.')),
        h('button', { type: 'button', class: 'secondary', id: 'spwBackup', onclick: async () => { await later(); window.switchMainTab('settings'); window.switchTab('backup'); } }, 'Load a backup'))];
  }

  // ---- 3. FPP -------------------------------------------------------
  // Looks for FPP and offers a button that opens it where Install is.
  let fpps = [];   // found so far; kept while going back and forth
  function finder() {
    const box = h('div', { class: 'spw-find', 'aria-live': 'polite' });
    // Opened at a public address: ShowPilot may be on a rented server, whose
    // neighbors are other people's computers. Only look there when asked.
    const home = /^(localhost|\[::1\]|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|lan|home|internal)$|^[^.:]+$/i.test(location.hostname);
    let opened = false, busy = false, last = '', miss = '';   // miss: why the last search found nothing
    const link = (at, ready) => h('a', { class: 'spw-btn', href: ready ? pluginUrl(at) : installUrl(at), target: '_blank', rel: 'noopener noreferrer', onclick: () => { opened = true; setTimeout(() => draw(true), 300); } }, ready ? 'Open ShowPilot in FPP' : 'Open FPP to install');
    const row = (f) => {
      const old = f.major && f.major < 10;
      return h('div', { class: 'spw-fpp' }, h('div', { class: 'spw-grow' }, h('strong', {}, f.name), h('p', { class: 'spw-small' }, [f.address, f.version ? 'FPP ' + f.version : '', f.mode === 'remote' ? 'remote' : ''].filter(Boolean).join(' · ')),
        old ? h('p', { class: 'spw-small' }, 'Update it to FPP 10 or newer first.') : f.installed ? h('p', { class: 'spw-small spw-good' }, '✓ The plugin is installed') : null), old ? null : link(f.address, f.installed));
    };
    const byHand = () => {
      const n = note(), at = h('input', { id: 'spwFppAt', type: 'text', placeholder: '192.168.1.60', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
      const go3 = h('a', { class: 'spw-btn', id: 'spwFppGo', target: '_blank', rel: 'noopener noreferrer', href: '#', onclick: (e) => {
        const v = at.value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
        if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i.test(v)) { e.preventDefault(); return say(n, 'Type FPP’s address, like 192.168.1.60 or fpp.local.'); }
        say(n, ''); go3.href = installUrl(v); opened = true; tip.hidden = false;
      } }, 'Open FPP to install');
      const tip = hint(); tip.hidden = !opened;
      return h('div', { class: 'spw-hand' }, field('FPP’s address', at, 'It’s what you type in your browser to open FPP.'), go3, n, tip);
    };
    const hint = () => h('p', { class: 'spw-small' }, 'FPP opens at ShowPilot Blackbox. Press Install there, then come back here. If you don’t see it, type ShowPilot in FPP’s Find a Plugin box.');
    function draw(force) {
      const k = JSON.stringify([busy, fpps, opened, miss]); if (k === last && !force) return; last = k;
      const again = h('button', { type: 'button', class: 'spw-link', id: 'spwFind', onclick: search }, fpps.length ? 'Look again' : 'Look for FPP');
      if (busy) return box.replaceChildren(h('p', { class: 'spw-small' }, 'Looking for FPP on your network. This takes a few seconds…'));
      if (!fpps.length) return box.replaceChildren(...[miss ? h('p', { class: 'spw-note', id: 'spwMiss', role: 'status' }, miss) : null, byHand(), again].filter(Boolean));
      const todo = fpps.some((f) => !f.installed);
      box.replaceChildren(...[fpps.length > 1 ? h('p', { class: 'spw-small' }, 'Use the one that plays your show.') : null, ...fpps.map(row), opened && todo ? hint() : null,
        h('details', {}, h('summary', { class: 'spw-small' }, 'Is yours not here?'), byHand(), again)].filter(Boolean));
    }
    // Never end a search without saying how it went (beta.38).
    const missed = (d) => d.why === 'docker' ? 'ShowPilot runs in Docker, so it can’t tell what your home network is from this web address. Open ShowPilot at its home-network address (like http://192.168.1.50:3100) and look again, or type FPP’s address below.'
      : d.why === 'none' ? 'This server isn’t on a home network, so there’s nowhere to look for FPP. Type FPP’s address below.'
      : d.why === 'off' ? 'Looking for FPP is turned off on this ShowPilot. Type FPP’s address below.'
      : 'ShowPilot didn’t find FPP on ' + (d.looked || []).map((n) => n + '.x').join(' or ') + '. Check that it’s on. If it’s on another network, type its address below.';
    async function search() {
      if (busy) return; busy = true; draw();
      const r = await post('/setup/find-fpp', { host: location.hostname });
      busy = false; if (r.ok) fpps = r.data.found; miss = r.ok ? (fpps.length ? '' : missed(r.data)) : err(r); if (box.isConnected) draw(true);
    }
    // Install pressed in FPP: the button here turns into the next one.
    let soon = 0;
    async function recheck() {
      if (busy || !fpps.length || Date.now() < soon) return; soon = Date.now() + 5000;
      const r = await post('/setup/find-fpp', { check: fpps.map((f) => f.address) });
      if (!r.ok || busy) return;
      const now = new Map(r.data.found.map((f) => [f.address, f]));
      fpps = fpps.map((f) => now.get(f.address) || f);   // one that's restarting stays
      if (box.isConnected && !(box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT')) draw();   // not while typing
    }
    if (fpps.length || !home) draw(); else search();
    return { box, recheck };
  }
  function fpp() {
    const find = finder();
    const box = h('div', { 'aria-live': 'polite' }), help = h('div', { class: 'spw-small' });
    let pair = null, key = '';
    live = () => {
      find.recheck();
      const ask = window.SPPairing.waiting(pair)[0], ok = ((pair && pair.requests) || []).some((x) => x.state === 'approved' || x.state === 'connected') || !!(pair && pair.code && pair.code.usedBy);
      const code = pair && pair.code;
      const k = [ask && ask.id, ok, st.player.online, st.player.everSeen, code && code.value, code && Math.ceil(code.secondsLeft / 60)].join('|');
      if (k === key) return; key = k;
      if (ask) box.replaceChildren(h('section', { class: 'spw-asking', 'aria-label': 'Show player asking to connect' }, h('div', { class: 'spw-number' }, ask.number),
        h('div', { class: 'spw-grow' }, h('strong', {}, '“' + ask.name + '” wants to connect'), h('p', { class: 'spw-small' }, 'Approve it if FPP shows the same number.')),
        h('div', { class: 'spw-row' }, h('button', { type: 'button', class: 'secondary', onclick: () => window.SPPairing.answer(ask.id, false) }, 'Not mine'), h('button', { type: 'button', id: 'spwApprove', onclick: () => window.SPPairing.answer(ask.id, true) }, 'Approve'))));
      else if (st.player.online) box.replaceChildren(h('section', { class: 'spw-ok' }, h('strong', {}, '✓ FPP is connected'), h('p', { class: 'spw-small' }, 'Next, pick your playlist on the same page in FPP and press Send songs to ShowPilot.')));
      else if (ok) box.replaceChildren(h('section', { class: 'spw-ok' }, h('strong', {}, '✓ Approved'), h('p', { class: 'spw-small' }, 'Waiting for FPP to check in. It takes a few seconds.')));
      else box.replaceChildren(h('section', { class: 'spw-wait' }, st.player.everSeen ? 'FPP has connected before but isn’t checking in right now.' : 'Waiting for FPP. Its request shows up here.'));
      const cb = ask || ok || st.player.online ? null : window.SPPairing.codeBox(pair);
      help.replaceChildren(...(cb ? [cb] : st.player.online || ask ? [] : [document.createTextNode('FPP can’t find ShowPilot? '), h('button', { type: 'button', class: 'spw-link', id: 'spwCode', onclick: () => window.SPPairing.makeCode() }, 'Use a setup code instead')]));
    };
    stopWatch = window.SPPairing.watch((d) => { pair = d; if (step === 3 && root && live) live(); });
    return [...title('Connect FPP', 'FPP runs your show. A small plugin on it talks to ShowPilot. It needs FPP 10 or newer.'),
      h('ol', { class: 'spw-how' }, h('li', {}, 'Install the ShowPilot plugin in FPP.', find.box),
        h('li', {}, 'In FPP, open Content Setup, then ShowPilot, and press Find ShowPilot.')), box, help];
  }

  // ---- 4. Songs -----------------------------------------------------
  function songs() {
    const head = h('div', {}), list = h('div', { class: 'spw-songs' });
    let had = -1;
    live = async () => {
      if (st.songs === had) return; had = st.songs;
      if (!st.songs) { head.replaceChildren(...title('No songs yet', 'On the ShowPilot page in FPP, pick the playlist visitors can choose from and press Send songs to ShowPilot. They show up here by themselves.')); list.replaceChildren(h('p', { class: 'spw-wait' }, 'Waiting for songs.')); return; }
      const r = await call('/sequences');
      if (!r.ok) { had = -1; return; }
      head.replaceChildren(...title('Your songs are here', 'They came from your FPP playlist. Switch off anything visitors shouldn’t pick, like announcements.'));
      list.replaceChildren(...r.data.filter((s) => s.active !== 0 && !s.is_psa).map((s) => {
        const name = s.display_name || s.name, len = s.duration_seconds ? Math.floor(s.duration_seconds / 60) + ':' + String(Math.round(s.duration_seconds) % 60).padStart(2, '0') : '';
        const box = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Visitors can pick ' + name, onchange: async () => { const x = await call('/sequences/' + s.id, 'PATCH', { visible: box.checked ? 1 : 0 }); if (!x.ok) box.checked = !box.checked; } });
        box.checked = !!s.visible;
        return h('label', { class: 'spw-song' }, h('span', { class: 'spw-grow' }, h('strong', {}, name), s.artist ? h('span', { class: 'spw-small' }, s.artist) : null), h('span', { class: 'spw-small' }, len), h('span', { class: 'toggle' }, box, h('span', { class: 'slider' })));
      }), h('p', { class: 'spw-small spw-pad' }, 'You can change all of this later on the Sequences page.'));
    };
    return [head, list];
  }

  // ---- 5. Visitor page ----------------------------------------------
  function page() {
    const looks = h('div', { class: 'spw-looks' }), modes = h('div', { class: 'spw-modes' }), n = note();
    const drawModes = () => modes.replaceChildren(...MODES.map(([id, name, text]) => choice(st.mode === id, 'spw-mode', async () => {
      const r = await call('/config', 'PUT', { viewer_control_mode: id }); if (!r.ok) return say(n, err(r)); st.mode = id; drawModes();
    }, h('strong', {}, name), h('span', { class: 'spw-small' }, text))));
    const drawLooks = async () => {
      const r = await call('/templates'); if (!r.ok) return say(n, err(r));
      looks.replaceChildren(...r.data.map((t) => choice(!!t.is_active, 'spw-look', async () => {
        if (t.is_active) return; const x = await post('/templates/' + t.id + '/activate'); if (!x.ok) return say(n, err(x));
        r.data.forEach((o) => { o.is_active = o.id === t.id ? 1 : 0; }); [...looks.children].forEach((b, i) => { const on = !!r.data[i].is_active; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
      }, h('span', { class: 'spw-shot', 'aria-hidden': 'true' }, h('iframe', { src: '/?preview=' + t.id, sandbox: 'allow-same-origin', tabindex: '-1', loading: 'lazy', title: '', onload: (e) => {
        // A still picture of the page (no scripts), without the admin's own button on it.
        try { e.target.contentDocument.querySelectorAll('a[href^="/admin"]').forEach((a) => a.remove()); } catch (_) { /* only looks */ }
      } })), h('span', { class: 'spw-cap' }, t.name))));
    };
    drawModes(); drawLooks();
    return [...title('What do visitors see and do?', 'Pick a look for their page, then how they take part. Both can change any time.'), looks, h('h2', {}, 'How they take part'), modes, n];
  }

  // ---- 6. Online ----------------------------------------------------
  function online() {
    const ways = h('div', { class: 'spw-ways' }), more = h('div', {}), n = note();
    let way = st.publicUrl ? 'have' : 'tunnel', tunnel = null;
    const addr = h('input', { id: 'spwAddr', type: 'url', placeholder: 'https://lights.example.com', autocomplete: 'off', spellcheck: 'false' });
    addr.value = st.publicUrl;
    const check = async () => {
      say(n, 'Checking…', true);
      const r = await post('/setup/address', { url: addr.value });
      if (!r.ok) return say(n, err(r));
      addr.value = r.data.url; await refresh(); drawSteps();
      say(n, r.data.works ? '✓ Your page opens at ' + r.data.url : 'Saved, but ShowPilot couldn’t confirm it. ' + r.data.reason + ' Try it on your phone with Wi-Fi off.', r.data.works);
      return true;
    };
    const addrBox = (label) => h('div', { class: 'spw-card' }, field(label, addr), h('button', { type: 'button', class: 'secondary', id: 'spwCheck', onclick: check }, 'Save and check'), n);
    save = async () => { if (way === 'home' || !addr.value.trim() || addr.value.trim() === st.publicUrl) return true; return !!(await check()); };
    const drawMore = async () => {
      if (way === 'home') return more.replaceChildren(h('p', { class: 'spw-sub' }, 'You can put it online later from Settings, Public Access.'));
      if (way === 'have') return more.replaceChildren(addrBox('Your page’s address'));
      const s = await call('/cloudflared/status'); if (way !== 'tunnel') return;
      tunnel = s.data;
      if (!s.ok || tunnel.supported === false) return more.replaceChildren(h('p', { class: 'spw-note' }, (tunnel && tunnel.unsupportedReason) || 'The tunnel can’t run on this computer.'));
      const tn = note(), tok = h('input', { id: 'spwTok', type: 'password', autocomplete: 'off', placeholder: 'eyJhIjoi…' });
      const go2 = h('button', { type: 'button', class: 'secondary', id: 'spwTunnel', onclick: async () => {
        go2.disabled = true;
        try {
          if (!tok.value.trim()) return say(tn, 'Paste the token first.');
          if (!tunnel.installed) { say(tn, 'Getting Cloudflare’s tunnel program. This takes about half a minute…', true); const i = await post('/cloudflared/install'); if (!i.ok || i.data.ok === false) return say(tn, err(i)); }
          say(tn, 'Connecting…', true);
          const r = await post('/cloudflared/token', { token: tok.value.trim() }); if (!r.ok) return say(tn, err(r));
          tok.value = ''; await drawMore();
        } finally { go2.disabled = false; }
      } }, 'Connect');
      more.replaceChildren(h('div', { class: 'spw-card' }, tunnel.hasToken ? h('p', { class: 'spw-good' }, '✓ The tunnel is set up on this ShowPilot.') : null,
        field(tunnel.hasToken ? 'Use a different tunnel token' : 'Paste your tunnel token from Cloudflare', tok), go2, tn,
        h('details', {}, h('summary', {}, 'Show me how to get it'), h('ol', { class: 'spw-how' }, h('li', {}, 'Sign in at dash.cloudflare.com. Your domain has to be added there first.'), h('li', {}, 'Open Networks, then Tunnels, and press Create a tunnel. Choose Cloudflared and give it any name.'),
          h('li', {}, 'On the next screen, copy the long string after --token. Don’t run the command. Paste it above.'), h('li', {}, 'Press Next. Pick a name and your domain, set the service to HTTP and the URL to 127.0.0.1:' + (location.port || '3100') + ', and save.')))), addrBox('Then the address you picked in Cloudflare'));
    };
    const draw = () => { ways.replaceChildren(...[['tunnel', 'Free Cloudflare tunnel', 'No router changes. You need a free Cloudflare account and a web address you own.'], ['have', 'I already have an address for it', 'Type the address and ShowPilot checks that it works.'],
      ['home', 'Home network only, for now', 'Good for trying things out. Only phones on your Wi-Fi can open the page.']].map(([id, name, text]) => choice(way === id, 'spw-way', () => { way = id; say(n, ''); draw(); }, h('span', { class: 'spw-radio', 'aria-hidden': 'true' }), h('span', {}, h('strong', {}, name), h('span', { class: 'spw-small' }, text))))); drawMore(); };
    draw();
    return [...title('How will visitors reach your page?', 'People in their cars are on cell data, so your page needs to be on the internet. You can also do this later.'), ways, more];
  }

  // ---- 7. Try it ----------------------------------------------------
  function tryIt() {
    const list = h('ul', { class: 'spw-checks', 'aria-live': 'polite' });
    // Without a public address: this page's own address if a phone could use it.
    const here = !/^(localhost|127\.|\[?::1)/.test(location.hostname) && location.protocol === 'http:' ? location.origin : st.homeUrls[0] || '';
    const url = st.publicUrl || here, qr = st.publicUrl ? '/api/admin/qr-code?cb=' + encodeURIComponent(url) : url ? '/api/admin/setup/qr?at=' + encodeURIComponent(url) : '';
    const pick = { VOTING: 'A vote came through', JUKEBOX: 'A request came through' }[st.mode];
    live = () => list.replaceChildren(...[['FPP is connected', st.player.online, st.player.everSeen ? 'Not checking in right now' : 'Not yet'], ['Songs are here', st.songs > 0, '', st.songs + (st.songs === 1 ? ' song' : ' songs')],
      ['Your page has a web address', !!st.publicUrl, 'Home network only'], ['A phone opened your page', st.phoneOpened, 'Waiting for a phone'], pick ? [pick, st.picked, 'Waiting'] : null].filter(Boolean)
      .map(([name, ok, no, yes]) => h('li', { class: ok ? 'is-done' : '' }, h('span', { class: 'spw-dot', 'aria-hidden': 'true' }, ok ? '✓' : ''), h('span', { class: 'spw-grow' }, name), h('span', { class: 'spw-small' }, ok ? yes || 'Yes' : no))));
    return [...title('Try it on your phone', url ? 'Scan the code' + (pick ? ' and pick a song' : '') + '. ' + (st.publicUrl ? 'Turn off Wi-Fi first, to see what your visitors get. ' : 'Use the same Wi-Fi as ShowPilot. ') + 'ShowPilot ticks things off as they work.' : 'Open ShowPilot’s address on a phone on your Wi-Fi. ShowPilot ticks things off as they work.'),
      h('div', { class: 'spw-try' }, url ? h('div', { class: 'spw-qr' }, h('img', { src: qr, alt: 'QR code for ' + url, onerror: (e) => e.target.remove() }), h('div', {}, url)) : null, list)];
  }
  const STEPS = [account, show, fpp, songs, page, online, tryIt];

  // Notices about what changed mean nothing to someone who just installed it.
  function skipNews() {
    try { window.SPPrefs.set('sp_studio_notice', '1'); } catch (_) { /* shown once more, that's all */ }
    document.querySelectorAll('.sps-notice').forEach((e) => e.remove());
  }

  async function open(n) { if (root) return; if (!(await refresh())) return; build(); await go(n || 1); }
  window.SPSetup = {
    open,
    // true when the wizard takes over (it also handles the starter password).
    async start() {
      window.SPPairing.start();
      if (!(await refresh())) return false;
      if (st.open) { if (st.account.needsPassword) skipNews(); await open(st.step); return true; }
      banner(); return false;
    },
  };
})();
