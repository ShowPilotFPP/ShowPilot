// Adds the ShowPilot app to showpilot.dev's home page (index.html), which
// lives only on the Demo LXC: a "The app" link in the nav and the footer's
// "Try it" list, an app section before the footer, and the Apple/Google
// trademark lines in the footer. Safe to run again: it replaces its own
// section and doesn't add links twice. Keeps a backup the first time.
//   node patch-home.js [/var/www/showpilot-marketing/index.html]
const fs = require('fs'), path = require('path');
const file = process.argv[2] || '/var/www/showpilot-marketing/index.html';
const section = fs.readFileSync(path.join(__dirname, 'app-section.html'), 'utf8').trim();
let html = fs.readFileSync(file, 'utf8');
const backup = file + '.before-app';
if (!fs.existsSync(backup)) fs.writeFileSync(backup, html);

const conv = '<a href="/convert">RF Template Converter</a>';
// Nav: after the converter link inside <nav>.
html = html.replace(/<nav[\s\S]*?<\/nav>/, (nav) =>
  nav.includes('href="/app/"') ? nav : nav.replace(conv, conv + '\n      <a href="/app/">The app</a>'));
// Footer: after the converter link inside <footer>, plus trademark lines.
html = html.replace(/<footer[\s\S]*?<\/footer>/, (foot) => {
  let f = foot.includes('href="/app/"') ? foot : foot.replace(conv, conv + '\n          <a href="/app/">The ShowPilot app</a>');
  if (!f.includes('sp-app-legal')) {
    f = f.replace(/<\/footer>$/, '') + '';
    const legal = '\n  <div class="wrap sp-app-legal" style="margin-top:18px;font-size:12px;line-height:1.6;color:var(--ink-mute)">' +
      'Apple, iPhone, CarPlay and App Store are trademarks of Apple Inc., registered in the U.S. and other countries and regions. ' +
      'Google Play, Android and Android Auto are trademarks of Google LLC. The Bluetooth® word mark is a registered trademark owned by Bluetooth SIG, Inc. ' +
      'ShowPilot is not affiliated with or endorsed by Apple, Google or Bluetooth SIG.</div>\n</footer>';
    f = f + legal;
  }
  return f;
});
// Section: replace ours if there, otherwise insert before the footer.
const re = /<!-- sp-app:start[\s\S]*?<!-- sp-app:end -->/;
if (re.test(html)) html = html.replace(re, section);
else html = html.replace(/<footer/, section + '\n\n<footer');
fs.writeFileSync(file, html);
console.log('Updated ' + file + (fs.existsSync(backup) ? ' (backup: ' + backup + ')' : ''));
