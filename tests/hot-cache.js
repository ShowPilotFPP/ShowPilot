// Checks lib/hot-cache.js. Run: node tests/hot-cache.js
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const Database = require('better-sqlite3');
const { reuseStatements } = require('../lib/statement-cache');
const { createHotCache } = require('../lib/hot-cache');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-hot-'));
const file = path.join(dir, 't.db');
const db = new Database(file);
db.pragma('journal_mode = WAL');
const hot = createHotCache(db, reuseStatements(db));
db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT); CREATE TABLE active_viewers (v TEXT); INSERT INTO t VALUES (1, \'one\')');

let made = 0;
const read = () => hot('a', () => { made++; return db.prepare('SELECT a FROM t WHERE id = 1').get().a; });
const set = (v) => db.prepare('UPDATE t SET a = ? WHERE id = 1').run(v);

assert.strictEqual(read(), 'one'); assert.strictEqual(read(), 'one');
assert.strictEqual(made, 1, 'read once while nothing changes');
set('two'); assert.strictEqual(read(), 'two', 'a write shows at once');

// Every way of writing.
db.prepare('UPDATE t SET a = @a').run({ a: 'three' }); assert.strictEqual(read(), 'three');
db.prepare("INSERT INTO t VALUES (1, 'x') ON CONFLICT(id) DO UPDATE SET a = 'four'").run(); assert.strictEqual(read(), 'four');
db.prepare("INSERT OR REPLACE INTO t VALUES (1, 'five')").run(); assert.strictEqual(read(), 'five');
db.prepare("UPDATE t SET a = 'six' WHERE id = 1 RETURNING a").get(); assert.strictEqual(read(), 'six');
db.prepare('UPDATE t SET a = ?').bind('seven').run(); assert.strictEqual(read(), 'seven');
db.prepare("WITH n AS (SELECT 'eight' AS a) UPDATE t SET a = (SELECT a FROM n)").run(); assert.strictEqual(read(), 'eight');
db.exec("UPDATE t SET a = 'nine'"); assert.strictEqual(read(), 'nine');

// The tables every phone writes to don't clear it.
made = 0; db.prepare('INSERT INTO active_viewers VALUES (?)').run('p'); read();
assert.strictEqual(made, 0);

// Another program writing to the same file.
const other = new Database(file);
other.prepare("UPDATE t SET a = 'outside'").run();
assert.strictEqual(read(), 'outside');
other.close();

// A change that's undone is never kept.
assert.throws(() => db.transaction(() => { set('undone'); assert.strictEqual(read(), 'undone'); throw new Error('no'); })());
assert.strictEqual(read(), 'outside');
db.transaction(() => { set('done'); })();
assert.strictEqual(read(), 'done');

// Clock-based answers are made again after their time.
let t = 0; const timed = () => hot('t', () => ++t, 30);
timed(); timed(); assert.strictEqual(t, 1);
setTimeout(() => {
  timed(); assert.strictEqual(t, 2);
  db.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log('ALL PASSED');
}, 50);
