// ============================================================
// What the copy of data/ taken before an update holds (beta.30)
// ============================================================
// Only ShowPilot's own data and settings, by name. Anything else in data/
// (caches, engines and models, Virtual Show songs, program files, and
// whatever a later feature adds) is never copied unless it's added to KEEP
// on purpose. The rule: the backup is ShowPilot's data and settings, nothing
// else, so it stays small and an update never has to copy gigabytes.
//
// A roll back puts these back and leaves everything else in data/ as it is.
// windows/launcher.js does the same for Windows and Mac installer copies,
// with this list sent along with each update.

'use strict';
const fs = require('fs');
const path = require('path');

// Paths inside data/. A name is the whole file or folder; '*' matches within
// one name (e.g. 'tts/*.json' is the JSON files directly in tts/).
const KEEP = [
  'showpilot.db', 'showpilot.db-wal', 'showpilot.db-shm',   // the database: songs, settings, stats, templates
  'secrets.json',                                            // keys ShowPilot made for itself
  'cloudflared.json', 'cloudflared-token.txt',               // the tunnel's settings
  'display-background.*',                                    // pictures the owner uploaded
  'covers', 'help-images', 'share-image',
  'tts/*.json',                                              // Announcements: settings and voice keys (not the voices)
  'auto-lyrics/*.json',                                      // Lyrics: settings (not the timing engine or its models)
  'virtual-show/layout.json', 'virtual-show/heads.json',     // Virtual Show: the layout, and its photos
  'virtual-show/photo', 'virtual-show/backdrop',
];

const glob = (p) => new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$');
const RULES = (keep) => keep.map((p) => ({ p, re: glob(p) }));

// Every entry of `dir` (relative paths) that the list keeps whole.
function kept(dir, keep = KEEP) {
  const rules = RULES(keep);
  const out = [];
  const walk = (abs, rel) => {
    let names;
    try { names = fs.readdirSync(abs); } catch (_) { return; }
    for (const n of names) {
      const r = rel ? rel + '/' + n : n;
      if (rules.some((x) => x.re.test(r))) { out.push(r); continue; }
      if (rules.some((x) => x.p.startsWith(r + '/'))) {
        let st; try { st = fs.statSync(path.join(abs, n)); } catch (_) { continue; }
        if (st.isDirectory()) walk(path.join(abs, n), r);
      }
    }
  };
  walk(dir, '');
  return out;
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, force: true, preserveTimestamps: true });
}

// data/ → snapshot (an empty folder). Returns the entries copied.
function take(dataDir, snapDir, keep = KEEP) {
  const list = kept(dataDir, keep);
  for (const r of list) copy(path.join(dataDir, r), path.join(snapDir, r));
  return list;
}

// snapshot → data/: what the list keeps is put back as it was (also removed
// when it wasn't there before, so a database never meets a newer -wal file);
// everything else in data/ stays.
function restore(snapDir, dataDir, keep = KEEP) {
  for (const r of kept(dataDir, keep)) fs.rmSync(path.join(dataDir, r), { recursive: true, force: true });
  for (const r of kept(snapDir, keep)) copy(path.join(snapDir, r), path.join(dataDir, r));
}

module.exports = { KEEP, kept, take, restore };
