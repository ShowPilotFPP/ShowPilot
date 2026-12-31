// ============================================================
// The View-source deterrent's scrambled page (Settings -> Safeguards)
// ============================================================
// The page used to be sent as Base64, which hides repetition from the
// compression every connection uses: 57 KB instead of 35. Here every letter
// is swapped for another, so it's just as unreadable and still compresses.
// It's a deterrent, not a lock: the page has to be able to read it.
'use strict';

// Letters that can go in a '...' string in a <script> as they are: no quote,
// backslash, < > or &.
const IN = ['\n', '\r', '\t']; for (let c = 32; c < 127; c++) IN.push(String.fromCharCode(c));
const OUT = []; for (let c = 33; c < 127; c++) if (!'\'"`\\<>&$'.includes(String.fromCharCode(c))) OUT.push(String.fromCharCode(c));
for (let c = 0xf5a0; OUT.length < IN.length; c++) OUT.push(String.fromCharCode(c));
// Always the same shuffle, so the page stays the same between visits.
let seed = 20261231; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
for (let i = OUT.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [OUT[i], OUT[j]] = [OUT[j], OUT[i]]; }
const swap = new Map(IN.map((c, i) => [c, OUT[i]]));
const TAKEN = new Set(OUT.filter((c) => c.charCodeAt(0) > 127));

// → { text, key } for decode() in the page, or null when the page holds a
// letter this can't carry (then it goes as Base64).
function scramble(html) {
  let text = '';
  for (const c of html) {
    const code = c.charCodeAt(0);
    if (TAKEN.has(c) || code < 9 || (code > 10 && code < 32 && code !== 13) || (code >= 127 && code < 160) || code === 0x2028 || code === 0x2029 || code === 0xfeff) return null;
    text += swap.get(c) || c;
  }
  return { text, key: OUT.join('') };
}
// Runs in the page.
const DECODE = "function(p,k){var m={},i,o='',a=['\\n','\\r','\\t'];for(i=32;i<127;i++)a.push(String.fromCharCode(i));for(i=0;i<k.length;i++)m[k[i]]=a[i];for(i=0;i<p.length;i++){var c=p[i];o+=m[c]||c;}return o;}";

// What the real page will need, fetched while it's still coming in: its
// scripts, style sheets and connections, as hints for the <head>.
function hints(html) {
  const out = [], seen = new Set();
  const add = (url, as) => { if (url && !seen.has(url) && !/["<>]/.test(url)) { seen.add(url); out.push(`<link rel="preload" as="${as}" href="${url}">`); } };
  const attr = (tag, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i').exec(tag); return m ? (m[2] !== undefined ? m[2] : m[3]) : ''; };
  const bare = html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1');
  for (const [tag] of bare.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    if (out.length >= 12) break;
    if (/^<script/i.test(tag)) { const type = attr(tag, 'type'); if ((!type || /javascript/i.test(type)) && !/\scrossorigin/i.test(tag)) add(attr(tag, 'src'), 'script'); continue; }
    const rel = attr(tag, 'rel').toLowerCase();
    if (rel === 'stylesheet' && !attr(tag, 'media') && !/\scrossorigin/i.test(tag)) add(attr(tag, 'href'), 'style');
    if (rel === 'preconnect' && !seen.has(tag)) { seen.add(tag); out.push(tag); }
  }
  return out.join('\n');
}

module.exports = { scramble, DECODE, hints };
