// The house and yard editor on the Virtual Show page (public/admin/virtual-show.js).
//
//   const ed = SPVirtualHouse(element, { change(patch) })
//   ed.update(settings, layout)
//
// A front view of the house drawn as SVG, with the show's own props on it so
// windows and rooflines can be lined up with the lights. Parts are dragged,
// sized by their corner, or set with the sliders below; arrow keys nudge the
// selected part and Delete removes it. The strip under the ground line is the
// yard seen from above: lower is nearer the street. `change` gets
// { place } or another scene setting; saving is up to the page.
// Units and fields: public/virtual-scene.js.
window.SPVirtualHouse = function (root, on) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const YARD = 0.42;                 // how much of the depth the yard strip shows
  let s = null, layout = null, stood = null, auto = null, place = null, sel = '', undo = [], sure = '', svg = null, panel = null, drag = null, seen = '';
  const copy = (o) => JSON.parse(JSON.stringify(o));
  const r1 = (v) => Math.round(v * 10) / 10;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function el(tag, a, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(a || {})) { if (v === null || v === undefined || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'value') e.value = v; else if (k === 'checked') e.checked = !!v; else e.setAttribute(k, v === true ? '' : v); }
    for (const c of kids.flat(9)) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  }
  function sv(tag, a, parent) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a || {})) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; }
  const NAMES = { block: 'House section', window: 'Window', door: 'Door', garage: 'Garage door', porch: 'Porch', chimney: 'Chimney', pine: 'Pine tree', tree: 'Leafy tree', bush: 'Bush', fence: 'Fence', snowman: 'Snowman', mailbox: 'Mailbox', driveway: 'Driveway', path: 'Front walk' };
  const COLORS = { door: '#7a1f1c', garage: '#dcdde0', chimney: '#7d4a3c', pine: '#2c4a35', tree: '#35502f', bush: '#2f4b33', fence: '#e6e6e8', mailbox: '#30343c', driveway: '#6b6d72', path: '#8d8a86' };
  const cur = () => place || auto;
  const newId = () => { let i; do { i = Math.random().toString(36).slice(2, 8); } while (find(i)); return i; };
  function find(id) { const p = cur(); if (!p || !id) return null; for (const k of ['blocks', 'items', 'yard']) { const o = p[k].find((x) => x.id === id); if (o) return { list: k, o, kind: k === 'blocks' ? 'block' : o.kind }; } return null; }
  // Every change starts from a copy the owner can undo back to.
  function begin() { undo.push(place ? copy(place) : null); if (undo.length > 60) undo.shift(); if (!place) place = copy(auto); }
  function send() { on.change({ place: copy(place) }); }
  function edit(f) { begin(); f(place); send(); draw(); }

  // ---- ready-made houses, sized to the owner's roof lights ----
  function preset(name) {
    const p = copy(auto), b = p.blocks[0], X = (f) => r1(b.x + b.w * f), h = b.h, id = (() => { let i = 0; return () => 'p' + (++i); })();
    const win = (f, y, w, hh, color) => ({ id: id(), kind: 'window', x: X(f), y: r1(h * y), w: r1(Math.min(b.w * w, h * w * 2.6)), h: r1(h * hh), color: color || '' });
    const door = (f, hh, color) => ({ id: id(), kind: 'door', x: X(f), y: 0, w: r1(h * hh * 0.42), h: r1(h * hh), color: color || '#7a1f1c' });
    if (name === 'garage') {
      const cut = r1(b.w * 0.63);
      p.blocks = [{ ...b, w: cut }, { id: 'garage', x: r1(b.x + cut), w: r1(b.w - cut), h, z: 8, roof: 'front', pitch: 0.55 }];
      p.walls = { material: 'brick', color: '#8a4a3a' };
      p.items = [win(0.1, 0.38, 0.13, 0.36, '#24384a'), win(0.5, 0.38, 0.13, 0.36, '#24384a'), door(0.3, 0.66, '#1f4d38'), { id: id(), kind: 'garage', x: X(0.815), y: 0, w: r1((b.w - cut) * 0.72), h: r1(h * 0.62), color: '' }];
      p.yard = [{ id: id(), kind: 'driveway', x: X(0.815), z: 0, w: r1((b.w - cut) * 0.76), s: 1, color: '' }, { id: id(), kind: 'path', x: X(0.3), z: 0, w: 6, s: 1, color: '' }];
    } else if (name === 'two') {
      p.items = [0.12, 0.31, 0.69, 0.88].flatMap((f) => [win(f, 0.62, 0.12, 0.24), win(f, 0.14, 0.12, 0.26)]).concat([win(0.5, 0.62, 0.12, 0.24), door(0.5, 0.42)]);
      p.roof.color = '#3b3f49'; b.pitch = 0.55;
    } else if (name === 'farm') {
      p.walls = { material: 'siding', color: '#dcdcd8' }; p.roof = { material: 'metal', color: '#3d4a52', snow: false };
      p.blocks.push({ id: 'gable', x: X(0.36), w: r1(b.w * 0.28), h, z: 3, roof: 'front', pitch: 0.75 });
      p.items = [win(0.095, 0.4, 0.105, 0.36, '#2b2f36'), win(0.265, 0.4, 0.105, 0.36, '#2b2f36'), win(0.735, 0.4, 0.105, 0.36, '#2b2f36'), win(0.905, 0.4, 0.105, 0.36, '#2b2f36'), door(0.5, 0.66, '#20242b'), { id: id(), kind: 'porch', x: X(0.5), y: 0, w: r1(b.w * 0.27), h: r1(h * 0.76), color: '' }];
    } else if (name === 'cabin') {
      p.walls = { material: 'logs', color: '#8a6038' }; p.trim = '#5d4128'; p.roof = { material: 'metal', color: '#4b2f28', snow: true }; b.pitch = 0.6;
      p.items = [win(0.2, 0.36, 0.16, 0.34), win(0.8, 0.36, 0.16, 0.34), door(0.5, 0.66, '#4a2f1b'), { id: id(), kind: 'chimney', x: X(0.84), y: r1(h), w: 6, h: r1(h * 0.62), color: '#77716a' }];
      p.yard = [[-0.12, 2.4], [1.1, 2.8], [1.24, 1.9]].map(([f, z]) => ({ id: id(), kind: 'pine', x: X(f), z: -4, w: 1, s: z, color: '' }));
    }
    edit(() => { const keep = cur(); place = p; if (keep.sky) place.sky = keep.sky; place.back = keep.back; }); sel = '';
    draw();
  }
  function add(kind) {
    edit((p) => {
      const id = newId(), b = p.blocks[0], h = b ? b.h : 26, mid = b ? r1(b.x + b.w / 2) : 0; sel = id;
      if (kind === 'block') p.blocks.push({ id, x: b ? r1(b.x + b.w) : -20, w: b ? r1(b.w * 0.35) : 40, h: r1(h), z: 6, roof: 'front', pitch: 0.55 });
      else if (NAMES[kind] && ['window', 'door', 'garage', 'porch', 'chimney'].includes(kind)) {
        const d = { window: [0.38, 0.3, 0.36], door: [0, 0.27, 0.66], garage: [0, 0.62, 0.62], porch: [0, 0.8, 0.76], chimney: [1, 0.15, 0.55] }[kind];
        p.items.push({ id, kind, x: mid, y: r1(h * d[0]), w: r1(h * d[1]), h: r1(h * d[2]), color: '' });
      } else p.yard.push({ id, kind, x: kind === 'driveway' || kind === 'path' ? mid : r1((b ? b.x : -30) - 12), z: kind === 'pine' || kind === 'tree' ? 0 : 14, w: kind === 'fence' ? 40 : kind === 'driveway' ? 26 : 6, s: kind === 'pine' || kind === 'tree' ? 2 : 1.4, color: '' });
    });
  }
  function remove(id) { const f = find(id); if (!f) return; edit((p) => { p[f.list] = p[f.list].filter((x) => x.id !== id); }); sel = ''; draw(); }

  // ---- the front view ----
  function draw() {
    const p = cur(); if (!p || !svg) return;
    svg.replaceChildren();
    const x0 = Math.min(-72, ...p.blocks.map((b) => b.x - 8), ...p.yard.filter((q) => q.kind !== 'fence').map((q) => q.x - 8)), x1 = Math.max(72, ...p.blocks.map((b) => b.x + b.w + 8), ...p.yard.filter((q) => q.kind !== 'fence').map((q) => q.x + 8));
    const rise = (b) => (b.roof === 'flat' ? 1.6 : (b.roof === 'front' ? b.w / 2 : clamp(b.w * 0.6, 16, 46) / 2) * b.pitch);
    const top = Math.max(30, ...p.blocks.map((b) => b.h + rise(b)), ...p.items.map((q) => q.y + q.h)) + 6;
    if (!drag) svg.setAttribute('viewBox', `${x0} ${-top} ${x1 - x0} ${top + 60 * YARD}`);
    sv('rect', { x: -400, y: 0, width: 800, height: 200, fill: s.ground === 'grass' ? '#22361f' : '#51617c' }, svg);
    sv('line', { x1: -400, x2: 400, y1: 0, y2: 0, stroke: 'rgba(255,255,255,.35)', 'stroke-width': 0.3 }, svg);
    const group = (o, kind) => {
      const g = sv('g', { tabindex: 0, role: 'button', 'aria-label': NAMES[kind], 'data-id': o.id, class: 'vh-part' + (sel === o.id ? ' vh-sel' : '') }, svg);
      g.addEventListener('pointerdown', (e) => start(e, o.id, 'move')); g.addEventListener('focus', () => { if (sel !== o.id) { sel = o.id; mark(); controls(); } }); return g;
    };
    const flat = p.yard.filter((q) => q.kind === 'driveway' || q.kind === 'path'), stands = p.yard.filter((q) => !flat.includes(q)).sort((a, b) => a.z - b.z);
    for (const q of flat) sv('rect', { x: q.x - q.w / 2, y: 0, width: q.w, height: 60 * YARD, fill: q.color || COLORS[q.kind] }, group(q, q.kind));
    const drawStand = (q) => {
      const g = group(q, q.kind), y = clamp(q.z, -4, 58) * YARD, k = q.s, c = q.color || COLORS[q.kind];
      const G = sv('g', { transform: `translate(${q.x} ${Math.max(0, y)})` }, g);
      if (q.kind === 'pine') sv('path', { d: `M0 ${-22 * k} L${6.4 * k} ${-2.6 * k} L${-6.4 * k} ${-2.6 * k}Z M${-0.7 * k} ${-2.6 * k}h${1.4 * k}V0h${-1.4 * k}Z`, fill: c }, G);
      else if (q.kind === 'tree') { sv('rect', { x: -0.9 * k, y: -11 * k, width: 1.8 * k, height: 11 * k, fill: '#4b3526' }, G); sv('ellipse', { cx: 0, cy: -16 * k, rx: 8 * k, ry: 7 * k, fill: c }, G); }
      else if (q.kind === 'bush') sv('ellipse', { cx: 0, cy: -1.8 * k, rx: 3.4 * k, ry: 2.4 * k, fill: c }, G);
      else if (q.kind === 'snowman') { for (const [cy, r] of [[-2, 2.2], [-4.9, 1.6], [-7.2, 1.1]]) sv('circle', { cx: 0, cy: cy * k, r: r * k, fill: '#eef1f7' }, G); sv('rect', { x: -0.9 * k, y: -9.7 * k, width: 1.8 * k, height: 1.7 * k, fill: '#111' }, G); }
      else if (q.kind === 'mailbox') { sv('rect', { x: -0.3 * k, y: -3.6 * k, width: 0.6 * k, height: 3.6 * k, fill: '#5a4230' }, G); sv('rect', { x: -0.9 * k, y: -5 * k, width: 1.8 * k, height: 1.5 * k, fill: c }, G); }
      else if (q.kind === 'fence') { sv('rect', { x: -q.w / 2, y: -4.7 * k, width: q.w, height: 4.7 * k, fill: c, opacity: 0.25 }, G); for (let a = -q.w / 2; a < q.w / 2; a += 2) sv('rect', { x: a, y: -4.7 * k, width: 0.9, height: 4.7 * k, fill: c }, G); }
    };
    for (const q of stands) if (q.z < 0) drawStand(q);
    if (s.house !== false) {
      const o = 1.6;
      for (const b of p.blocks.slice().sort((a, c) => a.z - c.z)) {
        const g = group(b, 'block'), R = rise(b), a = b.x, c = b.x + b.w, m = b.x + b.w / 2, rc = p.roof.color;
        const hip = Math.min(b.w * 0.42, clamp(b.w * 0.6, 16, 46) / 2);
        if (b.roof === 'side') sv('path', { d: `M${a - o} ${-b.h} L${a - o} ${-b.h - R} L${c + o} ${-b.h - R} L${c + o} ${-b.h}Z`, fill: rc }, g);
        else if (b.roof === 'hip') sv('path', { d: `M${a - o} ${-b.h} L${a + hip} ${-b.h - R} L${c - hip} ${-b.h - R} L${c + o} ${-b.h}Z`, fill: rc }, g);
        sv('rect', { x: a, y: -b.h, width: b.w, height: b.h, fill: p.walls.color, stroke: 'rgba(0,0,0,.35)', 'stroke-width': 0.3 }, g);
        if (b.roof === 'front') { sv('path', { d: `M${a} ${-b.h} L${m} ${-b.h - R} L${c} ${-b.h}Z`, fill: p.walls.color }, g); sv('path', { d: `M${a - o} ${-b.h + o * b.pitch} L${m} ${-b.h - R} L${c + o} ${-b.h + o * b.pitch}`, fill: 'none', stroke: rc, 'stroke-width': 1.6 }, g); }
        if (b.roof === 'flat') sv('rect', { x: a - 0.5, y: -b.h - 1.6, width: b.w + 1, height: 1.6, fill: p.trim }, g);
      }
      for (const q of p.items.slice().sort((a, c) => (c.kind === 'porch') - (a.kind === 'porch'))) {
        const g = group(q, q.kind), a = q.x - q.w / 2, y = -q.y - q.h;
        if (q.kind === 'window') { if (q.color) for (const x of [a - q.w * 0.28, a + q.w * 1.04]) sv('rect', { x, y, width: q.w * 0.24, height: q.h, fill: q.color }, g); sv('rect', { x: a, y, width: q.w, height: q.h, fill: p.inside ? '#d99a4a' : '#39424f', stroke: p.trim, 'stroke-width': 0.8 }, g); sv('path', { d: `M${q.x} ${y}v${q.h}M${a} ${y + q.h / 2}h${q.w}`, stroke: p.trim, 'stroke-width': 0.4, fill: 'none' }, g); }
        else if (q.kind === 'porch') { sv('rect', { x: a, y: -q.h, width: q.w, height: q.h, fill: 'rgba(255,255,255,.06)' }, g); sv('path', { d: `M${a - 1} ${-q.h} L${a} ${-q.h - 3.9}h${q.w}L${a + q.w + 1} ${-q.h}Z`, fill: p.roof.color }, g); for (const x of [a, a + q.w - 0.9]) sv('rect', { x, y: -q.h, width: 0.9, height: q.h, fill: p.trim }, g); }
        else { sv('rect', { x: a, y, width: q.w, height: q.h, fill: q.color || COLORS[q.kind], stroke: q.kind === 'chimney' ? 'rgba(0,0,0,.4)' : p.trim, 'stroke-width': 0.7 }, g); if (q.kind === 'garage') for (let i = 1; i < 4; i++) sv('path', { d: `M${a} ${y + q.h * i / 4}h${q.w}`, stroke: 'rgba(0,0,0,.35)', 'stroke-width': 0.25 }, g); }
      }
    }
    for (const q of stands) if (q.z >= 0) drawStand(q);
    // The show's own props, to line things up with.
    if (stood) {
      const g = sv('g', { 'pointer-events': 'none', fill: '#ffd27a', opacity: 0.85 }, svg);
      const step = Math.max(1, Math.ceil(stood.ms.reduce((a, q) => a + (q.off ? 0 : q.n), 0) / 1400));
      let d = '';
      for (const q of stood.ms) if (!q.off) for (let i = 0; i < q.n; i += step) { const x = (q.m.xyz[i * 3] - stood.midX) * stood.k, y = (q.m.xyz[i * 3 + 1] + q.dy) * stood.k, z = q.house ? 0 : q.dz * stood.k; d += `M${x.toFixed(1)} ${(-y + z * YARD).toFixed(1)}h.01`; }
      sv('path', { d, stroke: '#ffd27a', 'stroke-width': 0.7, 'stroke-linecap': 'round', fill: 'none' }, g);
    }
    const f = find(sel);
    if (f && f.list !== 'yard') {
      const o = f.o, b = f.kind === 'block', x = b ? o.x + o.w : o.x + o.w / 2, y = b ? o.h : o.y + o.h;
      sv('rect', { x: b ? o.x : o.x - o.w / 2, y: -y, width: o.w, height: o.h, fill: 'none', stroke: '#fff', 'stroke-width': 0.4, 'stroke-dasharray': '1.4 1', 'pointer-events': 'none' }, svg);
      const c = sv('circle', { cx: x, cy: -y, r: 1.9, fill: '#fff', stroke: '#111', 'stroke-width': 0.4, class: 'vh-size' }, svg);
      c.addEventListener('pointerdown', (e) => start(e, sel, 'size'));
    }
    controls();
  }
  function mark() { svg.querySelectorAll('.vh-part').forEach((g) => g.classList.toggle('vh-sel', g.dataset.id === sel)); }
  const at = (e) => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()); return [p.x, p.y]; };
  function start(e, id, how) { e.preventDefault(); e.stopPropagation(); sel = id; const f = find(id); if (!f) return; drag = { id, how, from: at(e), was: copy(f.o), moved: false, riders: [] }; if (f.list === 'blocks') { const o = f.o; drag.riders = cur().items.filter((q) => q.x >= o.x && q.x <= o.x + o.w && !cur().blocks.some((b) => b !== o && b.z > o.z && q.x >= b.x && q.x <= b.x + b.w)).map((q) => [q.id, q.x]); } try { svg.setPointerCapture(e.pointerId); } catch (_) {} draw(); }
  function move(e) {
    if (!drag) return;
    const [x, y] = at(e), dx = x - drag.from[0], dy = y - drag.from[1];
    if (!drag.moved) { if (Math.hypot(dx, dy) < 0.6) return; drag.moved = true; begin(); }
    const f = find(drag.id), o = f.o, w = drag.was;
    if (drag.how === 'size') { if (f.kind === 'block') { o.w = r1(clamp(w.w + dx, 4, 250)); o.h = r1(clamp(w.h - dy, 4, 120)); } else { o.w = r1(clamp(w.w + dx * 2, 1, 150)); o.h = r1(clamp(w.h - dy, 1, 100)); } }
    else { o.x = r1(w.x + dx); if (f.list === 'yard') { if (!['driveway', 'path'].includes(f.kind)) o.z = r1(clamp(w.z + dy / YARD, -4, 58)); } else if (f.kind === 'window' || f.kind === 'chimney') o.y = r1(clamp(w.y - dy, 0, 140)); for (const [id, was] of drag.riders) { const q = find(id); if (q) q.o.x = r1(was + dx); } }
    draw(); if (!move.t) move.t = setTimeout(() => { move.t = 0; send(); }, 90);
  }
  function end() { if (!drag) return; const m = drag.moved; drag = null; if (m) send(); draw(); }
  function keys(e) {
    const f = find(sel); if (!f) return;
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key], st = e.shiftKey ? 5 : 0.5;
    if (k) { e.preventDefault(); edit(() => { const o = find(sel).o; o.x = r1(o.x + k[0] * st); if (f.list === 'yard') o.z = r1(o.z - k[1] * st); else if (f.kind === 'window' || f.kind === 'chimney') o.y = r1(Math.max(0, o.y + k[1] * st)); }); const g = svg.querySelector(`[data-id="${sel}"]`); if (g) g.focus(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(sel); }
  }

  // ---- controls ----
  const field = (label, c) => el('label', { class: 'vh-f' }, el('span', {}, label), c);
  function slide(label, v, a, b, step, f) { let first = true; const out = el('output', {}, String(v)); return field(label, el('span', { class: 'vh-sl' }, el('input', { type: 'range', min: a, max: b, step, value: v, 'aria-label': label, oninput: (e) => { if (first) { begin(); first = false; } out.textContent = e.target.value; f(Number(e.target.value)); send(); const c = controls; controls = () => {}; draw(); controls = c; }, onchange: () => { first = true; } }), out)); }
  const color = (label, v, f) => { let first = true; return field(label, el('input', { type: 'color', value: v, 'aria-label': label, oninput: (e) => { if (first) { begin(); first = false; } f(e.target.value); send(); const c = controls; controls = () => {}; draw(); controls = c; }, onchange: () => { first = true; } })); };
  const pickOne = (label, v, opts, f) => { const q = el('select', { 'aria-label': label, onchange: (e) => f(e.target.value) }, opts.map(([a, t]) => el('option', { value: a }, t))); q.value = v; return field(label, q); };
  const tick = (label, v, f) => el('label', { class: 'vs-check' }, el('input', { type: 'checkbox', checked: v, onchange: (e) => f(e.target.checked) }), el('span', {}, label));
  const btn = (t, f, c) => el('button', { type: 'button', class: c === undefined ? 'secondary' : c, onclick: f }, t);
  let controls = function () {
    if (!panel) return;
    const f = find(sel);
    if (!f) { panel.replaceChildren(el('div', { class: 'sd-help' }, 'Click a part to move or change it. Drag it on the picture, or pull its white corner to size it.')); return; }
    const o = f.o, k = f.kind, live = () => find(sel).o, has = (...x) => x.includes(k);
    panel.replaceChildren(
      el('div', { class: 'vs-line' }, el('strong', {}, NAMES[k]), btn('Duplicate', () => edit((p) => { const n = copy(live()); n.id = newId(); n.x = r1(n.x + (k === 'block' ? n.w : (n.w || 6) + 3)); p[f.list].push(n); sel = n.id; })), btn('Remove', () => remove(sel))),
      el('div', { class: 'vh-grid' },
        slide('Left and right', o.x, -110, 110, 0.5, (v) => { live().x = v; }),
        has('window', 'chimney') ? slide('Up and down', o.y, 0, 90, 0.5, (v) => { live().y = v; }) : null,
        has('pine', 'tree', 'bush', 'snowman', 'mailbox') ? null : slide('Width', o.w, 2, k === 'block' ? 160 : 100, 0.5, (v) => { live().w = v; }),
        f.list !== 'yard' ? slide('Height', o.h, 2, k === 'block' ? 90 : 70, 0.5, (v) => { live().h = v; }) : null,
        k === 'block' ? slide('Forward', o.z, -20, 40, 0.5, (v) => { live().z = v; }) : null,
        f.list === 'yard' && !has('driveway', 'path') ? [slide('Toward the street', o.z, -60, 80, 1, (v) => { live().z = v; }), slide('Size', o.s, 0.4, 5, 0.1, (v) => { live().s = v; })] : null,
        k === 'block' ? [pickOne('Roof', o.roof, [['side', 'Slopes toward the street'], ['front', 'Pointed gable in front'], ['hip', 'Slopes on every side'], ['flat', 'Flat']], (v) => edit(() => { live().roof = v; })), o.roof === 'flat' ? null : slide('Roof steepness', o.pitch, 0.1, 1.4, 0.02, (v) => { live().pitch = v; })] : null,
        k === 'window' ? [tick('Shutters', !!o.color, (v) => edit(() => { live().color = v ? '#24384a' : ''; })), o.color ? color('Shutter color', o.color, (v) => { live().color = v; }) : null] : null,
        !has('block', 'window', 'porch', 'snowman') ? color('Color', o.color || COLORS[k], (v) => { live().color = v; }) : null));
  };
  function build() {
    const p = cur();
    svg = sv('svg', { class: 'vh-svg', role: 'group', 'aria-label': 'Front view of the house' });
    svg.addEventListener('pointerdown', () => { sel = ''; draw(); }); svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end); svg.addEventListener('keydown', keys);
    panel = el('div', { class: 'vh-panel' });
    const adds = (list) => el('div', { class: 'vs-line' }, list.map(([k, t]) => btn('+ ' + t, () => add(k))));
    root.replaceChildren(el('div', { class: 'card' }, el('h2', {}, 'House and yard'),
      el('div', { class: 'sd-help' }, 'Start from the closest one, then make it yours. The yellow dots are your own props, so you can line up the roof and windows with them.'),
      el('div', { class: 'vs-line' }, [['ranch', 'One story'], ['two', 'Two story'], ['garage', 'Garage in front'], ['farm', 'Farmhouse'], ['cabin', 'Log cabin']].map(([k, t]) => btn(t, () => preset(k)))),
      el('div', { class: 'vs-line' }, btn('Undo', () => { if (!undo.length) return; place = undo.pop(); on.change({ place: place ? copy(place) : null }); sel = ''; build(); }),
        sure ? btn('Yes, remove my changes', () => { sure = ''; undo.push(place ? copy(place) : null); place = null; sel = ''; on.change({ place: null }); build(); }, '') : btn('Back to automatic', () => { sure = '1'; build(); })),
      svg, panel,
      el('h3', {}, 'Add to the house'), adds([['block', 'Section'], ['window', 'Window'], ['door', 'Door'], ['garage', 'Garage door'], ['porch', 'Porch'], ['chimney', 'Chimney']]),
      el('h3', {}, 'Add to the yard'), adds([['pine', 'Pine tree'], ['tree', 'Leafy tree'], ['bush', 'Bush'], ['fence', 'Fence'], ['driveway', 'Driveway'], ['path', 'Front walk'], ['mailbox', 'Mailbox'], ['snowman', 'Snowman']]),
      el('h3', {}, 'Materials and colors'),
      el('div', { class: 'vh-grid' },
        pickOne('Walls', p.walls.material, [['siding', 'Siding'], ['brick', 'Brick'], ['stucco', 'Stucco'], ['stone', 'Stone'], ['logs', 'Logs']], (v) => edit((q) => { q.walls.material = v; })), color('Wall color', p.walls.color, (v) => { place.walls.color = v; }),
        pickOne('Roof', p.roof.material, [['shingles', 'Shingles'], ['metal', 'Metal']], (v) => edit((q) => { q.roof.material = v; })), color('Roof color', p.roof.color, (v) => { place.roof.color = v; }),
        color('Trim color', p.trim, (v) => { place.trim = v; }),
        tick('Lights on inside', p.inside, (v) => edit((q) => { q.inside = v; })), tick('Snow on the roof', p.roof.snow, (v) => edit((q) => { q.roof.snow = v; })), tick('Draw the house', s.house !== false, (v) => { s.house = v; on.change({ house: v }); draw(); })),
      el('h3', {}, 'Surroundings'),
      el('div', { class: 'vh-grid' },
        pickOne('Ground', s.ground, [['snow', 'Snow'], ['grass', 'Grass']], (v) => { s.ground = v; on.change({ ground: v }); draw(); }),
        pickOne('In the distance', p.back, [['pines', 'Pine trees'], ['houses', 'Neighbors’ houses'], ['hills', 'Hills'], ['none', 'Nothing']], (v) => edit((q) => { q.back = v; })),
        slide('How light the night is', p.sky.light, 0.3, 2.5, 0.05, (v) => { place.sky.light = v; }),
        slide('House back and forth', p.z, -60, 30, 1, (v) => { place.z = v; }),
        tick('Moon', p.sky.moon, (v) => edit((q) => { q.sky.moon = v; })), tick('Stars', p.sky.stars, (v) => edit((q) => { q.sky.stars = v; })), tick('Falling snow', p.sky.snowfall, (v) => edit((q) => { q.sky.snowfall = v; })))));
    draw();
  }
  return {
    update(settings, lay) {
      if (!window.VirtualPlace || !lay) { root.replaceChildren(); seen = ''; svg = null; return; }
      if (drag) return;
      const key = JSON.stringify([settings.hidden, lay.rev]);
      s = { ...settings };
      if (svg && key === seen && JSON.stringify(settings.place) === JSON.stringify(place)) return;
      seen = key; layout = lay;
      stood = window.VirtualPlace.stand(layout, { hidden: settings.hidden, scene: 'yard' });
      auto = window.VirtualPlace.auto(stood);
      if (stood.is3d) auto = { ...auto, blocks: [], items: [] };   // a 3D layout has no automatic house
      place = settings.place ? copy(settings.place) : null;
      build();
    },
  };
};
