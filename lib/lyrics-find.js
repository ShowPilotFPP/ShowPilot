// ============================================================
// Finding a song's words online (v0.33.290-beta.41+), for automatic lyric
// timing: LRCLIB (lrclib.net), a free, open, community lyrics database with
// no key. Looked up only when the owner asks (Find the words, or a batch),
// by the song's title, artist and length. Gives the lines to time, and when
// the database has them, each line's start time (LRC), used to place lines
// the speech engine couldn't hear.
//
// The words are community-submitted; showing them is the owner's call, as
// with lyrics they paste or upload.
// ============================================================

const https = require('https');

const BASE = 'https://lrclib.net';
function agent() {
  let v = '';
  try { v = require('../package.json').version; } catch (_) {}
  return 'ShowPilot ' + v + ' (https://github.com/ShowPilotFPP/ShowPilot)';
}

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = https.get(BASE + path, { headers: { 'User-Agent': agent(), Accept: 'application/json' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 4e6) req.destroy(); });
      res.on('end', () => {
        if (res.statusCode === 404) return resolve(null);
        if (res.statusCode === 429) return reject(Object.assign(new Error('The lyrics site is busy. Try again in a minute.'), { busy: true, retryAfter: Number(res.headers['retry-after']) || 10 }));
        if (res.statusCode !== 200) return reject(new Error('The lyrics site answered ' + res.statusCode + '.'));
        try { resolve(JSON.parse(body)); } catch (_) { reject(new Error('The lyrics site sent something unreadable.')); }
      });
    });
    req.setTimeout(20000, () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => reject(e.busy ? e : new Error(/ENOTFOUND|EAI_AGAIN/.test(e.code || '') ? 'This server couldn’t look up lrclib.net. Check its internet connection and DNS.' : 'Couldn’t reach lrclib.net (' + (e.code || e.message) + ').')));
  });
}

// "A Holly Jolly Christmas (Single Version)" → "A Holly Jolly Christmas";
// "Justice - Flower In A Hurricane (GTA VI)" → artist hint "Justice".
function cleanTitle(t) {
  return String(t || '')
    .replace(/\.(mp3|m4a|wav|ogg|flac|fseq|xsq)$/i, '')
    .replace(/\s*[([][^)\]]*(version|remaster|edit|mix|live|explicit|clean|single|radio|from|feat\.?|ft\.?|gta|instrumental|cover|mono|stereo)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(single version|radio edit|remastered.*)$/i, '')
    .replace(/\s{2,}/g, ' ').trim();
}
function norm(s) { return String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim(); }

// The song's title, artist and length as ShowPilot knows them, and the
// guesses to try (display name first, then the sequence name).
function queries(seq) {
  const out = [];
  const add = (title, artist) => {
    title = cleanTitle(title); artist = String(artist || '').split(/,|&| feat\.? | ft\.? | x /i)[0].trim();
    if (title && !out.some(q => q.title === title && q.artist === artist)) out.push({ title, artist });
  };
  add(seq.display_name, seq.artist);
  // "Artist - Title" sequence names
  const m = String(seq.name || '').match(/^(.+?)\s+-\s+(.+)$/);
  if (m) add(m[2], seq.artist || m[1]);
  add(seq.name, seq.artist);
  return out;
}

// Pick the best of a search's results: same title, and the length closest to
// the song's (within 6 s when the song's length is known).
function pick(results, q, seconds) {
  const want = norm(q.title), artist = norm(q.artist);
  const scored = (results || []).filter(r => r && !r.instrumental && (r.syncedLyrics || r.plainLyrics)).map(r => {
    const t = norm(r.trackName);
    let score = t === want ? 0 : (t.includes(want) || want.includes(t)) ? 1 : 3;
    if (artist && !norm(r.artistName).includes(artist) && !artist.includes(norm(r.artistName))) score += 2;
    const dd = seconds && r.duration ? Math.abs(r.duration - seconds) : 0;
    if (seconds && r.duration && dd > 6) score += 5;
    score += dd / 10 + (r.syncedLyrics ? 0 : 0.5);
    return { r, score };
  }).filter(x => x.score < 4).sort((a, b) => a.score - b.score);
  return scored.length ? scored[0].r : null;
}
// When nothing is close in length (beta.61): the song's length in ShowPilot is
// often the sequence's, with lead-in or tail, so a known artist and the same
// title within 45 s is still the song. Synced first, then the closest length.
// Its line times may not match this audio, so the caller drops them.
function pickLoose(results, q, seconds) {
  const want = norm(q.title), artist = norm(q.artist);
  if (!artist) return null;
  const ok = (results || []).filter(r => r && !r.instrumental && (r.syncedLyrics || r.plainLyrics)
    && norm(r.trackName) === want
    && (norm(r.artistName).includes(artist) || artist.includes(norm(r.artistName)))
    && (!seconds || !r.duration || Math.abs(r.duration - seconds) <= 45));
  ok.sort((a, b) => (b.syncedLyrics ? 1 : 0) - (a.syncedLyrics ? 1 : 0) || (seconds ? Math.abs((a.duration || seconds) - seconds) - Math.abs((b.duration || seconds) - seconds) : 0));
  return ok[0] || null;
}

// LRC "[01:02.34] words" → [{ ms, text }]; blank and ♪ lines dropped.
function parseLrc(lrc) {
  const out = [];
  for (const line of String(lrc || '').split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').replace(/<[^>]*>/g, '').trim();
    if (!text || /^[♪♫\s]+$/.test(text)) continue;
    for (const t of tags) out.push({ ms: Math.round((Number(t[1]) * 60 + Number(t[2])) * 1000), text });
  }
  return out.sort((a, b) => a.ms - b.ms);
}
// Plain lyrics → lines, without section labels like [Chorus].
function plainLines(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^[[(].*[\])]$/.test(l) && !/^[♪♫\s]+$/.test(l));
}

// → { found: true, text, anchors: [ms|null per line], source: { id, track, artist, seconds, timed } }
//   | { found: false, instrumental?: true, tried: [titles] }
async function find(seq) {
  const seconds = Number(seq.duration_seconds) > 0 ? Math.round(seq.duration_seconds) : null;
  const tried = [];
  // An instrumental version (its name says so) has no words to find.
  if (/\binstrumental\b/i.test(String(seq.display_name || '') + ' ' + String(seq.name || ''))) return { found: false, instrumental: true, tried };
  for (const q of queries(seq)) {
    tried.push(q.artist ? q.artist + ' – ' + q.title : q.title);
    let hit = null;
    if (q.artist) {
      const qs = 'track_name=' + encodeURIComponent(q.title) + '&artist_name=' + encodeURIComponent(q.artist) + (seconds ? '&duration=' + seconds : '');
      hit = await getJson('/api/get?' + qs);
      if (hit && hit.instrumental) return { found: false, instrumental: true, tried };
      if (hit && !(hit.syncedLyrics || hit.plainLyrics)) hit = null;
    }
    if (!hit) {
      const qs = 'track_name=' + encodeURIComponent(q.title) + (q.artist ? '&artist_name=' + encodeURIComponent(q.artist) : '');
      const results = await getJson('/api/search?' + qs);
      hit = pick(results, q, seconds);
      if (!hit) { hit = pickLoose(results, q, seconds); if (hit) hit = Object.assign({}, hit, { loose: true }); }
      // No artist known: only trust a search result whose length matches.
      if (hit && !q.artist && !(seconds && hit.duration && Math.abs(hit.duration - seconds) <= 3)) hit = null;
    }
    if (hit) {
      const timed = hit.loose ? [] : parseLrc(hit.syncedLyrics);
      if (hit.loose && !hit.plainLyrics && hit.syncedLyrics) hit.plainLyrics = parseLrc(hit.syncedLyrics).map(l => l.text).join('\n');
      const lines = timed.length ? timed.map(l => l.text) : plainLines(hit.plainLyrics);
      if (!lines.length) continue;
      return {
        found: true, text: lines.join('\n'), anchors: timed.length ? timed.map(l => l.ms) : null,
        source: { id: hit.id, track: hit.trackName, artist: hit.artistName, seconds: hit.duration || null, timed: timed.length > 0 },
      };
    }
  }
  return { found: false, tried };
}

module.exports = { find, cleanTitle, queries, parseLrc, plainLines, pick, pickLoose };
