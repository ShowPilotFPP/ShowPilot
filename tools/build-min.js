#!/usr/bin/env node
// Builds public/rf-compat.min.js, what phones get for /rf-compat.js: the same
// script without comments and long names, less than half the download.
//
//   node tools/build-min.js            after changing public/rf-compat.js
//   node tools/build-min.js --check    fails if it's out of date
//
// Its first line has a fingerprint of the script it was made from. When that
// doesn't match (someone forgot), the server sends rf-compat.js itself, so
// nothing can break, only be bigger (lib/min-script.js).
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { fingerprint } = require('../lib/min-script');
const dir = path.join(__dirname, '..', 'public'), src = path.join(dir, 'rf-compat.js'), out = path.join(dir, 'rf-compat.min.js');
const line = '/* ' + fingerprint(fs.readFileSync(src)) + ' */\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(out) || !fs.readFileSync(out, 'utf8').startsWith(line)) { console.error('public/rf-compat.min.js is out of date: run node tools/build-min.js'); process.exit(1); }
  console.log('rf-compat.min.js is up to date.'); process.exit(0);
}
// Function names stay, for readable error reports.
const code = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'terser@5.44.1', src, '--compress', '--mangle', '--keep-fnames'], { maxBuffer: 1 << 26 });
fs.writeFileSync(out, line + code);
console.log('rf-compat.min.js: ' + Math.round(code.length / 1024) + ' KB (was ' + Math.round(fs.statSync(src).size / 1024) + ')');
