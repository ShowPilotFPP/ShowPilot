// ShowPilot Lyrics page (v0.33.290-beta.1+, GitHub #139).
//
// Karaoke lyrics on the viewer page from the lyric timing tracks in the
// show's xLights sequences. This page: the on/off switch and button label,
// a drop zone for .xsq / .xtiming files (matched to songs by name), and a
// table of songs with which timing tracks are shown, a preview, and remove.
//
//   SPLyrics.open()    the Lyrics tab was shown
//   SPLyrics.close()   it was hidden
//
// Server: GET /api/admin/lyrics, POST /lyrics/upload?name=&sequence=,
// /lyrics/tracks, /lyrics/delete, GET /lyrics/lines (lib/lyrics.js);
// Fix words (beta.5): GET /lyrics/track, POST /lyrics/fix, /lyrics/restore;
// settings via PUT /api/admin/config (lyrics_enabled).
//
// Everything visible is built with textContent, never innerHTML with data.
(function () {
  'use strict';

  let built = false;
  let data = { enabled: false, songs: [] };
  let note = null;
  let noteTimer = null;
  let openRow = null;     // song name whose tracks / preview are showing
  let preview = null;     // { sequence, lines }
  let filter = '';
  let show = 'all';        // all | with | without (beta.39)
  let busy = false;
  // Fix words (beta.5): { sequence, track, text, result, lines, editing }
  let fix = null;

  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return e;
  }
  async function call(path, opts) {
    try {
      const o = Object.assign({ credentials: 'include' }, opts || {});
      if (o.body && typeof o.body !== 'string' && !(o.body instanceof Blob)) { o.body = JSON.stringify(o.body); o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {}); }
      const r = await fetch('/api/admin' + path, o);
      let d = null;
      try { d = await r.json(); } catch (_) { d = null; }
      return { ok: r.ok, status: r.status, data: d };
    } catch (_) { return { ok: false, status: 0, data: null }; }
  }
  // A note above the list. Problems, and the report of a batch of files,
  // stay until closed (beta.39: they used to go after 15 s, too soon to read
  // which files went wrong); a plain "done" goes after 8 s.
  function say(text, bad, keep) {
    note = { text, bad: !!bad };
    clearTimeout(noteTimer);
    if (!bad && !keep) noteTimer = setTimeout(() => { note = null; renderNote(); }, 8000);
    renderNote();
  }
  function renderNote() {
    const el = $('lyrNote');
    if (!el) return;
    el.textContent = '';
    el.style.display = note ? '' : 'none';
    if (!note) return;
    el.setAttribute('data-bad', note.bad ? '1' : '0');
    el.appendChild(h('button', { type: 'button', class: 'lyr-note-x', title: 'Close', 'aria-label': 'Close this note', onclick: () => { clearTimeout(noteTimer); note = null; renderNote(); } }, '×'));
    note.text.split('\n').forEach((t, i) => { if (i) el.appendChild(h('br')); el.appendChild(document.createTextNode(t)); });
  }

  function css() {
    if ($('lyrStyle')) return;
    document.head.appendChild(h('style', { id: 'lyrStyle' }, `
#lyrRoot .lyr-note { padding: 0.6rem 0.8rem; border-radius: 8px; margin: 0 0 0.75rem; }
#lyrRoot .lyr-note[data-bad="1"] { background: var(--status-danger-soft); color: var(--status-danger); }
#lyrRoot .lyr-note[data-bad="0"] { background: var(--status-success-soft); color: var(--status-success); }
#lyrRoot .lyr-help { color: var(--text-muted); font-size: 0.8rem; margin-top: 0.25rem; }
#lyrRoot .lyr-drop { border: 2px dashed var(--border); border-radius: 10px; padding: 1.25rem; text-align: center; color: var(--text-muted); cursor: pointer; }
#lyrRoot .lyr-drop.is-over { border-color: var(--accent, #6366f1); color: var(--text); }
#lyrRoot .lyr-table-wrap { overflow-x: auto; }
#lyrRoot table.lyr-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
#lyrRoot table.lyr-table th, #lyrRoot table.lyr-table td { text-align: left; padding: 0.5rem; border-bottom: 1px solid var(--border); vertical-align: middle; }
#lyrRoot table.lyr-table th { font-size: 0.78rem; color: var(--text-muted); font-weight: 600; white-space: nowrap; }
#lyrRoot .lyr-btns { display: flex; gap: 0.35rem; flex-wrap: nowrap; }
#lyrRoot .lyr-btns button { padding: 0.3rem 0.6rem; font-size: 0.8rem; white-space: nowrap; }
#lyrRoot .lyr-tag { display: inline-block; padding: 1px 8px; border-radius: 99px; font-size: 0.72rem; white-space: nowrap; }
#lyrRoot .lyr-tag.yes { background: var(--status-success-soft); color: var(--status-success); }
#lyrRoot .lyr-tag.no { background: var(--bg-input); color: var(--text-muted); }
#lyrRoot .lyr-batch { margin: 0.75rem 0 0; }
#lyrRoot .lyr-batch-bar { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; padding: 0.7rem 0.9rem; border: 1px solid var(--border); border-radius: 10px; }
#lyrRoot .lyr-batch-box { padding: 0.7rem 0.9rem; border: 1px solid var(--border); border-radius: 10px; }
#lyrRoot .lyr-batch-list { max-height: 320px; overflow: auto; display: grid; gap: 0.15rem; margin-top: 0.5rem; }
#lyrRoot .lyr-batch-item { display: grid; grid-template-columns: 10.5rem minmax(8rem, 16rem) 1fr; gap: 0.6rem; align-items: baseline; font-size: 0.85rem; padding: 0.2rem 0; border-bottom: 1px solid var(--border); }
#lyrRoot .lyr-batch-state { font-weight: 600; color: var(--text-muted); }
#lyrRoot .lyr-batch-item[data-state="saved"] .lyr-batch-state { color: var(--status-success); }
#lyrRoot .lyr-batch-item[data-state="finding"] .lyr-batch-state, #lyrRoot .lyr-batch-item[data-state="timing"] .lyr-batch-state { color: var(--accent, #6366f1); }
#lyrRoot .lyr-batch-item[data-state="failed"] .lyr-batch-state, #lyrRoot .lyr-batch-item[data-state="notfound"] .lyr-batch-state { color: var(--status-warning, #b45309); }
@media (max-width: 700px) { #lyrRoot .lyr-batch-item { grid-template-columns: 1fr; gap: 0; } }
#lyrRoot .lyr-chips { display: inline-flex; gap: 0.3rem; flex-wrap: wrap; }
#lyrRoot .lyr-chip { padding: 0.25rem 0.7rem; border-radius: 99px; border: 1px solid var(--border); background: transparent; color: var(--text-muted); font-size: 0.8rem; min-height: 0; height: auto; }
#lyrRoot .lyr-chip.on { background: var(--accent, #6366f1); border-color: transparent; color: #fff; }
#lyrRoot .lyr-note { position: relative; padding-right: 2.2rem; }
#lyrRoot .lyr-note-x { position: absolute; top: 0.3rem; right: 0.3rem; width: 1.8rem; height: 1.8rem; min-height: 0; padding: 0; border: 0; background: transparent; color: inherit; font-size: 1.2rem; line-height: 1; cursor: pointer; opacity: 0.7; }
#lyrRoot .lyr-note-x:hover { opacity: 1; }
#lyrRoot .lyr-tag.wait { margin-left: 0.3rem; border: 0; background: var(--status-warning-soft, rgba(234,179,8,.15)); color: var(--status-warning, #b45309); font-weight: 600; cursor: pointer; min-height: 0; height: auto; }
#lyrRoot .lyr-first { color: var(--text-muted); font-size: 0.8rem; max-width: 28rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lyrRoot .lyr-detail td { background: var(--bg-input); }
#lyrRoot .lyr-tracks { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.25rem 0 0.75rem; }
#lyrRoot .lyr-tracks label { display: flex; gap: 0.5rem; align-items: baseline; margin: 0; font-weight: 500; }
#lyrRoot .lyr-preview { max-height: 320px; overflow-y: auto; padding: 0.5rem 0.75rem; border: 1px solid var(--border); border-radius: 8px; font-size: 0.9rem; }
#lyrRoot .lyr-preview .t { font-family: ui-monospace, Menlo, Consolas, monospace; color: var(--text-muted); margin-right: 0.6rem; font-size: 0.78rem; }
#lyrRoot .lyr-preview .backup { font-style: italic; opacity: 0.8; }
#lyrRoot .lyr-preview > div[data-i] { padding: 2px 4px; border-radius: 6px; cursor: pointer; }
#lyrRoot .lyr-preview > div[data-i]:hover { background: var(--bg-tertiary); }
#lyrRoot .lyr-preview > div.cur { background: var(--accent-soft, rgba(99,102,241,.12)); }
#lyrRoot .lyr-preview .w.sung { color: var(--accent, #6366f1); }
#lyrRoot .lyr-preview > div.cur .w:not(.sung) { opacity: 0.75; }
#lyrRoot .lyr-auto textarea { width: 100%; min-height: 220px; font-family: inherit; }
#lyrRoot .lyr-step { padding: 0.6rem 0; display: flex; flex-direction: column; gap: 0.4rem; align-items: flex-start; }
#lyrRoot .lyr-warn { padding: 0.5rem 0.7rem; border-radius: 8px; background: var(--status-warning-soft, rgba(234,179,8,.15)); color: var(--status-warning, #b45309); font-size: 0.85rem; }
#lyrRoot .lyr-bar { height: 8px; border-radius: 4px; background: var(--bg-tertiary); overflow: hidden; max-width: 520px; }
#lyrRoot .lyr-bar > i { display: block; height: 100%; background: var(--accent, #6366f1); border-radius: 4px; transition: width .6s; }
#lyrRoot .lyr-bar.busy > i { width: 30%; animation: lyrBusy 1.4s ease-in-out infinite; }
@keyframes lyrBusy { 0% { margin-left: -30%; } 100% { margin-left: 100%; } }
#lyrRoot .lyr-auto-lines { max-height: 460px; }
#lyrRoot .lyr-auto-lines > div[data-i] { display: flex; flex-wrap: wrap; align-items: center; gap: 0 0.25rem; }
#lyrRoot .lyr-auto-lines > div.unsure { box-shadow: inset 3px 0 0 var(--status-warning, #b45309); }
#lyrRoot .lyr-auto-lines > div.dropped { opacity: 0.4; text-decoration: line-through; }
#lyrRoot .lyr-line-tools { margin-left: auto; display: inline-flex; gap: 0.25rem; align-items: center; }
#lyrRoot .lyr-line-tools button { padding: 0.1rem 0.45rem; font-size: 0.72rem; min-height: 0; height: auto; }
#lyrRoot .lyr-line-tools .lyr-here { border-color: var(--accent, #6366f1) !important; color: var(--accent, #6366f1) !important; }
#lyrRoot .lyr-player { display: flex; align-items: center; gap: 0.6rem; margin: 0.4rem 0; flex-wrap: wrap; }
#lyrRoot .lyr-player .lyr-play { width: 2.4rem; height: 2.4rem; border-radius: 50%; padding: 0; font-size: 1rem; flex: none; }
#lyrRoot .lyr-player input[type=range] { flex: 1 1 200px; min-width: 120px; }
#lyrRoot .lyr-player .lyr-time { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.8rem; color: var(--text-muted); min-width: 6.5rem; }
#lyrRoot .lyr-fix { border: 1px solid var(--border); border-radius: 10px; padding: 0.75rem; margin: 0.25rem 0 0.75rem; background: var(--bg-card, transparent); }
#lyrRoot .lyr-fix textarea { width: 100%; min-height: 9rem; font-size: 0.9rem; box-sizing: border-box; }
#lyrRoot .lyr-fix-row { display: grid; grid-template-columns: 3.2rem 1fr 1fr; gap: 0.6rem; padding: 0.3rem 0; border-bottom: 1px solid var(--border); font-size: 0.88rem; align-items: baseline; }
#lyrRoot .lyr-fix-row .was { color: var(--text-muted); }
#lyrRoot .lyr-fix-row.changed .now { font-weight: 600; }
#lyrRoot .lyr-fix-row.unsure .now::after { content: ' ⚠ check this line'; color: var(--status-warning, #b45309); font-weight: 400; font-size: 0.78rem; }
#lyrRoot .lyr-fix-head { display: grid; grid-template-columns: 3.2rem 1fr 1fr; gap: 0.6rem; font-size: 0.75rem; color: var(--text-muted); font-weight: 600; }
#lyrRoot .lyr-fix-list { max-height: 360px; overflow-y: auto; margin: 0.4rem 0; }
#lyrRoot .lyr-line { display: flex; gap: 0.5rem; align-items: center; padding: 0.25rem 0; border-bottom: 1px solid var(--border); font-size: 0.88rem; }
#lyrRoot .lyr-line .txt { flex: 1; }
#lyrRoot .lyr-line input { flex: 1; font-size: 0.88rem; }
#lyrRoot .lyr-line button, #lyrRoot .lyr-fix .lyr-btns button { padding: 0.25rem 0.55rem; font-size: 0.78rem; }
#lyrRoot .lyr-tag.fixed { background: var(--status-info-soft, var(--bg-input)); color: var(--status-info, var(--text)); margin-left: 0.25rem; }
#lyrRoot button:disabled { opacity: 0.45; cursor: not-allowed; }
`));
  }

  function build() {
    const root = $('lyrRoot');
    if (!root || built) return;
    built = true;
    css();
    root.textContent = '';
    const fileIn = h('input', { type: 'file', id: 'lyrFiles', multiple: true, accept: '.xsq,.xtiming,.xml', style: 'display:none', onchange: (e) => { upload([...e.target.files], null); e.target.value = ''; } });
    const rowIn = h('input', { type: 'file', id: 'lyrRowFile', accept: '.xsq,.xtiming,.xml', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; const seq = e.target.getAttribute('data-seq'); e.target.value = ''; if (f) upload([f], seq); } });
    const drop = h('div', { class: 'lyr-drop', id: 'lyrDrop', role: 'button', tabindex: '0', onclick: () => fileIn.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } } },
      h('div', { style: 'font-size:1.6rem;' }, '🎤'),
      h('div', { style: 'font-weight:600;color:var(--text);' }, 'Drop xLights sequences (.xsq) or timing files (.xtiming) here'),
      h('div', {}, 'or click to pick them. You can pick lots at once. Each is matched to a song by its file name (or the audio file named inside it).'));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); upload([...(e.dataTransfer && e.dataTransfer.files || [])], null); });

    root.appendChild(h('div', { class: 'card card-accent-red' },
      h('h2', { style: 'margin-top:0;' }, 'Lyrics'),
      h('p', { class: 'muted', style: 'font-size:0.85rem;margin:0 0 1rem;' },
        'Show karaoke-style lyrics on the viewer page, highlighted word by word in time with the song. Great for visitors who are deaf or hard of hearing, and for singing along. ',
        'The words come from the lyric timing tracks you made in xLights: upload the song’s sequence (.xsq) or an exported timing track (.xtiming). Only the words and their times are kept, not the file.'),
      h('div', { style: 'margin:0 0 0.5rem;' }, h('label', { class: 'toggle-label', style: 'display:flex;gap:0.5rem;align-items:center;font-weight:600;' },
        h('input', { type: 'checkbox', id: 'lyrEnabled', onchange: (e) => saveCfg('lyrics_enabled', e.target.checked ? 1 : 0) }),
        'Show lyrics on the viewer page')),
      h('div', { class: 'lyr-help', style: 'margin:0 0 1rem;' },
        'Visitors open them with the Aa button in the Listen on Phone player. Song lyrics are copyrighted. Showing them is your call; check you’re allowed to where you are.')));

    root.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0;' }, 'Songs'),
      h('div', { id: 'lyrNote', class: 'lyr-note', style: 'display:none' }),
      drop, fileIn, rowIn,
      h('div', { id: 'lyrBatch', class: 'lyr-batch' }),
      h('div', { style: 'display:flex;gap:0.75rem;align-items:center;margin:1rem 0 0.5rem;flex-wrap:wrap;' },
        h('input', { type: 'text', id: 'lyrFilter', placeholder: 'Find a song', style: 'max-width:260px;', oninput: (e) => { filter = e.target.value.toLowerCase(); renderTable(); } }),
        h('span', { id: 'lyrShow', class: 'lyr-chips', role: 'group', 'aria-label': 'Show' }),
        h('span', { id: 'lyrCount', class: 'muted', style: 'font-size:0.85rem;' })),
      h('div', { class: 'lyr-table-wrap' }, h('table', { class: 'lyr-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Song'), h('th', {}, 'Lyrics'), h('th', {}, 'First line'), h('th', {}, ''))),
        h('tbody', { id: 'lyrBody' })))));
  }

  async function load() {
    const r = await call('/lyrics');
    if (!r.ok || !r.data) return say('Couldn’t load lyrics. Try again.', true);
    data = r.data;
    render();
    loadBatch();
  }

  // ---- Find and time lyrics in a batch (beta.41) ----
  let batchSt = null, batchTimer = null, batchSaved = -1;
  const BATCH_STATES = { waiting: 'Waiting', finding: 'Looking up the words…', timing: 'Timing…', saved: 'Saved', notfound: 'Not found', instrumental: 'Instrumental', failed: 'Didn’t work' };
  async function loadBatch() {
    clearTimeout(batchTimer);
    const r = await call('/lyrics/auto/batch');
    if (!r.ok || !r.data) return;
    batchSt = r.data;
    const b = batchSt.batch;
    const saved = b ? b.items.filter(i => i.state === 'saved').length : 0;
    // A song was saved: the list shows its lyrics now.
    if (batchSaved >= 0 && saved !== batchSaved) { const rr = await call('/lyrics'); if (rr.ok && rr.data) { data = rr.data; renderTable(); } }
    batchSaved = saved;
    renderBatch();
    if (b && b.running && $('lyrBatch')) batchTimer = setTimeout(loadBatch, 3000);
  }
  function renderBatch() {
    const el = $('lyrBatch');
    if (!el || !data) return;
    el.textContent = '';
    const b = batchSt && batchSt.batch;
    const missing = data.songs.filter(x => !(x.lyrics && x.lyrics.lines)).length;
    if (!b) {
      if (!missing) return;
      el.appendChild(h('div', { class: 'lyr-batch-bar' },
        h('div', { style: 'flex:1;min-width:220px;' }, h('b', {}, 'Find and time lyrics for the ' + missing + ' song' + (missing === 1 ? '' : 's') + ' without them'),
          h('div', { class: 'lyr-help', style: 'margin:0.15rem 0 0;' }, batchSt && !batchSt.installed ? 'First download the engine: open Auto-time on any song.' : 'Looks up each song’s words on lrclib.net (community lyrics) by title, artist and length, times them like a paste, and saves them. One song at a time in the background, a few minutes each; you can leave this page. Check them afterwards.')),
        h('button', { type: 'button', id: 'lyrBatchStart', disabled: !(batchSt && batchSt.installed), onclick: async () => {
          const r = await call('/lyrics/auto/batch', { method: 'POST', body: {} });
          if (!r.ok) return say((r.data && r.data.error) || 'That didn’t start.', true);
          batchSt = r.data; batchSaved = 0; renderBatch(); loadBatch();
        } }, 'Start')));
      return;
    }
    const n = (k) => b.items.filter(i => i.state === k).length;
    const done = b.items.filter(i => !['waiting', 'finding', 'timing'].includes(i.state)).length;
    const head = b.running ? 'Finding and timing lyrics: ' + done + ' of ' + b.items.length + ' done'
      : (b.cancelled ? 'Stopped: ' : 'Done: ') + n('saved') + ' saved' + (n('notfound') ? ', ' + n('notfound') + ' not found' : '') + (n('instrumental') ? ', ' + n('instrumental') + ' instrumental' : '') + (n('failed') ? ', ' + n('failed') + ' didn’t work' : '');
    const list = h('div', { class: 'lyr-batch-list' });
    b.items.forEach(it => {
      const extra = it.state === 'saved' ? it.lines + ' lines · heard ' + it.heard + ' of ' + it.words + ' words' + (it.unheard ? ' · ' + it.unheard + (it.unheard === 1 ? ' line' : ' lines') + ' not heard clearly: check it' : '') : it.note;
      list.appendChild(h('div', { class: 'lyr-batch-item', 'data-state': it.state, 'data-song': it.sequence },
        h('span', { class: 'lyr-batch-state' }, BATCH_STATES[it.state] || it.state),
        it.state === 'saved' ? h('a', { href: '#', class: 'lyr-batch-title', title: 'Check it: open Tracks & preview', onclick: (e) => { e.preventDefault(); toggleRow(it.sequence); setTimeout(() => { const r = document.querySelector('#lyrBody tr[data-song="' + CSS.escape(it.sequence) + '"]'); if (r) r.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 300); } }, it.title) : h('span', { class: 'lyr-batch-title' }, it.title),
        extra ? h('span', { class: 'lyr-help', style: 'margin:0;' }, extra) : null));
    });
    el.appendChild(h('div', { class: 'lyr-batch-box' },
      h('div', { style: 'display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;margin-bottom:0.5rem;' },
        h('b', { style: 'flex:1;' }, head),
        b.running ? h('button', { type: 'button', class: 'secondary', onclick: async () => { const r = await call('/lyrics/auto/batch/cancel', { method: 'POST' }); if (r.ok) { batchSt = r.data; renderBatch(); } } }, 'Stop')
          : h('button', { type: 'button', class: 'secondary', onclick: async () => { const r = await call('/lyrics/auto/batch/clear', { method: 'POST' }); if (r.ok) { batchSt = r.data; renderBatch(); } } }, 'Close this list')),
      b.running ? progressBar('', b.items.length ? done / b.items.length : 0) : null,
      list));
  }
  function render() {
    const en = $('lyrEnabled');
    if (en) en.checked = !!data.enabled;
    renderTable();
    renderNote();
    renderBatch();
  }
  function renderTable() {
    const body = $('lyrBody');
    if (!body) return;
    body.textContent = '';
    const hasL = (s) => !!(s.lyrics && s.lyrics.lines);
    const songs = data.songs.filter(s => (!filter || (s.displayName + ' ' + s.name + ' ' + s.artist).toLowerCase().includes(filter)) && (show === 'all' || (show === 'with') === hasL(s)));
    const chipsEl = $('lyrShow');
    if (chipsEl) {
      chipsEl.textContent = '';
      const n = { all: data.songs.length, with: data.songs.filter(hasL).length };
      n.without = n.all - n.with;
      [['all', 'All'], ['without', 'Without lyrics'], ['with', 'With lyrics']].forEach(([k, t]) => chipsEl.appendChild(h('button', { type: 'button', class: 'lyr-chip' + (show === k ? ' on' : ''), 'data-show': k, 'aria-pressed': show === k ? 'true' : 'false', onclick: () => { show = k; renderTable(); } }, t + ' (' + n[k] + ')')));
    }
    const withLyrics = data.songs.filter(s => s.lyrics && s.lyrics.lines).length;
    $('lyrCount').textContent = withLyrics + ' of ' + data.songs.length + ' songs have lyrics';
    if (!songs.length) body.appendChild(h('tr', {}, h('td', { colspan: '4', class: 'muted' }, data.songs.length ? 'No songs match.' : 'No songs yet. Sync your sequences first.')));
    const aj = data.autoJob;
    const waitSong = aj && aj.state === 'waiting' ? data.songs.find(x => x.name === aj.sequence) : null;
    if (waitSong && !(auto && auto.sequence === waitSong.name)) body.appendChild(h('tr', { class: 'lyr-waiting' }, h('td', { colspan: '4' },
      h('div', { class: 'lyr-warn', style: 'display:flex;gap:0.6rem;align-items:center;flex-wrap:wrap;' },
        h('span', { style: 'flex:1;' }, '“' + waitSong.displayName + '” has been timed automatically, but it isn’t saved yet. Check it and press Save these lyrics to use it.'),
        h('button', { type: 'button', onclick: () => openAuto(waitSong) }, 'Check and save')))));
    for (const s of songs) {
      const L = s.lyrics;
      const has = !!(L && L.lines);
      const isOpen = openRow === s.name;
      body.appendChild(h('tr', { 'data-song': s.name },
        h('td', {}, h('div', { style: 'font-weight:600;' }, s.displayName), s.artist ? h('div', { class: 'muted', style: 'font-size:0.8rem;' }, s.artist) : null),
        h('td', {}, has ? h('span', { class: 'lyr-tag yes' }, L.lines + ' lines') : h('span', { class: 'lyr-tag no' }, L ? 'No track picked' : 'None'),
          aj && aj.sequence === s.name && aj.state === 'running' ? h('span', { class: 'lyr-tag wait' }, 'Being timed…') : null,
          aj && aj.sequence === s.name && aj.state === 'waiting' ? h('button', { type: 'button', class: 'lyr-tag wait', title: 'The automatic timing is done. Check it and save it to use it.', onclick: () => { if (!(auto && auto.sequence === s.name)) openAuto(s); } }, 'Timed: check and save') : null),
        h('td', {}, h('div', { class: 'lyr-first', title: has ? L.first : '' }, has ? L.first : '')),
        h('td', {}, h('div', { class: 'lyr-btns' },
          L ? h('button', { type: 'button', class: 'secondary', disabled: busy, onclick: () => toggleRow(s.name) }, isOpen && !auto ? 'Close' : 'Tracks & preview') : null,
          h('button', { type: 'button', class: 'secondary', disabled: busy, title: 'Paste the lyrics and let ShowPilot time them to the song (experimental)', onclick: () => openAuto(s) }, auto && auto.sequence === s.name ? 'Close' : 'Auto-time'),
          h('button', { type: 'button', class: 'secondary', disabled: busy, onclick: () => { const f = $('lyrRowFile'); f.setAttribute('data-seq', s.name); f.click(); } }, L ? 'Replace' : 'Upload'),
          L ? h('button', { type: 'button', class: 'danger', disabled: busy, onclick: () => remove(s) }, 'Remove') : null))));
      if (auto && auto.sequence === s.name) body.appendChild(autoRow(s));
      else if (isOpen && L) body.appendChild(detailRow(s));
    }
  }
  function fmt(ms) {
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function detailRow(s) {
    const L = s.lyrics;
    const td = h('td', { colspan: '4' });
    td.appendChild(h('div', { style: 'font-weight:600;margin-bottom:0.25rem;' }, 'Timing tracks in ', L.fileName || 'the file'));
    td.appendChild(h('div', { class: 'lyr-help', style: 'margin:0 0 0.4rem;' },
      'Tick the tracks to show. Every ticked track is merged in by time, so a chorus that sings parts on its own isn’t missed. Where two tracks sing the same words at the same time, the line shows once.'));
    const box = h('div', { class: 'lyr-tracks' });
    const order = L.selected.slice();
    for (const t of L.tracks) {
      const n = order.indexOf(t.name);
      box.appendChild(h('label', {},
        h('input', { type: 'checkbox', checked: n >= 0, 'data-track': t.name, onchange: (e) => pickTrack(s, t.name, e.target.checked) }),
        h('span', {}, t.name),
        
        h('span', { class: 'muted', style: 'font-size:0.8rem;' }, t.lines + ' marks' + (t.first ? ' · “' + t.first.slice(0, 50) + '”' : '') + (t.lyric ? '' : ' · not a lyric track')),
        t.fixed ? h('span', { class: 'lyr-tag fixed' }, 'words fixed') : null,
        h('a', { class: 'btn secondary', href: '/api/admin/lyrics/xtiming?sequence=' + encodeURIComponent(s.name) + '&track=' + encodeURIComponent(t.name), download: '', 'data-download': t.name, title: 'Save this track as an xLights timing file (.xtiming) to import into a sequence', onclick: (e) => e.stopPropagation(), style: 'padding:0.15rem 0.5rem;font-size:0.75rem;margin-left:auto;text-decoration:none;border:1px solid var(--border);border-radius:6px;color:var(--text);' }, 'Download'),
        t.words ? h('button', { type: 'button', class: 'secondary', style: 'padding:0.15rem 0.5rem;font-size:0.75rem;', 'data-fix': t.name, onclick: (e) => { e.preventDefault(); openFix(s, t.name); } }, fix && fix.sequence === s.name && fix.track === t.name ? 'Close' : 'Fix words') : null));
    }
    td.appendChild(box);
    if (fix && fix.sequence === s.name) td.appendChild(fixPanel(s));
    const pv = h('div', { class: 'lyr-preview', id: 'lyrPreview' });
    if (preview && preview.sequence === s.name) {
      if (!preview.lines.length) pv.appendChild(h('div', { class: 'muted' }, 'Nothing to show: tick a track above.'));
      // Each word its own span, so the audio preview can light them up.
      preview.lines.forEach((l, i) => {
        const words = [];
        l.w.forEach((w, j) => { if (j) words.push(' '); words.push(h('span', { class: 'w', 'data-s': String(w[0]), 'data-e': String(w[1]) }, w[2])); });
        pv.appendChild(h('div', { 'data-i': String(i), 'data-s': String(l.s), title: 'Play from here', onclick: () => player.seek(l.s, true) }, h('span', { class: 't' }, fmt(l.s)), ...words));
      });
    } else pv.appendChild(h('div', { class: 'muted' }, 'Loading…'));
    td.appendChild(h('div', { style: 'font-weight:600;margin:0.5rem 0 0.25rem;' }, 'What viewers see'));
    if (preview && preview.sequence === s.name && preview.lines.length) td.appendChild(player.bar(s.name));
    td.appendChild(pv);
    return h('tr', { class: 'lyr-detail' }, td);
  }
  // ---- Fix words ----
  async function openFix(s, track) {
    if (fix && fix.sequence === s.name && fix.track === track) { fix = null; return renderTable(); }
    fix = { sequence: s.name, track, text: '', result: null, lines: null, editing: null, fixed: false };
    renderTable();
    const r = await call('/lyrics/track?sequence=' + encodeURIComponent(s.name) + '&track=' + encodeURIComponent(track));
    if (!fix || fix.track !== track) return;
    fix.lines = (r.ok && r.data && r.data.lines) || [];
    fix.fixed = !!(r.data && r.data.fixed);
    renderTable();
  }
  function fixPanel(s) {
    const box = h('div', { class: 'lyr-fix', id: 'lyrFix' });
    box.appendChild(h('div', { style: 'font-weight:600;' }, 'Fix the words in “' + fix.track + '”'));
    box.appendChild(h('div', { class: 'lyr-help', style: 'margin:0.2rem 0 0.5rem;' },
      'Lyric tracks are often spelled by sound so singing faces move right. Paste the correct words for this track (the whole song is fine) and they’re lined up with its timing, word by word. The timing doesn’t move, and your xLights files aren’t touched.'));
    if (!fix.result) {
      const ta = h('textarea', { id: 'lyrFixText', placeholder: 'Paste the correct lyrics here', oninput: (e) => { fix.text = e.target.value; } });
      ta.value = fix.text;
      box.appendChild(ta);
      box.appendChild(h('div', { class: 'lyr-btns', style: 'margin-top:0.5rem;flex-wrap:wrap;' },
        h('button', { type: 'button', id: 'lyrFixGo', disabled: busy, onclick: () => runFix(s, false) }, 'Line them up'),
        fix.fixed ? h('button', { type: 'button', class: 'secondary', disabled: busy, onclick: () => restore(s) }, 'Put back the original words') : null,
        h('button', { type: 'button', class: 'secondary', onclick: () => { fix = null; renderTable(); } }, 'Cancel')));
      // One line at a time.
      box.appendChild(h('div', { style: 'font-weight:600;margin:0.9rem 0 0.2rem;' }, 'Or fix one line'));
      const list = h('div', { class: 'lyr-fix-list', id: 'lyrFixLines' });
      if (!fix.lines) list.appendChild(h('div', { class: 'muted' }, 'Loading…'));
      else if (!fix.lines.length) list.appendChild(h('div', { class: 'muted' }, 'No lines.'));
      else fix.lines.forEach((l, i) => {
        if (fix.editing === i) {
          const inp = h('input', { type: 'text', value: l.text, 'data-line': String(i), onkeydown: (e) => { if (e.key === 'Enter') saveLine(s, l, inp.value); if (e.key === 'Escape') { fix.editing = null; renderTable(); } } });
          list.appendChild(h('div', { class: 'lyr-line' }, h('span', { class: 't', style: 'font-family:ui-monospace,monospace;color:var(--text-muted);font-size:0.78rem;' }, fmt(l.s)), inp,
            h('button', { type: 'button', disabled: busy, onclick: () => saveLine(s, l, inp.value) }, 'Save'),
            h('button', { type: 'button', class: 'secondary', onclick: () => { fix.editing = null; renderTable(); } }, 'Cancel')));
          setTimeout(() => inp.focus(), 0);
        } else list.appendChild(h('div', { class: 'lyr-line' }, h('span', { style: 'font-family:ui-monospace,monospace;color:var(--text-muted);font-size:0.78rem;' }, fmt(l.s)), h('span', { class: 'txt' }, l.text),
          h('button', { type: 'button', class: 'secondary', 'data-edit': String(i), onclick: () => { fix.editing = i; renderTable(); } }, 'Edit')));
      });
      box.appendChild(list);
      return box;
    }
    const sm = fix.result.summary;
    const bits = [sm.changed + ' of ' + fix.result.lines.length + ' lines change'];
    if (sm.unsure) bits.push(sm.unsure + (sm.unsure === 1 ? ' line needs' : ' lines need') + ' a look (marked)');
    if (sm.dropped) bits.push(sm.dropped + ' timed ' + (sm.dropped === 1 ? 'sound has' : 'sounds have') + ' no word and will be left out');
    if (sm.unused) bits.push(sm.unused + ' pasted ' + (sm.unused === 1 ? 'word wasn’t' : 'words weren’t') + ' sung on this track');
    box.appendChild(h('div', { id: 'lyrFixSummary', style: 'margin:0.25rem 0;font-size:0.88rem;' }, bits.join(' · ') + '.'));
    box.appendChild(h('div', { class: 'lyr-fix-head' }, h('span', {}, ''), h('span', {}, 'Now'), h('span', {}, 'After')));
    const list = h('div', { class: 'lyr-fix-list' });
    for (const l of fix.result.lines) list.appendChild(h('div', { class: 'lyr-fix-row' + (l.changed ? ' changed' : '') + (l.unsure ? ' unsure' : '') },
      h('span', { style: 'font-family:ui-monospace,monospace;color:var(--text-muted);font-size:0.78rem;' }, fmt(l.s)), h('span', { class: 'was' }, l.was), h('span', { class: 'now' }, l.now)));
    box.appendChild(list);
    box.appendChild(h('div', { class: 'lyr-help' }, 'After saving you can still fix any single line by hand, or put the original words back.'));
    box.appendChild(h('div', { class: 'lyr-btns', style: 'margin-top:0.5rem;flex-wrap:wrap;' },
      h('button', { type: 'button', id: 'lyrFixSave', disabled: busy, onclick: () => runFix(s, true) }, 'Save these words'),
      h('button', { type: 'button', class: 'secondary', onclick: () => { fix.result = null; renderTable(); } }, 'Back')));
    return box;
  }
  async function runFix(s, save) {
    if (!fix || busy) return;
    if (!fix.text.trim()) return say('Paste the words first.', true);
    busy = true;
    const r = await call('/lyrics/fix', { method: 'POST', body: { sequence: s.name, track: fix.track, text: fix.text, save } });
    busy = false;
    if (!r.ok || !r.data || !r.data.ok) { renderTable(); return say((r.data && r.data.error) || 'That didn’t work. Try again.', true); }
    if (!save) { fix.result = r.data; return renderTable(); }
    say('Saved the fixed words for ' + s.displayName + '.');
    const track = fix.track;
    fix = null;
    await load();
    await loadPreview(s.name);
    const s2 = data.songs.find(x => x.name === s.name);
    if (s2) await openFix(s2, track);
  }
  async function saveLine(s, l, text) {
    if (busy || !fix) return;
    if (!String(text).trim()) return say('Type the words for that line.', true);
    busy = true;
    const r = await call('/lyrics/fix', { method: 'POST', body: { sequence: s.name, track: fix.track, text, s: l.s, e: l.e, save: true } });
    busy = false;
    if (!r.ok || !r.data || !r.data.ok) { renderTable(); return say((r.data && r.data.error) || 'That didn’t save. Try again.', true); }
    const track = fix.track;
    fix = null;
    await load();
    await loadPreview(s.name);
    const s2 = data.songs.find(x => x.name === s.name);
    if (s2) await openFix(s2, track);
    say('Line saved.');
  }
  async function restore(s) {
    if (!fix || busy) return;
    if (!confirm('Put back the words as they were in the uploaded file?')) return;
    const r = await call('/lyrics/restore', { method: 'POST', body: { sequence: s.name, track: fix.track } });
    if (!r.ok) return say((r.data && r.data.error) || 'That didn’t work. Try again.', true);
    const track = fix.track;
    fix = null;
    await load();
    await loadPreview(s.name);
    const s2 = data.songs.find(x => x.name === s.name);
    if (s2) await openFix(s2, track);
    say('Put back the original words.');
  }

  // ---- Audio preview (beta.22+): play the song, the lyrics follow ----
  // One <audio> for the page; its bar is rebuilt with the table, so the
  // element and its place in the song survive a re-render.
  const player = (() => {
    let audio = null, seq = null, raf = 0, err = '';
    const ui = {};
    function ensure(name) {
      if (audio && seq === name) return audio;
      stop();
      seq = name; err = '';
      audio = new Audio();
      audio.preload = 'metadata';
      audio.src = '/api/admin/lyrics/audio?sequence=' + encodeURIComponent(name);
      audio.addEventListener('play', () => { paint(); loop(); });
      audio.addEventListener('pause', paint);
      audio.addEventListener('ended', paint);
      audio.addEventListener('loadedmetadata', paint);
      audio.addEventListener('error', async () => {
        let msg = 'Couldn’t play this song’s audio.';
        try { const r = await fetch(audio.src, { credentials: 'include' }); const d = await r.json(); if (d && d.error) msg = d.error; } catch (_) { /* keep the plain message */ }
        err = msg; paint();
      });
      return audio;
    }
    function stop() { cancelAnimationFrame(raf); if (audio) { audio.pause(); audio.removeAttribute('src'); try { audio.load(); } catch (_) {} } audio = null; seq = null; }
    function loop() { cancelAnimationFrame(raf); follow(); if (audio && !audio.paused) raf = requestAnimationFrame(loop); }
    function ms() { return audio ? audio.currentTime * 1000 : 0; }
    function follow() {
      const pv = $('lyrPreview'); if (!pv || !audio) return paintTime();
      const t = ms();
      let cur = null;
      pv.querySelectorAll('[data-i]').forEach(row => {
        const ws = row.querySelectorAll('.w');
        const s0 = Number(row.dataset.s), e0 = ws.length ? Number(ws[ws.length - 1].dataset.e) : s0;
        const on = t >= s0 && t < e0 + 400;
        row.classList.toggle('cur', on);
        if (on) cur = row;
        ws.forEach(w => w.classList.toggle('sung', t >= Number(w.dataset.s) && (on || t >= Number(w.dataset.e))));
      });
      if (cur && !audio.paused && follow.last !== cur) {
        follow.last = cur;
        const top = cur.offsetTop - pv.offsetTop - pv.clientHeight / 3;
        pv.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
      paintTime();
    }
    function paintTime() {
      if (ui.time && audio) ui.time.textContent = fmt(ms()) + ' / ' + (isFinite(audio.duration) ? fmt(audio.duration * 1000) : '–:––');
      if (ui.seek && audio && isFinite(audio.duration) && document.activeElement !== ui.seek) { ui.seek.max = String(Math.round(audio.duration * 1000)); ui.seek.value = String(Math.round(ms())); }
    }
    function paint() {
      if (ui.btn) { const playing = audio && !audio.paused; ui.btn.textContent = playing ? '❚❚' : '▶'; ui.btn.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
      if (ui.err) { ui.err.textContent = err; ui.err.style.display = err ? '' : 'none'; }
      follow();
    }
    function bar(name) {
      ui.btn = h('button', { type: 'button', class: 'lyr-play', 'aria-label': 'Play', title: 'Play the song with the lyrics', onclick: () => { const a = ensure(name); if (a.paused) a.play().catch(() => {}); else a.pause(); } }, '▶');
      ui.seek = h('input', { type: 'range', min: '0', max: '1', value: '0', step: '100', 'aria-label': 'Place in the song', oninput: (e) => { seek(Number(e.target.value), false); } });
      ui.time = h('span', { class: 'lyr-time' }, '0:00 / –:––');
      ui.err = h('div', { class: 'lyr-help', style: 'display:none;color:var(--status-danger);flex-basis:100%;' });
      const box = h('div', { class: 'lyr-player' }, ui.btn, ui.seek, ui.time,
        h('span', { class: 'lyr-help', style: 'margin:0;' }, 'Click a line to play from there.'), ui.err);
      if (seq !== name) stop();
      setTimeout(paint, 0);
      return box;
    }
    function seek(msTo, play) {
      if (!openRow) return;
      const a = ensure(openRow);
      const go = () => { a.currentTime = Math.max(0, msTo / 1000 - (play ? 0.4 : 0)); follow(); if (play) a.play().catch(() => {}); };
      if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
    }
    // Where the song is now (ms), or null when nothing's loaded.
    function now() { return audio && isFinite(audio.currentTime) && audio.currentTime > 0 ? Math.round(audio.currentTime * 1000) : null; }
    return { bar, seek, stop, now };
  })();

  // ---- Automatic timing (beta.25+, experimental) ----
  // Paste the lyrics; ShowPilot separates the vocals, listens for the words
  // and times each one. The engine is an add-on downloaded on first use.
  let auto = null;   // { sequence, text, st (status), edits: {i: {shift, drop}}, timer }
  function mmssLong(ms) { const t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
  // "Took 4:12: separating the vocals 1:30, listening 2:20, …"
  function tookText(job) {
    if (!job || !job.finishedAt || !job.startedAt) return '';
    const T = job.timing || {}, names = { audio: 'getting the audio', vocals: 'separating the vocals', model: 'loading the speech model', hear: 'listening', again: 'listening again', match: 'matching' };
    const parts = Object.keys(names).filter(k => T[k] >= 1000).map(k => names[k] + ' ' + mmssLong(T[k]));
    return 'Took ' + mmssLong(job.finishedAt - job.startedAt) + (parts.length ? ': ' + parts.join(', ') : '') + '.';
  }
  const AUTO_STAGES = { audio: 'Getting the song’s audio', vocals: 'Separating the vocals from the music', model: 'Getting the speech model (first time only)', hear: 'Listening for the words', again: 'Listening again where it heard nothing', match: 'Matching your lyrics', done: 'Done' };
  async function openAuto(s) {
    player.stop();
    if (auto && auto.sequence === s.name) { stopAutoPoll(); auto = null; openRow = null; return renderTable(); }
    stopAutoPoll();
    fix = null; preview = null;
    openRow = s.name;
    auto = { sequence: s.name, text: '', st: null, edits: {} };
    renderTable();
    await pollAuto();
  }
  function stopAutoPoll() { if (auto && auto.timer) { clearTimeout(auto.timer); auto.timer = null; } }
  async function pollAuto() {
    if (!auto) return;
    const r = await call('/lyrics/auto');
    if (!auto) return;
    // No answer (ShowPilot restarting, say): keep what we knew and try again,
    // rather than showing the engine as not downloaded.
    if (!r.ok || !r.data || typeof r.data.installed !== 'boolean') {
      auto.unreachable = true;
      renderTable();
      stopAutoPoll();
      auto.timer = setTimeout(pollAuto, 3000);
      return;
    }
    auto.unreachable = false;
    auto.st = r.data;
    { const j = r.data.job; data.autoJob = j ? { sequence: j.sequence, state: !j.finishedAt ? 'running' : j.result && !j.saved ? 'waiting' : j.error && j.error !== 'Stopped.' ? 'failed' : 'done' } : null; }
    const st = auto.st;
    const running = st && ((st.install && st.install.running) || (st.job && !st.job.finishedAt && st.job.sequence === auto.sequence));
    renderTable();
    stopAutoPoll();
    if (running) auto.timer = setTimeout(pollAuto, 1500);
  }
  function autoRow(s) {
    const st = auto.st;
    const td = h('td', { colspan: '4' });
    const box = h('div', { class: 'lyr-auto', id: 'lyrAuto' });
    td.appendChild(box);
    box.appendChild(h('div', { style: 'font-weight:600;' }, 'Time pasted lyrics automatically ', h('span', { class: 'lyr-tag' }, 'Experimental')));
    box.appendChild(h('div', { class: 'lyr-help', style: 'margin:0.2rem 0 0.6rem;' },
      'Paste the words of “' + s.displayName + '”, one sung line per line. ShowPilot separates the singing from the music, listens for the words and times each one. It takes a few minutes per song; you can leave this page while it works.'));
    if (auto.unreachable) box.appendChild(h('div', { class: 'lyr-warn', style: 'margin-bottom:0.5rem;' }, 'ShowPilot isn’t answering right now (it may be restarting). Trying again…'));
    if (!st) { box.appendChild(h('div', { class: 'muted' }, 'Loading…')); return h('tr', { class: 'lyr-detail' }, td); }
    if (st.blocker) { box.appendChild(h('div', { class: 'lyr-warn' }, st.blocker)); return h('tr', { class: 'lyr-detail' }, td); }
    const job = st.job && st.job.sequence === auto.sequence ? st.job : null;
    const other = st.job && !st.job.finishedAt && st.job.sequence !== auto.sequence ? st.job : null;
    // 1. The engine
    if (!st.installed) {
      const inst = st.install || {};
      box.appendChild(h('div', { class: 'lyr-step' },
        h('b', {}, 'First, download the engine'), h('div', { class: 'lyr-help' }, 'A one-time download of ' + st.sizeNote + ' into ShowPilot’s data folder: the vocal separator and the speech recogniser. Nothing leaves your server; the songs are processed right here.'),
        (!inst.running && st.space) ? h('div', { class: 'lyr-warn', style: 'margin-bottom:0.4rem;' }, st.space) : null,
        inst.running ? progressBar(inst.stage === 'packages' ? 'Installing the engine (this can take a few minutes)…' : inst.stage === 'speech model' ? 'Downloading the speech model…' : 'Downloading the vocal model…', inst.progress)
          : h('button', { type: 'button', disabled: !!st.space, onclick: async () => { const r = await call('/lyrics/auto/install', { method: 'POST' }); if (r.data && r.data.error) say(r.data.error, true); pollAuto(); } }, 'Download the engine'),
        inst.error ? h('div', { class: 'lyr-warn', style: 'margin-top:0.4rem;' }, inst.error) : null,
        // Picked Faster listening but its model isn't here yet: going back needs no download.
        (!inst.running && st.speed === 'fast' && st.canAccurate) ? h('div', { class: 'lyr-help', style: 'margin-top:0.5rem;' }, 'This downloads the faster speech model (about 85 MB). ', h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await call('/lyrics/auto/speed', { method: 'POST', body: { speed: 'accurate' } }); pollAuto(); } }, 'Go back to More accurate')) : null));
      return h('tr', { class: 'lyr-detail' }, td);
    }
    // 2. Working
    if (job && !job.finishedAt) {
      // How long so far (beta.52), so a slow server is easy to tell apart from a stuck one.
      const sofar = job.startedAt ? ' (' + mmssLong(Date.now() - job.startedAt) + ' so far)' : '';
      box.appendChild(progressBar((AUTO_STAGES[job.stage] || 'Working') + '…' + sofar, job.progress));
      box.appendChild(h('div', { style: 'margin-top:0.5rem;' }, h('button', { type: 'button', class: 'secondary', onclick: async () => { await call('/lyrics/auto/cancel', { method: 'POST' }); pollAuto(); } }, 'Stop')));
      return h('tr', { class: 'lyr-detail' }, td);
    }
    // 3. The result, to check and save
    if (job && job.result && !job.saved) {
      const res = job.result;
      const cutN = res.lines.filter(l => l.cut).length;
      const notHeard = res.lines.filter(l => !l.cut && l.heard < Math.max(1, l.words / 2)).length;
      box.appendChild(h('div', { class: 'lyr-help', style: 'margin:0 0 0.4rem;' },
        (tookText(job) ? tookText(job) + ' ' : '') + 'Heard ' + res.matched + ' of your ' + res.total + ' words. ' +
        (cutN ? cutN + (cutN === 1 ? ' line doesn’t seem' : ' lines don’t seem') + ' to be in this recording (a shorter version of the song, maybe), so ' + (cutN === 1 ? 'it’s' : 'they’re') + ' left out: Put back any it does sing. ' : '') +
        (notHeard ? notHeard + (notHeard === 1 ? ' line wasn’t' : ' lines weren’t') + ' heard clearly (marked below): check them, nudge them, or leave them out if the song doesn’t sing them. ' : '') +
        'Play it to check, click a line to hear it, then save.'));
      box.appendChild(player.bar(auto.sequence));
      const pv = h('div', { class: 'lyr-preview lyr-auto-lines', id: 'lyrPreview' });
      res.lines.forEach((l, i) => {
        const ed = auto.edits[i] || { shift: 0, drop: !!l.cut };
        const sh = ed.shift || 0;
        const unsure = !l.cut && l.heard < Math.max(1, l.words / 2);
        const words = [];
        l.w.forEach((w, j) => { if (j) words.push(' '); words.push(h('span', { class: 'w', 'data-s': String(w[0] + sh), 'data-e': String(w[1] + sh) }, w[2])); });
        const nudge = (d) => { auto.edits[i] = Object.assign({}, ed, { shift: sh + d }); renderTable(); };
        // Starts here: this line moves to where the song is playing now, and the
        // lines after it that weren't heard are spread out again up to the next
        // line that was heard (keeping each line's own word spacing).
        const startsHere = () => {
          const t = player.now();
          if (t === null) return say('Play the song first, then press Starts here as the line begins.', true);
          auto.edits[i] = Object.assign({}, ed, { shift: t - l.s });
          const lines = res.lines, isUnsure = (k) => lines[k].heard < Math.max(1, lines[k].words / 2);
          let j = i + 1; while (j < lines.length && isUnsure(j) && !(auto.edits[j] && auto.edits[j].pinned)) j++;
          if (j > i + 1) {
            const endOf = (k) => lines[k].e + ((auto.edits[k] || {}).shift || 0);
            const from = endOf(i) + 200;
            const to = j < lines.length ? lines[j].s + ((auto.edits[j] || {}).shift || 0) - 200 : from + (j - i - 1) * 3000;
            const step = Math.max(500, (to - from) / (j - i - 1));
            for (let k = i + 1; k < j; k++) auto.edits[k] = Object.assign({}, auto.edits[k] || {}, { shift: Math.round(from + (k - i - 1) * step) - lines[k].s });
          }
          auto.edits[i].pinned = true;
          renderTable();
        };
        pv.appendChild(h('div', { 'data-i': String(i), 'data-s': String(l.s + sh), class: (unsure ? 'unsure ' : '') + (ed.drop ? 'dropped' : ''), onclick: (e) => { if (!e.target.closest('button')) player.seek(l.s + sh, true); } },
          h('span', { class: 't' }, fmt(l.s + sh)), ...words,
          h('span', { class: 'lyr-line-tools' },
            unsure ? h('span', { class: 'lyr-tag no', title: 'Few of this line’s words were heard, so its timing is a guess' }, 'Not heard') : null,
            l.cut ? h('span', { class: 'lyr-tag no', title: 'None of this line was heard and there’s no room for it between the lines that were, so this recording probably skips it' }, 'Not in this recording?') : null,
            h('button', { type: 'button', class: 'secondary lyr-here', title: 'Move this line to where the song is playing now (play the song and press it as the line starts)', onclick: startsHere }, 'Starts here'),
            h('button', { type: 'button', class: 'secondary', title: 'A tenth of a second earlier', onclick: () => nudge(-100) }, '−0.1'),
            h('button', { type: 'button', class: 'secondary', title: 'A tenth of a second later', onclick: () => nudge(100) }, '+0.1'),
            h('button', { type: 'button', class: 'secondary', title: ed.drop ? 'Put this line back' : 'Leave this line out', onclick: () => { auto.edits[i] = Object.assign({}, ed, { drop: !ed.drop }); renderTable(); } }, ed.drop ? 'Put back' : 'Leave out'))));
      });
      box.appendChild(pv);
      box.appendChild(h('div', { style: 'display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.6rem;' },
        h('button', { type: 'button', onclick: async () => {
          const edits = Object.entries(auto.edits).map(([i, e]) => ({ i: Number(i), shift: e.shift || 0, drop: !!e.drop }));
          const r = await call('/lyrics/auto/save', { method: 'POST', body: { id: job.id, edits } });
          if (!r.ok) return say((r.data && r.data.error) || 'That didn’t save. Try again.', true);
          say('Saved as the “Auto-timed” track for ' + s.displayName + '.');
          const name = auto.sequence; stopAutoPoll(); auto = null; player.stop(); openRow = null;
          await load(); toggleRow(name);
        } }, 'Save these lyrics'),
        h('button', { type: 'button', class: 'secondary', onclick: () => { auto.text = auto.text || job.text || ''; auto.st.job = null; auto.edits = {}; player.stop(); renderTable(); } }, 'Change the words and try again')));
      return h('tr', { class: 'lyr-detail' }, td);
    }
    // 4. Paste and start
    if (job && job.error) box.appendChild(h('div', { class: 'lyr-warn', style: 'margin-bottom:0.5rem;' }, job.error));
    if (job && job.saved) box.appendChild(h('div', { class: 'lyr-help', style: 'margin-bottom:0.5rem;' }, '✓ Saved as the Auto-timed track. To time it again (say, with changed words), edit them below.'));
    if (other) box.appendChild(h('div', { class: 'lyr-help' }, 'Another song is being timed right now; start this one when it’s done.'));
    // Find the words online (beta.41): fills the box; the line times found
    // with them go along only while the words are left as found.
    box.appendChild(h('div', { style: 'display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;margin:0 0 0.5rem;' },
      h('button', { type: 'button', class: 'secondary', id: 'lyrFindWords', onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = 'Looking…';
        const r = await call('/lyrics/auto/find', { method: 'POST', body: { sequence: auto.sequence } });
        if (!auto) return;
        if (!r.ok || !r.data || r.data.error) { auto.findNote = { bad: true, text: (r.data && r.data.error) || 'That didn’t work. Try again.' }; return renderTable(); }
        const d = r.data;
        if (!d.found) auto.findNote = { bad: true, text: d.instrumental ? 'The lyrics database lists this as an instrumental: no words.' : 'Not in the lyrics database (looked for ' + (d.tried || []).join(', ') + '). Paste the words instead.' };
        else {
          auto.found = { text: d.text, anchors: d.anchors, source: d.source };
          auto.text = d.text;
          auto.findNote = { bad: false, text: 'Found: ' + [d.source.artist, d.source.track].filter(Boolean).join(' – ') + (d.source.timed ? ', with a start time for each line' : '') + ' (lrclib.net, community lyrics). Check the words, then Time these lyrics.' };
        }
        renderTable();
      } }, 'Find the words online'),
      auto.findNote ? h('span', { class: auto.findNote.bad ? 'lyr-warn' : 'lyr-help', style: 'margin:0;flex:1;' }, auto.findNote.text) : null));
    const ta = h('textarea', { id: 'lyrAutoText', placeholder: 'Paste the lyrics here, one line per line', oninput: (e) => { auto.text = e.target.value; } });
    ta.value = auto.text || (job && job.text) || '';
    box.appendChild(ta);
    if (st.space) box.appendChild(h('div', { class: 'lyr-warn', style: 'margin-top:0.5rem;' }, st.space));
    box.appendChild(h('div', { style: 'display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;margin-top:0.5rem;' },
      h('button', { type: 'button', disabled: !!other || !!st.space, onclick: async () => {
        const text = ($('lyrAutoText') || {}).value || '';
        auto.text = text;
        const f = auto.found && auto.found.text === text ? auto.found : null;
        const r = await call('/lyrics/auto/start', { method: 'POST', body: { sequence: auto.sequence, text, anchors: f ? f.anchors : null, source: f ? f.source : null } });
        if (!r.ok) return say((r.data && r.data.error) || 'That didn’t start. Try again.', true);
        auto.edits = {};
        pollAuto();
      } }, 'Time these lyrics'),
      h('span', { class: 'lyr-help', style: 'margin:0;' }, 'Engine on this server: ' + Math.round((st.diskBytes || 0) / 1048576) + ' MB. ' + (st.cpus ? st.cpus + (st.cpus === 1 ? ' CPU' : ' CPUs') + ' to work with' + (st.cpus <= 2 ? ': timing is slow here, a few minutes or more per song' : '') + '. ' : '') + (!st.canAccurate ? 'This server has ' + (Math.round((st.memoryMb || 0) / 102.4) / 10) + ' GB of memory, so it uses the lighter speech model; with 3 GB or more the timing is more accurate. ' : '')),
      // Faster or more accurate listening (beta.52).
      st.canAccurate ? h('label', { class: 'lyr-help', style: 'margin:0;display:inline-flex;gap:0.4rem;align-items:center;' }, 'Listening:',
        h('select', { id: 'lyrSpeed', 'aria-label': 'Listening: more accurate or faster', style: 'width:auto;', onchange: async (e) => { const r = await call('/lyrics/auto/speed', { method: 'POST', body: { speed: e.target.value } }); if (!r.ok) say((r.data && r.data.error) || 'That didn’t work.', true); pollAuto(); } },
          h('option', { value: 'accurate', selected: st.speed !== 'fast' }, 'More accurate (slower)'),
          h('option', { value: 'fast', selected: st.speed === 'fast' }, 'Faster (listening takes half the time, less accurate)'))) : null,
      h('button', { type: 'button', class: 'secondary', disabled: !!other, onclick: async () => {
        if (!confirm('Remove the automatic timing engine and its saved work (' + Math.round((st.diskBytes || 0) / 1048576) + ' MB)? Lyrics you saved stay.')) return;
        const r = await call('/lyrics/auto/remove', { method: 'POST' }); if (!r.ok) say((r.data && r.data.error) || 'That didn’t work.', true); pollAuto();
      } }, 'Remove the engine')));
    return h('tr', { class: 'lyr-detail' }, td);
  }
  function progressBar(label, frac) {
    const pct = frac == null ? null : Math.max(0, Math.min(100, Math.round(frac * 100)));
    return h('div', { class: 'lyr-progress' }, h('div', { class: 'lyr-help', style: 'margin:0 0 0.3rem;' }, label + (pct == null ? '' : ' ' + pct + '%')),
      h('div', { class: 'lyr-bar' + (pct == null ? ' busy' : '') }, h('i', { style: pct == null ? '' : 'width:' + pct + '%' })));
  }

  async function toggleRow(name) {
    if (auto) { stopAutoPoll(); auto = null; }
    fix = null;
    player.stop();
    if (openRow === name) { openRow = null; preview = null; return renderTable(); }
    openRow = name;
    preview = null;
    renderTable();
    await loadPreview(name);
  }
  async function loadPreview(name) {
    const r = await call('/lyrics/lines?sequence=' + encodeURIComponent(name));
    preview = { sequence: name, lines: (r.ok && r.data && r.data.lines) || [] };
    if (openRow === name) renderTable();
  }
  async function pickTrack(s, track, on) {
    let sel = s.lyrics.selected.filter(n => n !== track);
    if (on) sel.push(track);
    const r = await call('/lyrics/tracks', { method: 'POST', body: { sequence: s.name, selected: sel } });
    if (!r.ok) return say((r.data && r.data.error) || 'That didn’t save. Try again.', true);
    await load();
    await loadPreview(s.name);
  }
  async function remove(s) {
    if (!confirm('Remove the lyrics for “' + s.displayName + '”?')) return;
    const r = await call('/lyrics/delete', { method: 'POST', body: { sequence: s.name } });
    if (!r.ok) return say('That didn’t work. Try again.', true);
    if (openRow === s.name) { openRow = null; preview = null; }
    say('Removed the lyrics for ' + s.displayName + '.');
    await load();
  }
  // One request per file, one after another (sequences can be big).
  async function upload(files, sequence) {
    files = files.filter(Boolean);
    if (!files.length || busy) return;
    busy = true;
    renderTable();
    const good = [];
    const bad = [];
    const touched = new Set();   // songs that got new lyrics
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      say('Reading ' + (files.length > 1 ? (i + 1) + ' of ' + files.length + ': ' : '') + f.name + '…');
      if (!/\.(xsq|xtiming|xml)$/i.test(f.name)) { bad.push(f.name + ': not a .xsq or .xtiming file'); continue; }
      const q = '?name=' + encodeURIComponent(f.name) + (sequence ? '&sequence=' + encodeURIComponent(sequence) : '');
      const r = await call('/lyrics/upload' + q, { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
      if (r.ok && r.data && r.data.ok) {
        touched.add(r.data.sequence);
        const song = (data.songs.find(s => s.name === r.data.sequence) || { displayName: r.data.sequence }).displayName;
        good.push(song + (r.data.lines ? ' (' + r.data.lines + ' lines)' : ' (no lyric track found: pick one under Tracks)'));
      } else bad.push(f.name + ': ' + ((r.data && r.data.error) || (r.status === 413 ? 'too big' : 'didn’t upload')));
    }
    busy = false;
    await load();
    // The open Tracks & preview window shows what was there before the
    // upload until it's refetched (beta.21 fix): new tracks, new lines,
    // and a Fix words panel built from the old words.
    if (openRow && touched.has(openRow)) {
      fix = null;
      const s = data.songs.find(x => x.name === openRow);
      if (!s || !s.lyrics) { openRow = null; preview = null; renderTable(); }
      else { preview = null; renderTable(); await loadPreview(openRow); }
    }
    const msg = [];
    if (good.length) msg.push('Added lyrics for ' + good.join(', ') + '.');
    if (bad.length) msg.push(...bad);
    say(msg.join('\n') || 'Nothing uploaded.', bad.length > 0, files.length > 1);
  }
  async function saveCfg(key, value) {
    const r = await call('/config', { method: 'PUT', body: { [key]: value } });
    if (!r.ok) return say('That setting didn’t save. Try again.', true);
    await load();
  }

  function open() { build(); load(); }
  function close() { player.stop(); stopAutoPoll(); auto = null; openRow = null; preview = null; fix = null; }

  window.SPLyrics = { open, close };
})();
