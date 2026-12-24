// The Virtual Show page (lib/virtual-show.js, public/virtual.html).
//
//   SPVirtual.open() / close()   the page was shown / left
//
// Three steps: get the layout from the show player, add songs, choose who
// may watch. A live preview (/virtual in a frame) shows the result. Changes
// save by themselves. Everything visible is built with textContent.
(function () {
  'use strict';
  let house = null, layout = null, data = null, timer = null, showing = false, saveTimer = null, pending = {}, sure = '', filter = '', renderedKey = '';
  const root = () => document.getElementById('vsRoot');
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v;
      else if (k === 'value') e.value = v; else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(9)) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
    return e;
  }
  async function call(method, path, body, raw) {
    try {
      const r = await fetch('/api/admin/virtual' + path, { method, credentials: 'include', headers: raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}, body: raw || (body ? JSON.stringify(body) : undefined) });
      const d = await r.json().catch(() => null);
      if (!r.ok) return { error: (d && d.error) || 'That didn’t work. Try again.' };
      return { data: d };
    } catch (_) { return { error: 'Couldn’t reach ShowPilot.' }; }
  }
  function note(text, bad) { const n = document.getElementById('vsNote'); if (!n) return; n.textContent = text || ''; n.style.display = text ? '' : 'none'; n.style.borderColor = bad ? 'var(--status-danger)' : 'var(--border)'; }
  async function act(method, path, body, raw) {
    const r = await call(method, path, body, raw);
    if (r.error) note(r.error, true);
    else { note(''); data = r.data; mergePending(); }     // changes made while it was saving stay
    if (!r.error || method !== 'PUT') render(true, method === 'PUT');
    return !r.error;
  }
  function mergePending() { const p = pending; if (Object.keys(p).length) Object.assign(data.settings, p, p.photo ? { photo: Object.assign({}, data.settings.photo, p.photo) } : {}); }
  // What the preview draws, right away instead of after saving.
  function push() {
    const f = root() && root().querySelector('iframe'); if (!f || !f.contentWindow || !data) return;
    const s = data.settings;
    f.contentWindow.postMessage({ virtualScene: JSON.parse(JSON.stringify({ scene: s.scene === 'photo' && s.photo.rev ? 'photo' : 'yard', ground: s.ground, house: s.house, place: s.place, glow: s.glow, sizes: s.sizes, pixel: s.pixel, hidden: s.hidden, photo: s.photo })) }, location.origin);
  }
  async function getLayout() {
    const rev = data.layout && data.layout.rev;
    if (!rev) { layout = null; return; }
    if (layout && layout.rev === rev) return;
    try { const r = await fetch('/api/virtual/layout', { credentials: 'include' }); if (r.ok) { layout = await r.json(); editor(); } } catch (_) {}
  }
  function editor() { const e = document.getElementById('vsHouse'); if (!e || !data) return; if (!house) house = window.SPVirtualHouse(e, { change: set }); house.update(data.settings, data.settings.scene === 'photo' ? null : layout); }
  function set(patch) {
    Object.assign(data.settings, patch, patch.photo ? { photo: Object.assign({}, data.settings.photo, patch.photo) } : {});
    pending = Object.assign(pending, patch, patch.photo ? { photo: Object.assign({}, pending.photo, patch.photo) } : {});
    push();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => { const p = pending; pending = {}; await act('PUT', '', p); }, 500);
  }
  async function refresh() {
    clearTimeout(timer);
    if (!showing) return;
    const r = await call('GET', '');
    if (r.data && !Object.keys(pending).length) { data = r.data; render(); }
    timer = setTimeout(refresh, data && (data.job || data.queued) ? 1200 : 6000);
  }

  const help = (t) => h('div', { class: 'sd-help' }, t);
  const row = (label, sub, ctl) => h('div', { class: 'vs-row' }, h('div', {}, h('div', {}, label), sub ? help(sub) : null), ctl);
  const check = (label, on, f, sub) => h('label', { class: 'vs-check' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => f(e.target.checked) }), h('span', {}, label, sub ? help(sub) : null));
  const select = (label, v, opts, f) => { const s = h('select', { 'aria-label': label, onchange: (e) => f(e.target.value) }, opts.map(([a, t]) => h('option', { value: a, selected: a === v }, t))); s.value = v; return s; };
  const range = (label, v, min, max, f) => h('input', { type: 'range', min, max, step: 0.01, value: v, 'aria-label': label, oninput: (e) => f(Number(e.target.value)) });
  const btn = (t, f, cls, o) => h('button', Object.assign({ type: 'button', class: cls === undefined ? 'secondary' : cls, onclick: f }, o || {}), t);
  const card = (t, ...k) => h('div', { class: 'card' }, h('h2', {}, t), k);

  function layoutCard() {
    const l = data.layout, busy = data.job && data.job.kind === 'layout';
    const kids = [help('Your props, exactly where they are in xLights. The show player already has this from the last FPP Connect upload with Models ticked.')];
    kids.push(h('div', { class: 'vs-line' }, btn(busy ? 'Getting the layout…' : l ? 'Get the layout again' : 'Get the layout', () => act('POST', '/layout'), l ? 'secondary' : '', { disabled: !!data.job || !data.player }),
      h('span', {}, l ? `${l.nodes.toLocaleString()} pixels in ${l.models.filter((m) => !m.big).length} props` : data.player ? 'No layout yet' : 'Waiting for the show player to check in')));
    if (data.layoutError) kids.push(h('div', { class: 'vs-bad' }, data.layoutError));
    if (l) {
      const hidden = new Set(data.settings.hidden);
      kids.push(h('details', { open: !!root().querySelector('#vsProps[open]'), id: 'vsProps' }, h('summary', {}, `Which props to draw (${l.models.filter((m) => !m.big && !hidden.has(m.name)).length})`),
        help('Untick anything visitors shouldn’t see, such as lights inside the house.'),
        h('div', { class: 'vs-props' }, l.models.map((m) => m.big ? h('div', { class: 'sd-help' }, `${m.name}: ${m.count.toLocaleString()} pixels, too many to draw`) :
          check(`${m.name} (${m.count})`, !hidden.has(m.name), (on) => { if (on) hidden.delete(m.name); else hidden.add(m.name); set({ hidden: [...hidden] }); })))));
    }
    return card('1. Layout', kids);
  }
  const WORDS = { ready: 'Ready', waiting: 'Waiting', none: '', old: 'Needs adding again (the layout changed)', error: '' };
  function songsCard() {
    const s = data.songs.filter((q) => q.active || q.state !== 'none');
    const f = filter.trim().toLowerCase();
    const list = s.filter((q) => !f || (q.title + ' ' + q.artist).toLowerCase().includes(f));
    const ready = s.filter((q) => q.state === 'ready').length;
    const search = h('input', { type: 'search', placeholder: 'Find a song', value: filter, 'aria-label': 'Find a song', id: 'vsFind', oninput: (e) => { filter = e.target.value; render(true); const n = document.getElementById('vsFind'); n.focus(); n.setSelectionRange(filter.length, filter.length); } });
    return card('2. Songs', help('ShowPilot copies a song’s sequence from the show player and keeps only the colors of the props above. Copying is slow on purpose, so it never gets in the way of the show. Add a song again after you change its sequence.'),
      h('div', { class: 'vs-line' }, search, btn('Add all songs', () => act('POST', '/songs'), 'secondary', { disabled: !data.layout }), data.queued ? btn('Stop adding', () => act('DELETE', '/queue')) : null, h('span', {}, `${ready} of ${s.length} ready`)),
      data.waiting ? h('div', { class: 'sd-help' }, 'The rest are added when nothing is playing, so the show player isn’t slowed down.') : null,
      h('div', { class: 'vs-songs' }, list.map((q) => h('div', { class: 'vs-song', 'data-song': q.title }, h('div', {}, h('div', {}, q.title), h('div', { class: q.state === 'error' ? 'vs-bad' : 'sd-help' },
        q.state === 'working' ? `${data.job.stage} ${data.job.pct || 0}%` : q.state === 'error' ? q.error : [q.artist, WORDS[q.state], q.state === 'ready' ? (q.bytes / 1e6).toFixed(1) + ' MB' : '', q.state === 'ready' && !q.music ? 'no music file' : ''].filter(Boolean).join(' · '))),
        q.state === 'working' || q.state === 'waiting' ? null : h('div', { class: 'vs-line' }, btn(q.state === 'none' || q.state === 'error' ? 'Add' : 'Add again', () => act('POST', '/songs/' + q.id), 'secondary', { disabled: !data.layout }), q.state === 'ready' || q.state === 'old' ? btn('Remove', () => act('DELETE', '/songs/' + q.id)) : null)))));
  }
  function whoCard() {
    const s = data.settings;
    const copy = btn('Copy link', async () => { try { await navigator.clipboard.writeText(data.url); copy.textContent = 'Copied'; } catch (_) { note('Couldn’t copy. Select the link and copy it.', true); } setTimeout(() => { copy.textContent = 'Copy link'; }, 1500); });
    return card('3. Who can watch',
      row('Virtual show', 'It’s a page of its own. Nothing appears on your viewer page unless you add the link there.', select('Who can watch', s.access, [['off', 'Off (only you, signed in)'], ['private', 'Private: people with the link'], ['public', 'Public: anyone']], (v) => set({ access: v }))),
      s.access === 'off' ? null : h('div', { class: 'vs-line' }, h('input', { readonly: true, value: data.url, 'aria-label': 'Link', style: 'flex:1;min-width:12rem;' }), copy,
        s.access === 'private' ? (sure === 'key' ? btn('Yes, the old link stops working', () => { sure = ''; act('POST', '/key'); }, '') : btn('Make a new link', () => { sure = 'key'; render(true); })) : null),
      check('Play the music', s.music, (v) => set({ music: v }), 'In time with the lights. The page has no download button, but nothing on the web can fully stop a determined person from recording.'),
      data.distanceLimit && s.music ? h('div', { class: 'vs-warn' }, 'Your phone audio is limited to people near the show. That limit doesn’t apply here, since these viewers are somewhere else. Check that your music license covers it before you make this public.') : null,
      check('Let people pick a song when they like', s.replay, (v) => set({ replay: v }), 'Off: they see what the show is playing right now. You can always pick songs yourself while signed in.'));
  }
  function lookCard() {
    const s = data.settings, p = s.photo;
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; if (f) act('POST', '/photo', null, f); } });
    return card('Look',
      row('Scene', null, select('Scene', s.scene, [['yard', 'A yard and house at night'], ['photo', 'My own photo']], (v) => { set({ scene: v }); render(true); })),
      s.scene === 'yard' ? null
        : [help('Use the same picture as your xLights background, then line it up with the props.'), h('div', { class: 'vs-line' }, file, btn(p.rev ? 'Change photo…' : 'Choose photo…', () => file.click()), p.rev ? btn('Remove', () => act('DELETE', '/photo')) : null),
          p.rev ? [row('Size', null, range('Photo size', p.scale, 0.3, 2.5, (v) => set({ photo: { scale: v } }))), row('Left and right', null, range('Photo left and right', p.x, -0.6, 0.6, (v) => set({ photo: { x: v } }))), row('Up and down', null, range('Photo up and down', p.y, -0.6, 0.6, (v) => set({ photo: { y: v } }))), row('Brightness', null, range('Photo brightness', p.dim, 0.05, 1, (v) => set({ photo: { dim: v } })))] : null],
      row('Pixel sizes', 'xLights: each prop’s Pixel Size from its xLights settings, so a flood set to 100 shows big. Change it there, upload with Models ticked, then get the layout again.', select('Pixel sizes', s.sizes, [['xlights', 'As set in xLights'], ['auto', 'Automatic']], (v) => set({ sizes: v }))),
      row('Bigger or smaller', null, range('Pixel size', s.pixel, 0.4, 4, (v) => set({ pixel: v }))),
      row('Glow', null, range('Glow', s.glow, 0.4, 2, (v) => set({ glow: v }))));
  }
  const CSS = `#vsRoot .sd-help{color:var(--text-muted);font-size:.85rem;margin:.15rem 0}#vsRoot input[type=search],#vsRoot input[readonly]{background:var(--bg-input);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:.55rem .7rem;font:inherit;font-size:.9rem}#vsRoot a{color:var(--accent)}#vsRoot .vs-top{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:1rem;align-items:start}
#vsRoot iframe{width:100%;aspect-ratio:16/10;border:1px solid var(--border);border-radius:10px;background:#070b18;display:block}
#vsRoot .vs-row{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.5rem 0}#vsRoot .vs-row>:last-child{flex:0 1 17rem}#vsRoot .vs-row select,#vsRoot .vs-row input{width:100%}
#vsRoot .vs-line{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:.5rem 0}#vsRoot .vs-line input[type=search]{flex:1;min-width:9rem;width:auto}
#vsRoot .vs-check{display:flex;gap:.6rem;align-items:flex-start;padding:.4rem 0;margin:0;cursor:pointer;color:var(--text)}#vsRoot .vs-check input{width:auto;margin-top:.25rem;flex:none}
#vsRoot .vs-props{display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:0 .8rem;max-height:18rem;overflow:auto}#vsRoot summary{cursor:pointer;padding:.4rem 0}
#vsRoot .vs-songs{max-height:26rem;overflow:auto}#vsRoot .vs-song{display:flex;justify-content:space-between;gap:.8rem;align-items:center;padding:.45rem 0;border-top:1px solid var(--border)}#vsRoot .vs-song>:first-child{min-width:0}#vsRoot .vs-song .vs-line{margin:0;flex:none}
#vsRoot .vs-bad{color:var(--status-danger);font-size:.88rem}#vsRoot .vs-warn{border:1px solid var(--status-warning);background:var(--status-warning-soft);border-radius:8px;padding:.6rem .8rem;font-size:.88rem;margin:.4rem 0}
#vsRoot h3{font-size:.95rem;margin:1rem 0 .2rem}#vsRoot .vh-svg{width:100%;height:auto;max-height:26rem;background:#101a30;border:1px solid var(--border);border-radius:10px;touch-action:none;display:block;user-select:none}#vsRoot .vh-part{cursor:move;outline:none}#vsRoot .vh-part:hover{filter:brightness(1.12)}#vsRoot .vh-sel{filter:brightness(1.18)}#vsRoot .vh-part:focus-visible{filter:drop-shadow(0 0 1px #fff)}#vsRoot .vh-size{cursor:nesw-resize}
#vsRoot .vh-panel{border:1px solid var(--border);border-radius:10px;padding:.6rem .8rem;margin:.6rem 0;min-height:3rem}#vsRoot .vh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr));gap:.5rem 1.2rem;align-items:end}#vsRoot .vh-f{display:block;margin:0;color:var(--text);font-size:.88rem}#vsRoot .vh-f>span:first-child{display:block;color:var(--text-muted);margin-bottom:.15rem}#vsRoot .vh-f select{width:100%}#vsRoot .vh-f input[type=color]{width:4rem;height:2.2rem;padding:2px}#vsRoot .vh-sl{display:flex;gap:.6rem;align-items:center}#vsRoot .vh-sl input{flex:1;width:auto;min-width:0}#vsRoot .vh-sl output{min-width:2.6rem;text-align:right;font-variant-numeric:tabular-nums}
#vsNote{border:1px solid var(--border);border-radius:8px;padding:.6rem .8rem;margin-bottom:1rem}@media(max-width:1000px){#vsRoot .vs-top{grid-template-columns:minmax(0,1fr)}}`;
  function render(force, saved) {
    if (!root() || !data) return;
    if (!document.getElementById('vsLeft')) {
      root().replaceChildren(h('style', {}, CSS), h('div', { id: 'vsNote', style: 'display:none', role: 'status' }),
        h('div', { class: 'vs-top' }, h('div', {}, h('div', { class: 'card' }, h('h2', {}, 'Preview'), h('iframe', { src: '/virtual?preview=1', title: 'Preview of the virtual show', allow: 'autoplay', onload: () => push() }), h('div', { class: 'sd-help' }, 'Changes show right away. Silent until you unmute it. ', h('a', { href: '/virtual', target: '_blank', rel: 'noopener' }, 'Open it full size'))), h('div', { id: 'vsHouse' })), h('div', { id: 'vsLeft' })));
      house = null;
    }
    getLayout(); editor(); if (!saved) push();
    if (saved && root().contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) force = false;   // a save never pulls a slider away
    const key = JSON.stringify(data);
    if (!force && key === renderedKey) return;
    const act = document.activeElement;
    if (!force && act && root().contains(act) && /^(INPUT|SELECT)$/.test(act.tagName) && act.type !== 'checkbox') return;   // don't pull a control away mid-use
    renderedKey = key;
    const top = (root().querySelector('.vs-songs') || {}).scrollTop || 0;
    document.getElementById('vsLeft').replaceChildren(layoutCard(), songsCard(), whoCard(), lookCard());
    root().querySelector('.vs-songs').scrollTop = top;
  }
  window.SPVirtual = {
    open() { showing = true; refresh(); },
    close() { showing = false; clearTimeout(timer); if (root()) root().textContent = ''; renderedKey = ''; house = null; },   // also stops the preview's sound
  };
})();
