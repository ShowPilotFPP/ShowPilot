// ============================================================
// ShowPilot — launcher for the Windows and Mac installs
// ============================================================
// The Windows service (or, on a Mac, launchd) runs this file; it runs ShowPilot (server.js) and
// starts it again whenever it stops. It also finishes updates and rollbacks,
// because Windows won't replace files a running program has open: ShowPilot
// prepares the new version next to the old one, writes update/state.json and
// exits; the launcher then swaps the folders while nothing is running.
//
//   <root>/launcher.js     this file (a copy, refreshed after good updates)
//   <root>/app             the version in use
//   <root>/app-previous    the version before it (for Roll back)
//   <root>/app-staging     a new version being prepared
//   <root>/update          state.json, problem.json, result.json, npm cache
//   <data>                 the show's data, linked into the app as app/data
//
// A new version has to start and stay up for a moment. If it doesn't, the
// old version and the data from just before the update are put back.
//
// Every step can be repeated: if the PC loses power halfway, the next start
// carries on from state.json. Only Node's own modules are used here, so a
// broken package install can't stop the launcher.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const arg = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const ROOT = path.resolve(arg('root') || __dirname);
const DATA = path.resolve(arg('data') || path.join(ROOT, 'data'));
const APP = path.join(ROOT, 'app');
const PREVIOUS = path.join(ROOT, 'app-previous');
const STAGING = path.join(ROOT, 'app-staging');
const UPDATE = path.join(ROOT, 'update');
const STATE = path.join(UPDATE, 'state.json');
const RESULT = path.join(UPDATE, 'result.json');
const LOG = arg('log');   // Mac: launchd writes our output here and never tidies it
const PROBLEM = path.join(UPDATE, 'problem.json');
const SNAPSHOT = path.join(DATA, '.snapshots', 'previous');
const READY_MS = Number(process.env.SHOWPILOT_READY_MS) || 120000;   // time a new version gets to start (database changes included)
const SETTLE_MS = Number(process.env.SHOWPILOT_SETTLE_MS) || 10000;  // and then has to stay up

const log = (...a) => console.log(new Date().toISOString(), '[launcher]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; } };
function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p + '.tmp', JSON.stringify(v, null, 2));
  fs.renameSync(p + '.tmp', p);
}
const remove = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

// Virus scanners hold new files open for a moment, so a rename can fail at
// first and work a second later.
async function rename(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      await sleep(500);
    }
  }
}

// ---- Data folder -------------------------------------------------
// Unlink only the link itself, never what it points at.
function unlinkData(dir) {
  const p = path.join(dir, 'data');
  let st; try { st = fs.lstatSync(p); } catch (_) { return; }
  if (st.isSymbolicLink()) { try { fs.unlinkSync(p); } catch (_) { fs.rmdirSync(p); } }
}
function linkData() {
  fs.mkdirSync(DATA, { recursive: true });
  const p = path.join(APP, 'data');
  let st = null; try { st = fs.lstatSync(p); } catch (_) { /* none yet */ }
  if (st && !st.isSymbolicLink()) fs.rmdirSync(p);   // only ever an empty folder; throws otherwise
  else if (st) unlinkData(APP);
  fs.symlinkSync(DATA, p, 'junction');               // a junction needs no admin rights
  // The owner's own settings file lives beside the data, so updates keep it.
  const cfg = path.join(path.dirname(DATA), 'config.js');
  if (exists(cfg)) fs.copyFileSync(cfg, path.join(APP, 'config.js'));
}
// Old versions are moved aside first, then deleted: a delete that gets stuck
// never leaves a half-deleted folder under a name that matters.
async function discard(dir) {
  if (!exists(dir)) return;
  const trash = path.join(ROOT, 'trash-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
  await rename(dir, trash);
  unlinkData(trash);
  try { remove(trash); } catch (e) { log('will delete', path.basename(trash), 'later:', e.message); }
}
function emptyTrash() {
  for (const n of fs.readdirSync(ROOT)) {
    if (!/^trash-\d/.test(n)) continue;
    try { unlinkData(path.join(ROOT, n)); remove(path.join(ROOT, n)); } catch (_) { /* next start */ }
  }
}

// What a snapshot leaves out: itself, logs (kept so a failed update can be
// looked into), and big files ShowPilot can get again.
// ShowPilot sends its own list with each update; the snapshot remembers the
// list it was made with, so putting it back leaves the same things alone.
const DEFAULT_SKIP = ['.snapshots', 'logs', 'audio-cache', 'tts/engine', 'tts/models',
  'auto-lyrics/engine', 'auto-lyrics/models', 'auto-lyrics/cache', 'auto-lyrics/tmp', 'virtual-show/songs', 'virtual-show/uploads'];
let SKIP = new Set(DEFAULT_SKIP);
const useSkip = (list) => { SKIP = new Set(['.snapshots', 'logs', ...(Array.isArray(list) && list.length ? list : DEFAULT_SKIP)]); };
const skipped = (rel) => SKIP.has(rel);
function copyTree(from, to, rel = '') {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (skipped(r)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyTree(a, b, r);
    else if (e.isFile()) fs.copyFileSync(a, b);
  }
}
function clearTree(dir, rel = '') {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (skipped(r)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory() && [...SKIP].some((s) => s.startsWith(r + '/'))) clearTree(p, r);
    else remove(p);
  }
}
// Since beta.30 ShowPilot sends `keep` instead: the backup holds only those
// (its data and settings, lib/backup-list.js) and nothing else. The same
// matching as there: a name is the whole file or folder, '*' within a name.
const keepRules = (keep) => keep.map((p) => ({ p, re: new RegExp('^' + p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$') }));
function keptIn(dir, keep) {
  const rules = keepRules(keep), out = [];
  const walk = (abs, rel) => {
    let names; try { names = fs.readdirSync(abs); } catch (_) { return; }
    for (const n of names) {
      const r = rel ? rel + '/' + n : n;
      if (rules.some((x) => x.re.test(r))) { out.push(r); continue; }
      if (rules.some((x) => x.p.startsWith(r + '/')) && fs.statSync(path.join(abs, n)).isDirectory()) walk(path.join(abs, n), r);
    }
  };
  walk(dir, '');
  return out;
}
const copyOne = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.cpSync(a, b, { recursive: true, force: true }); };
function takeSnapshot(version, skip, keep) {
  remove(SNAPSHOT);
  if (Array.isArray(keep) && keep.length) {
    for (const r of keptIn(DATA, keep)) copyOne(path.join(DATA, r), path.join(SNAPSHOT, r));
    writeJson(path.join(SNAPSHOT, '.snapshot-meta.json'), { version, createdAt: new Date().toISOString(), keep });
    return;
  }
  useSkip(skip);
  copyTree(DATA, SNAPSHOT);
  // Written last: a snapshot without it is incomplete and never restored.
  writeJson(path.join(SNAPSHOT, '.snapshot-meta.json'), { version, createdAt: new Date().toISOString(), skip: [...SKIP] });
}
function restoreSnapshot() {
  const meta = readJson(path.join(SNAPSHOT, '.snapshot-meta.json'));
  if (!meta) { log('no complete data snapshot; keeping the data as it is'); return; }
  if (Array.isArray(meta.keep)) {
    for (const r of keptIn(DATA, meta.keep)) remove(path.join(DATA, r));
    for (const r of keptIn(SNAPSHOT, meta.keep)) copyOne(path.join(SNAPSHOT, r), path.join(DATA, r));
    return;
  }
  useSkip(meta.skip);
  clearTree(DATA);
  copyTree(SNAPSHOT, DATA);
  remove(path.join(DATA, '.snapshot-meta.json'));
}
// An older, bigger backup is trimmed by ShowPilot itself at start-up
// (trimOldSnapshot in lib/updater.js): data/ here is the same folder.

// ---- Running ShowPilot --------------------------------------------
let child = null, stopping = false;

function start() {
  linkData();
  const c = spawn(process.execPath, ['server.js'], {
    cwd: APP,
    env: { ...process.env, SHOWPILOT_LAUNCHER: '1', SHOWPILOT_ROOT: ROOT, SHOWPILOT_DATA: DATA },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    windowsHide: true,
  });
  c.ready = false;
  c.readyP = new Promise((resolve) => c.on('message', (m) => { if (m && m.type === 'ready') { c.ready = true; resolve('ready'); } }));
  c.exitP = new Promise((resolve) => {
    let done = false;
    const end = (why) => { if (done) return; done = true; if (child === c) child = null; log('ShowPilot stopped (' + why + ')'); resolve('exit'); };
    c.on('exit', (code, sig) => end(sig || 'code ' + code));
    c.on('error', (e) => end(e.message));
  });
  child = c;
  return c;
}
async function stop() {
  const c = child;
  if (!c) return;
  try { c.send({ type: 'shutdown' }, () => {}); } catch (_) { /* already gone */ }
  if (await Promise.race([c.exitP, sleep(6000)]) !== 'exit') { try { c.kill('SIGKILL'); } catch (_) {} await c.exitP; }
}
const tell = (result) => {
  writeJson(RESULT, result);   // read at start too, in case the message is missed
  try { if (child) child.send({ type: 'update-result' }, () => {}); } catch (_) { /* read at the next start */ }
};

// ---- Updates and rollbacks ----------------------------------------
async function finishState(s) {
  const phase = (p) => { s.phase = p; writeJson(STATE, s); };
  const done = () => fs.rmSync(STATE, { force: true });
  const problem = (message) => {
    log(message);
    writeJson(PROBLEM, { message, target: s.target || null, at: new Date().toISOString() });
    writeJson(RESULT, { ...s, ok: false, message });
  };

  if (s.kind === 'update' && (s.phase === 'requested' || s.phase === 'swapping')) {
    log('installing', s.target);
    try {
      if (s.phase === 'requested') {
        if (!exists(STAGING) || !exists(APP)) throw new Error('the new version was not ready to install');
        takeSnapshot(s.fromVersion, s.skip, s.keep);
        phase('swapping');
      }
      if (exists(STAGING)) {
        if (exists(APP)) {
          await discard(PREVIOUS);
          unlinkData(APP);
          await rename(APP, PREVIOUS);
        }
        await rename(STAGING, APP);
      }
      phase('testing');
    } catch (e) {
      // The new version never ran, so the data is untouched.
      if (!exists(APP) && exists(PREVIOUS)) await rename(PREVIOUS, APP);
      problem('The update could not be installed: ' + e.message + '. Your previous version is still running.');
      done();
      return;
    }
  }

  if (s.phase === 'testing') {
    const c = start();
    let r = await Promise.race([c.readyP, c.exitP, sleep(READY_MS).then(() => 'timeout')]);
    if (stopping) return;      // the service is being stopped: tested again at the next start
    if (r === 'ready') {
      tell({ ...s, ok: true });
      r = await Promise.race([c.exitP, sleep(SETTLE_MS).then(() => 'ready')]);
      if (stopping) return;
    }
    if (r === 'ready') {
      fs.rmSync(PROBLEM, { force: true });
      done();
      log('running', s.target);
      refreshLauncher();
      return;
    }
    s.reason = r === 'timeout' ? 'it did not start in time' : 'it stopped while starting';
    await stop();
    phase('reverting');
  }

  if (s.kind === 'rollback' && s.phase === 'requested') {
    if (!exists(PREVIOUS)) { problem('The previous version is no longer here, so nothing was changed.'); done(); return; }
    phase('reverting');
  }

  if (s.phase === 'reverting') {
    log(s.kind === 'rollback' ? 'rolling back to ' + s.fromVersion : 'new version failed (' + s.reason + '); putting the old one back');
    if (exists(PREVIOUS)) {
      await discard(APP);
      await rename(PREVIOUS, APP);
    }
    restoreSnapshot();
    if (s.kind === 'rollback') writeJson(RESULT, { ...s, ok: true });
    else problem(`The update to ${s.target} didn't work (${s.reason}), so ShowPilot went back to v${s.fromVersion} with your data as it was before the update.`);
    if (s.kind === 'rollback') fs.rmSync(PROBLEM, { force: true });
    done();
  }
}

// Use the new version's launcher from the next service start on.
function refreshLauncher() {
  try {
    const from = path.join(APP, 'windows', 'launcher.js'), to = path.join(ROOT, 'launcher.js');
    const code = fs.readFileSync(from);
    if (exists(to) && code.equals(fs.readFileSync(to))) return;
    if (spawnSync(process.execPath, ['--check', from], { windowsHide: true }).status !== 0) return;
    fs.writeFileSync(to + '.tmp', code);
    fs.renameSync(to + '.tmp', to);
    log('launcher updated for the next start');
  } catch (e) { log('launcher not updated:', e.message); }
}

// Mac only: keep the computer awake while it's plugged in (a sleeping Mac takes
// the show's page down; ends by itself when the launcher does), and keep the
// log from growing forever.
function macChores() {
  if (process.platform !== 'darwin') return;
  spawn('/usr/bin/caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', (e) => log('could not keep the Mac awake:', e.message));
  if (!LOG) return;
  const tidy = () => {
    try {
      if (fs.statSync(LOG).size < 5 * 1024 * 1024) return;
      fs.copyFileSync(LOG, LOG + '.1');
      fs.truncateSync(LOG);
    } catch (e) { log('log not tidied:', e.message); }
  };
  tidy();
  setInterval(tidy, 10 * 60 * 1000).unref();
}

async function main() {
  process.chdir(ROOT);
  macChores();
  fs.mkdirSync(UPDATE, { recursive: true });
  emptyTrash();
  let wait = 1000;
  while (!stopping) {
    try {
      const s = readJson(STATE);
      if (s && s.phase) await finishState(s);
      else if (exists(STATE)) fs.rmSync(STATE, { force: true });   // unreadable: it would block every later update
      // Only possible if a crash landed between two renames without a state file.
      if (!exists(APP) && exists(PREVIOUS)) await rename(PREVIOUS, APP);
      if (stopping) break;
      const c = child || start();
      const began = Date.now();
      await c.exitP;
      wait = c.ready || Date.now() - began > 60000 ? 1000 : Math.min(wait * 2, 60000);
    } catch (e) {
      log('error:', e.stack || e.message);
      wait = Math.min(wait * 2, 60000);
    }
    // An update or rollback is waiting: get on with it.
    if (!stopping && !exists(STATE)) await Promise.race([sleep(wait), stopP]);
    else if (!stopping && wait > 1000) await Promise.race([sleep(wait), stopP]);
  }
  await stop();
  process.exit(0);
}

let stopNow; const stopP = new Promise((r) => { stopNow = r; });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  try { process.on(sig, () => { if (stopping) return; stopping = true; log('stopping'); stopNow(); stop().then(() => process.exit(0)); }); } catch (_) { /* not on this system */ }
}
main();
