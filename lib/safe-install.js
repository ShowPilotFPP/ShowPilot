// ============================================================
// npm install that can be undone (git installs: Linux, by hand on a Mac)
// ============================================================
// An update changes the code first and then runs npm. When npm failed
// (no folder for its cache, network drop, full disk), node_modules was left
// half replaced: ShowPilot kept running from memory but couldn't start again.
// So: npm gets a cache folder of ours, node_modules is copied before anything
// changes, the packages must load afterwards, and a failure puts the old code
// and the old packages back. Running npm again is NOT a way back: it can
// fail for the same reason, and it trips over its own leftovers (ENOTEMPTY).
// Windows and Mac installer copies swap whole folders (windows-update.js).

'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);

module.exports = function safeInstall({ root, dataDir }) {
  const CACHE = path.join(dataDir, '.npm-cache');
  const WORK = path.join(dataDir, '.update');
  const KEPT = path.join(WORK, 'node_modules');
  const MODULES = path.join(root, 'node_modules');
  const PROBLEM = path.join(dataDir, 'update-problem.json');
  const git = (...args) => execFileP('git', args, { cwd: root, timeout: 60000 });
  const rm = (p) => execFileP('rm', ['-rf', p], { timeout: 300000 });

  // npm's default cache is in the user's home folder, which a service user
  // may not have.
  function npmEnv() {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^npm_config_(cache|devdir)$/i.test(k)) env[k] = v;
    env.npm_config_cache = CACHE;
    env.npm_config_devdir = path.join(CACHE, 'node-gyp');   // headers, when a package has to be compiled
    env.npm_config_update_notifier = 'false';
    return env;
  }

  // Before anything changes: can npm write where it needs to? null = yes.
  function writeError() {
    for (const dir of [CACHE, MODULES]) {
      try {
        if (dir === CACHE) fs.mkdirSync(dir, { recursive: true });
        else if (!fs.existsSync(dir)) continue;
        const probe = path.join(dir, '.write-test-' + process.pid);
        fs.writeFileSync(probe, ''); fs.unlinkSync(probe);
      } catch (e) {
        return 'ShowPilot can\'t write to ' + dir + ' (' + (e.code || e.message) + '). Give the user ShowPilot runs as ownership of that folder, then try again.';
      }
    }
    return null;
  }

  async function modulesMb() {
    try { return parseInt((await execFileP('du', ['-sm', MODULES], { timeout: 60000 })).stdout, 10) || 0; } catch (_) { return 0; }
  }

  async function npmInstall() {
    // 15 minutes: a slow machine may have to compile better-sqlite3.
    await execFileP('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'],
      { cwd: root, timeout: 900000, maxBuffer: 32 * 1024 * 1024, env: npmEnv() });
  }

  // Every package ShowPilot needs loads, in a process of its own with the
  // same Node (this one already has the old ones in memory).
  async function checkModules() {
    const code = 'const d=Object.keys(require("./package.json").dependencies||{});'
      + 'for(const n of d){const m=require(n);if(n==="better-sqlite3")new m(":memory:").close();}process.exit(0)';
    await execFileP(process.execPath, ['-e', code], { cwd: root, timeout: 120000 });
  }

  // What went wrong, in one line, from npm's or git's output.
  function reason(err) {
    const text = String((err && err.stderr) || '') + '\n' + String((err && err.message) || err);
    const get = (k) => { const m = new RegExp('npm (?:error|ERR!) ' + k + ' (\\S.*)').exec(text); return m && m[1].trim(); };
    if (get('code')) return 'npm: ' + get('code') + (get('path') ? ' at ' + get('path') : '');
    if (err && err.killed) return 'it took too long';
    const npmLine = /npm (?:error|ERR!) (?!A complete log|Log files)(\S.*)/.exec(text);
    if (npmLine) return 'npm: ' + npmLine[1].trim().slice(0, 300);
    if (/Command failed: npm /.test(text)) return 'npm install failed';
    const line = text.split('\n').map(l => l.trim()).find(l => /^(Error|fatal|error)\b.*:/.test(l) && !/Command failed/.test(l));
    return (line || String((err && err.message) || err).split('\n')[0]).slice(0, 300);
  }

  async function putModulesBack() {
    const broken = path.join(WORK, 'broken');
    await rm(broken);
    try {
      if (fs.existsSync(MODULES)) fs.renameSync(MODULES, broken);
      fs.renameSync(KEPT, MODULES);
    } catch (_) {   // data/ is on another disk, or node_modules is a mount
      fs.mkdirSync(MODULES, { recursive: true });
      for (const f of fs.readdirSync(MODULES)) await rm(path.join(MODULES, f));
      await execFileP('cp', ['-a', KEPT + '/.', MODULES], { timeout: 900000 });
    }
  }

  function saveProblem(p) { try { fs.writeFileSync(PROBLEM, JSON.stringify(p)); } catch (_) { /* the log has it */ } }
  function clearProblem() { try { fs.rmSync(PROBLEM, { force: true }); } catch (_) {} }
  // Shown on the Updates page. "Don't restart" is out of date once ShowPilot
  // has started again.
  function lastProblem() {
    try {
      const p = JSON.parse(fs.readFileSync(PROBLEM, 'utf8'));
      return p && (p.restored || p.pid === process.pid) ? p : null;
    } catch (_) { return null; }
  }

  // checkout() changes the code (it may fail before changing anything);
  // then the packages are installed and checked. after() is the last step
  // (a rollback's data), undone with the rest when it fails.
  async function run({ version, target, onStep = () => {}, checkout, after }) {
    clearProblem();
    const oldSha = (await git('rev-parse', 'HEAD')).stdout.trim();
    const hadModules = fs.existsSync(MODULES);
    let installing = false;
    try {
      await rm(WORK);
      fs.mkdirSync(KEPT, { recursive: true });
      if (hadModules) await execFileP('cp', ['-a', MODULES + '/.', KEPT], { timeout: 900000 });
      onStep('downloading');
      await checkout();
      onStep('installing');
      installing = true;
      await npmInstall();
      await checkModules();
      if (after) await after();
    } catch (err) {
      const now = await git('rev-parse', 'HEAD').then(r => r.stdout.trim(), () => '');
      // Nothing had changed yet: the plain error says it all.
      if (!installing && now === oldSha) { await rm(WORK).catch(() => {}); throw err; }
      console.error('[updater] ' + target + ' failed, putting v' + version + ' back:', err);
      let restored = false;
      try {
        await git('reset', '--hard', 'HEAD');
        await git('checkout', '--force', '--detach', oldSha);
        if (installing && hadModules) await putModulesBack();
        await checkModules();
        restored = true;
        await rm(WORK).catch(() => {});
      } catch (e) { console.error('[updater] could not put v' + version + ' back:', e); }
      const message = (restored
        ? 'The change to ' + target + ' didn\'t work (' + reason(err) + '). v' + version + ' was put back and keeps running'
        : 'The change to ' + target + ' didn\'t work (' + reason(err) + '), and v' + version + ' could not be put back completely. '
          + 'DON\'T RESTART ShowPilot: it is still running, but may not start again. To repair it, run this in ' + root
          + ' as the user ShowPilot runs as: git checkout --force ' + oldSha.slice(0, 7) + ' && rm -rf node_modules && npm_config_cache="' + CACHE + '" npm install --omit=dev');
      console.error('[updater] ' + message);
      saveProblem({ message, target, restored, at: new Date().toISOString(), pid: process.pid });
      const e = new Error(message); e.cause = err; e.restored = restored;
      throw e;
    }
    await rm(WORK).catch(() => {});
    return { oldSha };
  }

  return { run, writeError, modulesMb, lastProblem };
};
