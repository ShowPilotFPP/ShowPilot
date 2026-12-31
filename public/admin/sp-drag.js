// ShowPilot admin — drag to reorder (v0.33.291-beta.18, window.SPDrag)
//
// One way to put a list in order everywhere: drag a row by its dots with a
// mouse, a finger or a pen, or focus anything in the row and press Alt+↑ /
// Alt+↓. Replaces the ↑ ↓ buttons. The rows follow the pointer and the new
// order is handed over on release; the caller saves it and draws the list
// again.
//
//   SPDrag.grip(label)   the dots to drag a row by (a <span>; put it in the row)
//   SPDrag.attach(list, { rows, key, onOrder })
//     list     the element holding the rows (once per list element)
//     rows     a selector for the rows, direct children of list
//     key      row → its id (default: row.dataset.key)
//     onOrder  (ids in their new order) → anything; called only on a change
(function () {
  'use strict';
  const DOTS = '<svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg>';
  function css() {
    if (document.getElementById('spDragCss')) return;
    const s = document.createElement('style');
    s.id = 'spDragCss';
    s.textContent = '.sp-grip{display:inline-grid;place-items:center;flex:none;width:22px;min-height:28px;color:var(--text-muted);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;border-radius:6px}.sp-grip:hover{color:var(--text);background:var(--bg-tertiary)}.sp-drag-on{position:relative;z-index:5;opacity:.92;box-shadow:0 6px 18px rgba(0,0,0,.35)}body.sp-dragging,body.sp-dragging *{cursor:grabbing!important;user-select:none!important;-webkit-user-select:none!important}';
    document.head.appendChild(s);
  }
  function grip(label) {
    css();
    const g = document.createElement('span');
    g.className = 'sp-grip';
    g.title = (label ? 'Drag to move ' + label : 'Drag to move') + ' (or Alt+↑ / Alt+↓)';
    g.setAttribute('aria-hidden', 'true');
    g.innerHTML = DOTS;
    return g;
  }
  function attach(list, opts) {
    css();
    if (!list || list.__spDrag) { if (list) list.__spDrag = opts; return; }
    list.__spDrag = opts;
    const o = () => list.__spDrag;
    const rows = () => [...list.children].filter((r) => r.matches(o().rows));
    const keyOf = (r) => (o().key ? o().key(r) : r.dataset.key);
    const done = (before) => { const now = rows().map(keyOf); if (now.join('\u0001') !== before.join('\u0001')) o().onOrder(now); };
    list.addEventListener('pointerdown', (e) => {
      const g = e.target.closest('.sp-grip');
      if (!g || (e.button !== undefined && e.button !== 0)) return;
      const row = g.closest(o().rows);
      if (!row || row.parentElement !== list) return;
      e.preventDefault();
      const before = rows().map(keyOf);
      let lastY = e.clientY, offset = 0;
      row.classList.add('sp-drag-on'); document.body.classList.add('sp-dragging');
      // On the document: a row that changes places leaves the DOM for a moment,
      // and that would drop a pointer capture on its dots.
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        ev.preventDefault();
        offset += ev.clientY - lastY; lastY = ev.clientY;
        const all = rows(), i = all.indexOf(row), prev = all[i - 1], next = all[i + 1];
        // Past the middle of the row above or below: change places. The row
        // stays under the pointer (its offset counts from where it now is).
        const swap = (prev && offset < 0 && ev.clientY < prev.getBoundingClientRect().top + prev.offsetHeight / 2) ? () => list.insertBefore(row, prev)
          : (next && offset > 0 && ev.clientY > next.getBoundingClientRect().top + next.offsetHeight / 2) ? () => list.insertBefore(row, next.nextSibling) : null;
        if (swap) { row.style.transform = ''; const was = row.getBoundingClientRect().top; swap(); offset += was - row.getBoundingClientRect().top; }
        row.style.transform = 'translateY(' + offset + 'px)';
      };
      const up = (ev) => {
        if (ev && ev.pointerId !== e.pointerId) return;
        document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
        row.classList.remove('sp-drag-on'); document.body.classList.remove('sp-dragging'); row.style.transform = '';
        done(before);
      };
      document.addEventListener('pointermove', move, { passive: false }); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
    });
    list.addEventListener('keydown', (e) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const row = rows().find((r) => r.contains(e.target));
      if (!row) return;
      e.preventDefault();
      const all = rows(), i = all.indexOf(row), to = all[i + (e.key === 'ArrowUp' ? -1 : 1)];
      if (!to) return;
      const before = all.map(keyOf), k = keyOf(row), focusAt = [...row.querySelectorAll('*')].indexOf(e.target);
      if (e.key === 'ArrowUp') list.insertBefore(row, to); else list.insertBefore(row, to.nextSibling);
      done(before);
      // The list is usually drawn again: give the focus back to the same thing.
      setTimeout(() => {
        const again = rows().find((r) => keyOf(r) === k);
        const el = again && (focusAt >= 0 ? again.querySelectorAll('*')[focusAt] : again);
        if (el && el.focus) el.focus();
      }, 60);
    });
  }
  window.SPDrag = { grip, attach };
})();
