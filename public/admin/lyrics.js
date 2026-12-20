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
// settings via PUT /api/admin/config (lyrics_enabled, lyrics_button_label).
//
// Everything visible is built with textContent, never innerHTML with data.
(function () {
  'use strict';

  let built = false;
  let data = { enabled: false, buttonLabel: '', songs: [] };
  let note = null;
  let noteTimer = null;
  let openRow = null;     // song name whose tracks / preview are showing
  let preview = null;     // { sequence, lines }
  let filter = '';
  let busy = false;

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
  function say(text, bad) {
    note = { text, bad: !!bad };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note = null; renderNote(); }, bad ? 15000 : 8000);
    renderNote();
  }
  function renderNote() {
    const el = $('lyrNote');
    if (!el) return;
    el.textContent = '';
    el.style.display = note ? '' : 'none';
    if (!note) return;
    el.setAttribute('data-bad', note.bad ? '1' : '0');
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
#lyrRoot .lyr-first { color: var(--text-muted); font-size: 0.8rem; max-width: 28rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#lyrRoot .lyr-detail td { background: var(--bg-input); }
#lyrRoot .lyr-tracks { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.25rem 0 0.75rem; }
#lyrRoot .lyr-tracks label { display: flex; gap: 0.5rem; align-items: baseline; margin: 0; font-weight: 500; }
#lyrRoot .lyr-preview { max-height: 320px; overflow-y: auto; padding: 0.5rem 0.75rem; border: 1px solid var(--border); border-radius: 8px; font-size: 0.9rem; }
#lyrRoot .lyr-preview .t { font-family: ui-monospace, Menlo, Consolas, monospace; color: var(--text-muted); margin-right: 0.6rem; font-size: 0.78rem; }
#lyrRoot .lyr-preview .backup { font-style: italic; opacity: 0.8; }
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
        'Song lyrics are copyrighted. Showing them is your call; check you’re allowed to where you are.'),
      h('div', { style: 'max-width:320px;' },
        h('label', { for: 'lyrLabel' }, 'Button text'),
        h('input', { type: 'text', id: 'lyrLabel', maxlength: '40', placeholder: '🎤 Lyrics', onchange: (e) => saveCfg('lyrics_button_label', e.target.value) }),
        h('div', { class: 'lyr-help' }, 'Shows bottom-left on the viewer page while a song with lyrics plays.'))));

    root.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0;' }, 'Songs'),
      h('div', { id: 'lyrNote', class: 'lyr-note', style: 'display:none' }),
      drop, fileIn, rowIn,
      h('div', { style: 'display:flex;gap:0.75rem;align-items:center;margin:1rem 0 0.5rem;flex-wrap:wrap;' },
        h('input', { type: 'text', id: 'lyrFilter', placeholder: 'Find a song', style: 'max-width:260px;', oninput: (e) => { filter = e.target.value.toLowerCase(); renderTable(); } }),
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
  }
  function render() {
    const en = $('lyrEnabled');
    if (en) en.checked = !!data.enabled;
    const lb = $('lyrLabel');
    if (lb && document.activeElement !== lb) lb.value = data.buttonLabel || '';
    renderTable();
    renderNote();
  }
  function renderTable() {
    const body = $('lyrBody');
    if (!body) return;
    body.textContent = '';
    const songs = data.songs.filter(s => !filter || (s.displayName + ' ' + s.name + ' ' + s.artist).toLowerCase().includes(filter));
    const withLyrics = data.songs.filter(s => s.lyrics && s.lyrics.lines).length;
    $('lyrCount').textContent = withLyrics + ' of ' + data.songs.length + ' songs have lyrics';
    if (!songs.length) body.appendChild(h('tr', {}, h('td', { colspan: '4', class: 'muted' }, data.songs.length ? 'No songs match.' : 'No songs yet. Sync your sequences first.')));
    for (const s of songs) {
      const L = s.lyrics;
      const has = !!(L && L.lines);
      const isOpen = openRow === s.name;
      body.appendChild(h('tr', { 'data-song': s.name },
        h('td', {}, h('div', { style: 'font-weight:600;' }, s.displayName), s.artist ? h('div', { class: 'muted', style: 'font-size:0.8rem;' }, s.artist) : null),
        h('td', {}, has ? h('span', { class: 'lyr-tag yes' }, L.lines + ' lines') : h('span', { class: 'lyr-tag no' }, L ? 'No track picked' : 'None')),
        h('td', {}, h('div', { class: 'lyr-first', title: has ? L.first : '' }, has ? L.first : '')),
        h('td', {}, h('div', { class: 'lyr-btns' },
          L ? h('button', { type: 'button', class: 'secondary', disabled: busy, onclick: () => toggleRow(s.name) }, isOpen ? 'Close' : 'Tracks & preview') : null,
          h('button', { type: 'button', class: 'secondary', disabled: busy, onclick: () => { const f = $('lyrRowFile'); f.setAttribute('data-seq', s.name); f.click(); } }, L ? 'Replace' : 'Upload'),
          L ? h('button', { type: 'button', class: 'danger', disabled: busy, onclick: () => remove(s) }, 'Remove') : null))));
      if (isOpen && L) body.appendChild(detailRow(s));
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
      'Tick the tracks to show. The first ticked track is the main voice; others show smaller, in italics (repeats of the main words are skipped).'));
    const box = h('div', { class: 'lyr-tracks' });
    const order = L.selected.slice();
    for (const t of L.tracks) {
      const n = order.indexOf(t.name);
      box.appendChild(h('label', {},
        h('input', { type: 'checkbox', checked: n >= 0, 'data-track': t.name, onchange: (e) => pickTrack(s, t.name, e.target.checked) }),
        h('span', {}, t.name),
        n === 0 ? h('span', { class: 'lyr-tag yes' }, 'main') : n > 0 ? h('span', { class: 'lyr-tag no' }, 'extra') : null,
        h('span', { class: 'muted', style: 'font-size:0.8rem;' }, t.lines + ' marks' + (t.first ? ' · “' + t.first.slice(0, 50) + '”' : '') + (t.lyric ? '' : ' · not a lyric track'))));
    }
    td.appendChild(box);
    const pv = h('div', { class: 'lyr-preview', id: 'lyrPreview' });
    if (preview && preview.sequence === s.name) {
      if (!preview.lines.length) pv.appendChild(h('div', { class: 'muted' }, 'Nothing to show: tick a track above.'));
      for (const l of preview.lines) pv.appendChild(h('div', { class: l.t > 0 ? 'backup' : '' }, h('span', { class: 't' }, fmt(l.s)), l.w.map(w => w[2]).join(' ')));
    } else pv.appendChild(h('div', { class: 'muted' }, 'Loading…'));
    td.appendChild(h('div', { style: 'font-weight:600;margin:0.5rem 0 0.25rem;' }, 'What viewers see'));
    td.appendChild(pv);
    return h('tr', { class: 'lyr-detail' }, td);
  }
  async function toggleRow(name) {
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
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      say('Reading ' + (files.length > 1 ? (i + 1) + ' of ' + files.length + ': ' : '') + f.name + '…');
      if (!/\.(xsq|xtiming|xml)$/i.test(f.name)) { bad.push(f.name + ': not a .xsq or .xtiming file'); continue; }
      const q = '?name=' + encodeURIComponent(f.name) + (sequence ? '&sequence=' + encodeURIComponent(sequence) : '');
      const r = await call('/lyrics/upload' + q, { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
      if (r.ok && r.data && r.data.ok) {
        const song = (data.songs.find(s => s.name === r.data.sequence) || { displayName: r.data.sequence }).displayName;
        good.push(song + (r.data.lines ? ' (' + r.data.lines + ' lines)' : ' (no lyric track found: pick one under Tracks)'));
      } else bad.push(f.name + ': ' + ((r.data && r.data.error) || (r.status === 413 ? 'too big' : 'didn’t upload')));
    }
    busy = false;
    await load();
    const msg = [];
    if (good.length) msg.push('Added lyrics for ' + good.join(', ') + '.');
    if (bad.length) msg.push(...bad);
    say(msg.join('\n') || 'Nothing uploaded.', bad.length > 0);
  }
  async function saveCfg(key, value) {
    const r = await call('/config', { method: 'PUT', body: { [key]: value } });
    if (!r.ok) return say('That setting didn’t save. Try again.', true);
    await load();
  }

  function open() { build(); load(); }
  function close() { openRow = null; preview = null; }

  window.SPLyrics = { open, close };
})();
