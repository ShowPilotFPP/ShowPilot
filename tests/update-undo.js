#!/usr/bin/env node
// ============================================================
// Updates of a git install that go wrong are undone (lib/safe-install.js)
// ============================================================
//   node tests/update-undo.js      Linux; needs git, npm and the internet
//
// The real updater in a throwaway copy, with a local git repo standing in for
// GitHub. The home folder doesn't exist, as with a service user whose home was
// never made. The new version changes the packages, so npm really has work.
// ============================================================
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const REPO = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-undo-'));
const APP = path.join(tmp, 'ShowPilot'), HUB = path.join(tmp, 'hub');
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
fs.writeFileSync(gitEnv.GIT_CONFIG_GLOBAL, `[user]\nname = t\nemail = t@example.com\n[safe]\ndirectory = *\n[url "${HUB}"]\ninsteadOf = https://github.com/ShowPilotFPP/ShowPilot.git\n`);
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const ok = (n) => console.log('ok  ', n);

const SKIP = new Set(['.git', 'node_modules', 'data', 'config.js', 'dist', 'tests', '.github']);
fs.cpSync(REPO, HUB, { recursive: true, filter: (s) => !SKIP.has(path.relative(REPO, s).split(path.sep)[0]) });
const edit = (f, fn) => fs.writeFileSync(path.join(HUB, f), fn(fs.readFileSync(path.join(HUB, f), 'utf8')));
// Published as `beta` and `main`; the old version has older packages.
git(HUB, 'init', '-q', '-b', 'main');
const lockNew = fs.readFileSync(path.join(HUB, 'package-lock.json'), 'utf8');
const setVersion = (v) => edit('package.json', (s) => s.replace(/"version": "[^"]+"/, `"version": "${v}"`));
fs.rmSync(path.join(HUB, 'package-lock.json'));
setVersion('0.90.0-beta.1');
edit('package.json', (s) => s.replace(/("express": )"[^"]+"/, '$1"4.21.1"'));
git(HUB, 'add', '-A'); git(HUB, 'commit', '-qm', 'old');
fs.writeFileSync(path.join(HUB, 'package-lock.json'), lockNew);
edit('package.json', () => fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')); setVersion('0.90.0-beta.2');
git(HUB, 'add', '-A'); git(HUB, 'commit', '-qm', 'new'); git(HUB, 'branch', 'beta'); git(HUB, 'tag', 'v0.90.0');
const NEW = git(HUB, 'rev-parse', 'HEAD'), OLD = git(HUB, 'rev-parse', 'HEAD~1');

git(tmp, 'clone', '-q', HUB, APP); git(APP, 'checkout', '-q', '--detach', OLD);
execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: APP, env: { ...process.env, npm_config_cache: path.join(tmp, 'first-cache') }, stdio: 'ignore' });
fs.mkdirSync(path.join(APP, 'data', 'kept-files', 'old', '.npm'), { recursive: true });
fs.writeFileSync(path.join(APP, 'data', 'kept-files', 'old', 'mine.txt'), 'x');
fs.mkdirSync(path.join(APP, '.npm')); fs.writeFileSync(path.join(APP, '.npm', 'x'), 'x');

const express = () => JSON.parse(fs.readFileSync(path.join(APP, 'node_modules/express/package.json'))).version;
const loads = () => spawnSync(process.execPath, ['-e', 'require("express");require("socket.io");new (require("better-sqlite3"))(":memory:")'], { cwd: APP }).status === 0;
// One update in its own process, as the server would run it.
function update(call, env = {}) {
  const code = `const u=require('./lib/updater');(async()=>{let error=null,restored=null;try{const p=await u.preflightChecks({});if(p.length)throw new Error(p.map(x=>x.msg).join());await u.${call}}catch(e){error=e.message;restored=e.restored}
    require('fs').writeFileSync('data/result.json',JSON.stringify({error,restored,problem:u.lastProblem(),state:require('./lib/db').getUpdateState()}));process.exit(0)})()`;
  const r = spawnSync(process.execPath, ['-e', code], { cwd: APP, env: { ...gitEnv, HOME: '/nonexistent/showpilot', npm_config_cache: '/nonexistent/showpilot/.npm', ...env }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(fs.readFileSync(path.join(APP, 'data/result.json'), 'utf8'));
}
const isOld = () => { assert.equal(git(APP, 'rev-parse', 'HEAD'), OLD); assert.equal(express(), '4.21.1'); assert(loads()); assert(!fs.existsSync(path.join(APP, 'data/.update'))); };
const fakeNpm = (name, sh) => { const d = path.join(tmp, name); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'npm'), '#!/bin/sh\n' + sh); fs.chmodSync(path.join(d, 'npm'), 0o755); return { PATH: d + ':' + process.env.PATH }; };

try {
  isOld();
  let r = update(`applyBetaUpdate('${NEW}')`, { npm_config_registry: 'http://127.0.0.1:9/', npm_config_fetch_retries: '0' });
  assert(r.error && r.restored); assert.match(r.problem.message, /was put back/); assert(!r.state || !r.state.previous_version_sha); isOld();
  ok('packages can\'t be downloaded: old code and packages are back (' + r.error.slice(0, 110) + ')');

  r = update(`applyMasterUpdate('${NEW}')`, fakeNpm('half', 'rm -rf node_modules/qs/* node_modules/express/lib; echo "npm error code ENOSPC" >&2; exit 1'));
  assert(r.restored); assert.match(r.error, /ENOSPC/); isOld();
  ok('npm stops halfway: undone');

  r = update(`applyUpdate('v0.90.0')`, fakeNpm('liar', 'rm -rf node_modules/qs; exit 0'));
  assert(r.restored); assert.match(r.error, /qs/); isOld();
  ok('npm says fine but a package doesn\'t load: undone');

  r = update(`applyBetaUpdate('${OLD}')`);
  assert.match(r.error, /channel changed/); assert.equal(r.problem, null); isOld();
  ok('stopped before anything changed: just says why');

  r = update(`applyBetaUpdate('${NEW}')`);
  assert.equal(r.error, null); assert.equal(r.problem, null); assert.equal(git(APP, 'rev-parse', 'HEAD'), NEW); assert(loads());
  assert.notEqual(express(), '4.21.1'); assert.equal(r.state.previous_version_sha, OLD);
  ok('the user\'s home folder doesn\'t exist: the update works');
  assert(!fs.existsSync(path.join(APP, 'data/kept-files/old/.npm')) && fs.existsSync(path.join(APP, 'data/kept-files/old/mine.txt')));
  for (const d of fs.readdirSync(path.join(APP, 'data/kept-files'))) assert(!fs.existsSync(path.join(APP, 'data/kept-files', d, '.npm')));
  assert(!fs.existsSync(path.join(APP, 'data/.snapshots/previous/.npm-cache')));
  ok('npm\'s cache is in neither the kept files nor the backup');

  fs.writeFileSync(path.join(APP, 'data', 'after-update.txt'), 'x');
  r = update('applyRollback()', fakeNpm('half2', 'rm -rf node_modules/qs; echo "npm error code ECONNRESET" >&2; exit 1'));
  assert(r.restored); assert.equal(git(APP, 'rev-parse', 'HEAD'), NEW); assert(loads()); assert(fs.existsSync(path.join(APP, 'data', 'after-update.txt')));
  ok('a rollback that fails keeps the running version and its data');
  r = update('applyRollback()');
  assert.equal(r.error, null); assert.equal(git(APP, 'rev-parse', 'HEAD'), OLD); assert(loads());
  ok('a rollback works');
} catch (e) { console.error(e); process.exitCode = 1; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
