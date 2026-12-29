// ============================================================
// ShowPilot admin — Speak live (window.SPLive)
// ============================================================
// Type something (or tap a saved phrase) and the show's speakers say it
// within a few seconds, over whatever is playing. Talks to
// /api/admin/tools/announcer/live (lib/live-announce.js). Used at the top
// of Tools → Announcements and by the Cockpit's "Speak" tile
// (SPLive.mount(el, { compact: true })). User text goes in via
// textContent / .value only. No browser dialogs.
// ============================================================
(function () {
  'use strict';

  const API = '/api/admin/tools/announcer/live';
  const STATUS_TEXT = {
    preparing: 'Making the voice…', ready: 'Sending to the show…', sent: 'On its way…', playing: 'Speaking now',
    done: 'Done', failed: 'Failed', expired: 'Not picked up', skipped: 'Stopped',
  };
  const ACTIVE = ['preparing', 'ready', 'sent', 'playing'];

  function h(tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'style') e.style.cssText = v;
      else if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'value') e.value = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
    (Array.isArray(kids) ? kids : (kids == null ? [] : [kids])).forEach((c) => {
      if (c == null || c === false) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  const muted = (t, extra) => h('div', { class: 'muted', style: 'font-size:0.8rem;margin-top:0.3rem;' + (extra || ''), text: t });

  async function call(path, json) {
    const opts = { credentials: 'include', method: json === undefined ? 'GET' : 'POST', headers: {} };
    if (json !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(json); }
    const res = await fetch(API + path, opts);
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }

  function voiceLabel(st) {
    const v = st.voice || {};
    if (v.engine === 'kokoro') return 'Free voice on this server' + (v.opts && v.opts.voice ? ' (' + v.opts.voice + ')' : '');
    if (v.engine === 'openai') return 'OpenAI' + (v.opts && v.opts.voice ? ' (' + v.opts.voice + ')' : '');
    if (v.engine === 'elevenlabs') return 'ElevenLabs' + (v.opts && v.opts.voiceName ? ' (' + v.opts.voiceName + ')' : '');
    return 'the voice chosen under Announcements';
  }
  function voiceReady(st) {
    const v = st.voice || {};
    if (v.engine === 'kokoro') return !!(st.kokoro && st.kokoro.ready);
    if (v.engine === 'openai') return !!(st.keys && st.keys.openai);
    if (v.engine === 'elevenlabs') return !!(st.keys && st.keys.elevenlabs && v.opts && v.opts.voice);
    return false;
  }

  // One instance per container.
  function mount(el, opt) {
    const o = opt || {};
    const compact = !!o.compact;
    // The Cockpit's .row means a list row; it gets its own flex class.
    const rowCls = compact ? 'sp-row' : 'row';
    const s = { st: null, err: '', note: '', text: '', busy: false, editing: false, draft: null, timer: null, gone: false };

    function chip(status) {
      const color = status === 'playing' ? 'var(--accent, #2e7d32)' : status === 'failed' || status === 'expired' ? 'var(--danger, #c62828)' : 'var(--muted, #888)';
      return h('span', { style: 'font-size:0.75rem;padding:0.1rem 0.45rem;border-radius:999px;border:1px solid ' + color + ';color:' + color + ';white-space:nowrap;', text: STATUS_TEXT[status] || status });
    }

    async function refresh() {
      if (s.dead) return;
      s.gone = false;
      clearTimeout(s.timer);
      try { s.st = await call(''); s.err = ''; } catch (e) { s.err = e.message; }
      render();
      schedule();
    }
    function schedule() {
      clearTimeout(s.timer);
      if (s.dead || s.gone || !document.body.contains(el)) { s.gone = true; return; }
      const busyNow = s.st && s.st.items && s.st.items.some((i) => ACTIVE.includes(i.status));
      s.timer = setTimeout(refresh, busyNow ? 700 : 5000);
    }

    async function speak(text, interrupt) {
      const t = String(text || '').trim();
      if (!t) { s.err = 'Type what the voice should say'; render(); return; }
      s.busy = true; s.err = ''; render();
      try {
        await call('/speak', { text: t, interrupt: !!interrupt });
        if (text === s.text) s.text = '';
      } catch (e) { s.err = e.message; }
      s.busy = false;
      await refresh();
    }
    async function stop() {
      try { await call('/stop', {}); s.note = 'Stopped.'; } catch (e) { s.err = e.message; }
      await refresh();
    }
    async function save(patch) {
      try {
        const r = await call('/settings', patch);
        s.st.settings = r.settings;
        s.err = '';
      } catch (e) { s.err = e.message; }
      render();
    }

    // Re-rendering (polling) must not take the cursor away from someone typing.
    function render() {
      if (s.dead) return;
      const a = document.activeElement;
      const keep = a && el.contains(a) && a.dataset && a.dataset.k
        ? { k: a.dataset.k, start: a.selectionStart, end: a.selectionEnd } : null;
      draw();
      if (keep) {
        const n = el.querySelector('[data-k="' + keep.k + '"]');
        if (n) { n.focus(); try { if (keep.start != null) n.setSelectionRange(keep.start, keep.end); } catch (_) {} }
      }
    }

    function draw() {
      el.textContent = '';
      const card = h('div', { class: compact ? 'sp-live' : 'card' });
      el.appendChild(card);
      if (!compact) {
        card.appendChild(h('h2', { text: 'Speak live' }));
        card.appendChild(h('p', { class: 'muted' },
          'Type something and the show speakers say it in a few seconds, over whatever is playing. The song dips while the voice talks and comes back to exactly the level it was; no volume setting changes. Beta.'));
      }
      const st = s.st;
      if (!st) { card.appendChild(muted(s.err || 'Loading…')); return; }
      const set = st.settings;

      if (!st.player.supports) {
        card.appendChild(h('p', { class: 'muted', style: 'padding:0.5rem 0.6rem;border:1px dashed var(--border, rgba(127,127,127,0.4));border-radius:8px;' },
          'Your show player hasn’t said it can do live announcements' + (st.player.seen ? ' (it checked in, but without this feature)' : '') +
          '. It needs a show player version that supports them; until then this stays off.'));
      }
      if (!st.ffmpegOk) card.appendChild(h('p', { class: 'err', text: 'ffmpeg is needed on the server for announcements.' }));

      // On / off
      if (!compact) {
        card.appendChild(h('label', { style: 'display:flex;gap:0.5rem;align-items:center;margin:0.5rem 0;' }, [
          h('input', { type: 'checkbox', style: 'width:auto;margin:0;', checked: set.enabled, onchange: (e) => save({ enabled: e.target.checked }) }),
          'Live announcements on',
        ]));
      } else if (!set.enabled) {
        card.appendChild(muted('Live announcements are off (Tools → Announcements).'));
      }

      const ok = set.enabled && st.player.supports;
      if (!voiceReady(st)) {
        card.appendChild(muted('Voice: ' + voiceLabel(st) + ' — not set up yet. Choose and set up a voice under Announcements below.', 'color:var(--danger, #c62828);'));
      } else if (!compact) {
        card.appendChild(muted('Voice: ' + voiceLabel(st) + ' \u2014 the one you last made a voice with under Announcements below.'));
      }

      // Type and speak
      const ta = h('textarea', { 'data-k': 'text', rows: compact ? 2 : 3, maxlength: 500, placeholder: 'Welcome to {show}! Up next: {next}.', value: s.text, style: 'width:100%;margin-top:0.5rem;box-sizing:border-box;',
        oninput: (e) => { s.text = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); speak(s.text); } } });
      card.appendChild(ta);
      const tk = st.tokens || {};
      card.appendChild(muted('{song} = ' + (tk.song || 'the song playing') + ' · {next} = ' + (tk.next || 'the next song') + ' · {show} = ' + (tk.show || 'your show name')));
      card.appendChild(h('div', { class: rowCls, style: 'gap:0.5rem;flex-wrap:wrap;margin-top:0.5rem;align-items:center;' }, [
        h('button', { class: 'sp-primary', text: s.busy ? 'Sending…' : 'Speak now', disabled: !ok || s.busy, onclick: () => speak(s.text) }),
        h('button', { class: 'secondary', text: 'Stop', disabled: !ok, onclick: stop }),
      ]));

      // Saved phrases
      const phrases = set.phrases || [];
      if (phrases.length || !compact) {
        card.appendChild(h('div', { style: 'font-weight:600;margin-top:0.9rem;', text: 'Saved phrases' }));
        const row = h('div', { class: rowCls, style: 'gap:0.4rem;flex-wrap:wrap;margin-top:0.4rem;' });
        phrases.forEach((p) => row.appendChild(h('button', { class: 'secondary', title: p.text, text: p.label, disabled: !ok || s.busy, onclick: () => speak(p.text) })));
        if (!phrases.length) row.appendChild(muted('None yet.'));
        card.appendChild(row);
        // Saved phrases are made ahead of time and kept, so they start at once.
        const ps = st.phrases || [];
        const waiting = ps.filter((p) => p.ready === false).length;
        const live = ps.filter((p) => p.ready === null).length;
        if (phrases.length && ok) {
          card.appendChild(muted(waiting
            ? 'Getting ' + waiting + ' saved phrase' + (waiting === 1 ? '' : 's') + ' ready\u2026 (the first time takes a few seconds each)'
            : 'Saved phrases are ready and start right away.' + (live ? ' Phrases with {song} or {next} are made when tapped.' : '')));
        }
        if (!compact) {
          card.appendChild(h('button', { class: 'secondary', style: 'margin-top:0.5rem;', text: s.editing ? 'Close' : 'Edit phrases',
            onclick: () => { s.editing = !s.editing; s.draft = s.editing ? phrases.map((p) => Object.assign({}, p)) : null; render(); } }));
          if (s.editing) renderEditor(card);
        }
      }

      // Recent
      const items = (st.items || []).slice(0, compact ? 3 : 8);
      if (items.length) {
        card.appendChild(h('div', { style: 'font-weight:600;margin-top:0.9rem;', text: 'Recent' }));
        items.forEach((it) => {
          card.appendChild(h('div', { style: 'display:flex;gap:0.5rem;align-items:flex-start;margin-top:0.35rem;' }, [
            chip(it.status),
            h('div', { style: 'flex:1 1 auto;min-width:0;' }, [
              h('div', { style: 'overflow-wrap:anywhere;', text: it.text }),
              it.error ? muted(it.error) : null,
            ]),
            !compact && !ACTIVE.includes(it.status) ? h('button', { class: 'secondary', style: 'padding:0.15rem 0.5rem;', text: 'Again', disabled: !ok || s.busy, onclick: () => speak(it.text) }) : null,
          ]));
        });
      }

      // Settings
      if (!compact) {
        const d = h('details', { style: 'margin-top:0.9rem;', open: !!s.soundOpen, ontoggle: (e) => { s.soundOpen = e.target.open; } });
        d.appendChild(h('summary', { text: 'How it sounds' }));
        const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:0.75rem;margin-top:0.5rem;' });
        const numF = (key, label, min, max, step, help) => h('div', null, [
          h('label', { text: label }),
          h('input', { 'data-k': key, type: 'number', min, max, step, value: String(set[key]), style: 'width:7rem;', onchange: (e) => { const p = {}; p[key] = Number(e.target.value); save(p); } }),
          help ? muted(help) : null,
        ]);
        grid.appendChild(numF('duck', 'Song level while talking (%)', 0, 100, 5, '25% is a clear dip; 100% = no dip.'));
        grid.appendChild(numF('fadeDownMs', 'Dip time (ms)', 0, 3000, 100, 'How long the song takes to dip before the voice.'));
        grid.appendChild(numF('fadeUpMs', 'Come-back time (ms)', 0, 5000, 100, 'How long the song takes to come back after.'));
        grid.appendChild(numF('boostDb', 'Voice level (dB over the songs)', -6, 10, 1, 'Applies to voices made after the change.'));
        grid.appendChild(h('div', null, [
          h('label', { text: 'When one is already playing' }),
          h('select', { onchange: (e) => save({ behavior: e.target.value }) }, [
            h('option', { value: 'queue', text: 'Wait for it to finish', selected: set.behavior === 'queue' }),
            h('option', { value: 'interrupt', text: 'Newest cuts it off', selected: set.behavior === 'interrupt' }),
          ]),
        ]));
        d.appendChild(grid);
        d.appendChild(h('label', { style: 'display:flex;gap:0.5rem;align-items:center;margin-top:0.75rem;' }, [
          h('input', { type: 'checkbox', style: 'width:auto;margin:0;', checked: set.phones !== false, onchange: (e) => save({ phones: e.target.checked }) }),
          'Phones listening hear it too',
        ]));
        d.appendChild(muted('Listen on Phone listeners hear the same voice at the same point in their song, and their song dips the same way.'));
        d.appendChild(muted('If a song would end in the middle of an announcement, the show player waits and says it over the start of the next song.'));
        card.appendChild(d);
      }

      if (s.err) card.appendChild(h('div', { class: 'err', style: 'margin-top:0.5rem;', text: s.err }));
      else if (s.note) { card.appendChild(muted(s.note)); s.note = ''; }
    }

    function renderEditor(card) {
      const box = h('div', { style: 'margin-top:0.5rem;padding:0.6rem;border:1px solid var(--border, rgba(127,127,127,0.3));border-radius:8px;' });
      s.draft.forEach((p, i) => {
        const row = h('div', { class: 'la-phrase', style: 'display:flex;gap:0.4rem;flex-wrap:wrap;align-items:flex-start;margin-bottom:0.5rem;' }, [
          h('input', { 'data-k': 'l' + i, type: 'text', maxlength: 40, placeholder: 'Button label', value: p.label, style: 'flex:0 1 10rem;min-width:7rem;', oninput: (e) => { p.label = e.target.value; } }),
          h('input', { 'data-k': 't' + i, type: 'text', maxlength: 500, placeholder: 'What it says', value: p.text, style: 'flex:1 1 16rem;min-width:10rem;', oninput: (e) => { p.text = e.target.value; } }),
          h('button', { class: 'secondary', text: 'Remove', onclick: () => { s.draft.splice(i, 1); render(); } }),
        ]);
        // Phrases move by dragging their dots, or Alt+↑ / Alt+↓ (beta.18).
        row.dataset.key = String(i);
        if (window.SPDrag) row.insertBefore(window.SPDrag.grip('this phrase'), row.firstChild);
        box.appendChild(row);
      });
      if (window.SPDrag) window.SPDrag.attach(box, { rows: '.la-phrase', onOrder: (keys) => { s.draft = keys.map((k) => s.draft[Number(k)]); render(); } });
      box.appendChild(h('div', { class: rowCls, style: 'gap:0.5rem;flex-wrap:wrap;' }, [
        h('button', { class: 'secondary', text: 'Add phrase', disabled: s.draft.length >= 24, onclick: () => { s.draft.push({ label: '', text: '' }); render(); } }),
        h('button', { text: 'Save phrases', onclick: async () => {
          await save({ phrases: s.draft.filter((p) => String(p.text || '').trim()) });
          if (!s.err) { s.editing = false; s.draft = null; s.note = 'Saved. Saved phrases are made ahead of time and kept, so they play at once.'; render(); }
        } }),
      ]));
      box.appendChild(muted('Tip: phrases can use {song}, {next} and {show}; those are filled in when you tap them.'));
      card.appendChild(box);
    }

    render();
    refresh();
    return { refresh, destroy: () => { s.dead = true; clearTimeout(s.timer); } };
  }

  let pageInst = null;
  function open() {
    const el = document.getElementById('spLiveRoot');
    if (!el) return;
    if (pageInst) pageInst.destroy();
    pageInst = mount(el, {});
  }

  window.SPLive = { open, mount };
})();
