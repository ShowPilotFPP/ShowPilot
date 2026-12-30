// ============================================================
// ShowPilot — updates on Windows and Mac installs
// ============================================================
// Used by lib/updater.js when ShowPilot was installed with the Windows or
// Mac installer (windows/launcher.js runs it on both). Differences from Linux:
//   - No git: the newest versions are read from GitHub's own git address
//     over HTTPS (what `git ls-remote` does; not part of GitHub's hourly
//     limit) and an exact commit is downloaded as an archive.
//   - The new version is prepared in its own folder, packages included,
//     while ShowPilot keeps running. If anything fails here, nothing changed.
//   - The launcher swaps the folders after ShowPilot exits, and puts the old
//     version and data back if the new one doesn't start.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const updateToken = require('./update-token');
const execFileP = promisify(execFile);

const PROJECT_ROOT = path.resolve(__dirname, '..');
const active = () => process.env.SHOWPILOT_LAUNCHER === '1' && !!process.env.SHOWPILOT_ROOT;
const ROOT = process.env.SHOWPILOT_ROOT || PROJECT_ROOT;
const STAGING = path.join(ROOT, 'app-staging');
const PREVIOUS = path.join(ROOT, 'app-previous');
const UPDATE = path.join(ROOT, 'update');
const BUILD_FILE = '.showpilot-build.json';   // { sha }: the commit an app folder was made from
const MIN_FREE_MB = 700;                      // two copies of the app, its packages and a data snapshot

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; } };
const remove = (p) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

// Tests stand in for GitHub with a local server (NODE_ENV=test only).
function resolveUrl(url) {
  const base = process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_GITHUB;
  return base ? url.replace(/^https:\/\//, base.replace(/\/$/, '') + '/') : url;
}
function get(url, { timeout = 20000, headers = {} } = {}) {
  const u = resolveUrl(url);
  return fetch(u, { headers: { 'User-Agent': 'ShowPilot-Updater', ...headers }, signal: AbortSignal.timeout(timeout) });
}

function headSha() {
  const b = readJson(path.join(PROJECT_ROOT, BUILD_FILE));
  return b && /^[0-9a-f]{40}$/.test(b.sha) ? b.sha : null;
}

// token (here and below): a private update source's GitHub token, or null.
// Every branch and tag of a GitHub repo: Map of ref name -> commit.
// Annotated tags list both the tag and, as "name^{}", its commit.
async function remoteRefs(slug, token) {
  const r = await get('https://github.com/' + slug + '.git/info/refs?service=git-upload-pack', { headers: updateToken.gitHeaders(token) });
  if (!r.ok) throw new Error('GitHub returned HTTP ' + r.status + ' for ' + slug);
  const buf = Buffer.from(await r.arrayBuffer());
  const refs = new Map();
  for (let i = 0; i + 4 <= buf.length;) {
    const len = parseInt(buf.toString('latin1', i, i + 4), 16);
    if (Number.isNaN(len)) throw new Error('GitHub sent an answer the updater does not understand');
    if (len < 4) { i += 4; continue; }          // separator
    const line = buf.toString('utf8', i + 4, i + len).split('\0')[0].trim();
    const m = /^([0-9a-f]{40}) (\S+)$/.exec(line);
    if (m) refs.set(m[2], m[1]);
    i += len;
  }
  if (!refs.size) throw new Error('GitHub listed no versions for ' + slug);
  return refs;
}
async function branchSha(slug, branch, token) { return (await remoteRefs(slug, token)).get('refs/heads/' + branch) || null; }
async function tagNames(slug, token) {
  return [...(await remoteRefs(slug, token)).keys()].filter((k) => k.startsWith('refs/tags/') && !k.endsWith('^{}')).map((k) => k.slice(10));
}
async function tagSha(slug, tag, token) {
  const refs = await remoteRefs(slug, token);
  return refs.get('refs/tags/' + tag + '^{}') || refs.get('refs/tags/' + tag) || null;
}

async function freeSpaceError() {
  try {
    const s = await fs.promises.statfs(ROOT);
    const mb = Math.floor(Number(s.bavail) * Number(s.bsize) / 1048576);
    if (mb < MIN_FREE_MB) return `Only ${mb}MB free; need at least ${MIN_FREE_MB}MB`;
  } catch (e) { console.warn('[updater] free space check skipped:', e.message); }
  return null;
}

// Child processes must find the Node that came with ShowPilot, not another
// one on this PC: packages with compiled parts are made for one Node version.
// Windows calls the variable "Path", and only one spelling may be passed on.
function childEnv() {
  const env = {};
  let p = '';
  for (const [k, v] of Object.entries(process.env)) { if (k.toUpperCase() === 'PATH') p = v; else env[k] = v; }
  env[process.platform === 'win32' ? 'Path' : 'PATH'] = path.dirname(process.execPath) + path.delimiter + p;
  env.npm_config_cache = path.join(UPDATE, 'npm-cache');
  env.npm_config_update_notifier = 'false';
  delete env.NODE_ENV;
  return env;
}
function npmCli() {
  const dir = path.dirname(process.execPath);
  const found = [path.join(dir, 'node_modules'), path.join(dir, '..', 'lib', 'node_modules')]
    .map((d) => path.join(d, 'npm', 'bin', 'npm-cli.js')).find((f) => fs.existsSync(f));
  if (!found) throw new Error('npm is missing from this install; run the ShowPilot installer again');
  return found;
}
async function run(what, file, args, opts) {
  try { return await execFileP(file, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...opts }); } catch (e) {
    const detail = String(e.stderr || e.message || '').trim().split('\n').slice(-8).join('\n');
    console.error('[updater] ' + what + ' failed:\n' + detail);
    throw new Error(what + ' failed: ' + (detail.split('\n').find((l) => l.trim()) || 'unknown error').slice(0, 300) + ' (nothing was changed)');
  }
}

let busy = false;
// Download and prepare commit `sha`, then leave it for the launcher.
async function prepareUpdate({ slug, token = null, sha, target, fromVersion, skip = null, keep = null, onStep = () => {} }) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new Error('That version was not found on GitHub');
  if (busy || fs.existsSync(path.join(UPDATE, 'state.json'))) throw new Error('An update is already being installed.');
  busy = true;
  const archive = path.join(UPDATE, 'download.tar.gz');
  try {
    fs.mkdirSync(UPDATE, { recursive: true });
    await remove(STAGING);
    fs.mkdirSync(STAGING);

    onStep('downloading');
    // Private: the API checks the token and sends on to a one-time download
    // address (fetch doesn't pass the token on to another host).
    const from = token ? 'https://api.github.com/repos/' + slug + '/tarball/' + sha : 'https://codeload.github.com/' + slug + '/tar.gz/' + sha;
    const r = await get(from, { timeout: 5 * 60 * 1000, headers: updateToken.apiHeaders(token) });
    if (!r.ok) throw new Error('GitHub returned HTTP ' + r.status + ' for the download (nothing was changed)');
    await fs.promises.writeFile(archive, Buffer.from(await r.arrayBuffer()));

    // Windows' own tar (10 version 1803 and later), by full path: another
    // tar on the PATH (Git's) reads "C:" as a computer name.
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    await run('Unpacking the update', tar, ['-xzf', archive, '-C', STAGING, '--strip-components=1'], { timeout: 3 * 60 * 1000 });

    const pkg = readJson(path.join(STAGING, 'package.json'));
    if (!pkg || pkg.name !== 'showpilot' || !fs.existsSync(path.join(STAGING, 'server.js'))) throw new Error("The download isn't a copy of ShowPilot (nothing was changed)");
    const mac = process.platform === 'darwin';
    if (!fs.existsSync(path.join(STAGING, 'windows', 'launcher.js')) || (mac && !fs.existsSync(path.join(STAGING, 'mac', 'build.sh')))) {
      throw new Error('v' + pkg.version + ' is from before ShowPilot had a ' + (mac ? 'Mac' : 'Windows') + ' version, so it can\'t be installed here (nothing was changed)');
    }
    await remove(path.join(STAGING, 'data'));
    fs.writeFileSync(path.join(STAGING, BUILD_FILE), JSON.stringify({ sha }));

    onStep('installing');
    const env = childEnv();
    await run('Installing packages', process.execPath, [npmCli(), 'install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'],
      { cwd: STAGING, env, timeout: 10 * 60 * 1000 });
    // The compiled packages must load with this Node before anything is swapped.
    await run('Checking the new version', process.execPath,
      ['-e', "new (require('better-sqlite3'))(':memory:').close(); require('bcrypt'); require('express')"], { cwd: STAGING, env, timeout: 60000 });

    writeState({ kind: 'update', phase: 'requested', target, fromVersion, fromSha: headSha(), toSha: sha, toVersion: pkg.version,
      skip, keep });   // keep: what the data backup holds (lib/backup-list.js); skip: for a launcher from before beta.30
    return { previousSha: headSha() };
  } catch (e) {
    await remove(STAGING).catch(() => {});
    throw e;
  } finally {
    busy = false;
    await remove(archive).catch(() => {});
  }
}
function writeState(s) {
  const f = path.join(UPDATE, 'state.json');
  fs.mkdirSync(UPDATE, { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify({ ...s, at: new Date().toISOString() }, null, 2));
  fs.renameSync(f + '.tmp', f);
}
function requestRollback({ toVersion }) {
  if (busy || fs.existsSync(path.join(UPDATE, 'state.json'))) throw new Error('An update is already being installed.');
  if (!fs.existsSync(PREVIOUS)) throw new Error('The previous version is no longer on this computer — rollback unavailable');
  writeState({ kind: 'rollback', phase: 'requested', fromVersion: String(toVersion || '').replace(/^v/, ''), target: 'rollback to ' + toVersion });
}

// What the launcher did, recorded where the Updates page looks for it.
function recordResult(db) {
  const f = path.join(UPDATE, 'result.json');
  const r = readJson(f);
  if (!r) return;
  try {
    if (r.ok && r.kind === 'update') {
      db.setUpdateState({ previous_version_tag: 'v' + r.fromVersion, previous_version_sha: r.fromSha || 'unknown',
        last_update_at: new Date().toISOString(), last_update_target: r.target });
    } else {
      // Rolled back, or an update undone: the snapshot no longer matches an
      // older version, so there's nothing to roll back to until the next update.
      db.setUpdateState({ previous_version_tag: null, previous_version_sha: null,
        last_update_at: new Date().toISOString(), last_update_target: r.ok ? r.target : 'failed: ' + r.target });
    }
    fs.rmSync(f, { force: true });
  } catch (e) { console.error('[updater] could not record the update result:', e.message); }
}
// { message, target, at } when the last update had to be undone.
const lastProblem = () => (active() ? readJson(path.join(UPDATE, 'problem.json')) : null);

// npm with the Node that came with ShowPilot, for the parts that download
// their own packages (free voices, lyric timing). null when it isn't ours to supply.
const ownNpm = () => (active() ? { file: process.execPath, args: [npmCli()], env: childEnv() } : null);

module.exports = { ownNpm, active, headSha, branchSha, tagNames, tagSha, freeSpaceError, prepareUpdate, requestRollback, recordResult, lastProblem, resolveUrl };
