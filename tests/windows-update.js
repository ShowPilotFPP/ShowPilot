#!/usr/bin/env node
// ============================================================
// Windows and Mac updater test: real updates, failures and rollbacks
// ============================================================
//   node tests/windows-update.js               a throwaway install in a temp folder
//                                              (also runs on Linux: same launcher and updater)
//   node tests/windows-update.js --installed   the installed Windows service (CI)
//   sudo node tests/windows-update.js --installed   the installed Mac service (CI),
//                                              from a folder the _showpilot account can read
//
// A small local server stands in for GitHub and offers made-up versions:
// good ones, one that crashes, one that never starts, one whose packages
// don't install, and one from before Windows was supported. Everything else
// is real: the admin's update requests, the download, npm, the folder swap,
// the service. Packages come from the npm registry, so this needs internet.
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { spawn, execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const INSTALLED = process.argv.includes('--installed');
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const MAC_PLIST = '/Library/LaunchDaemons/dev.showpilot.server.plist';
const TAR = WIN ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// The icon that starts and stops the installed service, first (while still root on a Mac).
if (INSTALLED && require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'service-manager.js')], { stdio: 'inherit' }).status !== 0) process.exit(1);

// Installed on a Mac: the files belong to ShowPilot's own account, so work as
// that account, and as root only to start and stop the service.
const asRoot = (fn) => { process.seteuid(0); process.setegid(0); try { return fn(); } finally { process.setegid('_showpilot'); process.seteuid('_showpilot'); } };
if (INSTALLED && MAC) { process.setegid('_showpilot'); process.seteuid('_showpilot'); }

// A space and an accent, like a real user folder.
const tmp = fs.mkdtempSync(path.join(MAC && INSTALLED ? '/tmp' : os.tmpdir(), 'sp win é-'));
const ROOT = INSTALLED && MAC ? '/Library/ShowPilot/versions' : INSTALLED ? path.join(process.env.ProgramFiles, 'ShowPilot', 'versions') : path.join(tmp, 'versions');
const DATA = INSTALLED && MAC ? '/Library/Application Support/ShowPilot/data' : INSTALLED ? path.join(process.env.ProgramData, 'ShowPilot', 'data') : path.join(tmp, 'show data', 'data');
const PORT = INSTALLED ? 3100 : 3177;
const GH_PORT = 3199;
const BASE = 'http://127.0.0.1:' + PORT;

// ---- Stand-in GitHub ----------------------------------------------
const SKIP = new Set(['.git', 'node_modules', 'data', 'config.js', 'dist', 'tests', '.github']);
const copyRepo = (to) => fs.cpSync(REPO, to, { recursive: true, filter: (s) => !SKIP.has(path.relative(REPO, s).split(path.sep)[0]) });
const versions = {};   // sha -> { version, file }
const refs = {};
let seq = 0;
function publish(version, change) {
  const sha = (++seq).toString(16).padStart(40, 'a');
  const top = path.join(tmp, 'src' + seq, 'ShowPilot-' + sha);
  copyRepo(top);
  const pj = path.join(top, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'));
  pkg.version = version;
  if (change) change(top, pkg);
  fs.writeFileSync(pj, JSON.stringify(pkg, null, 2));
  const file = path.join(tmp, sha + '.tar.gz');
  execFileSync(TAR, ['-czf', file, '-C', path.dirname(top), path.basename(top)]);
  fs.rmSync(path.dirname(top), { recursive: true, force: true });
  versions[sha] = { version, file };
  return sha;
}
const pkt = (s) => (Buffer.byteLength(s) + 4).toString(16).padStart(4, '0') + s;
const github = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url);
  let m;
  if (u.includes('/info/refs?service=git-upload-pack')) {
    const list = Object.entries(refs);
    return res.end(pkt('# service=git-upload-pack\n') + '0000' + pkt(list[0][1] + ' HEAD\0multi_ack agent=test\n') + list.map(([k, v]) => pkt(v + ' ' + k + '\n')).join('') + '0000');
  }
  if ((m = /^\/codeload\.github\.com\/[^/]+\/[^/]+\/tar\.gz\/([0-9a-f]{40})$/.exec(u)) && versions[m[1]]) return fs.createReadStream(versions[m[1]].file).pipe(res);
  if ((m = /^\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([0-9a-f]{40})\/package\.json$/.exec(u)) && versions[m[1]]) return res.end(JSON.stringify({ name: 'showpilot', version: versions[m[1]].version }));
  res.statusCode = 404; res.end('{}');
});

// ---- The install under test ---------------------------------------
let proc = null;
const env = { NODE_ENV: 'test', SHOWPILOT_TEST_GITHUB: `http://127.0.0.1:${GH_PORT}`, SHOWPILOT_NO_INSTALL_COUNT: '1', SHOWPILOT_READY_MS: '30000', SHOWPILOT_SETTLE_MS: '3000' };
function startIt() {
  if (INSTALLED && MAC) return asRoot(() => execFileSync('launchctl', ['bootstrap', 'system', MAC_PLIST]));
  if (INSTALLED) return execFileSync('sc.exe', ['start', 'ShowPilot']);
  const out = fs.openSync(path.join(tmp, 'launcher.log'), 'a');
  proc = spawn(process.execPath, [path.join(ROOT, 'launcher.js'), '--root', ROOT, '--data', DATA], { env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
}
async function stopIt() {
  if (INSTALLED && MAC) {
    asRoot(() => execFileSync('launchctl', ['bootout', 'system/dev.showpilot.server']));
    const there = () => { try { execFileSync('launchctl', ['print', 'system/dev.showpilot.server'], { stdio: 'ignore' }); return true; } catch (_) { return false; } };
    for (let i = 0; i < 80 && there(); i++) await sleep(500);
  } else if (INSTALLED) {
    execFileSync('sc.exe', ['stop', 'ShowPilot']);
    for (let i = 0; i < 60 && !/STOPPED/.test(execFileSync('sc.exe', ['query', 'ShowPilot']).toString()); i++) await sleep(500);
  } else if (proc && proc.exitCode === null && proc.signalCode === null) {
    const gone = new Promise((r) => proc.once('exit', r));
    proc.kill('SIGTERM');   // on Windows this ends the launcher at once, like a crash
    await gone;
  }
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/api/plugin/health'); await sleep(250); } catch (_) { return; } }
  throw new Error('ShowPilot kept running after it was stopped');
}
function install() {
  if (INSTALLED && MAC) {
    asRoot(() => { for (const [k, v] of Object.entries(env)) execFileSync('plutil', ['-replace', 'EnvironmentVariables.' + k, '-string', v, MAC_PLIST]); });
    return;
  }
  if (INSTALLED) {
    // Service-only environment variables, so the stand-in GitHub is used.
    execFileSync('reg.exe', ['add', 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\ShowPilot', '/v', 'Environment', '/t', 'REG_MULTI_SZ', '/d', Object.entries(env).map(([k, v]) => k + '=' + v).join('\\0'), '/f']);
    return;
  }
  const app = path.join(ROOT, 'app');
  copyRepo(app);
  fs.cpSync(path.join(REPO, 'node_modules'), path.join(app, 'node_modules'), { recursive: true, filter: () => true });   // the filter avoids a Node bug with accented paths on Windows
  fs.writeFileSync(path.join(app, '.showpilot-build.json'), JSON.stringify({ sha: 'f'.repeat(40) }));
  fs.copyFileSync(path.join(REPO, 'windows', 'launcher.js'), path.join(ROOT, 'launcher.js'));
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(path.dirname(DATA), 'config.js'), `module.exports = { ...require('./config.example.js'), port: ${PORT}, host: '127.0.0.1' };\n`);
}
const Database = () => require(path.join(REPO, 'node_modules', 'better-sqlite3'));
function withDb(fn) { const d = new (Database())(path.join(DATA, 'showpilot.db')); d.pragma('busy_timeout = 5000'); try { return fn(d); } finally { d.close(); } }

let cookie = '';
async function api(p, body) {
  await sleep(100);   // packing a version takes seconds and holds everything up; first notice which connections closed meanwhile
  const r = await fetch(BASE + '/api/admin/updates/' + p, { method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
async function waitUp(ms = 90000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { if ((await fetch(BASE + '/api/admin/updates/notice', { headers: { cookie } })).status < 500) return; } catch (_) { /* not yet */ }
    await sleep(300);
  }
  throw new Error('ShowPilot did not come back');
}
async function waitFor(what, fn, ms = 120000) {
  const t = Date.now(); let last;
  while (Date.now() - t < ms) {
    try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e.message; }
    await sleep(400);
  }
  throw new Error('Timed out waiting for: ' + what + ' (last: ' + JSON.stringify(last) + ')');
}
// Updates run in the background: refused before they start, or stopped later.
async function stopsWith(p, body, re) {
  const r = await api(p, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const e = await waitFor('the update to stop', async () => { const g = (await api('progress')).body; return g.step === 'failed' && g.error; });
  assert.match(e, re);
}
const settled = () => waitFor('the update to finish', () => !fs.existsSync(path.join(ROOT, 'update', 'state.json')));
const setNote = (v) => withDb((d) => { d.exec('CREATE TABLE IF NOT EXISTS updater_test (v TEXT)'); d.exec('DELETE FROM updater_test'); d.prepare('INSERT INTO updater_test VALUES (?)').run(v); });
const getNote = () => withDb((d) => d.prepare('SELECT v FROM updater_test').get().v);
// Saving the update source forgets earlier checks (Check now reuses a minute-old answer).
const recheck = () => api('repo', { repo: '' });
const versionNow = async () => (await api('status')).body.currentVersion;
async function offerTag(tag, sha) { for (const k of Object.keys(refs)) if (k.startsWith('refs/tags/')) delete refs[k]; refs['refs/tags/' + tag] = 'b'.repeat(40); refs['refs/tags/' + tag + '^{}'] = sha; const r = await recheck(); assert.equal(r.body.latestVersion, tag); return r.body; }

async function main() {
  await new Promise((r) => github.listen(GH_PORT, '127.0.0.1', r));
  const first = require('../package.json').version;
  refs['refs/heads/main'] = 'e'.repeat(40);
  refs['refs/tags/v0.0.1'] = 'e'.repeat(40);
  if (INSTALLED) await stopIt();
  install(); startIt();
  await waitUp();
  withDb((d) => d.prepare('UPDATE users SET must_change_password = 0').run());
  const secrets = JSON.parse(fs.readFileSync(path.join(DATA, 'secrets.json'), 'utf8'));
  const uid = withDb((d) => d.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id);
  cookie = 'showpilot_session=' + require(path.join(REPO, 'node_modules', 'jsonwebtoken')).sign({ userId: uid }, secrets.jwtSecret);

  let s = (await api('status')).body;
  assert.equal(s.currentVersion, first); assert.equal(s.updaterAvailable, true); assert.equal(s.supervisor, MAC ? 'mac-service' : 'windows-service'); assert.equal(s.rollback, null);
  fs.mkdirSync(path.join(DATA, 'audio-cache'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'audio-cache', 'song.mp3'), 'song');
  // Big and downloadable again: never copied, never deleted.
  fs.mkdirSync(path.join(DATA, 'auto-lyrics', 'engine'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'auto-lyrics', 'engine', 'big'), 'big');
  fs.writeFileSync(path.join(DATA, 'auto-lyrics', 'settings.json'), '{"a":1}');
  say('ok   starts, updates offered');

  // Stable update
  setNote('before 90');
  const good = publish('0.90.0');
  s = await offerTag('v0.90.0', good); assert.equal(s.updateAvailable, true);
  let r = await api('apply', { tag: 'v0.90.0' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor('0.90.0', async () => (await versionNow()) === '0.90.0'); await settled();
  s = (await api('status')).body;
  assert.equal(s.updateAvailable, false); assert.equal(s.rollback.previousVersionTag, 'v' + first); assert.equal(getNote(), 'before 90');
  say('ok   Stable update to 0.90.0');

  const snap = path.join(DATA, '.snapshots', 'previous');
  assert.equal(fs.existsSync(path.join(snap, 'auto-lyrics', 'engine')), false); assert.equal(fs.existsSync(path.join(snap, 'auto-lyrics', 'settings.json')), true);

  // Survives a restart
  await stopIt(); startIt(); await waitUp(); assert.equal(await versionNow(), '0.90.0');
  say('ok   stops and starts again');

  // Roll back: old version, old data
  setNote('after 90');
  r = await api('rollback', {}); assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor('rollback', async () => (await versionNow()) === first); await settled();
  s = (await api('status')).body;
  assert.equal(getNote(), 'before 90'); assert.equal(s.rollback, null); assert.equal(s.updateProblem, null);
  assert.equal(fs.readFileSync(path.join(DATA, 'audio-cache', 'song.mp3'), 'utf8'), 'song');
  assert.equal(fs.readFileSync(path.join(DATA, 'auto-lyrics', 'engine', 'big'), 'utf8'), 'big');
  say('ok   rollback restores version and data');

  // Broken versions: refused before anything changes
  setNote('keep me');
  await offerTag('v0.91.0', publish('0.91.0', (top, pkg) => { pkg.dependencies['showpilot-no-such-package-xyz'] = '1.0.0'; }));
  await stopsWith('apply', { tag: 'v0.91.0' }, /nothing was changed/); assert.equal(await versionNow(), first);
  await offerTag('v0.92.0', publish('0.92.0', (top) => fs.rmSync(path.join(top, MAC ? 'mac' : 'windows'), { recursive: true })));
  await stopsWith('apply', { tag: 'v0.92.0' }, /before ShowPilot had a (Windows|Mac) version/);
  assert.equal(fs.existsSync(path.join(ROOT, 'app-staging')), false);
  say('ok   versions that can\'t work here are refused');

  // Broken versions that only show it when they start: undone
  const spoil = "const D = require('better-sqlite3'); const d = new D(require('path').join(__dirname, 'data', 'showpilot.db')); d.exec(\"UPDATE updater_test SET v = 'spoiled'\"); d.close();\n";
  await offerTag('v0.93.0', publish('0.93.0', (top) => fs.writeFileSync(path.join(top, 'server.js'), spoil + "throw new Error('broken on purpose');\n")));
  r = await api('apply', { tag: 'v0.93.0' }); assert.equal(r.status, 200, JSON.stringify(r.body));
  s = await waitFor('the crash to be undone', async () => { const b = (await api('status')).body; return b.updateProblem && b; }); await settled();
  assert.equal(s.currentVersion, first); assert.match(s.updateProblem.message, /v0\.93\.0 didn't work.*stopped while starting/); assert.equal(getNote(), 'keep me'); assert.equal(s.rollback, null);
  say('ok   a version that crashes is undone, data restored');
  await offerTag('v0.94.0', publish('0.94.0', (top) => fs.writeFileSync(path.join(top, 'server.js'), spoil + 'setInterval(() => {}, 1000);\n')));
  r = await api('apply', { tag: 'v0.94.0' }); assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor('the hang to be undone', async () => { const b = (await api('status')).body; return b.updateProblem && /did not start in time/.test(b.updateProblem.message); }); await settled();
  assert.equal(await versionNow(), first); assert.equal(getNote(), 'keep me');
  say('ok   a version that never starts is undone');

  // Power cut in the middle of the swap
  await stopIt();
  fs.unlinkSync(path.join(ROOT, 'app', 'data'));
  fs.cpSync(path.join(ROOT, 'app'), path.join(ROOT, 'app-staging'), { recursive: true, filter: () => true });   // the filter avoids a Node bug with accented paths on Windows
  const pj = path.join(ROOT, 'app-staging', 'package.json');
  fs.writeFileSync(pj, fs.readFileSync(pj, 'utf8').replace(`"${first}"`, '"0.95.0"'));
  fs.renameSync(path.join(ROOT, 'app'), path.join(ROOT, 'app-previous'));
  fs.writeFileSync(path.join(ROOT, 'update', 'state.json'), JSON.stringify({ kind: 'update', phase: 'swapping', target: 'v0.95.0', fromVersion: first, fromSha: 'f'.repeat(40) }));
  startIt(); await waitUp(); await settled();
  assert.equal(await versionNow(), '0.95.0'); assert.equal((await api('status')).body.updateProblem, null);
  say('ok   carries on after a power cut mid-update');

  // Master channel
  refs['refs/heads/main'] = publish('0.96.0-master.1');
  await api('channel', { channel: 'master' });
  s = (await recheck()).body; assert.equal(s.masterAvailable, true, JSON.stringify(s.master) + s.masterCheckError);
  r = await api('apply-master', { sha: refs['refs/heads/main'] }); assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor('Master update', async () => (await versionNow()) === '0.96.0-master.1'); await settled();
  s = (await api('status')).body; assert.equal(s.masterAvailable, false); assert.equal(s.rollback.previousVersionTag, 'v0.95.0');
  say('ok   Master update');

  // Beta channel
  refs['refs/heads/beta'] = publish('0.97.0-beta.1');
  s = (await recheck()).body; assert.equal(s.betaAvailable, true);
  r = await api('apply-beta', { sha: refs['refs/heads/beta'], acknowledged: true }); assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor('beta', async () => (await versionNow()) === '0.97.0-beta.1'); await settled();
  say('ok   beta update');
  assert.equal(getNote(), 'keep me');
  assert.deepEqual(fs.readdirSync(ROOT).sort(), ['app', 'app-previous', 'launcher.js', 'update']);
  say('ok   nothing left behind');
}

main().then(async () => { await stopIt(); say('ALL PASSED'); }, async (e) => {
  console.error(e.stack);
  const logs = INSTALLED && MAC ? path.join(path.dirname(DATA), 'logs') : INSTALLED ? path.join(process.env.ProgramData, 'ShowPilot', 'logs') : tmp;
  for (const f of fs.readdirSync(logs)) if (/\.log$/.test(f)) console.error('---- ' + f + '\n' + fs.readFileSync(path.join(logs, f), 'utf8').split('\n').slice(-60).join('\n'));
  process.exitCode = 1;
  await stopIt().catch(() => {});
}).finally(() => { github.close(); github.closeAllConnections(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (_) { /* temp */ } setTimeout(() => process.exit(), 500); });
