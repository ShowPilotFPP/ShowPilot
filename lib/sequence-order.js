// Where newly synced sequences go in the admin/viewer order (display_order)
// (GitHub #112, v0.33.287-master.11).
//
// Before: a new sequence took its FPP playlist position as display_order.
// After Sort A–Z had numbered every song 1, 2, 3…, those positions collided
// with songs already holding the same numbers, so new songs landed in the
// middle of the list, in neither A–Z nor playlist order.
//
// Now, around each sync:
//   - the list was in A–Z order (exactly what Sort A–Z produces): it is
//     re-sorted A–Z with the new songs included, so they slot into place and
//     nothing else moves;
//   - otherwise (a custom drag order, or no songs yet): existing songs keep
//     their numbers and new songs go after the last one, in playlist order.
// All SQL is static (ShowPilot-Lite's rule); this file is identical in both.

// True when the current order is the A–Z order, with at least two songs
// (one song, or none, tells us nothing about what the owner wants).
// Audio-only songs (lead-in/lead-out) are left out: they never show in the
// lists, and new ones arrive with display_order 0.
function isAlphabetical(db) {
  const current = db.prepare(`SELECT id FROM sequences WHERE audio_only = 0 ORDER BY display_order ASC, id ASC`).all();
  if (current.length < 2) return false;
  const alpha = db.prepare(`SELECT id FROM sequences WHERE audio_only = 0 ORDER BY LOWER(display_name) ASC, LOWER(name) ASC`).all();
  for (let i = 0; i < current.length; i++) if (current[i].id !== alpha[i].id) return false;
  return true;
}

// Call before the sync writes anything.
function snapshot(db) {
  const names = new Set(db.prepare(`SELECT name FROM sequences`).all().map((r) => r.name));
  const maxRow = db.prepare(`SELECT MAX(display_order) AS m FROM sequences WHERE audio_only = 0`).get();
  return { names, alphabetical: isAlphabetical(db), maxOrder: Number(maxRow && maxRow.m) || 0 };
}

// Call after the sync. `newNames`: names of main-playlist songs that weren't
// in the database before (in playlist order). Returns 'alphabetical', 'end'
// or null (nothing new).
// Renumber every song A–Z (the same order as the Sort A–Z button).
function sortAll(db) {
  const rows = db.prepare(`SELECT id FROM sequences ORDER BY LOWER(display_name) ASC, LOWER(name) ASC`).all();
  const set = db.prepare(`UPDATE sequences SET display_order = ? WHERE id = ?`);
  db.transaction(() => rows.forEach((r, i) => set.run(i + 1, r.id)))();
}

// After titles change (a rename, a title lookup, a sync): if the list was
// A–Z before and isn't now, sort it again so the renamed song moves to its
// new spot (GitHub #112, master.12). Returns true when it re-sorted.
function keepAZ(db, wasAlphabetical) {
  if (!wasAlphabetical || isAlphabetical(db)) return false;
  sortAll(db);
  return true;
}

function placeNew(db, snap, newNames) {
  const fresh = newNames.filter((n) => !snap.names.has(n));
  if (snap.alphabetical) {
    // Also covers a title the sync changed on an existing song.
    const resorted = keepAZ(db, true);
    return fresh.length ? 'alphabetical' : (resorted ? 'resorted' : null);
  }
  if (!fresh.length) return null;
  const set = db.prepare(`UPDATE sequences SET display_order = ? WHERE name = ?`);
  db.transaction(() => fresh.forEach((n, i) => set.run(snap.maxOrder + i + 1, n)))();
  return 'end';
}

module.exports = { isAlphabetical, snapshot, placeNew, sortAll, keepAZ };
