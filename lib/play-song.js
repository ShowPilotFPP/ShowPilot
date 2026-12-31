'use strict';
// ============================================================
// Play a song next / now (ShowPilot v0.33.288-beta.9+, GitHub #117)
// ============================================================
// Used by Custom Triggers (lib/custom-triggers.js) and the FPP plugin's
// "ShowPilot - Play Song …" / "Play Random From Category …" commands
// (POST /api/plugin/play-song, plugin 0.14.39+). Goes through the same path
// as the PSAs page's Play now / Play next (lib/psa-now.js), so it works in
// every viewer mode and votes and requests wait and play after it: FPP has
// a single "after the current song" slot, and nothing else is handed out
// while this one is on its way. Needs the show player to read psaNow
// (plugin 0.14.37+); the song must be in the Remote Playlist.
// ============================================================

const { db } = require('./db');

function titleOf(r) { return (r && (r.display_name || r.name)) || ''; }

// A random song from a category (capitals don't matter; a song counts in its
// main and its extra categories, lib/song-tags.js). Skips PSAs, songs
// not in the playlist, the song playing now and, when there's enough to
// choose from, the two that played most recently.
function pickFromCategory(category) {
  const cat = String(category || '').trim();
  if (!cat) return { error: 'No category given.' };
  const { inCategory } = require('./song-tags');
  const rows = db.prepare(`SELECT name, display_name, last_played_at, category, extra_categories FROM sequences
    WHERE active = 1 AND COALESCE(is_psa, 0) = 0`).all().filter(r => inCategory(r, cat));
  if (!rows.length) return { error: 'No songs in the category “' + cat + '”.' };
  const np = db.prepare('SELECT sequence_name FROM now_playing WHERE id = 1').get() || {};
  let pool = rows.filter(r => r.name !== np.sequence_name);
  if (!pool.length) return { error: 'The only song in “' + cat + '” is playing right now.' };
  if (pool.length > 3) {
    const recent = pool.slice().filter(r => r.last_played_at)
      .sort((a, b) => String(b.last_played_at).localeCompare(String(a.last_played_at))).slice(0, 2).map(r => r.name);
    pool = pool.filter(r => !recent.includes(r.name));
  }
  return { row: pool[Math.floor(Math.random() * pool.length)] };
}

// { song } or { category }, when 'next' | 'now'. Returns { ok, name, title }
// or { ok:false, code, error }.
function play(opts) {
  const o = opts || {};
  const when = o.when === 'now' ? 'now' : 'next';
  let row;
  if (o.category) {
    const p = pickFromCategory(o.category);
    if (p.error) return { ok: false, code: 404, error: p.error };
    row = p.row;
  } else {
    const name = String(o.song || '').trim();
    if (!name) return { ok: false, code: 400, error: 'No song given.' };
    row = db.prepare('SELECT name, display_name, active FROM sequences WHERE name = ? COLLATE NOCASE').get(name)
      || db.prepare('SELECT name, display_name, active FROM sequences WHERE display_name = ? COLLATE NOCASE').get(name);
    if (!row) return { ok: false, code: 404, error: 'There’s no song called “' + name + '”.' };
  }
  const psaNow = require('./psa-now');
  const r = psaNow.request(row.name, when, { kind: 'trigger' });
  if (!r.ok) return { ok: false, code: r.code || 409, error: r.error };
  return { ok: true, name: row.name, title: titleOf(row), when };
}

// Names for the plugin's command dropdowns.
function options() {
  const songs = db.prepare(`SELECT name FROM sequences WHERE active = 1 AND COALESCE(is_psa, 0) = 0 ORDER BY LOWER(COALESCE(display_name, name))`).all().map(r => r.name);
  const cats = require('./categories').listCategories(require('./db').getConfig()).map(c => c.name);
  return { songs, categories: cats };
}

module.exports = { play, pickFromCategory, options };
