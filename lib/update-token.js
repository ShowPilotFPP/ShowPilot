// ============================================================
// ShowPilot — GitHub token for a private update source
// ============================================================
// Settings → Updates → Update source can follow a private GitHub repo with a
// read-only token. The token:
//   - is kept in data/update-token.json (readable by ShowPilot's user only),
//     not in the database, so it's never in a settings answer, a ShowPilot
//     backup, a support report or the copy made before an update;
//   - belongs to one repo, and is only sent when that repo is the update
//     source (never for ShowPilot's own repo);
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
function get(slug) {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return s && same(s.repo, slug) ? clean(s.token) : null;
  } catch (_) { return null; }
}
function save(slug, token) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, JSON.stringify({ repo: slug, token }), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
function remove() { fs.rmSync(FILE, { force: true }); }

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

module.exports = { NAME, clean, get, save, remove, apiHeaders, gitHeaders, args, env };
