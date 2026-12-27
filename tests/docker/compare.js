'use strict';
// node compare.js BEFORE_DATA AFTER_DATA (run in /app of the new image).
// Every file and every database row from BEFORE must still be in AFTER.
// New tables, columns, rows and files are fine (that's an upgrade).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createRequire } = require('module');
const Database = createRequire(path.join(process.cwd(), 'server.js'))('better-sqlite3');
const [before, after] = process.argv.slice(2);
const problems = [];
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(path.relative(before, f)); } })(before);
const sha = f => crypto.createHash('sha256').update(fs.lstatSync(f).isSymbolicLink() ? fs.readlinkSync(f) : fs.readFileSync(f)).digest('hex');
let same = 0;
for (const f of files) {
  if (/^showpilot\.db(-wal|-shm)?$/.test(f)) continue;
  const g = path.join(after, f);
  if (!fs.existsSync(g) && !fs.lstatSync(path.join(before, f)).isSymbolicLink()) { problems.push('file gone: ' + f); continue; }
  if (f.startsWith('logs' + path.sep)) { if (!fs.readFileSync(g).subarray(0, fs.statSync(path.join(before, f)).size).equals(fs.readFileSync(path.join(before, f)))) problems.push('log lost: ' + f); else same++; continue; }
  if (sha(path.join(before, f)) !== sha(g)) problems.push('file changed: ' + f); else same++;
}
const a = new Database(path.join(before, 'showpilot.db')), b = new Database(path.join(after, 'showpilot.db'));
for (const [n, d] of [['before', a], ['after', b]]) { const r = d.pragma('integrity_check', { simple: true }); if (r !== 'ok') problems.push(`database ${n}: ${r}`); }
const q = s => '"' + s.replace(/"/g, '""') + '"';
// Clocks and counters the server itself keeps moving while it runs.
const MOVING = /(^|_)(updated_at|last_[a-z_]*(at|seen|login)|checked_at|heartbeat[a-z_]*)$/;
let rows = 0, tables = 0;
for (const { name } of a.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
  const newCols = new Set(b.prepare(`PRAGMA table_info(${q(name)})`).all().map(c => c.name));
  if (!newCols.size) { problems.push('table gone: ' + name); continue; }
  const all = a.prepare(`PRAGMA table_info(${q(name)})`).all().map(c => c.name);
  for (const c of all) if (!newCols.has(c)) problems.push(`column gone: ${name}.${c}`);
  const cols = all.filter(c => newCols.has(c) && !MOVING.test(c));
  const get = d => d.prepare(`SELECT ${cols.map(q).join(',')} FROM ${q(name)}`).all().map(r => JSON.stringify(r));
  const left = new Map(); for (const r of get(b)) left.set(r, (left.get(r) || 0) + 1);
  for (const r of get(a)) { rows++; const n = left.get(r) || 0; if (!n) problems.push(`row lost or changed in ${name}: ${r.slice(0, 300)}`); else left.set(r, n - 1); }
  tables++;
}
console.log(`compared ${same} files, ${tables} tables, ${rows} rows`);
if (!files.length || rows < 25) problems.push('nothing much to compare: the seed did not work');
if (problems.length) { console.error('DATA CHECK FAILED\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('DATA CHECK PASSED');
