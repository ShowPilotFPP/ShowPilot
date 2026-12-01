'use strict';
// ============================================================
// Help & FAQ for the viewer page
// ============================================================
// Questions and answers the show owner writes in Settings → Help & FAQ.
// Templates show them with:
//   {HELP}         the questions inline, each one opens to show its answer
//                  (<details>/<summary>, so it works without JavaScript)
//   {HELP_BUTTON}  a "Help & FAQ" button that opens the same list in a
//                  pop-up. Any element with data-showpilot-help opens it
//                  too, for a button with your own wording.
// {help} and {help-button} work the same, in lower case.
//
// Answers use a little Markdown: blank line = new paragraph, lines starting
// "- " = a bullet list, **bold**, *italic*, [link text](https://...).
// {audio-timing-icon} shows the phone player's Audio timing button icon, so
// viewers know what to look for.
// Everything else is shown as typed (no HTML). Each entry can have one
// image, uploaded to data/help-images or given as an https:// address.
//
// The table is created on first start with a few starter entries the owner
// edits. Entries that need the show's own details (radio station, parking)
// start hidden, with [brackets] to fill in.
// ============================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db } = require('./db');

const IMAGE_DIR = path.join(__dirname, '..', 'data', 'help-images');
const IMAGE_URL_PREFIX = '/help-images/';
const MAX_Q = 200;
const MAX_A = 4000;
const MAX_ALT = 200;
const MAX_ENTRIES = 100;

const STARTERS = [
  { q: 'How do I hear the music?', hidden: 1,
    a: 'Tune your car radio to **[your FM station, e.g. 107.3 FM]**. Please keep your engine off if you can, and your headlights off while you watch.\n\nNo radio? Tap the 🎧 button on this page to listen on your phone.' },
  { q: 'How do I request a song?',
    a: 'Tap a song in the list. It joins the queue and plays after the songs already waiting.\n\n- Each phone can only have so many requests waiting at once, and there may be a limit each night.\n- A song that is playing now, or already waiting, may not be available until it has played.\n- When voting is on instead, tap a song to vote for it. The song with the most votes plays next.' },
  { q: 'Why hasn’t my request played yet?',
    a: 'Requests play in the order they were made, one after another, so yours may be waiting behind a few others. The queue on this page shows what is coming up.\n\nIf the show stops for the night before your song comes up, it won’t play. Please try again another night.' },
  { q: 'Can I listen on my phone? The sound is out of time.',
    a: 'Tap the 🎧 button to play the show’s music on your phone. If the music doesn’t match the lights, open **Audio timing** {audio-timing-icon} in the player and use **Music is early** or **Music is late** until they line up. Bluetooth speakers and car stereos usually need a little time added.\n\n**Calibrate with beeps** (on Android phones) measures the delay for you: it pauses the song, plays a few short beeps and listens through the microphone. Only your phone plays the beeps, nobody else hears them. Your timing is saved on your phone, so you only need to do it once.' },
  { q: 'Where can I park?', hidden: 1,
    a: '[Where to park, and anything to avoid, such as driveways or a busy corner.]\n\nPlease be considerate of our neighbours: keep the noise down, don’t block driveways, and take your rubbish with you. Thank you!' },
];

{
  const isNew = !db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'help_faq'`).get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS help_faq (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      answer TEXT NOT NULL DEFAULT '',
      image_url TEXT DEFAULT '',          -- /help-images/<file> or https://...
      image_alt TEXT DEFAULT '',          -- describes the image for screen readers
      hidden INTEGER DEFAULT 0,           -- 1 = not shown on the viewer page
      sort_order INTEGER DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
  if (isNew) {
    const ins = db.prepare(`INSERT INTO help_faq (question, answer, hidden, sort_order) VALUES (?, ?, ?, ?)`);
    STARTERS.forEach((s, i) => ins.run(s.q, s.a, s.hidden ? 1 : 0, i + 1));
  }
  // The phone starter gained the Audio timing icon: update it only while it's
  // still word for word as first added (a no-op after that, or once edited).
  const phone = STARTERS.find(s => s.q === 'Can I listen on my phone? The sound is out of time.');
  db.prepare(`UPDATE help_faq SET answer = ? WHERE question = ? AND answer = ?`)
    .run(phone.a, phone.q, phone.a.replace('**Audio timing** {audio-timing-icon} in', '**Audio timing** in'));
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function oneLine(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}
function cleanAnswer(v) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '').trim().slice(0, MAX_A);
}
function cleanImageUrl(v) {
  const s = oneLine(v, 500);
  if (!s) return '';
  if (s.startsWith(IMAGE_URL_PREFIX) && /^\/help-images\/[a-z0-9-]+\.(jpg|png|gif|webp)$/i.test(s)) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return null;
}

// Answer text -> HTML (see the header for what's allowed).
// The Audio timing button's icon, as the phone player draws it (rf-compat.js).
const AUDIO_TIMING_ICON = '<span class="sp-help-icon" role="img" aria-label="Audio timing button" title="Audio timing">' +
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
  '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg></span>';
function inline(text) {
  let h = esc(text);
  h = h.replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|tel:|\/)[^\s)]+)\)/g, (m, label, url) =>
    `<a href="${url}"${/^https?:/i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`);
  h = h.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/(^|[^\w*])\*([^*\n]+)\*(?![\w*])/g, '$1<em>$2</em>');
  h = h.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  // Last, so the icon markup is never touched by the replacements above.
  return h.split('{audio-timing-icon}').join(AUDIO_TIMING_ICON);
}
function answerHtml(md) {
  const blocks = cleanAnswer(md).split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  return blocks.map((b) => {
    const lines = b.split('\n');
    if (lines.every(l => /^\s*[-*•]\s+/.test(l))) {
      return '<ul>' + lines.map(l => '<li>' + inline(l.replace(/^\s*[-*•]\s+/, '')) + '</li>').join('') + '</ul>';
    }
    return '<p>' + lines.map(inline).join('<br>') + '</p>';
  }).join('');
}

function shape(r) {
  return {
    id: r.id, question: r.question, answer: r.answer, answerHtml: answerHtml(r.answer),
    imageUrl: r.image_url || '', imageAlt: r.image_alt || '', hidden: !!r.hidden, sortOrder: r.sort_order,
  };
}
function list() {
  return db.prepare(`SELECT * FROM help_faq ORDER BY sort_order, id`).all().map(shape);
}
function visible() {
  return list().filter(e => !e.hidden && e.question);
}

// Create (no id) or update. Returns { entry } or { error }.
function save(body) {
  const b = body || {};
  const question = oneLine(b.question, MAX_Q);
  if (!question) return { error: 'Type a question.' };
  const answer = cleanAnswer(b.answer);
  const imageUrl = cleanImageUrl(b.imageUrl);
  if (imageUrl === null) return { error: 'The image must be one you uploaded here, or an address starting with https://' };
  const imageAlt = oneLine(b.imageAlt, MAX_ALT);
  const hidden = b.hidden ? 1 : 0;
  const id = Number(b.id) || 0;
  if (id) {
    const old = db.prepare(`SELECT image_url FROM help_faq WHERE id = ?`).get(id);
    if (!old) return { error: 'That question no longer exists. Reload the page.' };
    db.prepare(`UPDATE help_faq SET question = ?, answer = ?, image_url = ?, image_alt = ?, hidden = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(question, answer, imageUrl, imageAlt, hidden, id);
    if (old.image_url && old.image_url !== imageUrl) removeUnusedImage(old.image_url);
    return { entry: shape(db.prepare(`SELECT * FROM help_faq WHERE id = ?`).get(id)) };
  }
  if (db.prepare(`SELECT COUNT(*) AS n FROM help_faq`).get().n >= MAX_ENTRIES) return { error: `You can have up to ${MAX_ENTRIES} questions.` };
  const next = (db.prepare(`SELECT MAX(sort_order) AS m FROM help_faq`).get().m || 0) + 1;
  const r = db.prepare(`INSERT INTO help_faq (question, answer, image_url, image_alt, hidden, sort_order) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(question, answer, imageUrl, imageAlt, hidden, next);
  return { entry: shape(db.prepare(`SELECT * FROM help_faq WHERE id = ?`).get(r.lastInsertRowid)) };
}
function remove(id) {
  const row = db.prepare(`SELECT image_url FROM help_faq WHERE id = ?`).get(Number(id) || 0);
  if (!row) return false;
  db.prepare(`DELETE FROM help_faq WHERE id = ?`).run(Number(id));
  if (row.image_url) removeUnusedImage(row.image_url);
  return true;
}
function reorder(ids) {
  if (!Array.isArray(ids)) return 0;
  const upd = db.prepare(`UPDATE help_faq SET sort_order = ? WHERE id = ?`);
  let n = 0;
  db.transaction(() => { ids.forEach((id, i) => { n += upd.run(i + 1, Number(id) || 0).changes; }); })();
  return n;
}

// ---- Images ----
function imageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}
// Saves an uploaded image; returns { imageUrl } or { error }. It's only
// kept if an entry is saved with it (unused uploads are tidied on the next
// upload, after an hour).
function saveImage(buf) {
  const ext = imageType(buf);
  if (!ext) return { error: 'That file is not a JPEG, PNG, GIF or WebP image.' };
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
  tidyImages();
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(IMAGE_DIR, name), buf);
  return { imageUrl: IMAGE_URL_PREFIX + name };
}
function fileOf(url) {
  return url && url.startsWith(IMAGE_URL_PREFIX) ? path.join(IMAGE_DIR, path.basename(url)) : null;
}
function removeUnusedImage(url) {
  const f = fileOf(url);
  if (!f) return;
  if (db.prepare(`SELECT 1 FROM help_faq WHERE image_url = ?`).get(url)) return;
  try { fs.unlinkSync(f); } catch { /* already gone */ }
}
function tidyImages() {
  let files = [];
  try { files = fs.readdirSync(IMAGE_DIR); } catch { return; }
  const used = new Set(db.prepare(`SELECT image_url FROM help_faq WHERE image_url != ''`).all().map(r => path.basename(r.image_url)));
  const hourAgo = Date.now() - 3600 * 1000;
  for (const f of files) {
    if (used.has(f)) continue;
    try { const st = fs.statSync(path.join(IMAGE_DIR, f)); if (st.mtimeMs < hourAgo) fs.unlinkSync(path.join(IMAGE_DIR, f)); } catch { /* ignore */ }
  }
}

// ---- Viewer page ----
// Markup (stable classes for templates to style):
//   section.sp-help[data-showpilot-help-list]           (hidden when there are no questions)
//     details.sp-help-item > summary.sp-help-q + div.sp-help-a (img.sp-help-img first, then the answer)
//   button.sp-help-button[data-showpilot-help]          {HELP_BUTTON}
//   dialog.sp-help-dialog#sp-help-dialog                the pop-up, added before </body>
//     .sp-help-dialog-head > .sp-help-dialog-title + button.sp-help-close
//     section.sp-help (same list as above)
function listHtml(entries) {
  const items = (entries || visible()).map((e) =>
    `<details class="sp-help-item" data-help-id="${Number(e.id) || 0}">` +
      `<summary class="sp-help-q">${esc(e.question)}</summary>` +
      `<div class="sp-help-a">` +
        (e.imageUrl ? `<img class="sp-help-img" src="${esc(e.imageUrl)}" alt="${esc(e.imageAlt)}" loading="lazy">` : '') +
        e.answerHtml +
      `</div></details>`).join('');
  return `<section class="sp-help" data-showpilot-help-list aria-label="Help and frequently asked questions"${items ? '' : ' hidden'}>${items}</section>`;
}
function buttonHtml(hasEntries) {
  return `<button type="button" class="sp-help-button" data-showpilot-help aria-haspopup="dialog"${hasEntries ? '' : ' hidden'}>` +
    `<span class="sp-help-button-icon" aria-hidden="true">?</span><span class="sp-help-button-label">Help &amp; FAQ</span></button>`;
}
function dialogHtml(entries) {
  return `<dialog class="sp-help-dialog" id="sp-help-dialog" aria-labelledby="sp-help-dialog-title">` +
    `<div class="sp-help-dialog-head"><div class="sp-help-dialog-title" id="sp-help-dialog-title">Help &amp; FAQ</div>` +
    `<button type="button" class="sp-help-close" data-showpilot-help-close aria-label="Close">&times;</button></div>` +
    listHtml(entries) + `</dialog>` +
    // Opens on any [data-showpilot-help]; closes on ×, Escape or a tap outside.
    `<script>(function(){var d=document.getElementById('sp-help-dialog');if(!d)return;` +
    `function open(e){if(e)e.preventDefault();if(d.showModal){if(!d.open)d.showModal();}else{d.setAttribute('open','');}}` +
    `function close(){if(d.close)d.close();else d.removeAttribute('open');}` +
    `document.addEventListener('click',function(e){var t=e.target&&e.target.closest&&e.target.closest('[data-showpilot-help]');if(t)open(e);});` +
    `d.addEventListener('click',function(e){if(e.target===d||(e.target.closest&&e.target.closest('[data-showpilot-help-close]')))close();});` +
    `document.addEventListener('keydown',function(e){if(e.key==='Escape'&&d.hasAttribute('open')&&!d.showModal)close();});})();</script>`;
}

// Fills in the placeholders. Returns the new html.
function render(html) {
  const hasInline = /\{HELP\}|\{help\}/.test(html);
  const hasButton = /\{HELP_BUTTON\}|\{help-button\}/.test(html) || /\sdata-showpilot-help(?=[\s>=\/])/.test(html);
  if (!hasInline && !hasButton) return html;
  const entries = visible();
  if (hasInline) html = html.split('{HELP}').join(listHtml(entries)).split('{help}').join(listHtml(entries));
  if (hasButton) {
    html = html.split('{HELP_BUTTON}').join(buttonHtml(entries.length > 0)).split('{help-button}').join(buttonHtml(entries.length > 0));
    const dlg = dialogHtml(entries);
    html = html.includes('</body>') ? html.replace(/<\/body>(?![\s\S]*<\/body>)/, dlg + '</body>') : html + dlg;
  }
  return html;
}

// Default look. Goes in ShowPilot's base style block at the top of <head>,
// so any template rule wins. Template knobs (CSS variables, on :root or on
// the element): --sp-help-border, --sp-help-item-bg, --sp-help-radius,
// --sp-help-bg / --sp-help-fg (pop-up colors), --sp-help-button-bg /
// --sp-help-button-fg.
const CSS = `
.sp-help { box-sizing: border-box; max-width: 720px; margin: 1rem auto; padding: 0 1rem; text-align: left; }
.sp-help[hidden], .sp-help-button[hidden] { display: none !important; }
.sp-help-block:has(> .sp-help[hidden]) { display: none; }
.sp-help-item { margin: 0 0 8px; border: 1px solid var(--sp-help-border, rgba(127,127,127,.4)); border-radius: var(--sp-help-radius, 12px); background: var(--sp-help-item-bg, rgba(127,127,127,.1)); overflow: hidden; }
.sp-help-q { position: relative; display: block; list-style: none; padding: 14px 46px 14px 16px; font-weight: 700; line-height: 1.35; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.sp-help-q::-webkit-details-marker { display: none; }
.sp-help-q::after { content: "+"; position: absolute; right: 16px; top: 50%; transform: translateY(-50%); font-size: 1.35em; font-weight: 400; line-height: 1; opacity: .8; }
.sp-help-item[open] > .sp-help-q::after { content: "\\2212"; }
.sp-help-q:focus-visible { outline: 3px solid currentColor; outline-offset: -3px; border-radius: var(--sp-help-radius, 12px); }
.sp-help-a { padding: 0 16px 14px; line-height: 1.5; }
.sp-help-a p, .sp-help-a ul { margin: 0 0 .65em; }
.sp-help-a ul { padding-left: 1.3em; }
.sp-help-a > :last-child { margin-bottom: 0; }
.sp-help-a a { color: inherit; text-decoration: underline; }
.sp-help-icon { display: inline-flex; align-items: center; justify-content: center; width: 1.75em; height: 1.75em; margin: 0 .1em; vertical-align: middle; border-radius: 7px; background: var(--sp-help-icon-bg, #1e2433); color: var(--sp-help-icon-fg, #fff); box-shadow: inset 0 0 0 1px rgba(255,255,255,.18); }
.sp-help-icon svg { width: 1.1em; height: 1.1em; }
.sp-help-img { display: block; max-width: 100%; height: auto; margin: 0 0 .75em; border-radius: 8px; }
.sp-help-button { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 18px; border: 1px solid currentColor; border-radius: 999px; background: var(--sp-help-button-bg, transparent); color: var(--sp-help-button-fg, inherit); font: inherit; font-weight: 700; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.sp-help-button-icon { display: inline-flex; align-items: center; justify-content: center; width: 1.4em; height: 1.4em; border-radius: 50%; border: 1.5px solid currentColor; font-size: .85em; line-height: 1; }
.sp-help-button:focus-visible { outline: 3px solid currentColor; outline-offset: 2px; }
.sp-help-dialog { box-sizing: border-box; width: min(640px, calc(100vw - 24px)); max-width: none; max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); margin: auto; padding: 0; border: 0; border-radius: 16px; background: var(--sp-help-bg, #151a24); color: var(--sp-help-fg, #f1f5f9); box-shadow: 0 20px 60px rgba(0,0,0,.5); overflow: auto; overscroll-behavior: contain; font-family: inherit; text-align: left; }
.sp-help-dialog:not([open]) { display: none; }
.sp-help-dialog[open] { position: fixed; inset: 0; z-index: 2147483000; }
.sp-help-dialog::backdrop { background: rgba(0,0,0,.6); }
.sp-help-dialog-head { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 6px 6px 18px; background: var(--sp-help-bg, #151a24); border-bottom: 1px solid rgba(127,127,127,.3); }
.sp-help-dialog-title { font-weight: 700; font-size: 1.1em; }
.sp-help-close { min-width: 44px; min-height: 44px; padding: 0; border: 0; border-radius: 10px; background: transparent; color: inherit; font: inherit; font-size: 1.7em; line-height: 1; cursor: pointer; }
.sp-help-close:focus-visible { outline: 3px solid currentColor; outline-offset: -3px; }
.sp-help-dialog .sp-help { max-width: none; margin: 0; padding: 12px; }
`;

module.exports = { AUDIO_TIMING_ICON, list, visible, save, remove, reorder, saveImage, answerHtml, listHtml, buttonHtml, render, CSS, IMAGE_DIR, STARTERS };
