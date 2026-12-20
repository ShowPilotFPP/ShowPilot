'use strict';
// ============================================================
// Lyrics (ShowPilot v0.33.290-beta.1+, GitHub #139)
// ============================================================
// Karaoke-style lyrics on the viewer page, from the lyric timing tracks the
// show owner already made in xLights. Helps deaf and hard-of-hearing
// visitors follow along.
//
// Source: an xLights sequence (.xsq) or an exported timing track (.xtiming).
// Both are XML. A lyric track is a timing element with up to three layers:
// phrases (lines), words, phonemes; each Effect has label / startTime /
// endTime (ms). The .fseq has none of this. Only the words and times are
// kept (a few KB), never the uploaded file.
//
// Stored per song (sequence_lyrics): every timing track with text found in
// the file, which ones the owner picked, and the merged lines the viewer
// gets: [{ s, e, t, w: [[s, e, word], ...] }] (ms; t = which picked track,
// 0 = the first, shown as the main voice).
//
// Timing on the phone: the show's own position (GET /api/lyrics/now), the
// same clock the phone audio follows, so it lines up whether or not the
// visitor is listening on the phone.
//
// Off by default (config.lyrics_enabled = 0): lyrics are copyrighted, and
// showing them is the owner's call.
// ============================================================

const { db, getConfig } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS sequence_lyrics (
  sequence_name TEXT PRIMARY KEY,           -- sequences.name
  file_name TEXT,                           -- the uploaded file's name, for the admin
  tracks_json TEXT NOT NULL,                -- [{ name, lyric, phrases: [[s,e,text]], words: [[s,e,text]] }]
  selected_json TEXT NOT NULL,              -- [track name, ...] in the owner's order; first = main voice
  lines_json TEXT NOT NULL,                 -- merged lines for the viewer (see top)
  updated_at INTEGER NOT NULL               -- ms since epoch
)`);

const MAX_TRACKS = 40;
const MAX_ITEMS = 20000;   // effects per layer we keep

// ---- XML bits (xLights writes simple, regular XML; no DOM needed) ----
function unescapeXml(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function attrs(s) {
  const out = {};
  const re = /([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = unescapeXml(m[2]);
  return out;
}
// Each <tag ...>body</tag> (non-self-closing) at any depth; tags of this
// name don't nest in xLights files.
function blocks(xml, tag) {
  const out = [];
  const open = new RegExp('<' + tag + '\\b([^>]*?)(/?)>', 'g');
  const close = '</' + tag + '>';
  let m;
  while ((m = open.exec(xml))) {
    if (m[2] === '/') { out.push({ attrs: attrs(m[1]), body: '' }); continue; }
    const end = xml.indexOf(close, open.lastIndex);
    if (end === -1) break;
    out.push({ attrs: attrs(m[1]), body: xml.slice(open.lastIndex, end) });
    open.lastIndex = end + close.length;
  }
  return out;
}
function layerItems(body) {
  const items = [];
  const re = /<Effect\b([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(body)) && items.length < MAX_ITEMS) {
    const a = attrs(m[1]);
    const s = parseInt(a.startTime, 10);
    const e = parseInt(a.endTime, 10);
    const label = String(a.label || '').replace(/\s+/g, ' ').trim();
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s || !label) continue;
    items.push([s, e, label]);
  }
  return items.sort((x, y) => x[0] - y[0]);
}

// Split a line evenly over its time when a track has no word layer.
function splitEvenly(s, e, text) {
  const ws = String(text).split(/\s+/).filter(Boolean);
  if (!ws.length) return [];
  const step = Math.max(1, (e - s) / ws.length);
  return ws.map((w, i) => [Math.round(s + i * step), Math.round(s + (i + 1) * step), w]);
}
// Words without phrases: group them into lines at pauses (or every 8 words).
function groupWords(words) {
  const lines = [];
  let cur = null;
  for (const w of words) {
    if (!cur || w[0] - cur.e > 1200 || cur.w.length >= 8) {
      cur = { s: w[0], e: w[1], w: [] };
      lines.push(cur);
    }
    cur.w.push(w);
    cur.e = Math.max(cur.e, w[1]);
  }
  return lines.map(l => [l.s, l.e, l.w.map(x => x[2]).join(' ')]);
}

// parse(text) → { tracks: [{ name, lyric, phrases, words }], mediaFile }.
// Keeps timing tracks that have any text. lyric = looks like a lyric track
// (a phrase layer plus a word layer, or a name like "Lyrics"/"Vocals").
function parse(text) {
  const xml = String(text || '');
  if (!/<(xsequence|timings?|xrgb|ElementEffects)\b/i.test(xml) && !/<Element\b[^>]*type="timing"/.test(xml)) {
    throw new Error('That doesn’t look like an xLights sequence (.xsq) or timing file (.xtiming).');
  }
  const found = [];
  const fromElement = (name, body) => {
    const layers = blocks(body, 'EffectLayer').map(l => layerItems(l.body));
    const withText = layers.filter(l => l.length);
    if (!withText.length) return;
    const phrases = layers[0] && layers[0].length ? layers[0] : null;
    const words = layers[1] && layers[1].length ? layers[1] : null;
    const lyric = !!(phrases && words) || /lyric|vocal|sing|words|voice/i.test(name);
    found.push({
      name: String(name || 'Timing').slice(0, 80),
      lyric,
      phrases: phrases || (words ? groupWords(words) : withText[0]),
      words: words || [],
    });
  };
  for (const el of blocks(xml, 'Element')) {
    if (String(el.attrs.type || '').toLowerCase() !== 'timing' || !el.body) continue;
    fromElement(el.attrs.name, el.body);
  }
  // .xtiming: <timings><timing name="..."><EffectLayer>…
  for (const el of blocks(xml, 'timing')) {
    if (!el.body) continue;
    fromElement(el.attrs.name, el.body);
  }
  // Same name twice (rare): keep the first.
  const seen = new Set();
  const tracks = found.filter(t => (seen.has(t.name) ? false : seen.add(t.name))).slice(0, MAX_TRACKS);
  const mm = xml.match(/<mediaFile>([^<]*)<\/mediaFile>/i);
  const mediaFile = mm ? unescapeXml(mm[1]).split(/[\\/]/).pop() : '';
  return { tracks, mediaFile };
}

// Merge the picked tracks into the viewer's lines, all alike: shows often
// split the vocals over several timing tracks (a lead, a chorus that also
// sings a verse on its own), and every part sung should show. A line whose
// words match a line already kept that overlaps it in time (or starts within
// 1.5 s of it) is skipped, so a part doubled on two tracks shows once. Lines
// with different words at the same time both show. t = which picked track.
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const overlap = (a, b) => Math.max(0, Math.min(a.e, b.e) - Math.max(a.s, b.s));
function merge(tracks, selected) {
  const lines = [];
  selected.forEach((name, t) => {
    const tr = tracks.find(x => x.name === name);
    if (!tr) return;
    for (const [s, e, text] of tr.phrases) {
      let w = tr.words.filter(x => x[0] >= s - 50 && x[0] < e);
      if (!w.length) w = splitEvenly(s, e, text);
      if (!w.length) continue;
      const line = { s, e: Math.max(e, w[w.length - 1][1]), t, w };
      const key = norm(w.map(x => x[2]).join(' '));
      if (lines.some(l => l.t !== t && (overlap(l, line) > 0 || Math.abs(l.s - s) < 1500) && norm(l.w.map(x => x[2]).join(' ')) === key)) continue;
      lines.push(line);
    }
  });
  return lines.sort((a, b) => a.s - b.s || a.t - b.t);
}
// Every lyric track (most words first, which only decides which copy of a
// doubled line is kept).
function defaultSelection(tracks) {
  const words = (t) => t.words.length || t.phrases.reduce((n, p) => n + String(p[2]).split(/\s+/).filter(Boolean).length, 0);
  return tracks.filter(t => t.lyric).sort((a, b) => words(b) - words(a)).map(t => t.name);
}

// ---- Matching an uploaded file to a song ----
const key = (s) => String(s || '').toLowerCase().replace(/\.(xsq|xtiming|xml|fseq|mp3|m4a|wav|ogg|flac)$/i, '').replace(/[^a-z0-9]+/g, '');
function matchSequence(fileName, mediaFile) {
  const rows = db.prepare('SELECT name, display_name, media_name FROM sequences').all();
  const k = key(fileName);
  let hit = rows.find(r => key(r.name) === k) || rows.find(r => key(r.display_name) === k);
  if (!hit && mediaFile) {
    const mk = key(mediaFile);
    hit = rows.find(r => r.media_name && key(r.media_name) === mk);
  }
  return hit ? hit.name : null;
}

// ---- Store / read ----
function save(sequence, fileName, tracks, selected) {
  const sel = (selected || defaultSelection(tracks)).filter(n => tracks.some(t => t.name === n));
  const lines = merge(tracks, sel);
  db.prepare(`INSERT INTO sequence_lyrics (sequence_name, file_name, tracks_json, selected_json, lines_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(sequence_name) DO UPDATE SET file_name = excluded.file_name, tracks_json = excluded.tracks_json,
      selected_json = excluded.selected_json, lines_json = excluded.lines_json, updated_at = excluded.updated_at`)
    .run(sequence, String(fileName || '').slice(0, 200), JSON.stringify(tracks), JSON.stringify(sel), JSON.stringify(lines), Date.now());
  return { tracks: tracks.length, selected: sel, lines: lines.length };
}
// Upload: parse, find the song (or use the one given), store.
// → { ok, sequence, tracks, lyricTracks, selected, lines } or { error }.
function importFile(fileName, text, sequence) {
  let parsed;
  try { parsed = parse(text); } catch (e) { return { error: e.message }; }
  if (!parsed.tracks.length) return { error: 'No timing tracks with words in that file.' };
  let seq = sequence ? db.prepare('SELECT name FROM sequences WHERE name = ?').get(String(sequence)) : null;
  seq = seq ? seq.name : matchSequence(fileName, parsed.mediaFile);
  if (!seq) return { error: 'No song matches “' + fileName + '”. Use the Upload button on that song’s row instead.', unmatched: true };
  const r = save(seq, fileName, parsed.tracks, null);
  return { ok: true, sequence: seq, tracks: parsed.tracks.length, lyricTracks: parsed.tracks.filter(t => t.lyric).length, selected: r.selected, lines: r.lines };
}
function setSelection(sequence, selected) {
  const row = db.prepare('SELECT * FROM sequence_lyrics WHERE sequence_name = ?').get(String(sequence));
  if (!row) return { error: 'That song has no lyrics yet.' };
  const tracks = JSON.parse(row.tracks_json);
  const sel = (Array.isArray(selected) ? selected : []).map(String).filter((n, i, a) => a.indexOf(n) === i && tracks.some(t => t.name === n));
  const r = save(row.sequence_name, row.file_name, tracks, sel);
  return { ok: true, selected: r.selected, lines: r.lines };
}
function remove(sequence) {
  return db.prepare('DELETE FROM sequence_lyrics WHERE sequence_name = ?').run(String(sequence)).changes;
}
// Admin list: every song (not PSAs) with its lyrics, if any.
function list() {
  const rows = db.prepare(`SELECT s.name, s.display_name, s.artist, l.file_name, l.tracks_json, l.selected_json, l.lines_json, l.updated_at
    FROM sequences s LEFT JOIN sequence_lyrics l ON l.sequence_name = s.name
    WHERE COALESCE(s.is_psa, 0) = 0
    ORDER BY LOWER(COALESCE(NULLIF(s.display_name, ''), s.name))`).all();
  return rows.map(r => {
    if (!r.tracks_json) return { name: r.name, displayName: r.display_name || r.name, artist: r.artist || '', lyrics: null };
    const tracks = JSON.parse(r.tracks_json);
    const lines = JSON.parse(r.lines_json);
    return {
      name: r.name, displayName: r.display_name || r.name, artist: r.artist || '',
      lyrics: {
        fileName: r.file_name || '', updatedAt: r.updated_at,
        tracks: tracks.map(t => ({ name: t.name, lyric: t.lyric, lines: t.phrases.length, first: t.phrases[0] ? t.phrases[0][2] : '' })),
        selected: JSON.parse(r.selected_json),
        lines: lines.length,
        first: lines[0] ? lines[0].w.map(x => x[2]).join(' ') : '',
      },
    };
  });
}

// ---- Viewer ----
function enabled(cfg) { return (cfg || getConfig()).lyrics_enabled === 1; }
function linesFor(sequence) {
  const row = db.prepare('SELECT lines_json, updated_at FROM sequence_lyrics WHERE sequence_name = ?').get(String(sequence));
  if (!row) return null;
  const lines = JSON.parse(row.lines_json);
  return lines.length ? { lines, version: row.updated_at } : null;
}
function hasLyrics(sequence) {
  const row = db.prepare("SELECT 1 FROM sequence_lyrics WHERE sequence_name = ? AND lines_json != '[]'").get(String(sequence || ''));
  return !!row;
}

module.exports = { parse, merge, defaultSelection, matchSequence, importFile, setSelection, remove, list, enabled, linesFor, hasLyrics };
