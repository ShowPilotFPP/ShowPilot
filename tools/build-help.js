#!/usr/bin/env node
// Builds HELP.md at the top of the repo: every page of the in-app help
// (public/admin/help/*.md), in the help menu's order (manifest.json), in one
// file. People can hand it to their own AI assistant to get help with
// ShowPilot. Run after changing any help page:
//
//   node tools/build-help.js            writes HELP.md
//   node tools/build-help.js --check    fails if HELP.md is out of date
//
// Links between pages (help:page#part) become links to that page here.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'public', 'admin', 'help');
const man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

const order = [];
for (const sec of man.sections || []) for (const id of sec.docs || []) if (!order.includes(id)) order.push(id);
// Pages in the manifest but in no section still go in, at the end.
for (const id of Object.keys(man.docs || {})) if (!order.includes(id)) order.push(id);

const out = [];
out.push('# ShowPilot help (every page in one file)');
out.push('');
out.push(`All of ShowPilot's in-app help, for version ${version}. Give this file to an AI assistant to ask it how to do something in ShowPilot. It is built from \`public/admin/help/\` by \`node tools/build-help.js\`; don't edit it by hand.`);
out.push('');
out.push('## Contents');
out.push('');
for (const sec of man.sections || []) {
  out.push(`- **${sec.title}**: ` + (sec.docs || []).filter(id => man.docs[id]).map(id => `[${man.docs[id].title}](#help-${id})`).join(', '));
}
out.push('');
for (const id of order) {
  const d = man.docs[id];
  if (!d) continue;
  const file = path.join(dir, d.file);
  if (!fs.existsSync(file)) continue;
  let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
  // The page's own title becomes this file's section heading; its headings
  // go one level down so the contents stay readable.
  text = text.replace(/^#\s+.*\n+/, '');
  text = text.replace(/^(#{1,5})(\s)/gm, '#$1$2');
  text = text.replace(/\]\(help:([a-z0-9-]+)(?:#([^)]+))?\)/g, (m, page) => `](#help-${page})`);
  out.push('---');
  out.push('');
  out.push(`<a id="help-${id}"></a>`);
  out.push(`## ${d.title}`);
  out.push('');
  if (d.summary) { out.push(`_${d.summary}_`); out.push(''); }
  out.push(text);
  out.push('');
}
const result = out.join('\n').replace(/\n{3,}/g, '\n\n');
const target = path.join(root, 'HELP.md');
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  if (cur !== result) { console.error('HELP.md is out of date: run node tools/build-help.js'); process.exit(1); }
  console.log('HELP.md is up to date.');
} else {
  fs.writeFileSync(target, result);
  console.log(`HELP.md: ${order.length} pages, ${result.length.toLocaleString('en-US')} characters.`);
}
