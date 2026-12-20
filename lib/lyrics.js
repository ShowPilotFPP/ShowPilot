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
    // .xsq writes startTime/endTime; exported .xtiming files write starttime/endtime.
    const s = parseInt(a.startTime !== undefined ? a.startTime : a.starttime, 10);
    const e = parseInt(a.endTime !== undefined ? a.endTime : a.endtime, 10);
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
// Words without usable phrases: group them into lines at pauses: a long
// pause always breaks, a short one breaks a line of 6+ words, and no line
// runs past 10 words.
function groupWords(words) {
  const lines = [];
  let cur = null;
  for (const w of words) {
    const gap = cur ? w[0] - cur.e : 0;
    if (!cur || gap > 900 || (cur.w.length >= 6 && gap > 200) || cur.w.length >= 10) {
      cur = { s: w[0], e: w[1], w: [] };
      lines.push(cur);
    }
    cur.w.push(w);
    cur.e = Math.max(cur.e, w[1]);
  }
  return lines.map(l => [l.s, l.e, l.w.map(x => x[2]).join(' ')]);
}
const wordCount = (t) => String(t).split(/\s+/).filter(Boolean).length;
// Is a track's phrase layer usable as lines? Many sequences time the whole
// song as one phrase (then break it into words), or put one word in each
// phrase; either would show as one giant line or a word per line. Also no
// good when most words fall outside every phrase (they'd be lost).
function phrasesUsable(phrases, words) {
  if (!phrases.length) return false;
  const per = phrases.reduce((n, p) => n + wordCount(p[2]), 0) / phrases.length;
  if (words.length && per < 1.6) return false;
  if (phrases.some(p => wordCount(p[2]) > 14)) return false;
  if (words.length) {
    const inside = words.filter(w => phrases.some(p => w[0] >= p[0] - 50 && w[0] < p[1])).length;
    if (inside < words.length * 0.95) return false;
  }
  return true;
}
// A phrase often holds two sung lines joined by a comma ("Won't be the
// same dear, if you're not here with me"). Split a line of 7+ words at a
// comma with 3+ words on each side.
function splitAtCommas(phrases, words) {
  const out = [];
  for (const p of phrases) {
    const w = words.filter(x => x[0] >= p[0] - 50 && x[0] < p[1]);
    if (w.length < 7) { out.push(p); continue; }
    let start = 0;
    for (let i = 2; i < w.length - 3; i++) {
      if (/,$/.test(w[i][2]) && i + 1 - start >= 3) {
        out.push([start === 0 ? p[0] : w[start][0], w[i + 1][0], w.slice(start, i + 1).map(x => x[2]).join(' ')]);
        start = i + 1;
      }
    }
    out.push(start === 0 ? p : [w[start][0], p[1], w.slice(start).map(x => x[2]).join(' ')]);
  }
  return out;
}
// Sound-only lines ("ah ah ah", "Oooh", "E E E", "mm"): backing vocals
// timed for singing faces. Not lyrics anyone needs to read.
const FILLER = /^(?:[aeou]+h*|h?m+|m+h*m*|e+|[aeou]*h+[aeou]*|w?o+a*h*|u+|o+[aeiou]*h*)$/;
function isFiller(text) {
  const ws = String(text).toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
  return ws.length > 0 && ws.every(w => w !== 'i' && FILLER.test(w));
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
    let phrases = layers[0] && layers[0].length ? layers[0] : null;
    let words = layers[1] && layers[1].length ? layers[1] : null;
    const lyric = !!(phrases && words) || /lyric|vocal|sing|words|voice/i.test(name);
    // A lyric track with no word layer but one word per phrase: those are the words.
    if (lyric && phrases && !words && phrases.length > 8 && phrases.reduce((n, p) => n + wordCount(p[2]), 0) / phrases.length < 1.6) { words = phrases; phrases = null; }
    if (words && !(phrases && phrasesUsable(phrases, words))) phrases = groupWords(words);
    if (words && phrases) phrases = splitAtCommas(phrases, words);
    found.push({
      name: String(name || 'Timing').slice(0, 80),
      lyric,
      phrases: phrases || withText[0],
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
      if (isFiller(w.map(x => x[2]).join(' '))) continue;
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
// A track made in ShowPilot (beta.25+: automatic timing). Replaces a track
// of the same name, keeps the song's other tracks, and shows only this one.
function addTrack(sequence, name, phrases, words) {
  const seq = db.prepare('SELECT name FROM sequences WHERE name = ? COLLATE NOCASE').get(String(sequence));
  if (!seq) return { error: 'No such song.' };
  if (!Array.isArray(phrases) || !phrases.length || !Array.isArray(words) || !words.length) return { error: 'Nothing to save.' };
  const row = db.prepare('SELECT * FROM sequence_lyrics WHERE sequence_name = ?').get(seq.name);
  const tracks = row ? JSON.parse(row.tracks_json).filter(t => t.name !== name) : [];
  const clean = (a, n) => a.filter(x => Array.isArray(x) && x.length >= 3).map(([s, e, t]) => [Math.max(0, Math.round(Number(s) || 0)), Math.max(0, Math.round(Number(e) || 0)), String(t).slice(0, n)]);
  tracks.unshift({ name, lyric: true, phrases: clean(phrases, 400), words: clean(words, 80).sort((a, b) => a[0] - b[0]), made: 'auto' });
  const r = save(seq.name, row ? row.file_name : 'Timed in ShowPilot', tracks, [name]);
  return { ok: true, lines: r.lines };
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
        tracks: tracks.map(t => ({ name: t.name, lyric: t.lyric, fixed: !!t.fixed, words: t.words.length, lines: t.phrases.length, first: t.phrases[0] ? t.phrases[0][2] : '' })),
        selected: JSON.parse(r.selected_json),
        lines: lines.length,
        first: lines[0] ? lines[0].w.map(x => x[2]).join(' ') : '',
      },
    };
  });
}

// ---- Fix words (v0.33.290-beta.5+) ----
// Lyric tracks are often spelled by sound for singing faces ("I hav a Boo
// Christmas with out yo"). The owner pastes the right words and they're
// lined up with the track's existing word timing: each pasted word takes
// the time of the word it best matches, two timed pieces can become one
// word ("thin" + "king" → "thinking") and one can become two, a pasted word
// with no match shares its neighbour's time, and a timed word with no match
// is dropped. The timing itself never moves. The words as uploaded are kept
// (origWords) so they can be put back.
const simKey = (w) => String(w).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
function lev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function sim(a, b) {
  a = simKey(a); b = simKey(b);
  if (!a && !b) return 1;
  return 1 - lev(a, b) / Math.max(a.length, b.length);
}
const GAP = 0.8;        // a pasted word with no timed word
const DROP = 0.9;       // a timed word with no pasted word: a bit dearer, so ties keep the word
const JOIN_MIN = 0.75;
// old: [[s, e, word]], neu: [word]. free: pasted words before / after the
// track's words cost nothing (the owner pasted the whole song, the track
// sings part of it). → [{ s, e, w, from: [old words], cost }]
function align(old, neu, free) {
  const n = old.length, m = neu.length;
  const INF = 1e9;
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(INF));
  const B = Array.from({ length: n + 1 }, () => new Array(m + 1));
  D[0][0] = 0;
  for (let j = 1; j <= m; j++) { D[0][j] = free ? 0 : j * GAP; B[0][j] = ['I', 0, 1]; }
  for (let i = 1; i <= n; i++) { D[i][0] = i * DROP; B[i][0] = ['D', 1, 0]; }
  const ow = old.map(o => o[2]);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const opts = [
        [D[i - 1][j - 1] + (1 - sim(ow[i - 1], neu[j - 1])), 'M', 1, 1],
        [D[i - 1][j] + DROP, 'D', 1, 0],
        [D[i][j - 1] + GAP, 'I', 0, 1],
      ];
      // Joining timed pieces into one word ("thin" + "king" → "thinking"), or
      // one into two, only when they really spell it: otherwise "I" + "hav"
      // would become "have" and squeeze out the "I'll" before it.
      if (i >= 2) { const q = sim(ow[i - 2] + ow[i - 1], neu[j - 1]); if (q >= JOIN_MIN) opts.push([D[i - 2][j - 1] + (1 - q) * 1.2 + 0.1, 'M', 2, 1]); }
      if (i >= 3) { const q = sim(ow[i - 3] + ow[i - 2] + ow[i - 1], neu[j - 1]); if (q >= JOIN_MIN) opts.push([D[i - 3][j - 1] + (1 - q) * 1.5 + 0.25, 'M', 3, 1]); }
      if (j >= 2) { const q = sim(ow[i - 1], neu[j - 2] + neu[j - 1]); if (q >= JOIN_MIN) opts.push([D[i - 1][j - 2] + (1 - q) * 1.2 + 0.1, 'M', 1, 2]); }
      let best = opts[0];
      for (const o of opts) if (o[0] < best[0]) best = o;
      D[i][j] = best[0];
      B[i][j] = [best[1], best[2], best[3]];
    }
  }
  // With free ends, finish at the cheapest j on the last row.
  let i = n, j = m;
  if (free) { let bj = m; for (let k = 0; k <= m; k++) if (D[n][k] < D[n][bj]) bj = k; j = bj; }
  const out = [];
  while (i > 0 || j > 0) {
    if (i === 0 && free) break;
    const [op, di, dj] = B[i][j];
    if (op === 'M') {
      const os = old.slice(i - di, i), ns = neu.slice(j - dj, j);
      const s0 = os[0][0], e0 = os[os.length - 1][1];
      const cost = 1 - sim(os.map(o => o[2]).join(''), ns.join(''));
      if (dj === 1) out.push({ s: s0, e: e0, w: ns[0], ni: j - 1, from: os.map(o => o[2]), cost });
      else {
        const tot = ns[0].length + ns[1].length || 2;
        const mid = Math.round(s0 + (e0 - s0) * (ns[0].length / tot));
        out.push({ s: mid, e: e0, w: ns[1], ni: j - 1, from: os.map(o => o[2]), cost });
        out.push({ s: s0, e: mid, w: ns[0], ni: j - 2, from: os.map(o => o[2]), cost });
      }
    } else if (op === 'D') out.push({ s: old[i - 1][0], e: old[i - 1][1], w: null, from: [old[i - 1][2]], cost: DROP });
    else out.push({ s: null, e: null, w: neu[j - 1], ni: j - 1, from: [], cost: GAP });
    i -= di; j -= dj;
  }
  out.reverse();
  // A pasted word with no timed match shares the time of the word before it
  // (or after it, at the start).
  for (let k = 0; k < out.length; k++) {
    if (out[k].s !== null || !out[k].w) continue;
    let r = k; while (r < out.length && out[r].s === null && out[r].w) r++;
    let host = -1;
    for (let b = k - 1; b >= 0; b--) if (out[b].w && out[b].s !== null) { host = b; break; }
    if (host < 0 && r < out.length && out[r].w) host = r;
    if (host < 0) { for (let x = k; x < r; x++) out[x].w = null; k = r; continue; }
    const run = [host < k ? host : null, ...Array.from({ length: r - k }, (_, x) => k + x), host >= r ? host : null].filter(x => x !== null);
    const s0 = out[host].s, e0 = out[host].e, step = Math.max(1, (e0 - s0) / run.length);
    run.forEach((x, q) => { out[x].s = Math.round(s0 + q * step); out[x].e = Math.round(s0 + (q + 1) * step); });
    k = r - 1;
  }
  return out;
}
function rephrase(phrases, words) {
  return phrases.map(([s, e, text]) => {
    const w = words.filter(x => x[0] >= s - 50 && x[0] < e);
    return [s, e, w.length ? w.map(x => x[2]).join(' ') : text];
  });
}
// fixWords(sequence, track, text, { s, e, save }) → preview (or saves).
// With s/e only that stretch of the track is fixed (one line).
function fixWords(sequence, trackName, text, opts) {
  opts = opts || {};
  const row = db.prepare('SELECT * FROM sequence_lyrics WHERE sequence_name = ?').get(String(sequence));
  if (!row) return { error: 'That song has no lyrics yet.' };
  const tracks = JSON.parse(row.tracks_json);
  const tr = tracks.find(t => t.name === trackName);
  if (!tr) return { error: 'That track isn’t in this song.' };
  if (!tr.words.length) return { error: 'This track has no word timing to line words up with.' };
  // Words, remembering which pasted line each came from: when the owner
  // pastes the song line by line, those become the lines viewers see.
  const neu = [], lineOf = [];
  String(text || '').split(/\r?\n/).forEach((ln, li) => {
    for (const w of ln.split(/\s+/)) if (w && /[A-Za-z0-9]/.test(w) && neu.length < 3000) { neu.push(w.trim()); lineOf.push(li); }
  });
  if (!neu.length) return { error: 'Paste the words first.' };
  const ranged = Number.isFinite(opts.s) && Number.isFinite(opts.e);
  const inRange = (w) => !ranged || (w[0] >= opts.s - 50 && w[0] < opts.e);
  const old = tr.words.filter(inRange);
  if (!old.length) return { error: 'No timed words there.' };
  const res = align(old, neu, !ranged);
  const fixed = res.filter(r => r.w).map(r => [r.s, r.e, r.w]);
  const words = tr.words.filter(w => !inRange(w)).concat(fixed).sort((a, b) => a[0] - b[0]);
  // Lines: the pasted lines when the whole track was pasted line by line,
  // else the track's own lines.
  let phrases = tr.phrases;
  if (!ranged && new Set(lineOf).size >= 3) {
    const by = new Map();
    for (const r of res) {
      if (!r.w || r.s === null || r.ni === undefined) continue;
      const li = lineOf[r.ni];
      const cur = by.get(li);
      if (!cur) by.set(li, [r.s, r.e]); else { cur[0] = Math.min(cur[0], r.s); cur[1] = Math.max(cur[1], r.e); }
    }
    const fromPaste = [...by.values()].sort((a, b) => a[0] - b[0]);
    // A pasted line can't start inside the one before it.
    for (let k = 1; k < fromPaste.length; k++) if (fromPaste[k][0] < fromPaste[k - 1][1]) fromPaste[k - 1][1] = fromPaste[k][0];
    if (fromPaste.length) phrases = fromPaste.map(([s, e]) => [s, e, '']);
  }
  phrases = rephrase(phrases, words);
  // Preview, line by line.
  const lines = phrases.filter(p => !ranged || (p[1] > opts.s && p[0] < opts.e)).map(([s, e]) => {
    const before = tr.words.filter(x => x[0] >= s - 50 && x[0] < e);
    const after = words.filter(x => x[0] >= s - 50 && x[0] < e);
    const parts = res.filter(r => r.s !== null && r.s >= s - 50 && r.s < e);
    const cost = parts.length ? parts.reduce((n, r) => n + r.cost, 0) / parts.length : 0;
    const was = before.map(x => x[2]).join(' '), now = after.map(x => x[2]).join(' ');
    return { s, was, now, changed: simKey(was) !== simKey(now) || was !== now, unsure: cost > 0.55 };
  }).filter(l => l.was || l.now);
  const summary = {
    changed: lines.filter(l => l.changed).length,
    unsure: lines.filter(l => l.unsure).length,
    dropped: res.filter(r => !r.w && r.from.length).length,
    unused: neu.length - res.filter(r => r.w).length,
  };
  if (!opts.save) return { ok: true, lines, summary };
  if (!tr.origWords) { tr.origWords = tr.words; tr.origPhrases = tr.phrases; }
  tr.words = words;
  tr.phrases = phrases;
  tr.fixed = true;
  const r = save(row.sequence_name, row.file_name, tracks, JSON.parse(row.selected_json));
  return { ok: true, lines, summary, saved: true, total: r.lines };
}
function restoreWords(sequence, trackName) {
  const row = db.prepare('SELECT * FROM sequence_lyrics WHERE sequence_name = ?').get(String(sequence));
  if (!row) return { error: 'That song has no lyrics yet.' };
  const tracks = JSON.parse(row.tracks_json);
  const tr = tracks.find(t => t.name === trackName);
  if (!tr || !tr.origWords) return { error: 'Nothing to put back.' };
  tr.words = tr.origWords; tr.phrases = tr.origPhrases || tr.phrases;
  delete tr.origWords; delete tr.origPhrases; delete tr.fixed;
  const r = save(row.sequence_name, row.file_name, tracks, JSON.parse(row.selected_json));
  return { ok: true, lines: r.lines };
}
function trackLines(sequence, trackName) {
  const row = db.prepare('SELECT tracks_json FROM sequence_lyrics WHERE sequence_name = ?').get(String(sequence));
  if (!row) return null;
  const tr = JSON.parse(row.tracks_json).find(t => t.name === trackName);
  if (!tr) return null;
  return { name: tr.name, fixed: !!tr.fixed, hasWords: tr.words.length > 0, lines: tr.phrases.map(([s, e]) => ({ s, e, text: tr.words.filter(x => x[0] >= s - 50 && x[0] < e).map(x => x[2]).join(' ') })).filter(l => l.text) };
}

// One track as an xLights timing file (.xtiming, beta.30+): a layer of lines
// and a layer of words, as xLights writes them. xLights makes the mouth
// shapes from the words (Breakdown Words) after importing.
function xtiming(sequence, trackName) {
  const row = db.prepare('SELECT tracks_json FROM sequence_lyrics WHERE sequence_name = ?').get(String(sequence));
  if (!row) return null;
  const tr = JSON.parse(row.tracks_json).find(t => t.name === String(trackName));
  if (!tr) return null;
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // In order, never overlapping, never zero length (xLights skips those).
  const layer = (marks) => {
    const out = [];
    for (const [s0, e0, label] of marks.slice().sort((a, b) => a[0] - b[0])) {
      let st = Math.max(0, Math.round(s0)), en = Math.round(e0);
      if (out.length && st < out[out.length - 1][1]) st = out[out.length - 1][1];
      if (en <= st) en = st + 50;
      out.push([st, en, label]);
    }
    return '    <EffectLayer>\n' + out.map(([st, en, l]) => '      <Effect label="' + esc(l) + '" starttime="' + st + '" endtime="' + en + '" />').join('\n') + (out.length ? '\n' : '') + '    </EffectLayer>\n';
  };
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<timings>\n  <timing name="' + esc(tr.name) + '" SourceVersion="ShowPilot">\n' +
    layer(tr.phrases) + (tr.words && tr.words.length ? layer(tr.words) : '') + '  </timing>\n</timings>\n';
  const safe = (v) => String(v).replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'lyrics';
  return { fileName: safe(sequence) + ' - ' + safe(tr.name) + '.xtiming', xml };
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

module.exports = { xtiming, addTrack, parse, merge, defaultSelection, matchSequence, importFile, setSelection, remove, list, enabled, linesFor, hasLyrics, fixWords, restoreWords, trackLines, align, isFiller };
