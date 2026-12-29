// The Virtual Show page (lib/virtual-show.js, public/virtual.html).
//
//   SPVirtual.open() / close()   the page was shown / left
//
// Three steps: get the layout from the show player, add songs, choose who
// may watch. A live preview (/virtual in a frame) shows the result and stays in
// sight while the settings scroll. Changes save by themselves. Everything
// visible is built with textContent.
(function () {
  'use strict';
  let working = '', choice = null, last = null, pinName = '', pinsBefore = {}, data = null, timer = null, showing = false, saveTimer = null, pending = {}, sure = '', filter = '', renderedKey = '';
  let edits = 0, saving = 0;             // tell a refresh that what it fetched may be older than what's on the page
  let layoutKey = '', syncProps = null;  // what the layout card was built from; brings its ticks up to date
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
    saving++;
    const r = await call(method, path, body, raw);
    saving--; edits++;
    if (r.error) note(r.error, true);
    else { if (method !== 'PUT') note(''); data = r.data; mergePending(); }     // changes made while it was saving stay
    if (!r.error || method !== 'PUT') render(true, method === 'PUT');
    return !r.error;
  }
  function mergePending() { const p = pending; if (Object.keys(p).length) Object.assign(data.settings, p, p.photo ? { photo: Object.assign({}, data.settings.photo, p.photo) } : {}, p.backdrop ? { backdrop: Object.assign({}, data.settings.backdrop, p.backdrop) } : {}, p.model ? { model: Object.assign({}, data.settings.model, p.model) } : {}); }
  // What the preview draws, right away instead of after saving.
  function push() {
    const f = root() && root().querySelector('iframe'); if (!f || !f.contentWindow || !data) return;
    const s = data.settings;
    f.contentWindow.postMessage({ virtualScene: JSON.parse(JSON.stringify({ scene: s.scene === 'photo' && s.photo.rev ? 'photo' : s.scene === 'model' && s.model.rev ? 'model' : 'yard', ground: s.ground, house: s.house, back: s.back, backdrop: s.backdrop, model: s.model, glow: s.glow, sizes: s.sizes, pixel: s.pixel, heights: s.heights, view: s.view, lyrics: s.lyrics, hidden: s.hidden, photo: s.photo })) }, location.origin);
  }
  // The starting view: turn the preview the way it should open, then save that.
  window.addEventListener('message', (e) => {
    const v = e.origin === location.origin && e.data && e.data.virtualView, f = root() && root().querySelector('iframe');
    if (!v || !data || !f || e.source !== f.contentWindow) return;
    if (v === 'walking') return note('Stop walking first: the starting view is the one you get by dragging and zooming.', true);
    note(''); set({ view: v }); viewLine();
  });
  function viewLine() {
    const el = document.getElementById('vsView'), v = data && data.settings.view, f = root().querySelector('iframe'); if (!el) return;
    el.replaceChildren(btn('Start from this view', () => f.contentWindow.postMessage({ virtualView: true }, location.origin)),
      v ? btn('Back to straight on', () => { set({ view: null }); viewLine(); }) : '',
      h('span', { class: 'sd-help' }, v ? 'The show opens with the view you picked.' : 'Drag and zoom the preview to how the show should open.'));
  }
  const deep = (patch, on) => Object.assign({}, patch, patch.photo ? { photo: Object.assign({}, on.photo, patch.photo) } : {}, patch.backdrop ? { backdrop: Object.assign({}, on.backdrop, patch.backdrop) } : {}, patch.model ? { model: Object.assign({}, on.model, patch.model) } : {});
  function set(patch) {
    edits++;
    Object.assign(data.settings, deep(patch, data.settings));
    pending = Object.assign(pending, deep(patch, pending));
    push();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => { const p = pending; pending = {}; await act('PUT', '', p); }, 500);
  }
  async function refresh() {
    clearTimeout(timer);
    if (!showing) return;
    const before = edits, r = await call('GET', '');
    if (r.data && !Object.keys(pending).length && !saving && before === edits) { data = r.data; render(); }
    timer = setTimeout(refresh, data && (data.job || data.queued) ? 1200 : 6000);
  }

  const help = (t) => h('div', { class: 'sd-help' }, t);
  const row = (label, sub, ctl) => h('div', { class: 'vs-row' }, h('div', {}, h('div', {}, label), sub ? help(sub) : null), ctl);
  const check = (label, on, f, sub) => h('label', { class: 'vs-check' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => f(e.target.checked) }), h('span', {}, label, sub ? help(sub) : null));
  const select = (label, v, opts, f) => { const s = h('select', { 'aria-label': label, onchange: (e) => f(e.target.value) }, opts.map(([a, t]) => h('option', { value: a, selected: a === v }, t))); s.value = v; return s; };
  const range = (label, v, min, max, f) => h('input', { type: 'range', min, max, step: 0.01, value: v, 'aria-label': label, oninput: (e) => f(Number(e.target.value)) });
  const btn = (t, f, cls, o) => h('button', Object.assign({ type: 'button', class: cls === undefined ? 'secondary' : cls, onclick: f }, o || {}), t);
  const card = (t, ...k) => h('div', { class: 'card' }, h('h2', {}, t), k);

  // Moving heads: the show player is only told where they hang. Which channel
  // turns them and which is the color is in the owner's xLights layout file; it's
  // read here, in the browser, and only those settings are sent on.
  function readHeads(text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if (doc.querySelector('parsererror') || !doc.querySelector('models')) throw new Error('That isn’t an xLights layout. Choose xlights_rgbeffects.xml from your xLights show folder.');
    const all = [...doc.querySelectorAll('models > model')].filter((m) => /^DmxMovingHead/.test(m.getAttribute('DisplayAs') || ''));
    if (!all.length) throw new Error('There are no moving heads in that layout.');
    const heads = all.map((m) => {
      const num = (e, k, d) => { const v = parseFloat(e && e.getAttribute(k)); return Number.isFinite(v) ? v : d; }, a = (k, d) => num(m, k, d), child = (t) => [...m.children].find((c) => c.tagName === t);
      const motor = (t, c) => { const e = child(t); return { c: num(e, 'ChannelCoarse', c), f: num(e, 'ChannelFine', 0), range: num(e, 'RangeOfMotion', 180), zero: num(e, 'OrientZero', 0), rev: !!e && /^(1|true)$/i.test(e.getAttribute('Reverse') || ''), slew: num(e, 'SlewLimit', 0) }; };
      if (!child('PanMotor') || !child('TiltMotor')) return null;       // saved by an xLights from before 2024
      const list = (f) => { const out = []; for (let i = 0; i < 60; i++) { const v = f(i); if (v) out.push(v); } return out; };
      const type = ['rgb', 'wheel', 'cmy'][a('DmxColorType', 0)] || 'none', chans = (...k) => k.map((n) => a('Dmx' + n + 'Channel', 0));
      const slots = list((i) => { const c = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(m.getAttribute('DmxColorWheelColor' + i) || ''); return c && m.hasAttribute('DmxColorWheelDMX' + i) ? [a('DmxColorWheelDMX' + i, 0), c.slice(1).map((x) => parseInt(x, 16))] : null; });
      const ranges = list((i) => (m.hasAttribute('DmxShutterRangeType' + i) ? [m.getAttribute('DmxShutterRangeType' + i), a('DmxShutterRangeMin' + i, 0), a('DmxShutterRangeMax' + i, 255)] : null));
      // The beam is as many times longer than the head as its setting says.
      const adv = m.getAttribute('DisplayAs') === 'DmxMovingHeadAdv', scale = ['X', 'Y', 'Z'].map((s) => a('Scale' + s, 1)), mesh = ['HeadMesh', 'YokeMesh', 'BaseMesh'].map(child).find((e) => e && e.getAttribute('ObjFile'));
      const size = Math.max(...['Width', 'Height', 'Depth'].map((k, i) => (adv ? num(mesh, k, 1) : 1) * scale[i]));
      return { name: m.getAttribute('name') || '', pan: motor('PanMotor', 1), tilt: motor('TiltMotor', 3), dimmer: a('MhDimmerChannel', 0), orient: a('DmxBeamOrient', 0),
        shutter: { c: a('DmxShutterChannel', 0), open: a('DmxShutterOpen', 1), closed: ranges.length ? ranges.filter((r) => r[0] === 'Closed').map((r) => [r[1], r[2]]) : null },
        color: { type, ch: type === 'wheel' ? chans('ColorWheel') : type === 'cmy' ? chans('Cyan', 'Magenta', 'Yellow', 'White') : chans('Red', 'Green', 'Blue', 'White'), dimmer: type === 'wheel' ? a('DmxDimmerChannel', 0) : 0, slots },
        length: a('DmxBeamLength', 4) * size / (adv ? 1 : 2), width: a('DmxBeamWidth', adv ? 4 : 30), y: adv ? a('DmxBeamYOffset', 17) * scale[1] : 0, turn: ['X', 'Y', 'Z'].map((k) => a('Rotate' + k, 0)) };
    }).filter(Boolean);
    if (!heads.length) throw new Error('The moving heads in that file were saved by an older xLights. Open the layout in a current one, save it and try again.');
    return heads;
  }
  function headsPart() {
    const file = h('input', { type: 'file', accept: '.xml,.xbkp', style: 'display:none', id: 'vsHeadsFile', onchange: async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      if (f.size > 100e6) return note('That file is too big to be an xLights layout.', true);
      try { await act('POST', '/heads', { heads: readHeads(await f.text()) }); } catch (x) { note(x.message, true); }
    } });
    const d = data.heads, n = d ? d.names.length : 0, old = data.songs.filter((q) => q.beams === 'old').length;
    return h('details', { open: !!root().querySelector('#vsHeads[open]'), id: 'vsHeads' }, h('summary', {}, `Moving heads (${d ? n : 'not set up'})`),
      help('To draw their beams, ShowPilot needs to know which channels turn them and set their color. The show player doesn’t have that; your xLights layout does. Choose xlights_rgbeffects.xml from your xLights show folder. Only the moving heads’ settings are taken from it.'),
      h('div', { class: 'vs-line' }, file, btn(d ? 'Choose the file again…' : 'Choose file…', () => file.click(), d ? 'secondary' : ''), d ? btn('Remove', () => act('DELETE', '/heads')) : null),
      d ? help(n ? 'Set up: ' + d.names.join(', ') + '.' : 'None of the moving heads in that file are in the layout above. Upload from xLights with Models ticked, then get the layout again.') : null,
      old ? h('div', { class: 'vs-warn' }, `Press Add all songs again: ${old === 1 ? 'one song was' : old + ' songs were'} added before the moving heads changed.`) : null);
  }
  // Which props to draw. A tick counts right away. The list isn't rebuilt for
  // it (see render), so it stays where it is and quick clicks all land.
  function propsPart(l) {
    const boxes = new Map(), title = h('summary', {});
    syncProps = () => {
      const hidden = new Set(data.settings.hidden); let n = 0;
      for (const [name, e] of boxes) { e.checked = !hidden.has(name); if (e.checked) n++; }
      title.textContent = `Which props to draw (${n})`;
    };
    const tick = (name, yes) => { const hidden = new Set(data.settings.hidden); if (yes) hidden.delete(name); else hidden.add(name); set({ hidden: [...hidden] }); syncProps(); };
    const box = h('details', { open: !!root().querySelector('#vsProps[open]'), id: 'vsProps' }, title,
      help('Untick anything visitors shouldn’t see, such as lights inside the house.'),
      h('div', { class: 'vs-props' }, l.models.map((m) => {
        if (m.big) return h('div', { class: 'sd-help' }, `${m.name}: ${m.count.toLocaleString()} pixels, too many to draw`);
        const e = check(`${m.name} (${m.count})`, true, (yes) => tick(m.name, yes)); boxes.set(m.name, e.querySelector('input')); return e;
      })));
    syncProps(); return box;
  }
  // The show player checks in, but ShowPilot has no address for it: say what
  // was tried and what to do about it.
  function cantReach(t) {
    const old = /^\d/.test(t.plugin) && t.plugin.split('.').map(Number).reduce((x, n) => x * 1000 + n, 0) < 14051;
    const own = 'You can also put ShowPilot’s home network address (like http://192.168.1.50:3100) in the plugin’s ShowPilot Server URL.';
    if (old) return [help(`The show player is connected, but probably through your public web address, so ShowPilot doesn’t know where it is on your network. Its plugin is version ${t.plugin}. Update it to 0.14.51 or newer and this fixes itself within a minute or two, also when ShowPilot runs on a rented server. ${own}`)];
    if (t.result === 'none') return [help(`The show player is connected (plugin ${t.plugin || 'version unknown'}), but it didn’t say where it is on your network. ${own}`)];
    if (t.result === 'checking' || t.result === 'found') return [help(`The show player says it’s at ${(t.addresses || [t.address]).join(' and ')}. ShowPilot is checking. Come back to this page in a minute.`)];
    const all = t.addresses || [t.address], places = all.join(' and '), either = all.length > 1 ? 'at either of them' : 'there';
    const see = `http://${t.address}:${t.port}/health`;
    const what = t.result === 'login' ? `FPP at ${t.address} asks for a password, and the plugin’s audio service there isn’t running. Press Restart Listener in the plugin.`
      : t.result === 'refused' ? `Something answered at ${t.address}, but not the show player. Press Restart Listener in the plugin.`
      : `The show player says it’s at ${places}, but nothing answers ${either}. ShowPilot’s computer and the show player can’t reach each other: they may be on different networks (such as a guest or separate Wi-Fi), a firewall may be in the way, or ShowPilot isn’t running at home.`;
    return [h('div', { class: 'vs-bad' }, what), help(`To check, open ${see} on the computer that runs ShowPilot. It should show a line of text with "ok".`)];
  }
  function layoutCard() {
    const l = data.layout, busy = data.job && data.job.kind === 'layout';
    const kids = [help('Your props, exactly where they are in xLights. The show player already has this from the last FPP Connect upload with Models ticked.')];
    kids.push(h('div', { class: 'vs-line' }, btn(busy ? 'Getting the layout…' : l ? 'Get the layout again' : 'Get the layout', () => act('POST', '/layout'), l ? 'secondary' : '', { disabled: !!data.job || !data.player }),
      h('span', {}, l ? `${l.nodes.toLocaleString()} pixels in ${l.models.filter((m) => !m.big).length} props` : data.player ? 'No layout yet' : data.playerWhy === 'address' ? 'ShowPilot can’t reach the show player yet' : data.playerWhy === 'link' ? 'Waiting for the show player to connect' : 'Waiting for the show player to check in')));
    if (data.playerWhy === 'address') kids.push(...cantReach(data.playerTry || {}));
    if (data.away) kids.push(help(data.player ? 'ShowPilot can’t reach your show player from where it runs, so the show player sends its files here. That goes slower than at home, and slower still while a song plays.'
      : 'ShowPilot can’t reach your show player from where it runs. The show player was asked to connect and send its files itself. That takes up to a minute.'));
    if (data.playerWhy === 'hosted') kids.push(help('This ShowPilot runs outside your home network, so it can’t copy from the show player.'));
    if (data.layoutError) kids.push(h('div', { class: 'vs-bad' }, data.layoutError));
    if (l) kids.push(propsPart(l), headsPart());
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
      h('div', { class: 'vs-line' }, search, btn('Add all songs', () => act('POST', '/songs'), 'secondary', { disabled: !data.layout }),
        data.songs.some((q) => q.bytes) ? (sure === 'again' ? [btn('Yes, copy them all again', () => { sure = ''; act('POST', '/songs?again=1'); }, ''), btn('Cancel', () => { sure = ''; render(true); })] : btn('Add all songs again', () => { sure = 'again'; render(true); }, 'secondary', { disabled: !data.layout })) : null, data.queued ? btn('Stop adding', () => act('DELETE', '/queue')) : null, h('span', {}, `${ready} of ${s.length} ready`)),
      sure === 'again' ? help('Every song is copied from the show player again, one after the other. That can take a while. The ones that are ready keep working until their new copy is in.') : null,
      data.waiting ? h('div', { class: 'sd-help' }, 'The rest are added when nothing is playing, so the show player isn’t slowed down.') : null,
      h('div', { class: 'vs-songs' }, list.map((q) => h('div', { class: 'vs-song', 'data-song': q.title }, h('div', {}, h('div', {}, q.title), h('div', { class: q.state === 'error' ? 'vs-bad' : 'sd-help' },
        q.state === 'working' ? `${data.job.stage} ${data.job.pct || 0}%` : q.state === 'error' ? q.error : [q.artist, WORDS[q.state], q.state === 'ready' ? (q.bytes / 1e6).toFixed(1) + ' MB' : '', q.state === 'ready' && !q.music ? 'no music file' : '', q.state === 'ready' && q.beams === 'old' ? 'add again: the moving heads changed' : ''].filter(Boolean).join(' · ')), q.state === 'ready' && q.missing.length ? h('div', { class: 'sd-help', title: q.missing.join(', ') }, `No lights for ${q.missing.slice(0, 3).join(', ')}${q.missing.length > 3 ? ` and ${q.missing.length - 3} more` : ''}: none of your FPPs has them in this sequence.`) : null,
        q.state === 'ready' && q.error ? h('div', { class: 'vs-bad' }, 'Adding it again didn’t work, so this is the copy from before. ' + q.error) : null),
        q.state === 'working' || q.state === 'waiting' ? null : h('div', { class: 'vs-line' }, btn(q.state === 'none' || q.state === 'error' ? 'Add' : 'Add again', () => act('POST', '/songs/' + q.id), 'secondary', { disabled: !data.layout }), q.state === 'ready' || q.state === 'old' ? btn('Remove', () => act('DELETE', '/songs/' + q.id)) : null)))));
  }
  // What the page shows after the last song, and while nothing plays at all.
  function restCard() {
    const files = data.files || [];
    const on = (n) => n.toLowerCase() === data.playingFile.replace(/\.fseq$/i, '').toLowerCase();
    const choice = (key, title, text, none) => {
      const a = data[key], names = a && !files.includes(a.name) ? [a.name, ...files] : files;
      const words = !a ? '' : a.state === 'working' ? `${data.job.stage} ${data.job.pct || 0}%` : a.state === 'error' ? a.error : WORDS[a.state] || 'Not added yet';
      return [row(title, text, h('div', { class: 'vs-name' }, select(title, a ? a.name : '', [['', none], ...names.map((n) => [n, n + (on(n) ? ' (playing now)' : '')])], (v) => act('POST', '/' + key, { name: v })))),
        a ? h('div', { class: 'vs-line' }, h('span', { class: a.state === 'error' ? 'vs-bad' : 'sd-help' }, words), a.state === 'working' || a.state === 'waiting' ? null : btn('Add again', () => act('POST', '/songs/' + a.id), 'secondary', { disabled: !data.layout })) : null];
    };
    return card('Between shows (optional)',
      choice('after', 'After the show', 'If your lights stay on after the last song, pick the sequence they show. The virtual show plays it on repeat for as long as your show player does. It doesn’t need music, and viewer control can be off.', 'Nothing'),
      choice('rest', 'When nothing is playing', 'What people see while your show player is stopped: a sequence of your choice on repeat, without sound, instead of a soft glow. Only on the virtual show; your real lights stay as they are.', 'Soft glow'),
      !data.files && data.layout ? h('div', { class: 'sd-help' }, 'The list of sequences comes from the show player, which didn’t answer yet.') : null);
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
  // ---- the house: a plain one, the owner's 3D model or photo ----
  async function addModel(make, name, space, keep) {
    if (working) return;
    choice = null; note(''); working = 'Starting…'; render(true);
    const say = (t) => { working = t; const e = document.getElementById('vsWork'); if (e) e.textContent = t; };
    let r = null, m = null;
    try {
      m = await make(say);
      if (!m) { working = ''; return render(true); }        // more than one model: the owner picks
      say('Saving…');
      r = await call('POST', '/model?space=' + space + (keep ? '&keep=1' : '') + '&name=' + encodeURIComponent(m.name || name), null, m.blob);
    } catch (e) { r = { error: e.message }; }
    working = '';
    if (r.error) note(r.error, true);
    else { data = r.data; pending = {}; if (last) last.missing = m.missing; }
    render(true);
  }
  function chosen(list) {
    const files = [...list].map((f) => ({ name: f.webkitRelativePath || f.name, blob: f })); if (!files.length) return;
    if (files.reduce((a, f) => a + f.blob.size, 0) > 700e6) return note('That’s over 700 MB. Export a smaller version of the model.', true);
    const has = files.some((f) => /\.(glb|gltf|usdz|fbx|dae|obj|ply|stl|zip)$/i.test(f.name));
    // Only materials or pictures: they belong to the model added just before.
    if (!has && last && last.missing.length) return addModel((say) => use(last.files.concat(files), last.main, say), '', 'free', true);
    addModel(async (say) => {
      say('Looking inside…'); const { files: all, models } = await window.SPVirtualModel.look(files);
      if (models.length > 1) { choice = { all, models }; return null; }
      return use(all, models[0], say);
    }, files[0].name, 'free');
  }
  async function use(files, main, say) { const m = await window.SPVirtualModel.convert([{ files, main }], say); last = { files, main, missing: [] }; return { ...m, name: String(main || '').split('/').pop() }; }
  // Click on the preview to say where a prop goes.
  function startPick(name) {
    const m = data.layout.models.find((x) => x.name === name), f = root().querySelector('iframe'); if (!m || !f) return;
    f.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    pinsBefore = data.settings.model.pins || {};
    f.contentWindow.postMessage({ virtualPick: { name, corners: !!m.long, one: m.count === 1 ? `Click where ${name} goes` : `Click where the bottom of ${name} goes` } }, location.origin);
  }
  window.addEventListener('message', (e) => {
    const p = e.origin === location.origin && e.data && e.data.virtualPicked, f = root() && root().querySelector('iframe');
    if (!p || !data || !f || e.source !== f.contentWindow) return;
    // Cancelled or stepped back: as it was before.
    const pins = { ...data.settings.model.pins }; if (p.points) pins[p.name] = p.points; else if (pinsBefore[p.name]) pins[p.name] = pinsBefore[p.name]; else delete pins[p.name];
    set({ model: { pins } }); if (p.over) render(true);
  });
  function houseCard() {
    const s = data.settings, p = s.photo, m = s.model, show = s.scene === 'yard' && !s.house ? 'none' : s.scene;
    const put = (o) => set({ model: o });
    const pickFile = h('input', { type: 'file', multiple: true, accept: window.SPVirtualModel.ACCEPT, style: 'display:none', id: 'vsModelFile', onchange: (e) => { chosen(e.target.files); e.target.value = ''; } });
    const drop = (e) => { e.preventDefault(); e.currentTarget.classList.remove('vs-over'); if (e.type === 'drop') chosen(e.dataTransfer.files); };
    const photoFile = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; if (f) act('POST', '/photo', null, f); } });
    const kids = [row('House', null, select('House', show, [['yard', 'A plain house'], ['model', 'My 3D model'], ['photo', 'My photo'], ['none', 'No house']], (v) => { set(v === 'none' ? { scene: 'yard', house: false } : v === 'yard' ? { scene: 'yard', house: true } : { scene: v }); render(true); }))];
    if (show === 'model') {
      if (choice) kids.push(h('div', { class: 'vs-drop' }, h('div', {}, `There are ${choice.models.length} 3D models in there. Which one is your house?`),
        h('div', { class: 'vs-line' }, choice.models.map((n, i) => { const c = choice; return btn(n.split('/').pop(), () => addModel((say) => use(c.all, n, say), n, 'free'), i ? 'secondary' : ''); })), h('div', { class: 'vs-line' }, btn('Cancel', () => { choice = null; render(true); }))));
      else if (working) kids.push(h('div', { class: 'vs-drop', id: 'vsWork', role: 'status' }, working));
      else kids.push(h('div', { class: 'vs-drop', ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('vs-over'); }, ondragleave: drop, ondrop: drop }, pickFile,
        h('div', {}, m.rev ? 'Using ' + (m.name || 'your model') : 'Drop your 3D house here'),
        h('div', { class: 'vs-line' }, btn(m.rev ? 'Choose another file…' : 'Choose file…', () => pickFile.click(), m.rev ? 'secondary' : ''), btn('Use the house from xLights', () => addModel((say) => window.SPVirtualModel.fromXlights(say), 'the house from xLights', 'layout'), 'secondary', { disabled: !data.player }), m.rev ? btn('Remove', () => act('DELETE', '/model')) : null),
        help('GLB works best. Also glTF, OBJ, FBX, DAE, USDZ, PLY, STL, or a ZIP. With an OBJ, also choose its MTL file and pictures: the OBJ alone is only the shape.')));
      if (last && last.missing.length && m.rev && !working && !choice) kids.push(h('div', { class: 'vs-warn' }, `The house is in, but its colors aren’t all here. Missing: ${last.missing.slice(0, 8).join(', ')}${last.missing.length > 8 ? '…' : ''}. `, btn('Add the missing files…', () => pickFile.click())));
      if (!m.rev && !working && !choice) kids.push(help('No model yet? Phone 3D scanning apps can make one from photos you take while walking along the front of the house. Export it as GLB or glTF.'));
      if (m.rev && !working && !choice && data.layout) {
        const props = data.layout.models.filter((x) => !x.big && !s.hidden.includes(x.name)), pins = m.pins || {};
        if (!props.some((x) => x.name === pinName)) pinName = (props.find((x) => x.long) || props[0] || {}).name || '';
        kids.push(h('div', { class: 'vs-sub' }, 'Lights in the wrong place?'), help('Pick a prop, then click on the house in the preview where it goes. For a roof line, click its left end, every corner, and its right end.'),
          h('div', { class: 'vs-line' }, select('Prop to place', pinName, props.map((x) => [x.name, x.name]), (v) => { pinName = v; }), btn('Click to place…', () => startPick(pinName), '')),
          Object.keys(pins).length ? h('div', { class: 'vs-line' }, h('span', { class: 'sd-help' }, 'Placed by you:'), Object.keys(pins).map((n) => btn(n + '  ✕', () => { const p = { ...data.settings.model.pins }; delete p[n]; put({ pins: p }); render(true); }, 'secondary', { title: 'Put ' + n + ' back where it was', 'aria-label': 'Put ' + n + ' back where it was' }))) : null);
      }
      if (m.rev && !working && !choice) kids.push(h('div', { class: 'vs-sub' }, 'Move the house'), h('div', { class: 'vs-grid' },
        slide('Turn', m.turn, -180, 180, 1, (v) => put({ turn: v })), slide('Size', m.size, 0.2, 5, 0.01, (v) => put({ size: v })), slide('Left and right', m.x, -60, 60, 0.25, (v) => put({ x: v })),
        slide('Up and down', m.y, -40, 40, 0.25, (v) => put({ y: v })), slide('Back and forward', m.z, -60, 100, 0.25, (v) => put({ z: v })), slide('Brightness', m.light, 0.2, 4, 0.05, (v) => put({ light: v })), slide('Height of the roof lights', m.lights, 0.4, 2, 0.01, (v) => put({ lights: v }))),
        h('div', { class: 'vs-line' }, btn('Turn a quarter', () => { put({ turn: m.turn + 90 > 180 ? m.turn - 270 : m.turn + 90 }); render(true); }), btn(m.up ? 'Lay it back down' : 'It’s lying on its back', () => { put({ up: !m.up }); render(true); }), btn('Start over', () => { put({ turn: 0, up: false, size: 1, x: 0, y: 0, z: 0, light: 1, lights: 1, pins: {} }); render(true); })),
        check('Put the house lights on the model’s surface', m.snap, (v) => put({ snap: v }), 'Moves roof and wall lights back onto the house. Turn it off if they catch on a tree or a bush in front.'));
    }
    if (show === 'photo') kids.push(help('Use the same picture as your xLights background, then line it up with the props.'), h('div', { class: 'vs-line' }, photoFile, btn(p.rev ? 'Change photo…' : 'Choose photo…', () => photoFile.click()), p.rev ? btn('Remove', () => act('DELETE', '/photo')) : null),
      p.rev ? h('div', { class: 'vs-grid' }, slide('Size', p.scale, 0.3, 2.5, 0.01, (v) => set({ photo: { scale: v } })), slide('Left and right', p.x, -0.6, 0.6, 0.005, (v) => set({ photo: { x: v } })), slide('Up and down', p.y, -0.6, 0.6, 0.005, (v) => set({ photo: { y: v } })), slide('Brightness', p.dim, 0.05, 1, 0.01, (v) => set({ photo: { dim: v } }))) : null);
    else {
      const b = s.backdrop, file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; if (f) act('POST', '/backdrop', null, f); } });
      kids.push(row('Ground', null, select('Ground', s.ground, [['plain', 'Plain'], ['snow', 'Snow'], ['grass', 'Grass']], (v) => set({ ground: v }))),
        row('Background', null, select('Background', s.back, [['plain', 'Starry sky'], ['woods', 'Moon and pine trees'], ['picture', 'My picture']], (v) => { set({ back: v }); render(true); })));
      if (s.back === 'picture') kids.push(help('A wide picture works best, with the horizon along its bottom edge.'), h('div', { class: 'vs-line' }, file, btn(b.rev ? 'Change picture…' : 'Choose picture…', () => file.click()), b.rev ? btn('Remove', () => act('DELETE', '/backdrop')) : null),
        b.rev ? h('div', { class: 'vs-grid' }, slide('Brightness', b.dim, 0.05, 1, 0.01, (v) => set({ backdrop: { dim: v } }))) : null);
    }
    return card('House', kids);
  }
  const slide = (label, v, min, max, step, f) => { const out = h('output', {}, v); return h('label', { class: 'vs-f' }, h('span', {}, label), h('span', { class: 'vs-sl' }, h('input', { type: 'range', min, max, step, value: v, 'aria-label': label, oninput: (e) => { out.textContent = e.target.value; f(Number(e.target.value)); } }), out)); };
  // Real heights, one box per kind of prop. The preview says which there are
  // and how tall each comes out by itself.
  let tall = [];
  const foot = (t) => `${t.feet}`;
  function tallBoxes() {
    return h('div', { class: 'vs-grid', id: 'vsTall' }, tall.map((t) => h('label', { class: 'vs-f' }, h('span', {}, t.name + (t.count > 1 ? ` (${t.count})` : '')), h('span', { class: 'vs-sl' },
      h('input', { type: 'number', min: 0.2, max: 100, step: 0.1, inputmode: 'decimal', placeholder: foot(t), value: data.settings.heights[t.name] || '', 'aria-label': `Height of ${t.name} in feet`, 'data-kind': t.name,
        onchange: (e) => { const all = { ...data.settings.heights }, v = parseFloat(e.target.value); if (v > 0) all[t.name] = Math.max(0.2, Math.min(100, v)); else { delete all[t.name]; e.target.value = ''; } set({ heights: all }); } }), 'ft'))));
  }
  window.addEventListener('message', (e) => {
    const f = root() && root().querySelector('iframe'), list = e.data && e.data.virtualSizes;
    if (e.origin !== location.origin || !Array.isArray(list) || !data || !f || e.source !== f.contentWindow) return;
    const same = list.map((t) => t.name + t.count).join('|') === tall.map((t) => t.name + t.count).join('|');
    tall = list;
    if (same) for (const i of root().querySelectorAll('#vsTall input')) i.placeholder = foot(tall.find((t) => t.name === i.dataset.kind));
    else render(true);
  });
  function lyricsCard() {
    return card('Lyrics',
      row('Where they show', 'People turn them on with the Aa button, which appears when a song has lyrics. They start off.', select('Where the lyrics show', data.settings.lyrics, [['sky', 'In the sky'], ['bar', 'Above the controls']], (v) => set({ lyrics: v }))),
      data.lyricsOn ? null : h('div', { class: 'vs-warn' }, 'Lyrics are turned off for your show right now, so the button doesn’t appear. Turn them on on the Lyrics page.'));
  }
  function lookCard() {
    const s = data.settings;
    return card('Lights',
      tall.length ? [h('div', { class: 'vs-sub' }, 'How tall are they really?'), help('An xLights picture isn’t to scale, so a tree can come out too big next to a candy cane. Type the real height of the ones that look wrong. A star on top counts with its tree. Empty: as in xLights, which is the gray number.'), tallBoxes()] : null,
      row('Pixel sizes', 'xLights: each prop’s Pixel Size from its xLights settings, so a flood set to 100 shows big. Change it there, upload with Models ticked, then get the layout again.', select('Pixel sizes', s.sizes, [['xlights', 'As set in xLights'], ['auto', 'Automatic']], (v) => set({ sizes: v }))),
      row('Bigger or smaller', null, range('Pixel size', s.pixel, 0.4, 4, (v) => set({ pixel: v }))),
      row('Glow', null, range('Glow', s.glow, 0.4, 2, (v) => set({ glow: v }))));
  }
  // The last rule (phones): nothing too wide may count toward the page's size, or
  // the browser sizes the page for zooming out and the preview sticks to a top
  // that's off the screen. The page's minimum-scale does the same, but Firefox
  // for Android ignores that when "Zoom on all websites" is on.
  const CSS = `#vsRoot .sd-help{color:var(--text-muted);font-size:.85rem;margin:.15rem 0}#vsRoot input[type=search],#vsRoot input[readonly]{background:var(--bg-input);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:.55rem .7rem;font:inherit;font-size:.9rem}#vsRoot a{color:var(--accent)}#vsRoot .vs-top{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:1rem;align-items:start}
#vsRoot .vs-stage{position:sticky;top:calc(var(--sps-topbar,0px) + 12px);z-index:5}#vsRoot .vs-stage>.card{margin-bottom:0}
#vsRoot iframe{width:100%;aspect-ratio:16/10;max-height:calc(100vh - var(--sps-topbar,0px) - 13rem);min-height:9rem;border:1px solid var(--border);border-radius:10px;background:#070b18;display:block}
#vsRoot .vs-row{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.5rem 0}#vsRoot .vs-row>:last-child{flex:0 1 17rem}#vsRoot .vs-row select,#vsRoot .vs-row input{width:100%}
#vsRoot .vs-line{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:.5rem 0}#vsRoot .vs-line input[type=search]{flex:1;min-width:9rem;width:auto}
#vsRoot .vs-check{display:flex;gap:.6rem;align-items:flex-start;padding:.4rem 0;margin:0;cursor:pointer;color:var(--text)}#vsRoot .vs-check input{width:auto;margin-top:.25rem;flex:none}
#vsRoot .vs-props{display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:0 .8rem;max-height:18rem;overflow:auto}#vsRoot summary{cursor:pointer;padding:.4rem 0}
#vsRoot .vs-songs{max-height:26rem;overflow:auto}#vsRoot .vs-song{display:flex;justify-content:space-between;gap:.8rem;align-items:center;padding:.45rem 0;border-top:1px solid var(--border)}#vsRoot .vs-song>:first-child{min-width:0}#vsRoot .vs-song .vs-line{margin:0;flex:none}
#vsRoot .vs-bad{color:var(--status-danger);font-size:.88rem}#vsRoot .vs-warn{border:1px solid var(--status-warning);background:var(--status-warning-soft);border-radius:8px;padding:.6rem .8rem;font-size:.88rem;margin:.4rem 0}
#vsRoot .vs-sub{font-weight:600;margin-top:1rem}#vsRoot .vs-line select{width:auto;flex:1;min-width:10rem}#vsRoot .vs-drop{border:2px dashed var(--border);border-radius:10px;padding:1rem;margin:.6rem 0;text-align:center}#vsRoot .vs-drop.vs-over{border-color:var(--accent);background:var(--accent-soft)}#vsRoot .vs-drop .vs-line{justify-content:center}
#vsRoot .vs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr));gap:.5rem 1.2rem;margin:.6rem 0}#vsRoot .vs-f{display:block;margin:0;color:var(--text);font-size:.88rem}#vsRoot .vs-f>span:first-child{display:block;color:var(--text-muted)}#vsRoot .vs-sl{display:flex;gap:.6rem;align-items:center}#vsRoot .vs-row>.vs-name:last-child{flex:0 0 min(13rem,50%)}#vsRoot .vs-sl input[type=number]{background:var(--bg-input);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:.45rem .6rem;font:inherit}#vsRoot .vs-sl input{flex:1;width:auto;min-width:0}#vsRoot .vs-sl output{min-width:3rem;text-align:right;font-variant-numeric:tabular-nums}
#vsNote{border:1px solid var(--border);border-radius:8px;padding:.6rem .8rem;margin-bottom:1rem}@media(max-width:1000px){#vsRoot .vs-top{grid-template-columns:minmax(0,1fr)}#vsRoot .vs-stage{top:var(--sps-topbar,0px)}#vsRoot .vs-stage>.card{padding:.6rem}#vsRoot .vs-stage h2,#vsRoot .vs-stage .sd-help{display:none}#vsRoot .vs-stage .vs-line{margin:.4rem 0 0}#vsRoot iframe{max-height:34vh}}
@media(max-height:480px){#vsRoot .vs-stage{position:static}}
@media(max-width:768px){#appView:has(.tab-pane.active #vsRoot){overflow-x:clip}}`;
  function render(force, saved) {
    if (!root() || !data) return;
    if (!document.getElementById('vsLeft')) {
      root().replaceChildren(h('style', {}, CSS), h('div', { id: 'vsNote', style: 'display:none', role: 'status' }),
        h('div', { class: 'vs-top' }, h('div', { class: 'vs-stage' }, h('div', { class: 'card' }, h('h2', {}, 'Preview'), h('iframe', { src: '/virtual?preview=1', title: 'Preview of the virtual show', allow: 'autoplay', onload: () => push() }), h('div', { class: 'sd-help' }, 'Changes show right away. Silent until you unmute it. ', h('a', { href: '/virtual', target: '_blank', rel: 'noopener' }, 'Open it full size')), h('div', { class: 'vs-line', id: 'vsView' }))), h('div', { id: 'vsLeft' })));
    }
    if (!saved) push();
    if (saved && root().contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) force = false;   // a save never pulls a slider away
    const key = JSON.stringify(data);
    if (!force && key === renderedKey) return;
    const act = document.activeElement;
    if (!force && act && root().contains(act) && /^(INPUT|SELECT)$/.test(act.tagName) && act.type !== 'checkbox') return;   // don't pull a control away mid-use
    renderedKey = key;
    // The lists inside the cards stay where they were scrolled to.
    const lists = ['.vs-songs', '.vs-props'], tops = lists.map((c) => (root().querySelector(c) || {}).scrollTop || 0);
    viewLine();
    // The layout card is only built again when something in it changed.
    const left = document.getElementById('vsLeft'), lk = JSON.stringify([data.layout, data.layoutError, data.heads, data.player, data.job && data.job.kind, data.songs.filter((q) => q.beams === 'old').length]);
    const cards = [songsCard(), whoCard(), houseCard(), lookCard(), restCard(), lyricsCard()];
    if (lk === layoutKey && left.firstElementChild) { while (left.children.length > 1) left.lastElementChild.remove(); left.append(...cards); if (syncProps) syncProps(); }
    else { layoutKey = lk; syncProps = null; left.replaceChildren(layoutCard(), ...cards); }
    lists.forEach((c, i) => { const e = root().querySelector(c); if (e) e.scrollTop = tops[i]; });
  }
  window.SPVirtual = {
    open() { showing = true; refresh(); },
    close() { showing = false; clearTimeout(timer); if (root()) root().textContent = ''; renderedKey = layoutKey = ''; syncProps = null; sure = ''; },   // also stops the preview's sound
  };
})();
