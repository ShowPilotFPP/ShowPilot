// ============================================================
// Badge designer (Sequences > Categories & labels, v0.33.291-beta.26+)
// ============================================================
// Only on computer-sized screens: below 1024 px nothing here is built, and the
// card just says the badges have a design. What a design means (CSS, markup,
// fitting to the page) is all in /badge-design.js, which the viewer page uses
// too, so the preview is the real thing. Saves by itself.
(function () {
  'use strict';
  const wide = window.matchMedia('(min-width: 1024px)');
  const SWATCHES = ['#d92626', '#e8590c', '#f2b705', '#15803d', '#0e7490', '#2563eb', '#7c3aed', '#db2777', '#0f172a', '#ffffff'];
  const B = () => window.SPBadgeDesign;
  let host, design = null, cur = 'new', num = 0, tab = 'design', undo = null, saveTimer = 0, saving = Promise.resolve();
  let pvWide = false, pvDark = true, pvCards = false, frame = null, editor = null;

  const h = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null) return;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'style') e.style.cssText = v;
      else if (k in e && k !== 'list') e[k] = v;
      else e.setAttribute(k, v);
    });
    kids.flat().forEach((c) => { if (c !== null && c !== undefined && c !== false) e.append(c); });
    return e;
  };
  const CSS = `
  .sbd { margin-top: 1rem; }
  .sbd button { margin: 0; }
  .sbd-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; }
  .sbd-looks { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 0.6rem; margin: 0.9rem 0 1.1rem; }
  .sbd-looks button { padding: 0.6rem; text-align: left; font-size: 0.85rem; min-height: 0; }
  .sbd-look { display: flex; justify-content: center; align-items: center; gap: 7px; height: 42px; margin-bottom: 0.5rem; border-radius: 7px; background: #e6f1fd; overflow: hidden; }
  .sbd-look i { width: 24px; height: 11px; border-radius: 3px; box-sizing: border-box; }
  .sbd-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.4rem; align-items: start; }
  .sbd-h { font-weight: 600; font-size: 0.9rem; margin: 1.1rem 0 0.45rem; display: flex; justify-content: space-between; gap: 0.5rem; }
  .sbd-h span { font-weight: 400; color: var(--text-muted); }
  .sbd-pick { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .sbd-pick button, .sbd-styles button { padding: 0.4rem 0.75rem; min-height: 36px; font-size: 0.86rem; display: inline-flex; align-items: center; gap: 0.45rem; }
  .sbd-pick i { width: 11px; height: 11px; border-radius: 50%; border: 1px solid rgba(255,255,255,.45); }
  .sbd-styles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.4rem; }
  .sbd-styles button { justify-content: center; }
  .sbd button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft, rgba(239,68,68,.15)); font-weight: 600; }
  .sbd-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 1.3rem; }
  .sbd-place { position: relative; height: 118px; border: 2px solid var(--border-hover, var(--border)); border-radius: 12px; background: var(--bg-input); }
  .sbd-place > i { position: absolute; background: var(--border-hover, var(--border)); border-radius: 5px; }
  .sbd-place button { position: absolute; width: 42px; height: 24px !important; min-height: 0 !important; padding: 0; border: 2px dashed var(--text-muted); border-radius: 6px; background: var(--bg-elevated); }
  .sbd-place button[aria-pressed="true"] { border: 2px solid #fff; box-shadow: 0 0 0 1px var(--border); }
  .sbd-range { display: flex; align-items: center; gap: 0.6rem; font-size: 0.85rem; margin: 0.35rem 0; }
  .sbd-range > span { flex: 0 0 5.4rem; } .sbd-range input { flex: 1; min-width: 0; width: auto; margin: 0; padding: 0; accent-color: var(--accent); }
  .sbd-range output { flex: 0 0 3rem; text-align: right; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .sbd-sw { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .sbd-sw button { width: 24px; height: 24px !important; min-height: 0 !important; padding: 0 !important; border-radius: 50% !important; border: 1px solid var(--border-hover, var(--border)); }
  .sbd .sbd-sw button[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--bg-elevated), 0 0 0 4px var(--text); }
  .sbd-sw input { width: 40px; height: 28px; padding: 1px; margin: 0; }
  .sbd-side { position: sticky; top: 84px; }
  .sbd-side iframe { display: block; width: 100%; height: 520px; border: 1px solid var(--border); border-radius: 12px; background: #fff; }
  .sbd-css { display: block; max-height: 230px; overflow: auto; margin: 0; padding: 0.7rem 0.85rem; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-input); font: 12px/1.55 var(--font-mono, ui-monospace, monospace); white-space: pre-wrap; overflow-wrap: anywhere; }
  .sbd-editor { height: 260px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .sbd-editor textarea { width: 100%; height: 100%; margin: 0; border: 0; border-radius: 0; font: 13px/1.5 var(--font-mono, ui-monospace, monospace); resize: none; }
  .sbd-saved { font-size: 0.82rem; color: var(--text-muted); }
  @media (max-width: 1023px) { .sbd { display: none !important; } }`;

  // ---------- Data ----------
  const cfgNow = () => (design.mode === 'order' ? design.order[num] : (cur === '' ? design.other : design.names[cur] || design.other));
  // Every badge: the ready-made ones, those songs use, those with a design.
  function names() {
    const out = [];
    const add = (n) => { if (n && !out.some((x) => B().key(x) === B().key(n))) out.push(n); };
    BADGE_PRESETS.forEach(add);
    (typeof sequencesCache !== 'undefined' ? sequencesCache || [] : []).forEach((s) => (s.badges || []).forEach(add));
    Object.keys(design.names).forEach(add);
    return out;
  }
  const label = () => (design.mode === 'order' ? ['1st badge', '2nd badge', '3rd badge'][num] : cur === '' ? 'All others' : names().find((n) => B().key(n) === cur) || cur);
  function set(change) {
    const next = B().cleanDesign({ ...JSON.parse(JSON.stringify(cfgNow())), ...change });
    if (design.mode === 'order') design.order[num] = next;
    else if (cur === '') design.other = next;
    else design.names[cur] = next;
    undo = null;
    changed();
  }
  const setPos = (change) => { const c = cfgNow(); set({ pos: { ...c.pos, [c.style]: { ...B().posOf(c), ...change } } }); };
  function changed(quiet) {
    paintPreview();
    if (!quiet) paint();
    status('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
  }
  function save() {
    clearTimeout(saveTimer); saveTimer = 0;
    const body = JSON.stringify({ design });
    // One at a time, so an older save can't land after a newer one.
    saving = saving.then(() => api('/badge-design', { method: 'PUT', body })).then((r) => { if (!saveTimer) status(r.ok ? 'Saved' : 'Could not save. Check the connection and change something again.'); })
      .catch(() => status('Could not save. Check the connection and change something again.'));
  }
  const status = (t) => { const e = host && host.querySelector('.sbd-saved'); if (e) e.textContent = t; };
  window.addEventListener('pagehide', () => { if (saveTimer) fetch('/api/admin/badge-design', { method: 'PUT', credentials: 'include', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ design }) }); });

  // ---------- Controls ----------
  const pressed = (on) => ({ type: 'button', className: 'secondary', 'aria-pressed': on ? 'true' : 'false' });
  const seg = (aria, value, opts, pickFn) => h('div', { className: 'sbd-pick', role: 'group', 'aria-label': aria }, opts.map(([v, t]) => h('button', { ...pressed(v === value), onclick: () => pickFn(v) }, t)));
  function range(text, value, min, max, unit, on) {
    const out = h('output', {}, value + unit);
    const inp = h('input', { type: 'range', min, max, value, 'aria-label': text, oninput: () => { out.textContent = inp.value + unit; on(Number(inp.value)); } });
    return h('label', { className: 'sbd-range' }, h('span', {}, text), inp, out);
  }
  // Sliders and color pickers change things without redrawing the controls
  // (that would drop the drag); everything else redraws.
  function setLive(change) {
    const c = B().cleanDesign({ ...JSON.parse(JSON.stringify(cfgNow())), ...change });
    if (design.mode === 'order') design.order[num] = c; else if (cur === '') design.other = c; else design.names[cur] = c;
    undo = null;
    changed(true);
  }
  function colors(title, value, name) {
    return h('div', {}, h('div', { className: 'sbd-h' }, title), h('div', { className: 'sbd-sw', role: 'group', 'aria-label': title },
      SWATCHES.map((s) => h('button', { type: 'button', style: 'background:' + s, title: s, 'aria-label': s, 'aria-pressed': s === value ? 'true' : 'false', onclick: () => set({ [name]: s }) })),
      h('input', { type: 'color', value, title: 'Any color', 'aria-label': title + ': any color', oninput: (e) => setLive({ [name]: e.target.value }), onchange: () => paint() })));
  }
  const SPOTS = { tl: 'left:7px;top:7px', tr: 'right:7px;top:7px', br: 'right:7px;bottom:7px', bl: 'left:7px;bottom:7px', name: 'left:49%;top:38px', cover: 'left:44px;top:62px' };
  function placement(c) {
    const st = B().STYLES[c.style], p = B().posOf(c);
    return h('div', {}, h('div', { className: 'sbd-h' }, 'Placement', h('span', {}, B().PLACES[p.place])),
      h('div', { className: 'sbd-place' },
        h('i', { style: 'left:34px;top:34px;width:48px;height:48px;border-radius:50%' }), h('i', { style: 'left:96px;top:45px;width:22%;height:9px' }), h('i', { style: 'left:96px;top:66px;width:15%;height:7px;opacity:.6' }),
        st.places.map((k) => h('button', { type: 'button', title: B().PLACES[k], 'aria-label': B().PLACES[k], 'aria-pressed': k === p.place ? 'true' : 'false', 'data-place': k,
          style: SPOTS[k] + (k === p.place ? ';background:' + c.bg : ''), onclick: () => setPos({ place: k, x: 0, y: 0 }) }))),
      range('Left / right', p.x, -B().NUDGE, B().NUDGE, 'px', (x) => setLive({ pos: { ...cfgNow().pos, [c.style]: { ...B().posOf(cfgNow()), x } } })),
      range('Up / down', p.y, -B().NUDGE, B().NUDGE, 'px', (y) => setLive({ pos: { ...cfgNow().pos, [c.style]: { ...B().posOf(cfgNow()), y } } })));
  }
  const lookIcon = (l) => h('span', { className: 'sbd-look', 'aria-hidden': 'true' }, [0, 1, 2].map((i) => {
    const c = l.at(i);
    return h('i', { style: ({ pill: `background:${c.bg};border-radius:9px`, flag: `background:${c.bg};transform:rotate(${B().posOf(c).place === 'tl' ? -40 : 40}deg)`, tag: `background:${c.bg};clip-path:polygon(6px 0,100% 0,100% 100%,6px 100%,0 50%)`,
      outline: `border:2px solid ${c.bg}`, sticker: `background:${c.bg};transform:rotate(-8deg)`, none: `height:22px;border:2px solid ${c.glowColor};box-shadow:0 0 7px 1px ${c.glowColor}` })[c.style] });
  }));
  function useLook(l) {
    const before = JSON.stringify(design);
    if (design.mode === 'order') design.order = [0, 1, 2].map((i) => l.at(i));
    else { const all = names(); all.forEach((n, i) => { design.names[B().key(n)] = l.at(i); }); design.other = l.at(all.length); }
    design = B().clean(design);
    undo = before;
    changed();
  }

  function designPane() {
    const c = cfgNow();
    const tabs = design.mode === 'order' ? ['1st badge', '2nd badge', '3rd badge'].map((t, i) => [t, design.order[i], i === num, () => { num = i; paint(); paintPreview(); }])
      : names().map((n) => [n, design.names[B().key(n)] || design.other, B().key(n) === cur, () => { cur = B().key(n); paint(); paintPreview(); }])
        .concat([['All others', design.other, cur === '', () => { cur = ''; paint(); paintPreview(); }]]);
    return h('div', {},
      h('div', { className: 'sbd-row', style: 'justify-content: space-between' }, h('strong', {}, 'Design each badge'),
        seg('Design badges by', design.mode, [['name', 'By badge name'], ['order', 'By order']], (m) => { design.mode = m; undo = null; changed(); })),
      h('p', { className: 'muted', style: 'font-size:0.82rem;margin:0.4rem 0 0.7rem' }, design.mode === 'name' ? 'Each badge looks the same on every song. "All others" is for badges you haven\'t designed.' : 'A song\'s first badge gets the 1st design, its second the 2nd, and so on.'),
      h('div', { className: 'sbd-pick', role: 'group', 'aria-label': 'Badge to design' }, tabs.map(([t, d, on, go]) => h('button', { ...pressed(on), 'data-badge': t, onclick: go }, h('i', { style: 'background:' + (d.style === 'none' ? (d.glow ? d.glowColor : 'transparent') : d.bg) }), t))),
      h('div', { className: 'sbd-h' }, 'Style'),
      h('div', { className: 'sbd-styles', role: 'group', 'aria-label': 'Style' }, Object.entries(B().STYLES).map(([id, s]) => h('button', { ...pressed(c.style === id), 'data-style': id, onclick: () => set({ style: id }) }, s.name))),
      c.style === 'none' ? h('p', { className: 'muted', style: 'font-size:0.85rem;margin:0.7rem 0 0' }, c.glow ? 'No label: only the glow marks the song.' : 'No label and no glow, so this badge doesn\'t show. Turn on the glow below to mark the song without a label.')
        : h('div', { className: 'sbd-two' }, placement(c), h('div', {},
          colors(c.style === 'outline' ? 'Border color' : 'Badge color', c.bg, 'bg'), colors('Text color', c.fg, 'fg'),
          h('div', { className: 'sbd-h' }, 'Size'), range('Text', c.size, 8, 22, 'px', (size) => setLive({ size })))),
      h('div', { className: 'sbd-h' }, 'Glow'),
      h('label', { style: 'display:flex;align-items:center;gap:0.5rem;margin:0;font-size:0.9rem' }, h('input', { type: 'checkbox', className: 'sbd-glow', checked: !!c.glow, style: 'width:auto;margin:0', onchange: (e) => set({ glow: e.target.checked ? 1 : 0 }) }), 'Glowing outline around the song'),
      c.glow ? h('div', { className: 'sbd-two' }, colors('Glow color', c.glowColor, 'glowColor'), h('div', {}, h('div', { className: 'sbd-h' }, 'Strength'), range('Glow', c.glowSize, 2, 40, 'px', (glowSize) => setLive({ glowSize })))) : null);
  }

  // ---------- CSS tab ----------
  function oneCss() {
    const id = design.mode === 'order' ? 'number-' + (num + 1) : (cur === '' || !design.names[cur] ? 'other' : B().slug(cur));
    return B().designCss(cfgNow(), id, label());
  }
  function setCss(v, fromEditor) {
    design.css = v;
    if (!fromEditor && editor) editor.set(v);
    changed(true);
  }
  function cssPane() {
    const box = h('div', { className: 'sbd-editor' });
    const pane = h('div', {},
      h('div', { className: 'sbd-h', style: 'margin-top:0' }, 'Generated CSS', h('span', {}, 'from the Design tab, updates by itself')),
      h('pre', { className: 'sbd-css', tabIndex: 0 }, B().generated(design)),
      h('div', { className: 'sbd-row', style: 'margin:0.6rem 0 0' },
        h('button', { type: 'button', className: 'secondary sbd-copy', onclick: () => setCss((design.css.trim() ? design.css.replace(/\s+$/, '') + '\n\n' : '') + oneCss() + '\n') }, 'Copy “' + label() + '” to my CSS'),
        h('span', { className: 'muted', style: 'font-size:0.82rem' }, 'Pick the badge on the Design tab.')),
      h('div', { className: 'sbd-h' }, 'Your CSS', h('span', {}, 'always wins over the generated CSS')), box);
    mountEditor(box);
    return pane;
  }
  function mountEditor(box) {
    const plain = () => {
      const t = h('textarea', { value: design.css, spellcheck: false, 'aria-label': 'Your CSS', oninput: () => setCss(t.value, true) });
      box.append(t);
      editor = { set: (v) => { t.value = v; }, drop() {} };
    };
    if (typeof require === 'undefined' || typeof require.config !== 'function') return plain();
    require.config({ paths: { vs: '/vendor/monaco/vs' } });
    // Later, not now: with Monaco already loaded the callback can run at once,
    // before the box is on the page.
    setTimeout(() => require(['vs/editor/editor.main'], () => {
      if (!box.isConnected) return;
      let theirs = false;
      const m = monaco.editor.create(box, { value: design.css, language: 'css', automaticLayout: true, wordWrap: 'on', minimap: { enabled: false }, fontSize: 13, ariaLabel: 'Your CSS', scrollBeyondLastLine: false });
      m.onDidChangeModelContent(() => { if (!theirs) setCss(m.getValue(), true); });
      editor = { set: (v) => { theirs = true; m.setValue(v); theirs = false; }, drop: () => { const model = m.getModel(); m.dispose(); if (model) model.dispose(); } };
    }, plain), 0);
  }

  // ---------- Preview ----------
  const COVERS = [['#b91c1c', '#14532d'], ['#0369a1', '#7dd3fc'], ['#ca8a04', '#fde047'], ['#4c1d95', '#a78bfa']];
  const cover = (i) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${COVERS[i][0]}"/><stop offset="1" stop-color="${COVERS[i][1]}"/></linearGradient></defs><rect width="120" height="120" fill="url(#g)"/></svg>`);
  function previewDoc() {
    return `<!DOCTYPE html><html><head><style>
      * { box-sizing: border-box; } body { margin: 0; padding: 18px; font: 16px/1.4 system-ui, sans-serif; background: #fff; }
      .list { display: grid; gap: 14px; margin: 0 auto; max-width: 358px; } body.wide .list { max-width: none; }
      .sequence-item { border: 2px solid #a5c8ec; border-radius: 14px; background: #e6f1fd; color: #0f2a52; padding: 12px; }
      .sequence-item > div { display: grid; grid-template-columns: 56px minmax(0, 1fr); column-gap: 14px; align-items: center; min-height: 56px; }
      .sequence-image { grid-area: 1 / 1 / 3 / 2; width: 56px; height: 56px; border-radius: 50%; object-fit: cover; }
      .sequence-name { grid-column: 2; font-weight: 800; align-self: end; } .sequence-artist { grid-column: 2; font-size: 14px; opacity: .8; align-self: start; }
      body.dark { background: #0d0620; } body.dark .sequence-item { background: #1b1036; border-color: #4b3b78; color: #fff; }
      body.cards .list { grid-template-columns: 1fr 1fr; } body.cards .sequence-item > div { display: block; text-align: center; } body.cards .sequence-image { width: 100%; height: auto; aspect-ratio: 1; border-radius: 9px; margin-bottom: 8px; } body.cards .sequence-name { display: block; }
      </style><style id="d"></style><script src="/badge-design.js?v=1"><\/script></head><body><div class="list"></div></body></html>`;
  }
  function paintPreview() {
    if (!frame || !frame.contentDocument || !frame.contentDocument.querySelector('.list')) return;
    const doc = frame.contentDocument, d = { ...design, on: 1 };
    const all = names(), me = design.mode === 'name' ? (cur === '' ? 'Just Added' : label()) : '';
    const others = all.filter((n) => n !== me);
    const songs = design.mode === 'order'
      ? [['It’s Beginning to Look Like a Very Long Song Title', 'The Evergreen Trio', all.slice(0, 2)], ['Snowed In Boogie', 'Marla Frost', all.slice(2, 5)], ['Reindeer Ping Pong', 'DJ Tinsel', all.slice(1, 2)], ['Quiet Porch Lights', 'Ada Winters', []]]
      : [['It’s Beginning to Look Like a Very Long Song Title', 'The Evergreen Trio', [me]], ['Snowed In Boogie', 'Marla Frost', [me, others[0], others[1]]], ['Reindeer Ping Pong', 'DJ Tinsel', [others[2], me]], ['Quiet Porch Lights', 'Ada Winters', []]];
    doc.body.className = [pvWide && 'wide', pvDark && 'dark', pvCards && 'cards'].filter(Boolean).join(' ');
    doc.getElementById('d').textContent = B().css(d);
    doc.querySelector('.list').innerHTML = songs.map(([t, a, b], i) => {
      const m = b.length ? B().markup(d, b, true) : { cls: '', layer: '', name: '' };
      return `<div class="sequence-item ${m.cls}"><div><img class="sequence-image" alt="" src="${cover(i)}"><span class="sequence-name">${escapeHtml(t)}${m.name}</span><div class="sequence-artist">${escapeHtml(a)}</div></div>${m.layer}</div>`;
    }).join('');
  }
  function previewPane() {
    const bar = h('div', { className: 'sbd-row', style: 'justify-content:space-between;margin-bottom:0.6rem' });
    const drawBar = () => bar.replaceChildren(h('strong', {}, 'Preview'), h('div', { className: 'sbd-row' },
      seg('Song layout', pvCards, [[false, 'List'], [true, 'Cards']], (v) => { pvCards = v; drawBar(); paintPreview(); }),
      seg('Preview width', pvWide, [[false, 'Phone'], [true, 'Wide']], (v) => { pvWide = v; drawBar(); paintPreview(); }),
      seg('Page color', pvDark, [[false, 'Light'], [true, 'Dark']], (v) => { pvDark = v; drawBar(); paintPreview(); })));
    drawBar();
    frame = h('iframe', { title: 'Badge preview', srcdoc: previewDoc(), onload: paintPreview });
    return h('div', { className: 'sbd-side' }, bar, frame, h('p', { className: 'muted', style: 'font-size:0.8rem;margin:0.6rem 0 0' }, 'Sample songs. On your viewer page the badges fit themselves to your template, and titles make room for them.'));
  }

  // ---------- Page ----------
  let left = null, looks = null;
  function paint() {
    if (!left) return;
    const on = document.activeElement && host.contains(document.activeElement) ? document.activeElement : null;
    const again = on && ['data-style', 'data-place', 'data-badge'].map((a) => on.getAttribute(a) && '[' + a + '="' + CSS_escape(on.getAttribute(a)) + '"]').find(Boolean);
    if (editor) { editor.drop(); editor = null; }
    left.replaceChildren(h('div', { className: 'sbd-row', style: 'margin-bottom:0.9rem;justify-content:space-between' },
      seg('Designer view', tab, [['design', 'Design'], ['css', 'CSS']], (t) => { tab = t; paint(); }), h('span', { className: 'sbd-saved', role: 'status' }, '')), h('div', { className: 'sbd-pane' }));
    left.lastChild.append(tab === 'css' ? cssPane() : designPane());
    looks.replaceChildren(h('div', { className: 'sbd-row', style: 'justify-content:space-between' }, h('span', { className: 'muted', style: 'font-size:0.85rem' }, 'Start from a ready-made look, or design each badge yourself.'),
      undo ? h('button', { type: 'button', className: 'secondary sbd-undo', onclick: () => { design = JSON.parse(undo); undo = null; changed(); } }, 'Undo look') : null),
    h('div', { className: 'sbd-looks', role: 'group', 'aria-label': 'Ready-made looks' }, B().LOOKS.map((l) => h('button', { type: 'button', className: 'secondary', onclick: () => useLook(l) }, lookIcon(l), l.name))));
    if (again) { const e = left.querySelector(again); if (e) e.focus({ preventScroll: true }); }
  }
  const CSS_escape = (s) => String(s).replace(/["\\]/g, '\\$&');
  function build() {
    if (!host || !design) return;
    const on = !!design.on;
    const toggle = document.getElementById('cfgBadgeDesigner');
    if (toggle) toggle.checked = on;
    document.querySelectorAll('.badge-simple').forEach((e) => { e.style.display = on ? 'none' : ''; });
    const note = document.getElementById('badgeDesignerNote');
    if (note) note.style.display = on && !wide.matches ? '' : 'none';
    if (editor) { editor.drop(); editor = null; }
    host.replaceChildren(); left = looks = frame = null;
    if (!wide.matches || !on) return;
    if (!document.getElementById('sbd-css')) document.head.append(h('style', { id: 'sbd-css', textContent: CSS }));
    looks = h('div', {}); left = h('div', {});
    host.append(looks, h('div', { className: 'sbd-cols' }, left, previewPane()));
    paint();
  }
  async function load() {
    host = document.getElementById('badgeDesigner');
    if (!host || !B() || design) return;
    const r = await api('/badge-design');
    if (!r.ok) return;
    design = r.data.design;
    build();
  }
  window.SPBadgeDesigner = {
    load,
    toggle(on) { if (!design) return; design.on = on ? 1 : 0; build(); status('Saving…'); save(); },
    refresh() { if (left && tab === 'design') paint(); }, // badges in use changed
  };
  wide.addEventListener('change', build);
})();
