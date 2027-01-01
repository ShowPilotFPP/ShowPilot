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
  let propQ = '', propF = 'all', propG = '', songF = 'all', whyOpen = -1;   // the prop and song lists' search and filters (beta.18)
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
  // What a prop is grouped under: its name up to " - ", without a number at
  // the end ("Candy Cane 3" and "Arch - Left 2" → "Candy Cane", "Arch").
  const groupOf = (n) => n.split(' - ')[0].replace(/[\s_#-]*\d+$/, '').trim() || n;
  function propsPart(l) {
    const all = l.models, groups = new Map();
    for (const m of all) groups.set(groupOf(m.name), (groups.get(groupOf(m.name)) || 0) + 1);
    const useGroups = [...groups.values()].filter((n) => n > 1).length >= 2;
    const title = h('h3', { class: 'vs-sub', style: 'margin-top:1rem' }), list = h('div', { class: 'vs-props', role: 'group', 'aria-label': 'Props' }), chips = h('div', { class: 'vs-chips' }), bulk = h('div', { class: 'vs-line' });
    const shown = (m) => !data.settings.hidden.includes(m.name);
    const listed = () => all.filter((m) => !m.big || propF === 'big').filter((m) => (!propQ || m.name.toLowerCase().includes(propQ.toLowerCase())) && (!propG || groupOf(m.name) === propG) &&
      (propF === 'all' || (propF === 'shown' && shown(m)) || (propF === 'hidden' && !shown(m)) || (propF === 'thin' && m.thin) || (propF === 'big' && m.big)));
    const tick = (names, yes) => { const hid = new Set(data.settings.hidden); for (const n of names) if (yes) hid.delete(n); else hid.add(n); set({ hidden: [...hid] }); draw(); };
    const draw = () => {
      const L = listed(), n = all.filter((m) => !m.big && shown(m)).length;
      title.textContent = `Which props to draw (${n} of ${all.filter((m) => !m.big).length})`;
      const chip = (k, t, show = true) => show ? h('button', { type: 'button', class: 'vs-chip', 'aria-pressed': String(propF === k), onclick: () => { propF = k; draw(); } }, t) : null;
      chips.replaceChildren(...[chip('all', 'All'), chip('shown', 'Shown'), chip('hidden', 'Hidden'), chip('thin', 'Drawn lighter', all.some((m) => m.thin)), chip('big', 'Too big to draw', all.some((m) => m.big))].filter(Boolean));
      const can = L.filter((m) => !m.big);
      bulk.replaceChildren(btn(`Show all ${can.length} listed`, () => tick(can.map((m) => m.name), true), 'secondary', { disabled: !can.length }), btn(`Hide all ${can.length} listed`, () => tick(can.map((m) => m.name), false), 'secondary', { disabled: !can.length }));
      list.replaceChildren(...(L.length ? L.map((m) => {
        if (m.big) return h('div', { class: 'vs-prop' }, h('span', {}), h('span', { class: 'vs-pn' }, h('span', {}, m.name), groupOf(m.name) !== m.name ? h('small', {}, groupOf(m.name)) : null), h('span', { class: 'vs-tag vs-tag-bad', title: 'More lights than the virtual show can draw for one prop' }, 'Too big to draw'), h('span', { class: 'vs-pc' }, m.count.toLocaleString()));
        return h('label', { class: 'vs-prop' }, h('input', { type: 'checkbox', checked: shown(m), onchange: (e) => tick([m.name], e.target.checked) }),
          h('span', { class: 'vs-pn' }, h('span', {}, m.name), groupOf(m.name) !== m.name ? h('small', {}, groupOf(m.name)) : null),
          m.thin ? h('span', { class: 'vs-tag', title: `Too many lights to send them all, so every light is drawn but each ${m.thin}×${m.thin} block shares one color.` }, `Drawn lighter ${m.thin}×${m.thin}`) : h('span', {}),
          h('span', { class: 'vs-pc' }, m.count.toLocaleString()));
      }) : [h('div', { class: 'sd-help', style: 'padding:1rem;text-align:center' }, 'No props match. Clear the search or pick another filter.')]));
    };
    syncProps = draw;
    const search = h('input', { type: 'search', placeholder: 'Find a prop', 'aria-label': 'Find a prop', value: propQ, oninput: (e) => { propQ = e.target.value; draw(); } });
    const grp = useGroups ? select('Group', propG, [['', 'All groups'], ...[...groups.keys()].filter((g) => groups.get(g) > 1).sort().map((g) => [g, `${g} (${groups.get(g)})`])], (v) => { propG = v; draw(); }) : null;
    draw();
    return h('div', { id: 'vsProps' }, title, help('Untick anything visitors shouldn’t see, such as lights inside the house.'), h('div', { class: 'vs-line' }, search, grp), chips, bulk, list,
      all.some((m) => m.thin) ? help('Drawn lighter: a prop with more lights than can be sent for every picture. Every light is still drawn; each block shares one color, blended between blocks, so phones keep up.') : null);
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
      h('span', {}, l ? `${(l.drawn || l.nodes).toLocaleString()} lights in ${l.models.filter((m) => !m.big).length} props` : data.player ? 'No layout yet' : data.playerWhy === 'address' ? 'ShowPilot can’t reach the show player yet' : data.playerWhy === 'link' ? 'Waiting for the show player to connect' : 'Waiting for the show player to check in')));
    if (data.playerWhy === 'address') kids.push(...cantReach(data.playerTry || {}));
    if (data.away) kids.push(help(data.player ? 'ShowPilot can’t reach your show player from where it runs, so the show player sends its files here. That goes slower than at home, and slower still while a song plays.'
      : 'ShowPilot can’t reach your show player from where it runs. The show player was asked to connect and send its files itself. That takes up to a minute.'));
    if (data.playerWhy === 'hosted') kids.push(help('This ShowPilot runs outside your home network, so it can’t copy from the show player.'));
    if (data.layoutError) kids.push(h('div', { class: 'vs-bad' }, data.layoutError));
    if (l && data.layoutNews && !busy) kids.splice(1, 0, h('div', { class: 'vs-warn vs-flex' }, h('div', {}, h('b', {}, 'Your layout changed on the show player. '), 'Props or channels may have moved, so get it again. Until then no songs are added, so none come out wrong; songs that no longer match will say Out of date.'), btn('Get the layout again', () => act('POST', '/layout'), '', { disabled: !!data.job || !data.player })));
    if (l) kids.push(propsPart(l), headsPart());
    return card('1. Layout and props', kids);
  }
  const WORDS = { ready: 'Ready', waiting: 'Waiting', none: '', old: 'Needs adding again (the layout changed)', error: '' };
  // Sequences uploaded from the owner's computer (beta.20): matched to songs
  // by name on the server, sent in 8 MB pieces, picked up where they stopped.
  // Each file gets a row that stays until the owner clears it (beta.22: with
  // 14 files the page said "uploaded" once at the end and the songs were added
  // out of sight, so it looked like nothing happened): uploading %, then the
  // song's own state (waiting, adding %, ready) as the server reports it.
  let ups = [], upBusy = false;   // [{ file, song, songId, pct, err, sent }]
  const CHUNK = 8 * 1024 * 1024;
  async function putPiece(id, at, blob) {
    try {
      const r = await fetch(`/api/admin/virtual/upload/${id}?at=${at}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
      return { status: r.status, ok: r.ok, data: await r.json().catch(() => null) };
    } catch (_) { return { status: 0, ok: false, data: null }; }
  }
  function upRow(u) {
    const q = u.songId && data && data.songs.find((x) => x.id === u.songId);
    let text, kind = '';
    if (u.err) { text = u.err; kind = 'bad'; }
    else if (!u.sent) text = u.pct === null ? 'Waiting to upload' : `Uploading ${u.pct}%`;
    else if (!q) text = 'Uploaded';
    else if (q.state === 'working') text = `Adding to the virtual show ${(data.job && data.job.pct) || 0}%`;
    else if (q.state === 'waiting') text = 'Uploaded, waiting its turn to be added';
    else if (q.state === 'error') { text = q.error || 'Adding it didn’t work.'; kind = 'bad'; }
    else if (q.state === 'ready' && q.uploaded) { text = 'Ready ✓'; kind = 'ok'; }
    else text = 'Uploaded, adding it next';
    return { text, kind, title: q ? q.title : u.song || '' };
  }
  function drawUps() {
    const box = document.getElementById('vsUps'); if (!box) return;
    box.replaceChildren(...ups.map((u) => { const r = upRow(u); return h('div', { class: 'vs-up' }, h('span', { class: 'vs-up-f', title: u.file }, u.file), h('span', { class: 'sd-help' }, r.title ? '→ ' + r.title : ''), h('span', { class: 'vs-up-s' + (r.kind ? ' vs-up-' + r.kind : '') }, r.text)); }));
    const head = document.getElementById('vsUpsHead');
    if (head) {
      const done = ups.filter((u) => upRow(u).kind).length, bad = ups.filter((u) => upRow(u).kind === 'bad').length;
      head.textContent = ups.length ? `${done} of ${ups.length} done${bad ? `, ${bad} with a problem` : ''}` : '';
    }
  }
  async function uploadFiles(list) {
    if (upBusy) return;
    const all = [...list], files = all.filter((f) => /\.fseq$/i.test(f.name));
    if (!files.length) return note('Choose .fseq files: the ones xLights renders into your show folder.', true);
    upBusy = true;
    ups = files.map((f) => ({ file: f.name, song: '', songId: 0, pct: null, err: '', sent: false }));
    for (const f of all.filter((x) => !/\.fseq$/i.test(x.name))) ups.push({ file: f.name, err: 'Not a .fseq file, skipped.', pct: 0, sent: false });
    render(true);
    for (const [i, f] of files.entries()) {
      const u = ups[i];
      u.pct = 0; drawUps();
      const s = await call('POST', '/upload', { name: f.name, size: f.size });
      if (s.error) { u.err = s.error; drawUps(); continue; }
      u.song = s.data.song; u.songId = s.data.songId;
      let at = s.data.at;
      while (at < f.size) {
        let r = null;
        for (let n = 0; n < 5; n++) { r = await putPiece(s.data.id, at, f.slice(at, Math.min(f.size, at + CHUNK))); if (r.status && r.status !== 502 && r.status !== 503 && r.status !== 504) break; await new Promise((ok2) => setTimeout(ok2, 1500 * (n + 1))); }
        if (r.status === 409 && r.data && typeof r.data.at === 'number') { at = r.data.at; continue; }
        if (!r.ok) { u.err = (r.data && r.data.error) || 'The upload stopped. Try again: it picks up where it stopped.'; break; }
        at = r.data.at; u.pct = Math.floor(at / f.size * 100); drawUps();
      }
      if (u.err) { drawUps(); continue; }
      const d = await call('POST', `/upload/${s.data.id}/done`);
      if (d.error) u.err = d.error; else { u.sent = true; data = d.data; }
      drawUps();
    }
    upBusy = false;
    refresh();   // keeps the rows up to date while the songs are added
    render(true);
  }
  // A picture (photo of the house, background): say what's happening (beta.22).
  async function upPicture(path, f, what) {
    note(`Uploading ${what.toLowerCase()} (${(f.size / 1e6).toFixed(1)} MB)…`);
    if (await act('POST', path, null, f)) note(`${what} is in. The preview shows it now.`);
  }
  function uploadPart() {
    const pick = h('input', { type: 'file', multiple: true, accept: '.fseq', style: 'display:none', onchange: (e) => { const f = [...e.target.files]; e.target.value = ''; uploadFiles(f); } });
    const drop = (e) => { e.preventDefault(); e.currentTarget.classList.remove('vs-over'); if (e.type === 'drop' && e.dataTransfer) uploadFiles(e.dataTransfer.files); };
    const box = h('div', { class: 'vs-drop', ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('vs-over'); }, ondragleave: drop, ondrop: drop }, pick,
      h('div', {}, 'Faster: drop sequences (.fseq) from your xLights show folder here'),
      h('div', { class: 'vs-line' }, btn(upBusy ? 'Uploading…' : 'Choose files…', () => pick.click(), 'secondary', { disabled: upBusy || !data.layout || !!data.layoutNews })),
      help('They’re full files, so no props go missing, and they go as fast as your network. Each is matched to a song by its name. Big files go up in pieces and pick up where they stopped.'),
      ups.length ? h('div', { class: 'vs-ups-wrap' },
        h('div', { class: 'vs-line', style: 'justify-content:space-between;margin:.3rem 0' }, h('b', { id: 'vsUpsHead', role: 'status' }), upBusy ? null : btn('Clear the list', () => { ups = []; render(true); })),
        h('div', { id: 'vsUps', class: 'vs-ups' })) : null);
    setTimeout(drawUps, 0);
    return box;
  }
  // A song's place in the list: ready, missing (ready, but some props have no
  // lights), old (out of date), none (not added yet, or on its way), error.
  const kindOf = (q) => (q.state === 'ready' ? (q.missing.length ? 'missing' : 'ready') : q.state === 'old' ? 'old' : q.state === 'error' ? 'error' : 'none');
  const PILL = { ready: ['Ready', 'ok'], missing: ['Missing props', 'warn'], old: ['Out of date', 'warn'], error: ['Error', 'bad'], none: ['Not added', ''] };
  function songsCard() {
    const s = data.songs.filter((q) => q.active || q.state !== 'none');
    const f = filter.trim().toLowerCase();
    const count = (k) => s.filter((q) => kindOf(q) === k).length;
    const list = s.filter((q) => (!f || (q.title + ' ' + q.artist).toLowerCase().includes(f)) && (songF === 'all' || kindOf(q) === songF));
    const ready = s.filter((q) => q.state === 'ready').length, missing = count('missing'), old = count('old');
    const search = h('input', { type: 'search', placeholder: 'Find a song', value: filter, 'aria-label': 'Find a song', id: 'vsFind', oninput: (e) => { filter = e.target.value; render(true); const n = document.getElementById('vsFind'); n.focus(); n.setSelectionRange(filter.length, filter.length); } });
    const chip = (k, t, n) => h('button', { type: 'button', class: 'vs-chip' + (k !== 'all' && n ? ' vs-c-' + (PILL[k] || [])[1] : ''), 'aria-pressed': String(songF === k), onclick: () => { songF = k; render(true); } }, `${t} ${n}`);
    const pill = (q) => { const k = q.state === 'working' ? 'working' : q.state === 'waiting' ? 'waiting' : kindOf(q); const [t, c] = k === 'working' ? [`Copying ${data.job.pct || 0}%`, 'info'] : k === 'waiting' ? ['Waiting', ''] : PILL[k]; return h('span', { class: 'vs-pill' + (c ? ' vs-pill-' + c : '') }, t); };
    return card('2. Songs', help('ShowPilot copies a song’s sequence from the show player and keeps only the colors of the props above. Copying is slow on purpose, so it never gets in the way of the show.'),
      data.layoutNews ? h('div', { class: 'vs-warn' }, 'Adding songs waits until you get the layout again (above).') : null,
      missing ? h('div', { class: 'vs-warn vs-flex' }, h('div', {}, h('b', {}, `${missing === 1 ? 'One song is' : missing + ' songs are'} missing props. `), 'The show player’s sequence file doesn’t have their lights, and none of your other FPPs sent them.'), btn('Show them', () => { songF = 'missing'; render(true); })) : null,
      h('div', { class: 'vs-line' }, search, btn('Add the rest', () => act('POST', '/songs'), 'secondary', { disabled: !data.layout || !!data.layoutNews }),
        old ? btn(`Update ${old} out of date`, () => act('POST', '/songs?old=1'), 'secondary', { disabled: !data.layout || !!data.layoutNews }) : null,
        data.songs.some((q) => q.bytes) ? (sure === 'again' ? [btn('Yes, copy them all again', () => { sure = ''; act('POST', '/songs?again=1'); }, ''), btn('Cancel', () => { sure = ''; render(true); })] : btn('Add all songs again', () => { sure = 'again'; render(true); }, 'secondary', { disabled: !data.layout || !!data.layoutNews })) : null, data.queued ? btn('Stop adding', () => act('DELETE', '/queue')) : null, h('span', { class: 'sd-help' }, `${ready} of ${s.length} ready`)),
      sure === 'again' ? help('Every song is copied from the show player again, one after the other. That can take a while. The ones that are ready keep working until their new copy is in.') : null,
      h('div', { class: 'vs-chips' }, chip('all', 'All', s.length), chip('ready', 'Ready', count('ready')), chip('none', 'Not added yet', count('none')), chip('missing', 'Missing props', missing), chip('old', 'Out of date', old), chip('error', 'Errors', count('error'))),
      data.waiting ? h('div', { class: 'sd-help' }, 'The rest are added when nothing is playing, so the show player isn’t slowed down.') : null,
      uploadPart(),
      h('div', { class: 'vs-songs' }, list.length ? list.map((q) => h('div', { class: 'vs-song', 'data-song': q.title },
        h('div', { class: 'vs-song-top' },
          h('div', { class: 'vs-st' }, h('div', { class: 'vs-title' }, q.title), h('div', { class: 'sd-help' }, [q.artist, q.state === 'ready' || q.state === 'old' ? (q.bytes / 1e6).toFixed(1) + ' MB' : '', q.uploaded && (q.state === 'ready' || q.state === 'old') ? 'uploaded' : '', (q.state === 'ready' || q.state === 'old') && !q.music ? 'no music file' : '', q.state === 'ready' && q.beams === 'old' ? 'add again: the moving heads changed' : ''].filter(Boolean).join(' · '))),
          pill(q),
          q.state === 'working' || q.state === 'waiting' ? h('div', { class: 'vs-acts' }) : h('div', { class: 'vs-acts' }, btn(q.state === 'none' || q.state === 'error' ? 'Add' : 'Add again', () => act('POST', '/songs/' + q.id), 'secondary', { disabled: !data.layout || !!data.layoutNews }), q.state === 'ready' || q.state === 'old' ? btn('Remove', () => act('DELETE', '/songs/' + q.id)) : null)),
        q.state === 'working' ? h('div', { class: 'vs-bar' }, h('div', { style: `width:${data.job.pct || 0}%` })) : null,
        q.state === 'old' ? h('div', { class: 'vs-note-warn' }, q.why === 'changed' ? 'The show player’s copy of this sequence changed since it was added. Add it again so the lights match.' : 'Your layout changed since this was added. Add it again so the lights match.') : null,
        q.state === 'error' ? h('div', { class: 'vs-bad' }, q.error) : null,
        q.state === 'ready' && q.error ? h('div', { class: 'vs-bad' }, 'Adding it again didn’t work, so this is the copy from before. ' + q.error) : null,
        kindOf(q) === 'missing' ? h('div', { class: 'vs-missing' }, h('span', { title: q.missing.join(', ') }, `No lights for ${q.missing.slice(0, 3).join(', ')}${q.missing.length > 3 ? ` and ${q.missing.length - 3} more` : ''}. `),
          h('button', { type: 'button', class: 'vs-link', 'aria-expanded': String(whyOpen === q.id), onclick: () => { whyOpen = whyOpen === q.id ? -1 : q.id; render(true); } }, whyOpen === q.id ? 'Hide' : 'Why, and how to fix it'),
          whyOpen === q.id ? h('div', { class: 'sd-help', style: 'margin-top:.35rem' }, 'xLights’ standard upload is a sparse file: each FPP gets only the channels it runs itself. ShowPilot asks your other FPPs (from FPP’s MultiSync list) for their parts, but none of them had these props. Fix it one of two ways: in FPP Connect, upload this sequence to the show player as a full file (FSEQ v2, not sparse), or make sure the FPP that runs these props has the sequence and is in the show player’s MultiSync list. Then press Add again.') : null) : null))
        : [h('div', { class: 'sd-help', style: 'padding:1rem;text-align:center' }, 'No songs here.')]),
      help('ShowPilot checks the show player’s files every few minutes and marks a song Out of date when its sequence changes there.'));
  }
  // What the page shows after the last song, and while nothing plays at all.
  function restCard() {
    const files = data.files || [];
    const on = (n) => n.toLowerCase() === data.playingFile.replace(/\.fseq$/i, '').toLowerCase();
    const choice = (key, title, text, none) => {
      const a = data[key], names = a && !files.includes(a.name) ? [a.name, ...files] : files;
      const words = !a ? '' : a.state === 'working' ? `${data.job.stage} ${data.job.pct || 0}%` : a.state === 'error' ? a.error : WORDS[a.state] || 'Not added yet';
      return [row(title, text, h('div', { class: 'vs-name' }, select(title, a ? a.name : '', [['', none], ...names.map((n) => [n, n + (on(n) ? ' (playing now)' : '')])], (v) => act('POST', '/' + key, { name: v })))),
        a ? h('div', { class: 'vs-line' }, h('span', { class: a.state === 'error' ? 'vs-bad' : 'sd-help' }, words), a.state === 'working' || a.state === 'waiting' ? null : btn('Add again', () => act('POST', '/songs/' + a.id), 'secondary', { disabled: !data.layout || !!data.layoutNews })) : null];
    };
    return card('Between shows (optional)',
      choice('after', 'After the show', 'If your lights stay on after the last song, pick the sequence they show. The virtual show plays it on repeat for as long as your show player does. It doesn’t need music, and viewer control can be off.', 'Nothing'),
      choice('rest', 'When nothing is playing', 'What people see while your show player is stopped: a sequence of your choice on repeat, without sound, instead of a soft glow. Only on the virtual show; your real lights stay as they are.', 'Soft glow'),
      !data.files && data.layout ? h('div', { class: 'sd-help' }, 'The list of sequences comes from the show player, which didn’t answer yet.') : null);
  }
  function whoCard() {
    const s = data.settings;
    // The clipboard API is only there on https:// and localhost (beta.18): an
    // admin opened over http:// at a network address gets the older copy.
    const copy = btn('Copy link', async () => {
      let ok = false;
      try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(data.url); ok = true; } } catch (_) { /* the older way */ }
      if (!ok) { const t = h('textarea', { style: 'position:fixed;top:0;left:0;opacity:0;', readonly: true }); t.value = data.url; document.body.appendChild(t); t.select(); try { ok = document.execCommand('copy'); } catch (_) { ok = false; } t.remove(); }
      if (ok) copy.textContent = 'Copied'; else { note('Couldn’t copy. Select the link and copy it.', true); const i = root().querySelector('input[aria-label="Link"]'); if (i) i.select(); }
      setTimeout(() => { copy.textContent = 'Copy link'; }, 1500);
    });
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
    const photoFile = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; if (f) upPicture('/photo', f, 'Your photo'); } });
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
      if (m.rev && !working && !choice) kids.push(h('div', { class: 'vs-sub' }, 'Size'), h('div', { class: 'vs-grid' },
        slide('Overall', m.size, 0.2, 5, 0.01, (v) => put({ size: v }), '×'), slide('Width', m.sw, 0.3, 3, 0.01, (v) => put({ sw: v }), '×'), slide('Height', m.sh, 0.3, 3, 0.01, (v) => put({ sh: v }), '×'), slide('Depth', m.sd, 0.3, 3, 0.01, (v) => put({ sd: v }), '×')),
        h('div', { class: 'vs-sub' }, 'Position'), h('div', { class: 'vs-grid' },
        slide('Left and right', m.x, -60, 60, 0.25, (v) => put({ x: v })), slide('Up and down', m.y, -40, 40, 0.25, (v) => put({ y: v })), slide('Back and forward', m.z, -60, 100, 0.25, (v) => put({ z: v })), slide('Turn', m.turn, -180, 180, 1, (v) => put({ turn: v }), '°'),
        slide('Brightness', m.light, 0.2, 4, 0.05, (v) => put({ light: v })), slide('Height of the roof lights', m.lights, 0.4, 2, 0.01, (v) => put({ lights: v }))),
        help('Type a number, or click a control and use the arrow keys or the mouse wheel (Shift for bigger steps).'),
        h('div', { class: 'vs-line' }, btn('Fit to my lights', () => { put({ size: 1, sw: 1, sh: 1, sd: 1, x: 0, y: 0, z: 0 }); render(true); }), btn('Turn a quarter', () => { put({ turn: m.turn + 90 > 180 ? m.turn - 270 : m.turn + 90 }); render(true); }), btn(m.up ? 'Lay it back down' : 'It’s lying on its back', () => { put({ up: !m.up }); render(true); }), btn('Start over', () => { put({ turn: 0, up: false, size: 1, sw: 1, sh: 1, sd: 1, x: 0, y: 0, z: 0, light: 1, lights: 1, pins: {} }); render(true); })),
        check('Put the house lights on the model’s surface', m.snap, (v) => put({ snap: v }), 'Moves roof and wall lights back onto the house. Turn it off if they catch on a tree or a bush in front.'));
    }
    if (show === 'photo') kids.push(help('Use the same picture as your xLights background, then line it up with the props.'), h('div', { class: 'vs-line' }, photoFile, btn(p.rev ? 'Change photo…' : 'Choose photo…', () => photoFile.click()), p.rev ? btn('Remove', () => act('DELETE', '/photo')) : null),
      p.rev ? h('div', { class: 'vs-grid' }, slide('Size', p.scale, 0.3, 2.5, 0.01, (v) => set({ photo: { scale: v } })), slide('Left and right', p.x, -0.6, 0.6, 0.005, (v) => set({ photo: { x: v } })), slide('Up and down', p.y, -0.6, 0.6, 0.005, (v) => set({ photo: { y: v } })), slide('Brightness', p.dim, 0.05, 1, 0.01, (v) => set({ photo: { dim: v } }))) : null);
    else {
      const b = s.backdrop, file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; if (f) upPicture('/backdrop', f, 'Your background picture'); } });
      kids.push(row('Ground', null, select('Ground', s.ground, [['plain', 'Plain'], ['snow', 'Snow'], ['grass', 'Grass']], (v) => set({ ground: v }))),
        row('Background', null, select('Background', s.back, [['plain', 'Starry sky'], ['woods', 'Moon and pine trees'], ['picture', 'My picture']], (v) => { set({ back: v }); render(true); })));
      if (s.back === 'picture') kids.push(help('A wide picture works best, with the horizon along its bottom edge.'), h('div', { class: 'vs-line' }, file, btn(b.rev ? 'Change picture…' : 'Choose picture…', () => file.click()), b.rev ? btn('Remove', () => act('DELETE', '/backdrop')) : null),
        b.rev ? h('div', { class: 'vs-grid' }, slide('Brightness', b.dim, 0.05, 1, 0.01, (v) => set({ backdrop: { dim: v } }))) : null);
    }
    return card('House', kids);
  }
  // A slider with a number box (beta.18): drag, type, − and +, or click it and
  // use the arrow keys or the mouse wheel; Shift for ten steps.
  const slide = (label, v, min, max, step, f, unit) => {
    const dec = step < 1 ? (String(step).split('.')[1] || '').length : 0, fmt = (x) => Number(x).toFixed(dec);
    const clamp = (x) => Math.min(max, Math.max(min, Math.round(x / step) * step));
    const r = h('input', { type: 'range', min, max, step, value: v, 'aria-label': label });
    const n = h('input', { type: 'number', min, max, step, value: fmt(v), inputmode: 'decimal', 'aria-label': label + ', as a number' });
    const to = (x, from) => { x = clamp(x); if (from !== r) r.value = x; if (from !== n) n.value = fmt(x); f(Number(fmt(x))); };
    const by = (k, e) => to(Number(r.value) + k * step * (e && e.shiftKey ? 10 : 1));
    r.addEventListener('input', () => to(Number(r.value), r));
    n.addEventListener('change', () => { const x = parseFloat(n.value); if (Number.isFinite(x)) to(x); else n.value = fmt(r.value); });
    n.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); by(e.key === 'ArrowUp' ? 1 : -1, e); } else if (e.key === 'Enter') n.blur(); });
    const wrap = h('span', { class: 'vs-sl' }, r, h('span', { class: 'vs-num' }, h('button', { type: 'button', tabindex: '-1', 'aria-label': 'Less ' + label, onclick: (e) => by(-1, e) }, '−'), n, h('button', { type: 'button', tabindex: '-1', 'aria-label': 'More ' + label, onclick: (e) => by(1, e) }, '+'), unit ? h('small', {}, unit) : null));
    wrap.addEventListener('wheel', (e) => { if (document.activeElement !== r && document.activeElement !== n) return; e.preventDefault(); by(e.deltaY < 0 ? 1 : -1, e); }, { passive: false });
    return h('div', { class: 'vs-f' }, h('span', {}, label), wrap);
  };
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
      h('div', { class: 'vs-grid' }, slide('Bigger or smaller', s.pixel, 0.4, 4, 0.01, (v) => set({ pixel: v }), '×'), slide('Glow', s.glow, 0.4, 2, 0.01, (v) => set({ glow: v }), '×')));
  }
  // The last rule (phones): nothing too wide may count toward the page's size, or
  // the browser sizes the page for zooming out and the preview sticks to a top
  // that's off the screen. The page's minimum-scale does the same, but Firefox
  // for Android ignores that when "Zoom on all websites" is on.
  const CSS = `#vsRoot .sd-help{color:var(--text-muted);font-size:.85rem;margin:.15rem 0}#vsRoot input[type=search],#vsRoot input[readonly]{background:var(--bg-input);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:.55rem .7rem;font:inherit;font-size:.9rem}#vsRoot a{color:var(--accent)}#vsRoot .vs-top{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(26rem,1fr);gap:1rem;align-items:start}@media(min-width:1800px){#vsRoot .vs-top{grid-template-columns:minmax(0,1.75fr) minmax(32rem,1fr)}}main:has(.tab-pane.active #vsRoot){max-width:none!important}
#vsRoot .vs-stage{position:sticky;top:calc(var(--sps-topbar,0px) + 12px);z-index:5}#vsRoot .vs-stage>.card{margin-bottom:0}
#vsRoot iframe{width:100%;aspect-ratio:16/10;max-height:calc(100vh - var(--sps-topbar,0px) - 11.5rem);min-height:9rem;border:1px solid var(--border);border-radius:10px;background:#070b18;display:block}
#vsRoot .vs-row{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.5rem 0}#vsRoot .vs-row>:last-child{flex:0 1 17rem}#vsRoot .vs-row select,#vsRoot .vs-row input{width:100%}
#vsRoot .vs-line{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:.5rem 0}#vsRoot .vs-line input[type=search]{flex:1;min-width:9rem;width:auto}
#vsRoot .vs-check{display:flex;gap:.6rem;align-items:flex-start;padding:.4rem 0;margin:0;cursor:pointer;color:var(--text)}#vsRoot .vs-check input{width:auto;margin-top:.25rem;flex:none}
#vsRoot .vs-props{max-height:22rem;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--bg-input)}#vsRoot .vs-prop{display:grid;grid-template-columns:1.2rem minmax(0,1fr) auto 4.5rem;gap:.7rem;align-items:center;padding:.4rem .7rem;border-bottom:1px solid var(--border);margin:0;cursor:pointer;color:var(--text)}#vsRoot .vs-prop:last-child{border-bottom:0}#vsRoot .vs-prop:hover{background:var(--bg-tertiary)}#vsRoot .vs-prop input{width:auto;margin:0}#vsRoot .vs-pn{min-width:0}#vsRoot .vs-pn>span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.9rem}#vsRoot .vs-pn small{color:var(--text-dim,var(--text-muted));font-size:.75rem}#vsRoot .vs-pc{text-align:right;color:var(--text-muted);font-size:.82rem;font-variant-numeric:tabular-nums}#vsRoot .vs-tag{font-size:.75rem;padding:.1rem .45rem;border-radius:6px;border:1px solid rgba(59,130,246,.45);background:rgba(59,130,246,.14);color:#93c5fd;white-space:nowrap}#vsRoot .vs-tag-bad{border-color:var(--status-danger);background:var(--status-danger-soft);color:var(--text)}#vsRoot .vs-chips{display:flex;flex-wrap:wrap;gap:.4rem;margin:.5rem 0}#vsRoot .vs-chip{height:2rem;min-height:0;padding:0 .75rem;margin:0;border-radius:999px;border:1px solid var(--border);background:var(--bg-input);color:var(--text-muted);font-size:.82rem;box-shadow:none;cursor:pointer}#vsRoot .vs-chip[aria-pressed=true]{border-color:var(--accent);background:var(--accent-soft);color:var(--text)}#vsRoot .vs-chip.vs-c-warn:not([aria-pressed=true]){border-color:var(--status-warning);color:var(--text)}#vsRoot .vs-chip.vs-c-bad:not([aria-pressed=true]){border-color:var(--status-danger);color:var(--text)}#vsRoot summary{cursor:pointer;padding:.4rem 0}
#vsRoot .vs-songs{max-height:28rem;overflow:auto;border:1px solid var(--border);border-radius:8px}#vsRoot .vs-song{padding:.55rem .8rem;border-bottom:1px solid var(--border)}#vsRoot .vs-song:last-child{border-bottom:0}#vsRoot .vs-song-top{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:.7rem;align-items:center}#vsRoot .vs-st{min-width:0}#vsRoot .vs-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#vsRoot .vs-acts{display:flex;gap:.35rem;justify-content:flex-end;flex-wrap:nowrap}#vsRoot .vs-acts button{white-space:nowrap}#vsRoot .vs-acts button{margin:0}#vsRoot .vs-pill{font-size:.75rem;padding:.12rem .55rem;border-radius:999px;border:1px solid var(--border);color:var(--text-muted);white-space:nowrap}#vsRoot .vs-pill-ok{border-color:var(--status-success);color:var(--status-success);background:var(--status-success-soft)}#vsRoot .vs-pill-warn{border-color:var(--status-warning);color:var(--status-warning);background:var(--status-warning-soft)}#vsRoot .vs-pill-bad{border-color:var(--status-danger);color:var(--status-danger);background:var(--status-danger-soft)}#vsRoot .vs-pill-info{border-color:#3b82f6;color:#93c5fd;background:rgba(59,130,246,.14)}#vsRoot .vs-bar{height:5px;border-radius:3px;background:var(--bg-tertiary);margin-top:.4rem;overflow:hidden}#vsRoot .vs-bar>div{height:100%;background:#3b82f6}#vsRoot .vs-note-warn{color:var(--status-warning);font-size:.85rem;margin-top:.3rem}#vsRoot .vs-missing{margin-top:.4rem;padding:.45rem .65rem;border:1px solid var(--status-warning);background:var(--status-warning-soft);border-radius:8px;font-size:.85rem;color:var(--text)}#vsRoot .vs-link{display:inline;height:auto;min-height:0;padding:0;margin:0;border:0;background:none;box-shadow:none;color:var(--text);text-decoration:underline;cursor:pointer;font:inherit}#vsRoot .vs-flex{display:flex;flex-wrap:wrap;gap:.7rem;align-items:center;justify-content:space-between}#vsRoot .vs-flex>div{flex:1 1 16rem}#vsRoot .vs-flex button{margin:0}#vsRoot .vs-ups-wrap{text-align:left;margin-top:.5rem}#vsRoot .vs-ups{max-height:16rem;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--bg-input)}#vsRoot .vs-up{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) auto;gap:.6rem;align-items:center;padding:.35rem .6rem;border-bottom:1px solid var(--border);font-size:.85rem}#vsRoot .vs-up:last-child{border-bottom:0}#vsRoot .vs-up-f{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#vsRoot .vs-up-s{white-space:nowrap;color:var(--text-muted)}#vsRoot .vs-up-ok{color:var(--status-success)}#vsRoot .vs-up-bad{color:var(--status-danger);white-space:normal}#vsRoot .vs-num{display:inline-flex;align-items:center;border:1px solid var(--border);border-radius:8px;background:var(--bg-input);flex:none}#vsRoot .vs-num button{width:1.6rem;height:2rem;min-height:0;padding:0;margin:0;border:0;background:none;box-shadow:none;color:var(--text-muted);cursor:pointer}#vsRoot .vs-num button:hover{color:var(--text)}#vsRoot .vs-num input[type=number]{width:4.2rem!important;border:0!important;background:none!important;text-align:center;padding:0!important;height:2rem;border-radius:0!important;-moz-appearance:textfield}#vsRoot .vs-num input::-webkit-inner-spin-button,#vsRoot .vs-num input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}#vsRoot .vs-num small{padding-right:.45rem;color:var(--text-muted)}#vsRoot .vs-sl input[type=range]{flex:1;min-width:0}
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
    // A control in use: a box, a list, or a slider's − and + (beta.20).
    const inUse = (a) => !!a && root().contains(a) && (/^(INPUT|SELECT)$/.test(a.tagName) || !!(a.closest && a.closest('.vs-num, .vs-sl')));
    if (saved && inUse(document.activeElement)) force = false;   // a save never pulls a slider away
    const key = JSON.stringify(data);
    if (!force && key === renderedKey) return;
    const act = document.activeElement;
    if (!force && act && root().contains(act) && /^(INPUT|SELECT)$/.test(act.tagName) && act.type !== 'checkbox') return;   // don't pull a control away mid-use
    renderedKey = key;
    // The page stays where it was scrolled to while the cards are drawn again
    // (beta.20: a slider's − or + sent it back to the top).
    const scrolled = []; for (let e = root().parentElement; e; e = e.parentElement) if (e.scrollTop) scrolled.push([e, e.scrollTop]);
    const page = document.scrollingElement, pageY = page ? page.scrollTop : 0;
    // The lists inside the cards stay where they were scrolled to.
    const lists = ['.vs-songs', '.vs-props'], tops = lists.map((c) => (root().querySelector(c) || {}).scrollTop || 0);
    viewLine();
    // The layout card is only built again when something in it changed.
    const left = document.getElementById('vsLeft'), lk = JSON.stringify([data.layout, data.layoutError, data.layoutNews, data.heads, data.player, data.job && data.job.kind, data.songs.filter((q) => q.beams === 'old').length]);
    const cards = [songsCard(), whoCard(), houseCard(), lookCard(), restCard(), lyricsCard()];
    if (lk === layoutKey && left.firstElementChild) { while (left.children.length > 1) left.lastElementChild.remove(); left.append(...cards); if (syncProps) syncProps(); }
    else { layoutKey = lk; syncProps = null; left.replaceChildren(layoutCard(), ...cards); }
    lists.forEach((c, i) => { const e = root().querySelector(c); if (e) e.scrollTop = tops[i]; });
    for (const [e, t] of scrolled) if (e.scrollTop !== t) e.scrollTop = t;
    if (page && page.scrollTop !== pageY) page.scrollTop = pageY;
  }
  window.SPVirtual = {
    open() { showing = true; refresh(); },
    close() { showing = false; clearTimeout(timer); if (root()) root().textContent = ''; renderedKey = layoutKey = ''; syncProps = null; sure = ''; },   // also stops the preview's sound
  };
})();
