// ============================================================
// Badge designer (v0.33.291-beta.26+): the one place that knows what a
// designed badge looks like. Used three ways, so they can't drift:
//   server   require()d: checks the saved design, writes /viewer-badges.css and
//            each song's badge markup (server.js, routes/viewer.js)
//   viewer   <script>: fits the badges to whatever layout the template has
//            (finds the cover, keeps titles and artists clear of badges)
//   admin    the designer's preview (public/admin/badge-designer.js)
//
// config.badge_design (JSON):
//   { on, mode: 'name'|'order', names: { "funny": design }, other: design,
//     order: [design, design, design], css: "the owner's own CSS" }
//   design: { style, pos: { <style>: { place, x, y } }, bg, fg, size,
//             glow, glowColor, glowSize }
// Placement is remembered per style. With `on` 0 nothing here is used and
// badges look as they did before (lib/viewer-renderer.js badgeCss).
// ============================================================
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.SPBadgeDesign = api; if (!root.__SP_BADGE_NO_AUTO) api.start(document); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // First place = where the style starts.
  const STYLES = {
    pill: { name: 'Pill', places: ['tr', 'tl', 'br', 'bl', 'name', 'cover'] },
    flag: { name: 'Angled flag', places: ['tr', 'tl'] },
    tag: { name: 'Side tag', places: ['tr', 'br'] },
    outline: { name: 'Outline', places: ['tr', 'tl', 'br', 'bl', 'name', 'cover'] },
    sticker: { name: 'Sticker', places: ['tr', 'tl', 'br', 'bl', 'cover'] },
    none: { name: 'None', places: [] },
  };
  const PLACES = { tr: 'Top right', tl: 'Top left', br: 'Bottom right', bl: 'Bottom left', name: 'After the title', cover: 'On the cover' };
  const MAX_NAMES = 80, MAX_CSS = 50000, NUDGE = 60;

  const D = (style, place, bg, fg, more) => ({ style, pos: place ? { [style]: { place, x: 0, y: 0 } } : {}, bg, fg: fg || '#ffffff', size: 11, glow: 0, glowColor: bg, glowSize: 14, ...(more || {}) });
  const glow = (color, size) => ({ glow: 1, glowColor: color, glowSize: size || 14 });
  // What a show that turns the designer on for the first time starts with.
  function defaults() {
    return {
      on: 0, mode: 'name', css: '',
      names: {
        'new': D('flag', 'tr', '#d92626'),
        'fan favorite': D('pill', 'tr', '#f2b705', '#3b2a00', glow('#f2b705')),
        'classic': D('pill', 'br', '#15803d'),
        "kids' pick": D('sticker', 'tr', '#e8590c'),
        'pretty': D('outline', 'name', '#7c3aed', '#7c3aed'),
        'funny': D('sticker', 'br', '#db2777'),
        'spooky': D('tag', 'tr', '#4c1d95'),
      },
      other: D('pill', 'tr', '#2563eb'),
      order: [D('flag', 'tr', '#d92626'), D('pill', 'br', '#15803d'), D('outline', 'name', '#2563eb', '#2563eb')],
    };
  }

  // Ready-made looks: design number i (badge names in the order they're listed).
  const COLORS = ['#d92626', '#15803d', '#2563eb', '#db2777', '#7c3aed', '#e8590c', '#0e7490'];
  const pick = (a, i) => a[i % a.length];
  const LOOKS = [
    { id: 'mix', name: 'Holiday mix', at: (i) => pick([D('flag', 'tr', pick(COLORS, i)), D('pill', 'br', pick(COLORS, i)), D('outline', 'name', pick(COLORS, i), pick(COLORS, i))], i) },
    { id: 'flags', name: 'Flags', at: (i) => D('flag', pick(['tr', 'tl'], i), pick(COLORS, i)) },
    { id: 'glow', name: 'Glow only', at: (i) => D('none', null, pick(COLORS, i), '#ffffff', glow(pick(['#f2b705', '#22c55e', '#38bdf8', '#f472b6', '#a78bfa', '#fb923c', '#2dd4bf'], i), 16)) },
    { id: 'tags', name: 'Side tags', at: (i) => D('tag', pick(['tr', 'br'], i), pick(['#0e7490', '#db2777', '#7c3aed', '#15803d', '#e8590c', '#2563eb', '#d92626'], i)) },
    { id: 'stickers', name: 'Stickers', at: (i) => D('sticker', pick(['tr', 'br'], i), pick(['#f2b705', '#d92626', '#15803d', '#db2777', '#2563eb', '#e8590c', '#7c3aed'], i), pick(['#3b2a00', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff'], i)) },
    { id: 'pills', name: 'Matching pills', at: () => D('pill', 'tr', '#d92626') },
  ];

  // ---------- Checking ----------
  const key = (n) => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 24);
  const color = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);
  const int = (v, min, max, d) => { const n = Math.round(Number(v)); return v !== null && v !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
  function cleanDesign(c, d) {
    c = c && typeof c === 'object' ? c : {};
    d = d || D('pill', 'tr', '#2563eb');
    const own = (k) => Object.prototype.hasOwnProperty.call(STYLES, k);
    const style = typeof c.style === 'string' && own(c.style) ? c.style : d.style;
    const pos = {};
    const src = c.pos && typeof c.pos === 'object' ? c.pos : d.pos;
    for (const s of Object.keys(STYLES)) {
      const p = src[s];
      if (!p || !STYLES[s].places.includes(p.place)) continue;
      pos[s] = { place: p.place, x: int(p.x, -NUDGE, NUDGE, 0), y: int(p.y, -NUDGE, NUDGE, 0) };
    }
    const bg = color(c.bg, d.bg);
    return { style, pos, bg, fg: color(c.fg, d.fg), size: int(c.size, 8, 22, d.size),
      glow: c.glow === undefined ? d.glow : (c.glow ? 1 : 0), glowColor: color(c.glowColor, d.glowColor || bg), glowSize: int(c.glowSize, 2, 40, d.glowSize) };
  }
  function clean(raw) {
    let r = raw;
    if (typeof r === 'string') { try { r = JSON.parse(r); } catch (_) { r = null; } }
    const d = defaults();
    if (!r || typeof r !== 'object' || Array.isArray(r)) return d;
    const names = {};
    const src = r.names && typeof r.names === 'object' && !Array.isArray(r.names) ? r.names : d.names;
    for (const n of Object.keys(src).slice(0, MAX_NAMES)) {
      const k = key(n);
      if (k && k !== '__proto__') names[k] = cleanDesign(src[n], d.names[k] || d.other);
    }
    return { on: r.on ? 1 : 0, mode: r.mode === 'order' ? 'order' : 'name', names,
      other: cleanDesign(r.other, d.other),
      order: d.order.map((x, i) => cleanDesign(Array.isArray(r.order) ? r.order[i] : null, x)),
      css: typeof r.css === 'string' ? r.css.slice(0, MAX_CSS) : '' };
  }

  // ---------- Names and lookups ----------
  // Same as badgeSlug in lib/viewer-renderer.js, plus a short code when the
  // name has other letters (é, 日), which would otherwise share one class.
  function slug(name) {
    const n = key(name);
    const s = n.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (s && !/[^\x00-\x7f]/.test(n)) return s;
    let h = 0;
    for (const c of n) h = (h * 31 + c.codePointAt(0)) >>> 0;
    return (s || 'badge') + '-' + h.toString(36);
  }
  const posOf = (c) => c.pos[c.style] || { place: STYLES[c.style].places[0], x: 0, y: 0 };
  // Which design a song's badge number i has: { c, id }; id names its classes.
  function designFor(d, badge, i) {
    if (d.mode === 'order') { const n = Math.min(i, d.order.length - 1); return { c: d.order[n], id: 'number-' + (n + 1) }; }
    const own = Object.prototype.hasOwnProperty.call(d.names, key(badge)) ? d.names[key(badge)] : null;
    return own ? { c: own, id: slug(badge) } : { c: d.other, id: 'other' };
  }

  // ---------- Markup ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A flag's distance from its corner depends on how long the word is.
  function flagFit(text, size, nth) {
    const len = String(text).length;
    const fs = Math.max(7.5, Math.min(size, 86 / (len * 0.72)));
    const h = Math.round(fs * 1.75);
    const d = Math.max(34, len * fs * 0.36 + h / 2 + 5) + nth * (h + 3);
    return { fs: Math.round(fs * 10) / 10, c: Math.round(d * 0.707), edge: Math.round(d * 1.414 + h * 0.707) };
  }
  // For one song: { cls, layer, name }. `layer` goes straight inside the song's
  // tile, `name` inside its title.
  function markup(d, badges, hasCover) {
    const spots = {}, flags = [], n = { tr: 0, tl: 0 };
    let glowId = '';
    badges.forEach((b, i) => {
      const { c, id } = designFor(d, b, i);
      if (c.glow && !glowId) glowId = id;
      if (c.style === 'none') return;
      let place = posOf(c).place;
      if (place === 'cover' && !hasCover) place = 'tr';
      const cls = 'showpilot-chip showpilot-chip-' + id + (id === 'other' || d.mode === 'order' ? ' showpilot-chip-' + slug(b) : '');
      if (c.style === 'flag') {
        const f = flagFit(b, c.size, n[place]++);
        flags.push('<span class="' + cls + ' showpilot-flag-' + place + '" data-edge="' + (f.edge + posOf(c).y + (place === 'tr' ? -1 : 1) * posOf(c).x) + '" style="--sp-flag-at:' + f.c + 'px;--sp-flag-size:' + f.fs + 'px">' + esc(b) + '</span>');
      } else (spots[place] = spots[place] || []).push('<span class="' + cls + '">' + esc(b) + '</span>');
    });
    const spot = (p) => '<span class="showpilot-badge-spot showpilot-badge-spot-' + p + (n[p] ? ' showpilot-beside-flag' : '') + '">' + spots[p].join('') + '</span>';
    const layer = (flags.length ? '<span class="showpilot-badge-flags">' + flags.join('') + '</span>' : '') +
      ['tl', 'tr', 'bl', 'br', 'cover'].filter((p) => spots[p]).map(spot).join('');
    return {
      cls: 'showpilot-designed' + (glowId ? ' showpilot-glow showpilot-glow-' + glowId : ''),
      layer: layer ? '<span class="showpilot-badge-layer">' + layer + '</span>' : '',
      name: spots.name ? ' ' + spot('name') : '',
    };
  }

  // ---------- CSS ----------
  const BASE = `/* Where badges go on a song. */
.sequence-item.showpilot-designed, .showpilot-designed { position: relative; }
.showpilot-badge-layer, .showpilot-badge-flags { position: absolute !important; inset: 0 !important; display: block !important; width: auto !important; height: auto !important; margin: 0 !important; padding: 0 !important; background: none !important; border: 0 !important; border-radius: inherit !important; pointer-events: none; z-index: 2; }
.showpilot-badge-flags { overflow: hidden !important; z-index: 1; }
.showpilot-badge-spot { position: absolute !important; display: flex !important; flex-wrap: wrap; gap: 4px; width: auto; max-width: 75%; margin: 0; z-index: 2; }
.showpilot-badge-spot-tr { top: 7px; right: 8px; justify-content: flex-end; }
.showpilot-badge-spot-tl { top: 7px; left: 8px; }
.showpilot-badge-spot-br { bottom: 7px; right: 8px; justify-content: flex-end; }
.showpilot-badge-spot-bl { bottom: 7px; left: 8px; }
.showpilot-badge-spot-cover { bottom: 4px; left: 4px; }
.showpilot-badge-spot-tr.showpilot-beside-flag { right: 66px; }
.showpilot-badge-spot-tl.showpilot-beside-flag { left: 66px; }
.showpilot-badge-spot.showpilot-badge-spot-name { position: static !important; display: inline-flex !important; vertical-align: middle; max-width: 100%; }
.showpilot-chip.showpilot-chip { position: relative; display: inline-block; box-sizing: border-box; width: auto; height: auto; margin: 0; float: none; font-style: normal; font-weight: 800; line-height: 1.4; letter-spacing: 0.04em; text-transform: uppercase; text-shadow: none; text-align: center; white-space: nowrap; opacity: 1; }
.showpilot-flag-tr.showpilot-chip, .showpilot-flag-tl.showpilot-chip { position: absolute; width: 190px; top: var(--sp-flag-at); font-size: var(--sp-flag-size); line-height: 1.75; }
`;
  const SHAPE = {
    pill: (c) => `background: ${c.bg}; color: ${c.fg}; padding: 2px 9px; border-radius: 99px;`,
    tag: (c) => `background: ${c.bg}; color: ${c.fg}; padding: 3px 11px 3px 17px; border-radius: 0; clip-path: polygon(9px 0, 100% 0, 100% 100%, 9px 100%, 0 50%);`,
    outline: (c) => `background: none; color: ${c.fg}; padding: 1px 8px; border: 2px solid ${c.bg}; border-radius: 6px;`,
    sticker: (c) => `background: ${c.bg}; color: ${c.fg}; padding: 3px 8px; border: 2px solid #fff; border-radius: 5px; box-shadow: 0 2px 5px rgba(0,0,0,.35); transform: rotate(-7deg);`,
    flag: (c) => `background: ${c.bg}; color: ${c.fg}; padding: 0; box-shadow: 0 1px 4px rgba(0,0,0,.3);`,
  };
  // One badge's rules, as the designer's CSS tab shows them.
  function designCss(c, id, title) {
    const out = ['/* ' + String(title).replace(/\*\//g, '* /') + ' */'];
    const s = '.showpilot-chip.showpilot-chip-' + id;
    const p = posOf(c);
    if (c.style === 'flag') {
      out.push(`${s} { ${SHAPE.flag(c)} }`);
      const off = (base, n) => (n ? `calc(${base} + ${n}px)` : base);
      out.push(`${s}.showpilot-flag-tr { right: var(--sp-flag-at); transform: translate(${off('50%', p.x)}, ${off('-50%', p.y)}) rotate(45deg); }`);
      out.push(`${s}.showpilot-flag-tl { left: var(--sp-flag-at); transform: translate(${off('-50%', p.x)}, ${off('-50%', p.y)}) rotate(-45deg); }`);
    } else if (c.style !== 'none') {
      out.push(`${s} { ${SHAPE[c.style](c)} font-size: ${c.size}px;${p.x || p.y ? ` left: ${p.x}px; top: ${p.y}px;` : ''} }`);
      if (c.style === 'tag') out.push(`${s}:last-child { margin-right: -8px; }`);
    }
    if (c.glow) out.push(`.showpilot-designed.showpilot-glow-${id} { box-shadow: 0 0 0 2px ${c.glowColor}, 0 0 ${c.glowSize}px ${Math.round(c.glowSize / 5)}px ${c.glowColor}; }`);
    if (out.length === 1) out.push('/* No label and no glow: this badge does not show. */');
    return out.join('\n');
  }
  function designs(d) {
    if (d.mode === 'order') return d.order.map((c, i) => ({ c, id: 'number-' + (i + 1), title: ['1st', '2nd', '3rd'][i] + ' badge' }));
    return Object.keys(d.names).map((n) => ({ c: d.names[n], id: slug(n), title: n })).concat({ c: d.other, id: 'other', title: 'All other badges' });
  }
  const generated = (d) => designs(d).map((x) => designCss(x.c, x.id, x.title)).join('\n\n');
  // The owner's CSS always beats the designer's: every badge class in it gets
  // the weight of an ID.
  const boost = (css) => String(css || '').replace(/\.showpilot-(?:chip|glow|flag|badge-spot)-[\w-]+/g, '$&:not(#sp)');
  const css = (d) => BASE + '\n' + generated(d) + (d.css.trim() ? '\n\n/* Your CSS */\n' + boost(d.css) : '') + '\n';
  // Changes whenever the look does; '' while the designer is off.
  function rev(d) {
    if (!d.on) return '';
    const s = css(d);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + s.length.toString(36);
  }

  // ---------- Fitting badges to the page (browser) ----------
  const GAP = 6;
  function textRects(el) {
    const r = el.ownerDocument.createRange();
    r.selectNodeContents(el);
    return [...r.getClientRects()].filter((x) => x.width > 1 && x.height > 1);
  }
  // .showpilot-badge-keep: a vote count or button beside the text. It's moved
  // with a margin, since padding would stretch it.
  const kept = (el) => el.classList.contains('showpilot-badge-keep');
  function setPad(el, side, px) {
    el.dataset.spFit = '1';
    if (kept(el)) { el.style.setProperty('margin-' + side, Math.round(px + (parseFloat(el.style.getPropertyValue('margin-' + side)) || 0)) + 'px', 'important'); return; }
    el.style.setProperty('box-sizing', 'border-box', 'important');
    el.style.setProperty('padding-' + side, Math.round(px) + 'px', 'important');
    if (el.classList.contains('sequence-name')) { el.style.setProperty('-webkit-line-clamp', '4', 'important'); el.style.setProperty('line-clamp', '4', 'important'); }
  }
  function fit(tile) {
    const layer = tile.querySelector(':scope > .showpilot-badge-layer');
    if (!layer) return;
    const els = [...tile.querySelectorAll('.sequence-name, .sequence-artist, .showpilot-badge-text, .showpilot-badge-keep')];
    for (const el of els) {
      if (!el.dataset.spFit) continue;
      ['box-sizing', 'max-width', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'margin-right', 'margin-left', 'margin-top', 'margin-bottom', '-webkit-line-clamp', 'line-clamp'].forEach((p) => el.style.removeProperty(p));
      delete el.dataset.spFit;
    }
    let T = tile.getBoundingClientRect();
    if (!T.width) return;
    // The cover: the badge sits across its bottom edge, starting at its left.
    const spot = layer.querySelector('.showpilot-badge-spot-cover');
    if (spot) {
      const img = tile.querySelector('.sequence-image');
      const r = img && img.getBoundingClientRect();
      if (r && r.width > 8) {
        const L = layer.getBoundingClientRect();
        spot.style.left = Math.round(r.left - L.left - 4) + 'px';
        spot.style.top = Math.round(r.bottom - L.top + 4) + 'px';
        spot.style.bottom = 'auto';
        spot.style.transform = 'translateY(-100%)';
      } else {
        // This page shows no cover: top right, like a song without one.
        const tr = layer.querySelector('.showpilot-badge-spot-tr');
        if (tr) { tr.append(...spot.children); spot.remove(); }
        else spot.className = 'showpilot-badge-spot showpilot-badge-spot-tr' + (layer.querySelector('.showpilot-flag-tr') ? ' showpilot-beside-flag' : '');
      }
    }
    // Keep titles and artists clear. Room is only made where a badge really
    // covers text, so cards with the title below the cover stay as they are.
    const wide = new Map(); // each text's width before it was padded
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      T = tile.getBoundingClientRect();
      // On a short tile a bottom badge would sit on the flag above it: move it in.
      for (const [side, p] of [['right', 'br'], ['left', 'bl']]) {
        const low = layer.querySelector('.showpilot-badge-spot-' + p);
        if (!low) continue;
        low.style.removeProperty(side);
        const reach = Math.max(0, ...[...layer.querySelectorAll('.showpilot-flag-t' + side[0])].map((f) => Number(f.dataset.edge) - (low.getBoundingClientRect().top - T.top)));
        if (reach > 4) low.style.setProperty(side, Math.round(reach + 4) + 'px', 'important');
      }
      // Each flag, and each group of badges sharing a spot, as one area.
      const zones = [...layer.querySelectorAll('.showpilot-badge-flags > .showpilot-chip')].map((c) => {
        const side = c.classList.contains('showpilot-flag-tr') ? 'right' : 'left';
        return { flag: side, side, at: '', r: c.getBoundingClientRect(), edge: Number(c.dataset.edge) || 0 };
      });
      layer.querySelectorAll('.showpilot-badge-spot').forEach((sp) => {
        const rs = [...sp.children].map((c) => c.getBoundingClientRect()).filter((x) => x.width);
        if (!rs.length) return;
        const r = { left: Math.min(...rs.map((x) => x.left)), right: Math.max(...rs.map((x) => x.right)), top: Math.min(...rs.map((x) => x.top)), bottom: Math.max(...rs.map((x) => x.bottom)) };
        zones.push({ flag: '', side: /spot-(tl|bl|cover)/.test(sp.className) ? 'left' : 'right', at: sp.className, r });
      });
      for (const el of els) {
        for (const z of zones) {
          const rects = textRects(el);
          if (!rects.length) break;
          const e = el.getBoundingClientRect();
          let need = 0;
          if (z.flag) {
            // A flag covers a triangle: the higher the line, the more room it needs.
            for (const t of rects) {
              const reach = z.edge - (t.top - T.top);
              const over = z.flag === 'right' ? t.right - (T.right - reach) : T.left + reach - t.left;
              if (reach > 0 && over > -2) need = Math.max(need, z.flag === 'right' ? e.right - (T.right - reach) : T.left + reach - e.left);
            }
          } else {
            const hit = rects.some((t) => t.left < z.r.right + 2 && t.right > z.r.left - 2 && t.top < z.r.bottom - 1 && t.bottom > z.r.top + 1);
            if (hit) need = z.side === 'right' ? e.right - z.r.left : z.r.right - e.left;
          }
          if (need <= 0) continue;
          need += GAP;
          const now = parseFloat(getComputedStyle(el)[z.side === 'right' ? 'paddingRight' : 'paddingLeft']) || 0;
          // Not enough room beside it: the text goes below the badge instead (or
          // above one at the bottom).
          if (kept(el) ? !z.flag : need > e.width * 0.5) {
            const low = !z.flag && /spot-(br|bl)/.test(z.at);
            const move = low ? e.bottom - z.r.top + 2 : (z.flag ? T.top + z.edge * (need > e.width * 0.7 ? 1 : 0.6) : z.r.bottom) - e.top + 3;
            const edge = low ? 'bottom' : 'top';
            const had = kept(el) ? 0 : parseFloat(el.style.getPropertyValue('padding-' + edge)) || 0;
            const to = Math.max(had, move);
            if (low && had) { // the text's own bottom, not the padded one, has to clear the badge
              const last = Math.max(...rects.map((t) => t.bottom));
              const more = last - z.r.top + 2;
              if (more > 0 && had + more < 130) { setPad(el, edge, had + more); changed = true; }
            } else if (move > 0 && to < 130 && to > had) { setPad(el, edge, to); changed = true; }
            if (kept(el) || !z.flag || need > e.width * 0.7) continue;
          }
          const grew = z.side === 'right' && wide.has(el) && e.width > wide.get(el) + 1;
          if (kept(el) || (need > now + 1 && !grew)) { if (!wide.has(el)) wide.set(el, e.width); setPad(el, z.side, need); changed = true; }
          else if (z.side === 'right' && el.style.paddingRight && !(e.width - need >= parseFloat(el.style.maxWidth))) {
            // A title only as wide as its text grows with the padding: cap it.
            el.style.setProperty('padding-right', '0px', 'important');
            el.style.setProperty('max-width', Math.max(60, Math.round(e.width - need)) + 'px', 'important');
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
  }
  let started = null;
  function start(doc) {
    const win = doc.defaultView;
    if (!win || !win.MutationObserver || started) return started;
    const widths = new WeakMap(), todo = new Set();
    let raf = 0;
    const run = () => { raf = 0; const list = [...todo]; todo.clear(); for (const t of list) if (t.isConnected) { try { fit(t); } catch (_) { /* leave it as drawn */ } } };
    const queue = (t) => { todo.add(t); if (!raf) raf = win.requestAnimationFrame(run); };
    const ro = win.ResizeObserver ? new win.ResizeObserver((es) => {
      for (const e of es) { const w = Math.round(e.contentRect.width); if (widths.get(e.target) !== w) { widths.set(e.target, w); queue(e.target); } }
    }) : null;
    const add = (layer) => { const t = layer.parentElement; if (!t || widths.has(t)) return; widths.set(t, -1); if (ro) ro.observe(t); queue(t); };
    const scan = (n) => { if (n.classList && n.classList.contains('showpilot-badge-layer')) add(n); if (n.querySelectorAll) n.querySelectorAll('.showpilot-badge-layer').forEach(add); };
    const all = () => doc.querySelectorAll('.showpilot-badge-layer').forEach((l) => l.parentElement && queue(l.parentElement));
    new win.MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(scan))).observe(doc.documentElement, { childList: true, subtree: true });
    scan(doc);
    doc.addEventListener('load', (e) => { const t = e.target; if (!t || !t.closest) return; if (t.tagName === 'LINK') return all(); const tile = t.closest('.showpilot-designed'); if (tile) queue(tile); }, true);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(all);
    started = { refit: all };
    return started;
  }

  return { STYLES, PLACES, LOOKS, NUDGE, defaults, clean, cleanDesign, key, slug, posOf, designFor, markup, css, generated, designCss, designs, rev, fit, start };
});
