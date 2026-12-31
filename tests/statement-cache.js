// Checks lib/statement-cache.js. Run: node tests/statement-cache.js
const assert = require('assert');
const Database = require('better-sqlite3');
const { reuseStatements } = require('../lib/statement-cache');

const db = new Database(':memory:');
const cache = reuseStatements(db, 5);
db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT)');

const add = 'INSERT INTO t (a) VALUES (?)', all = 'SELECT * FROM t ORDER BY id';
assert.strictEqual(db.prepare(add), db.prepare(add), 'the same SQL gives the same statement');
db.prepare(add).run('one'); db.prepare(add).run('two');
assert.deepStrictEqual(db.prepare(all).all(), [{ id: 1, a: 'one' }, { id: 2, a: 'two' }]);

// Values from one use never leak into the next.
const named = 'SELECT a FROM t WHERE id = @id';
assert.strictEqual(db.prepare(named).get({ id: 1 }).a, 'one');
assert.throws(() => db.prepare(named).get({}));
assert.strictEqual(db.prepare(named).get({ id: 2 }).a, 'two');

// Modes that stick don't change the shared statement.
assert.deepStrictEqual(db.prepare('SELECT a FROM t').pluck().all(), ['one', 'two']);
assert.deepStrictEqual(db.prepare('SELECT a FROM t').all(), [{ a: 'one' }, { a: 'two' }]);
assert.deepStrictEqual(db.prepare('SELECT a FROM t').raw().all(), [['one'], ['two']]);
assert.strictEqual(db.prepare(named).bind({ id: 1 }).get().a, 'one');
assert.strictEqual(db.prepare(named).get({ id: 2 }).a, 'two');

// The same SQL inside a loop over itself.
let n = 0;
for (const row of db.prepare(all).iterate()) n += db.prepare(all).all().length + (row ? 0 : 1);
assert.strictEqual(n, 4);

// A failed write leaves the statement usable.
const fixed = 'INSERT INTO t (id, a) VALUES (?, ?)';
assert.throws(() => db.prepare(fixed).run(1, 'again'));
db.prepare(fixed).run(3, 'three');

// A new column shows up, both for new callers and for a statement held onto.
const held = db.prepare(all);
held.all();
db.exec('ALTER TABLE t ADD COLUMN b INTEGER DEFAULT 7');
assert.strictEqual(db.prepare(all).get().b, 7);
assert.strictEqual(held.get().b, 7);
assert.strictEqual(db.prepare('PRAGMA table_info(t)').all().length, 3);

// A rolled-back transaction, then the same statements again.
assert.throws(() => db.transaction(() => { db.prepare(add).run('gone'); throw new Error('no'); })());
assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM t').get().n, 3);

// It never keeps more than its limit, and bad SQL is still an error.
for (let i = 0; i < 50; i++) db.prepare(`SELECT ${i} AS n`).get();
assert.strictEqual(cache.size(), 5);
assert.throws(() => db.prepare('SELEKT 1'));
console.log('ALL PASSED');
