// ============================================================
// Reuse prepared SQL statements (v0.33.291-beta.2+)
//
// Most of the code calls db.prepare(sql) right where it uses it, so the same
// SQL was compiled again on every request. With hundreds of phones listening
// that was about a third of all the server's work. This keeps each compiled
// statement and hands it back the next time the same SQL is asked for, so
// callers don't change.
//
// Safe because better-sqlite3 is synchronous: .get(), .all() and .run() finish
// and reset the statement before anything else can use it. The exceptions:
//   - .pluck() / .raw() / .expand() / .safeIntegers() / .bind() change a
//     statement for good, and .iterate() keeps it open, so on a kept statement
//     they work on a fresh copy instead.
//   - db.exec() (new tables and columns) forgets every kept statement.
//   - PRAGMAs are never kept.
//   - SQL built on the fly could grow without end, so only the MAX most
//     recently used statements are kept.
// ============================================================

const MAX = 1000;
const OWN_COPY = ['pluck', 'raw', 'expand', 'safeIntegers', 'bind', 'iterate'];

function reuseStatements(db, max = MAX) {
  const prepare = db.prepare.bind(db);
  const exec = db.exec.bind(db);
  const kept = new Map();   // sql -> statement, least recently used first

  db.prepare = function (sql) {
    const hit = kept.get(sql);
    if (hit) {
      kept.delete(sql);
      kept.set(sql, hit);
      return hit;
    }
    const st = prepare(sql);
    if (/^\s*PRAGMA\b/i.test(sql)) return st;
    for (const m of OWN_COPY) {
      if (typeof st[m] === 'function') {
        Object.defineProperty(st, m, { value: (...args) => prepare(sql)[m](...args) });
      }
    }
    kept.set(sql, st);
    if (kept.size > max) kept.delete(kept.keys().next().value);
    return st;
  };

  db.exec = function (sql) {
    kept.clear();
    exec(sql);
    return db;
  };

  return { size: () => kept.size };
}

module.exports = { reuseStatements };
