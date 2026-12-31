#!/usr/bin/env node
// ============================================================
// Update source test: a private GitHub repo, a token and a branch
// ============================================================
//   node tests/update-source.js      Linux; needs git (with http-backend), npm and the internet
//
// A local server stands in for GitHub and answers 404 / 401 without the right
// token, as GitHub does for a private repo. The rest is real: the admin's
// requests, git's sign-in, the update itself.
// ============================================================
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const REPO = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-source-'));
const APP = path.join(tmp, 'ShowPilot'), HUB = path.join(tmp, 'hub');
const SLUG = 'someone/private-copy', TOKEN = 'github_pat_TESTTOKEN_0123456789abcdefghij', NO_CODE = 'github_pat_NOCONTENTS_0123456789abcdefg';
const HUB_PORT = 3297, PORT = 3298;
const ok = (n) => console.log('ok  ', n);
const cfg = path.join(tmp, 'gitconfig');
// Another account's saved password: must not be used, nor replaced.
fs.writeFileSync(cfg, `[user]\nname = t\nemail = t@example.com\n[safe]\ndirectory = *\n[http]\nreceivepack = true\n[credential]\nhelper = "!f() { echo $1 >> ${tmp}/other-helper; echo username=x; echo password=wrong; }; f"\n[url "http://127.0.0.1:${HUB_PORT}/github.com/"]\ninsteadOf = https://github.com/\n`);
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

const SKIP = new Set(['.git', 'node_modules', 'data', 'config.js', 'dist', 'tests', '.github']);
fs.cpSync(REPO, HUB, { recursive: true, filter: (s) => !SKIP.has(path.relative(REPO, s).split(path.sep)[0]) });
const setVersion = (v) => { const f = path.join(HUB, 'package.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"version": "[^"]+"/, `"version": "${v}"`)); };
const commit = (m) => { git(HUB, 'add', '-A'); git(HUB, 'commit', '-qm', m); return git(HUB, 'rev-parse', 'HEAD'); };
git(HUB, 'init', '-q', '-b', 'main');
setVersion('0.90.0-beta.1'); const OLD = commit('v0.90.0-beta.1 — old');
git(HUB, 'checkout', '-qb', 'beta'); setVersion('0.90.0-beta.9'); commit('v0.90.0-beta.9 — the wrong branch');
git(HUB, 'checkout', '-qb', 'work/next', OLD); setVersion('0.90.0-beta.2'); const NEW = commit('v0.90.0-beta.2 — new\n\n- Feature update: something.');

const seen = [];
const hub = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname), auth = req.headers.authorization || '';
  seen.push(p + ' ' + (auth ? 'auth' : 'none'));
  const json = (s, b) => { res.statusCode = s; res.end(JSON.stringify(b)); };
  if (p.startsWith('/api.github.com/')) {
    if (auth && auth !== 'Bearer ' + TOKEN && auth !== 'Bearer ' + NO_CODE) return json(401, { message: 'Bad credentials' });
    const base = '/api.github.com/repos/' + SLUG;
    if (!auth || !p.startsWith(base)) return json(404, { message: 'Not Found' });
    const rest = p.slice(base.length);
    if (rest === '') return json(200, { default_branch: 'main', private: true });
    if (auth !== 'Bearer ' + TOKEN) return json(403, { message: 'Resource not accessible by personal access token' });
    const sha = (r) => { try { return git(HUB, 'rev-parse', '--verify', '-q', r + '^{commit}'); } catch (_) { return null; } };
    if (rest === '/branches') return json(200, u.searchParams.get('page') === '1' ? git(HUB, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').map((name) => ({ name })) : []);
    if (rest.startsWith('/branches/')) { const s = sha('refs/heads/' + rest.slice(10)); return s ? json(200, { commit: { sha: s } }) : json(404, {}); }
    if (rest === '/contents/package.json') return res.end(git(HUB, 'show', u.searchParams.get('ref') + ':package.json'));
    if (rest.startsWith('/compare/')) {
      const [a, b] = rest.slice(9).split('...'); if (!sha(a)) return json(404, {});
      const list = git(HUB, 'rev-list', '--reverse', a + '..' + b).split('\n').filter(Boolean);
      return json(200, { status: list.length ? 'ahead' : 'identical', ahead_by: list.length, commits: list.map((s) => ({ sha: s, commit: { message: git(HUB, 'log', '-1', '--format=%B', s), committer: { date: '2026-01-01T00:00:00Z' } } })) });
    }
    return json(rest.startsWith('/releases') || rest.startsWith('/tags') ? 200 : 404, []);
  }
  if (p.startsWith('/github.com/' + SLUG + '.git/')) {
    if (auth !== 'Basic ' + Buffer.from('x-access-token:' + TOKEN).toString('base64')) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="GitHub"' }); return res.end(); }
    const cgi = spawn('git', ['http-backend'], { env: { ...gitEnv, GIT_PROJECT_ROOT: HUB, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: '/.git/' + p.split('.git/')[1], QUERY_STRING: u.search.slice(1), REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers['content-type'] || '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] || '', GIT_PROTOCOL: req.headers['git-protocol'] || '', REMOTE_USER: 'x' } });
    req.pipe(cgi.stdin); const out = [];
    cgi.stdout.on('data', (d) => out.push(d)).on('end', () => {
      const b = Buffer.concat(out), i = b.indexOf('\r\n\r\n');
      for (const l of b.toString('latin1', 0, i).split('\r\n')) { const m = /^([^:]+): (.*)$/.exec(l); if (m && m[1] === 'Status') res.statusCode = parseInt(m[2], 10); else if (m) res.setHeader(m[1], m[2]); }
      res.end(b.subarray(i + 4));
    });
    return;
  }
  json(404, {});
});

let proc, cookie;
const LOG = path.join(tmp, 'server.log');
const jwtSecret = 'test-jwt-secret-0123456789abcdef0123456789abcdef';
async function start() {
  const out = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, ['server.js'], { cwd: APP, stdio: ['ignore', out, out], env: { ...gitEnv, NODE_ENV: 'test', SHOWPILOT_TEST_GITHUB: 'http://127.0.0.1:' + HUB_PORT, SHOWPILOT_NO_INSTALL_COUNT: '1', SHOWPILOT_JWT_SECRET: jwtSecret, INVOCATION_ID: 'test' } });
  for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/plugin/health`); return; } catch (_) { await new Promise((r) => setTimeout(r, 200)); } }
  throw new Error('ShowPilot did not start');
}
async function api(method, p, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/admin/updates/${p}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const head = () => git(APP, 'rev-parse', 'HEAD');
const TOKEN_FILE = path.join(APP, 'data', 'update-token.json');

(async () => {
  await new Promise((r) => hub.listen(HUB_PORT, '127.0.0.1', r));
  git(tmp, 'clone', '-q', '-b', 'main', HUB, APP);
  execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: APP, stdio: 'ignore' });
  fs.writeFileSync(path.join(APP, 'config.js'), `module.exports = { ...require('./config.example.js'), port: ${PORT}, host: '127.0.0.1' };\n`);
  await start();
  const D = require(path.join(REPO, 'node_modules', 'better-sqlite3'));
  const withDb = (fn) => { const d = new D(path.join(APP, 'data', 'showpilot.db')); d.pragma('busy_timeout = 5000'); try { return fn(d); } finally { d.close(); } };
  const user = withDb((d) => { d.prepare('UPDATE users SET must_change_password = 0').run(); return d.prepare('SELECT * FROM users LIMIT 1').get(); });
  const login = await fetch(`http://127.0.0.1:${PORT}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: user.username, password: 'admin' }) });
  cookie = (login.headers.getSetCookie()[0] || '').split(';')[0]; assert(cookie, 'signed in');

  const bad = async (body, re) => { const r = await api('POST', 'repo', body); assert.equal(r.status, 400, JSON.stringify(r)); assert.match(r.body.error, re); assert(!fs.existsSync(TOKEN_FILE)); };
  await bad({ repo: 'https://github.com/' + SLUG + '/tree/work/next' }, /account\/repo/);
  await bad({ repo: SLUG }, /private, add a GitHub token/);
  await bad({ repo: SLUG, token: 'nope' }, /doesn't look like/);
  await bad({ repo: SLUG, token: 'github_pat_WRONG_0123456789abcdefghijkl' }, /didn't accept/);
  await bad({ repo: 'someone/other', token: TOKEN }, /can't see/);
  await bad({ repo: SLUG, token: NO_CODE }, /Contents permission/);
  await bad({ repo: SLUG, token: TOKEN, branch: 'gone' }, /no branch called gone/);
  await bad({ repo: SLUG, token: TOKEN, branch: '--upload-pack=x' }, /valid branch/);
  ok('wrong addresses, tokens and branches are explained, and nothing is saved');

  let r = await api('POST', 'repo/branches', { repo: SLUG }); assert.match(r.body.error, /private, add a GitHub token/);
  r = await api('POST', 'repo/branches', { repo: SLUG, token: NO_CODE }); assert.match(r.body.error, /Contents permission/);
  r = await api('POST', 'repo/branches', { repo: 'https://github.com/' + SLUG, token: TOKEN }); assert.deepEqual(r.body.branches, ['main', 'beta', 'work/next']); assert(!fs.existsSync(TOKEN_FILE));
  ok('the branches are listed for the dropdown, with a token that was only typed');

  r = await api('POST', 'repo', { repo: SLUG, token: TOKEN, branch: 'work/next' });
  assert.equal(r.status, 200, JSON.stringify(r)); const s = r.body;
  assert.equal(s.updateBranch, 'work/next'); assert.equal(s.updateRepoHasToken, true);
  assert.equal(s.masterCheckError, null); assert.equal(s.master.sha, NEW); assert.equal(s.master.version, '0.90.0-beta.2'); assert.equal(s.master.behindBy, 1); assert(s.masterAvailable);
  assert(!s.onBeta && !s.betaAvailable); assert.equal(s.whatsNew[0].version, '0.90.0-beta.2');
  assert(!JSON.stringify(s).includes(TOKEN)); assert.equal(fs.statSync(TOKEN_FILE).mode & 0o777, 0o600);
  ok('a beta install follows the picked branch of the private repo, and lists what is new');

  const settings = await (await fetch(`http://127.0.0.1:${PORT}/api/admin/config`, { headers: { cookie } })).text();
  assert(!settings.includes(TOKEN));
  assert(!withDb((d) => JSON.stringify(d.prepare('SELECT * FROM config').all())).includes(TOKEN));
  r = await api('POST', 'repo', { repo: SLUG, branch: 'work/next' }); assert.equal(r.status, 200); assert(r.body.updateRepoHasToken);
  ok('the token is not in settings or the database, and is kept when the form is saved again');

  if (!s.updaterAvailable) console.log('     (this server says updates are off: ' + s.supervisor + ')');
  proc.kill(); await new Promise((x) => proc.once('exit', x));
  const code = `require('./lib/updater').applyMasterUpdate('${NEW}').then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1)})`;
  let err = '';
  const p = spawn(process.execPath, ['-e', code], { cwd: APP, env: { ...gitEnv, NODE_ENV: 'test', SHOWPILOT_TEST_GITHUB: 'http://127.0.0.1:' + HUB_PORT } });
  p.stderr.on('data', (d) => { err += d; });
  assert.equal(await new Promise((x) => p.once('exit', x)), 0, err);
  assert.equal(head(), NEW); assert.equal(JSON.parse(fs.readFileSync(path.join(APP, 'package.json'))).version, '0.90.0-beta.2');
  assert(!fs.existsSync(path.join(APP, 'data', '.snapshots', 'previous', 'update-token.json')));
  assert(!fs.readFileSync(path.join(APP, '.git', 'config'), 'utf8').includes(TOKEN));
  assert(!fs.existsSync(path.join(tmp, 'other-helper')), 'the saved password was used');
  ok('the update installs through git; the token is not in the backup or git settings');

  await start();
  r = await api('POST', 'check', {}); assert.equal(r.body.master.behindBy, 0); assert(!r.body.masterAvailable);
  ok('up to date afterwards');
  r = await api('DELETE', 'repo/token'); assert.equal(r.status, 200); assert(!r.body.updateRepoHasToken); assert(!fs.existsSync(TOKEN_FILE)); assert(r.body.masterCheckError);
  await api('POST', 'repo', { repo: SLUG, token: TOKEN });
  seen.length = 0;
  r = await api('POST', 'repo', { repo: '' });
  assert(r.body.updateRepoIsDefault && !r.body.updateBranch && !r.body.updateRepoHasToken && r.body.onBeta);
  assert.deepEqual(r.body.updateReposSaved, [{ repo: SLUG, branch: 'main' }]); assert(!JSON.stringify(r.body).includes(TOKEN));
  assert(seen.length && seen.every((x) => x.endsWith(' none')), seen.join('\n'));
  ok("back to ShowPilot: no token sent to ShowPilot's repo, and it stays saved for the private one");
  r = await api('POST', 'repo/branches', { repo: SLUG }); assert.equal(r.body.branches.length, 3);
  r = await api('POST', 'repo', { repo: SLUG, branch: 'work/next' }); assert.equal(r.status, 200, JSON.stringify(r)); assert(r.body.updateRepoHasToken); assert.equal(r.body.updateReposSaved[0].branch, 'work/next');
  r = await api('POST', 'repo', { repo: '' });
  r = await api('DELETE', 'repo/token', { repo: SLUG }); assert.equal(r.status, 200); assert.deepEqual(r.body.updateReposSaved, []); assert(!fs.existsSync(TOKEN_FILE));
  ok('switching over again needs no token, and it can be removed from either side');
  assert(!fs.readFileSync(LOG, 'utf8').includes(TOKEN));
})().then(() => { console.log('all good'); done(0); }, (e) => { console.error(e); try { console.error(fs.readFileSync(LOG, 'utf8').slice(-2500)); } catch (_) { /* never started */ } done(1); });
function done(c) { try { proc.kill(); } catch (_) {} hub.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(c); }
