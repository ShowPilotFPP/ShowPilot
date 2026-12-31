// ============================================================
// ShowPilot — GitHub token for a private update source
// ============================================================
// Settings → Updates → Update source can follow a private GitHub repo with a
// read-only token. The token:
//   - is kept in data/update-token.json (readable by ShowPilot's user only),
//     not in the database, so it's never in a settings answer, a ShowPilot
//     backup, a support report or the copy made before an update;
//   - belongs to one repo, and is only sent when asking about that repo
//     (never for ShowPilot's own repo);
//   - stays saved when updates come from ShowPilot again, along with the
//     branch, until the owner removes it, so switching back takes one press;
//   - never goes on a command line: git reads it from its environment.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');

const NAME = 'update-token.json';
const FILE = path.join(__dirname, '..', 'data', NAME);
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

// GitHub tokens are letters, digits and underscores.
function clean(input) {
  const t = String(input || '').trim();
  return /^[A-Za-z0-9_]{20,255}$/.test(t) ? t : null;
}
// The file: { repo, token, branch, others: [{ repo, token, branch }] }, the
// latest one at the top (all that versions before 0.33.291-beta.35 read).
const KEEP = 5;
function all() {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return [s, ...(Array.isArray(s.others) ? s.others : [])]
      .filter((e) => e && typeof e.repo === 'string' && clean(e.token))
      .map((e) => ({ repo: e.repo, token: clean(e.token), branch: String(e.branch || '') }));
  } catch (_) { return []; }
}
function write(list) {
  if (!list.length) return fs.rmSync(FILE, { force: true });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify({ ...list[0], others: list.slice(1, KEEP) }), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
function get(slug) { const e = all().find((x) => same(x.repo, slug)); return e ? e.token : null; }
function save(slug, token, branch = '') { write([{ repo: slug, token, branch }, ...all().filter((x) => !same(x.repo, slug))]); }
function remove(slug) { write(all().filter((x) => !same(x.repo, slug))); }
// For the settings page: which repos have one, never the tokens.
const saved = () => all().map(({ repo, branch }) => ({ repo, branch }));

// For api.github.com.
const apiHeaders = (token) => (token ? { Authorization: 'Bearer ' + token } : {});
// For github.com's git address.
const gitHeaders = (token) => (token ? { Authorization: 'Basic ' + Buffer.from('x-access-token:' + token).toString('base64') } : {});
// For the git command: `git ...args(token) fetch ...` with env(token). Any
// saved-password helper on this machine is left out, so git neither uses
// another account nor stores this token.
// The token is only offered to github.com (to the stand-in in tests).
const testHub = process.env.NODE_ENV === 'test' && process.env.SHOWPILOT_TEST_GITHUB;
const HOST = testHub ? new URL(testHub).origin : 'https://github.com';
const args = (token) => (token
  ? ['-c', 'credential.helper=', '-c', 'credential.' + HOST + '.helper=!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$SHOWPILOT_UPDATE_TOKEN"; }; f']
  : []);
const env = (token) => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', ...(token ? { SHOWPILOT_UPDATE_TOKEN: token } : {}) });

module.exports = { NAME, clean, get, save, remove, saved, apiHeaders, gitHeaders, args, env };
