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
//
// It also counts changes, for lib/hot-cache.js: `changes()` goes up whenever
// anything is written to a table other than the QUIET ones (each phone writes
// those all the time, and no cached answer reads them).
// ============================================================

const MAX = 1000;
const QUIET = new Set(['active_viewers', 'viewer_visits', 'visitor_activity', 'listen_visits', 'listener_seen', 'listener_daily']);
const READ_ONLY = /^\s*(SELECT|PRAGMA|EXPLAIN)\b/i;
const TARGET = /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+["`[]?(\w+)/i;
const OWN_COPY = ['pluck', 'raw', 'expand', 'safeIntegers', 'bind', 'iterate'];

function reuseStatements(db, max = MAX) {
  const prepare = db.prepare.bind(db);
  const exec = db.exec.bind(db);
  const kept = new Map();   // sql -> statement, least recently used first
  let changes = 0;

  // Count what this statement writes. Anything not clearly quiet counts.
  function noteWrites(st, sql) {
    if (READ_ONLY.test(sql)) return st;
    const m = TARGET.exec(sql);
    if (m && QUIET.has(m[1].toLowerCase())) return st;
    for (const name of ['run', 'get', 'all', 'iterate']) {
      const original = st[name].bind(st);
      Object.defineProperty(st, name, { configurable: true, value: (...args) => { changes++; return original(...args); } });
    }
    return st;
  }

  db.prepare = function (sql) {
    const hit = kept.get(sql);
    if (hit) {
      kept.delete(sql);
      kept.set(sql, hit);
      return hit;
    }
    const st = noteWrites(prepare(sql), sql);
    if (/^\s*PRAGMA\b/i.test(sql)) return st;
    for (const m of OWN_COPY) {
      if (typeof st[m] === 'function') {
        Object.defineProperty(st, m, { value: (...args) => noteWrites(prepare(sql), sql)[m](...args) });
      }
    }
    kept.set(sql, st);
    if (kept.size > max) kept.delete(kept.keys().next().value);
    return st;
  };

  db.exec = function (sql) {
    kept.clear();
    changes++;
    exec(sql);
    return db;
  };

  return { size: () => kept.size, changes: () => changes };
}

module.exports = { reuseStatements };
