// ============================================================
// Answers kept in memory until the data changes (v0.33.291-beta.3+)
//
// Every listening phone asks the same questions every second or so: the
// settings, what's playing, the song list. The answer is the same for all of
// them until something is written to the database, so it's worked out once and
// reused.
//
//   hot(key, make, maxAgeMs)  make()'s result, kept until the data changes or
//                             maxAgeMs has passed (for answers that also
//                             depend on the clock)
//
// "Changes" means any write by this process (counted in statement-cache.js;
// the tables every phone writes to all the time are left out, so never keep
// an answer that reads those) or by another one (SQLite's data_version).
// Inside a transaction nothing is kept or reused: it could still be undone.
//
// Callers share the result, so they must not change it.
// ============================================================

function createHotCache(db, statements) {
  const dataVersion = db.prepare('PRAGMA data_version');
  let seenChanges = -1;
  let seenVersion = -1;
  const kept = new Map();

  return function hot(key, make, maxAgeMs = Infinity) {
    if (db.inTransaction) return make();
    const changes = statements.changes();
    const version = dataVersion.get().data_version;
    if (changes !== seenChanges || version !== seenVersion) {
      kept.clear();
      seenChanges = changes;
      seenVersion = version;
    }
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.value;
    const at = Date.now();
    const value = make();
    // make() may write something itself; then this answer is already old.
    if (statements.changes() === changes) {
      if (kept.size >= 2000) kept.clear();
      kept.set(key, { value, at });
    }
    return value;
  };
}

module.exports = { createHotCache };
