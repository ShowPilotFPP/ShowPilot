// ============================================================
// Step library: the sentences scenarios can use.
// ============================================================
// Each step is a pattern and what it does. "Then" checks keep retrying for a
// few seconds, because viewer pages and the admin update on a short delay
// (sockets / 3 s polling), just like on a real phone.
//
// Song names, messages and other values go in "double quotes". A list of
// songs is written "Alpha", "Bravo" and "Charlie" (commas and/or "and").
//
// To add a sentence: add an entry below with a regular expression and an
// async function (ctx, ...captured values). Keep the wording plain; the
// list in tests/README.md is generated from the `doc` lines here
// (node tests/run.js --steps).
// ============================================================
'use strict';
const path = require('path');
const fs = require('fs');

const q = '"([^"]*)"';                       // one quoted value
const LIST = '((?:"[^"]*"(?:\\s*,\\s*|\\s+and\\s+)?)+)';  // "A", "B" and "C"
const names = (s) => [...s.matchAll(/"([^"]*)"/g)].map(m => m[1]);

// Stats nights (4 AM to 4 AM in the show's time zone, like the Stats page).
const showTz = (ctx) => {
  const tz = String((ctx.sp.db.prepare('SELECT show_timezone AS tz FROM config').get() || {}).tz || '').trim();
  return tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
};
const tzOffsetMs = (ms, tz) => {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(ms / 60000) * 60000;
};
// The date (YYYY-MM-DD) of the night N nights before tonight.
const nightDate = (ctx, n) => {
  const tz = showTz(ctx);
  const local = new Date(Date.now() + tzOffsetMs(Date.now(), tz) - 4 * 3600e3);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - Number(n))).toISOString().slice(0, 10);
};
// "19:05" on that night (times before 4 AM are the next morning) as a UTC database time.
const nightTimeSql = (ctx, date, hm) => {
  const tz = showTz(ctx);
  const [h, m] = hm.split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d + (h < 4 ? 1 : 0), h, m);
  const ms = guess - tzOffsetMs(guess - tzOffsetMs(guess, tz), tz);
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
};
const audience = async (ctx, query) => adminOk(ctx, 'GET', '/stats/audience?' + new URLSearchParams(query));
const groupParam = (min) => (Number(min) === 60 ? '1h' : min + 'm');
const MODES = { voting: 'VOTING', jukebox: 'JUKEBOX', race: 'RACE', 'listen only': 'LISTEN', off: 'OFF', on: 'ON' };
const mode = (s) => { const m = MODES[s.toLowerCase()]; if (!m) throw new Error(`unknown mode "${s}"`); return m; };
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
// The show's location used by location steps ("at the show" / "N miles away").
const SHOW = { lat: 36.0, lng: -94.0 };
const milesNorth = (mi) => ({ lat: SHOW.lat + mi / 69.0, lng: SHOW.lng });

function assert(cond, msg) { if (!cond) throw new Error(msg); }
async function eventually(fn, { timeout = 8000, every = 250 } = {}) {
  const until = Date.now() + timeout;
  let last;
  for (;;) {
    try { const v = await fn(); if (v !== false) return v; last = new Error('condition not met'); }
    catch (e) { last = e; }
    if (Date.now() > until) throw last;
    await new Promise(r => setTimeout(r, every));
  }
}

// ---- HTTP helpers --------------------------------------------------------
async function http(ctx, method, url, { cookie, body } = {}) {
  const r = await fetch(ctx.sp.base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}
const admin = (ctx, method, url, body) => http(ctx, method, '/api/admin' + url, { cookie: ctx.sp.adminCookie, body });
// Home Assistant's calls, with the key from "Home Assistant is connected".
async function ha(ctx, method, url, body) {
  const r = await fetch(ctx.sp.base + '/api/integration' + url, {
    method, headers: { authorization: 'Bearer ' + ctx.haKey.key, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
async function adminOk(ctx, method, url, body) {
  const r = await admin(ctx, method, url, body);
  assert(r.status < 400, `admin ${method} ${url} → HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
}
const seqId = (ctx, name) => {
  const row = ctx.sp.db.prepare('SELECT id FROM sequences WHERE name = ? COLLATE NOCASE').get(name);
  assert(row, `no song called "${name}"`);
  return row.id;
};
// A phone's cookies: its viewer cookie, plus the admin session cookie once
// "phone 1 is signed in to the admin".
const adminPhones = (ctx) => (ctx.adminPhones ||= new Set());
function phoneCookie(ctx, phone) {
  const c = ctx.sp.viewerCookie(phone);
  return adminPhones(ctx).has(String(phone)) ? `${c}; ${ctx.sp.adminCookie}` : c;
}
function phoneBody(ctx, phone, extra) {
  const loc = ctx.phoneLoc.get(phone);
  return loc ? { ...extra, viewerLat: loc.lat, viewerLng: loc.lng } : extra;
}
const state = (ctx) => http(ctx, 'GET', '/api/state', { cookie: ctx.sp.viewerCookie('state-check') }).then(r => r.body);
// A phone's newest waiting request for a song (its queue id).
function requestId(ctx, phone, name) {
  const token = ctx.sp.viewerId(phone);
  const row = ctx.sp.db.prepare('SELECT id FROM jukebox_queue WHERE viewer_token = ? AND sequence_name = ? AND played = 0 ORDER BY id DESC LIMIT 1').get(token, name);
  assert(row, `phone ${phone} has no waiting request for "${name}"`);
  return row.id;
}

// ---- Visitors / blocking (v0.33.288-beta.1) --------------------------------
// The visitor key the admin Visitors page uses for a test phone.
const visitorKey = (ctx, phone) => require('crypto').createHash('sha256').update('sp-visitor:' + ctx.sp.viewerId(phone)).digest('hex').slice(0, 16);
const DURATION = { '1 hour': '1h', 'an hour': '1h', tonight: 'tonight', forever: 'forever' };
// A request from a phone at a given internet address. Tests reach ShowPilot
// from this machine, which counts as the local proxy, so the address is
// passed the way a Cloudflare tunnel passes it.
async function fromIp(ctx, method, url, phone, ip, body) {
  const r = await fetch(ctx.sp.base + url, {
    method,
    headers: { 'content-type': 'application/json', cookie: ctx.sp.viewerCookie(phone), 'cf-connecting-ip': ip },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}

// ---- Browser helpers -----------------------------------------------------
async function openPhone(ctx, phone, how = '') {
  const h = how.toLowerCase();
  const ua = /facebook/.test(h) ? IPHONE_UA + ' [FBAN/FBIOS;FBAV/450.0]' : /iphone/.test(h) ? IPHONE_UA : undefined;
  const opts = { viewport: { width: 390, height: 844 }, userAgent: ua };
  const loc = ctx.phoneLoc.get(phone);
  if (loc) { opts.geolocation = { latitude: loc.lat, longitude: loc.lng, accuracy: loc.accuracy || 10 }; opts.permissions = ['geolocation']; }
  const browser = await ctx.browser();
  const c = await browser.newContext(opts);
  await c.addCookies([{ name: ctx.sp.cookieName + '_viewer', value: ctx.sp.viewerValue(phone), url: ctx.sp.base }]);
  if (adminPhones(ctx).has(String(phone))) await c.addCookies([{ name: ctx.sp.cookieName, value: ctx.sp.adminToken, url: ctx.sp.base }]);
  const page = await c.newPage();
  page.on('pageerror', e => ctx.pageErrors.push(`phone ${phone}: ${e.message}`));
  // What the page logs, for steps that check the player did something.
  ctx.phoneLogs = ctx.phoneLogs || {};
  ctx.phoneLogs[phone] = [];
  page.on('console', m => { const a = ctx.phoneLogs[phone]; a.push(m.text()); if (a.length > 500) a.shift(); });
  ctx.pages.set('phone ' + phone, page);
  // A page whose script hangs never finishes loading; later steps say
  // whether that was expected ("... is frozen") or not ("... responds").
  await page.goto(ctx.sp.base + (h.includes('calibrate') ? '/?calibrate=1' : '/'), { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  return page;
}
function pageOf(ctx, who) {
  const p = ctx.pages.get(who);
  assert(p, `${who} hasn't opened a page yet`);
  return p;
}
// A song tile in the song list that's showing (not the queue list).
const tileSel = (name) => `[data-showpilot-container]:not([hidden]) .sequence-item[data-seq="${name.replace(/"/g, '\\"')}"]`;
async function visibleText(page) { return page.evaluate(() => document.body.innerText); }
// The visible Remove button on a song's entry in the queue list (the Remote
// Falcon style list or the built-in page's list), or null.
async function removeButton(page, name) {
  for (const btn of await page.$$('.queue-cancel')) {
    const match = await btn.evaluate((b, n) => {
      const row = b.closest('.queue-item, li');
      return !!row && b.offsetParent !== null && (row.getAttribute('data-seq') === n || row.textContent.trim().startsWith(n));
    }, name);
    if (match) return btn;
  }
  return null;
}
async function shownMessage(page) {
  return page.evaluate(() => {
    const ids = ['requestSuccessful', 'voteSuccessful', 'cancelSuccessful', 'requestFailed', 'invalidLocation', 'invalidLocationCode', 'alreadyVoted', 'requestPlaying', 'queueFull', 'songPlaying', 'songNextUp'];
    return ids.map(id => document.getElementById(id)).filter(el => el && getComputedStyle(el).display !== 'none').map(el => el.textContent.trim()).join(' | ');
  });
}
async function openAdmin(ctx, section) {
  let page = ctx.pages.get('admin');
  if (!page) {
    const browser = await ctx.browser();
    const c = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await c.addCookies([{ name: ctx.sp.cookieName, value: ctx.sp.adminToken, url: ctx.sp.base }]);
    page = await c.newPage();
    page.on('pageerror', e => ctx.pageErrors.push(`admin: ${e.message}`));
    ctx.pages.set('admin', page);
  }
  const map = { dashboard: 'dashboard', 'fpp monitor': 'fpp', sequences: 'sequences', psas: 'psas', triggers: 'triggers', lyrics: 'lyrics', visitors: 'visitors', 'viewer page': 'viewer', queue: 'queue', stats: 'stats', settings: 'settings', tools: 'tools', users: 'users', messages: 'messages', plugin: 'plugin', 'show display': 'display', 'virtual show': 'virtual' };
  const key = map[section.toLowerCase()];
  assert(key, `unknown admin page "${section}"`);
  await page.goto(ctx.sp.base + '/admin/?section=' + key);
  await page.mouse.move(1390, 890); // keep the hover menu closed
  await page.waitForTimeout(1500);
  return page;
}

// The show player's side of connecting (lib/pairing.js).
async function pairCall(ctx, what, body) {
  const r = await fetch(`${ctx.sp.base}/api/pair/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
const plain = (t) => String(t).replace(/[‘’]/g, "'");

// ---- The sentences -------------------------------------------------------
const STEPS = [
  // ===== Show setup =====
  { doc: 'the show has songs "A", "B" and "C"',
    re: new RegExp(`^the show has songs? ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const songs = names(list);
      await ctx.player.sync(songs);
      ctx.sp.db.prepare(`UPDATE sequences SET visible = 1, votable = 1, jukeboxable = 1, cooldown_minutes = 0 WHERE name IN (${songs.map(() => '?').join(',')})`).run(...songs);
    } },
  { doc: 'the show has the lead-in song "Intro" with audio   (sent by the show player as audio-only: phones get it, viewers don\'t; a song already in the playlist moves there)',
    re: new RegExp(`^the show has the lead-in song ${q} with audio$`, 'i'),
    fn: async (ctx, name) => {
      const main = ctx.player.playlist.filter((n) => n !== name);
      ctx.player.playlist = main;
      const media = name + '.mp3';
      const r = await ctx.player.call('POST', '/sync-sequences', {
        playlistName: 'Show',
        sequences: main.map((n, i) => ({ name: n, playlistIndex: i + 1 })),
        audioOnly: [{ name, mediaName: media, durationSeconds: 30 }],
      });
      assert(r.audioOnly === 1, `the server didn't take the lead-in song: ${JSON.stringify(r)}`);
      const bytes = Buffer.from('ID3 lead-in test audio for ' + name);
      const hash = require('crypto').createHash('sha256').update(bytes).digest('hex');
      const up = await fetch(`${ctx.sp.base}/api/plugin/audio-cache/upload?hash=${hash}&mediaName=${encodeURIComponent(media)}`, {
        method: 'POST', headers: { authorization: 'Bearer ' + ctx.sp.showToken, 'content-type': 'application/octet-stream' }, body: bytes,
      });
      assert(up.status < 400, `audio upload → HTTP ${up.status}: ${(await up.text()).slice(0, 200)}`);
    } },
  { doc: 'the show player has normalized "A" by -4.5 dB   (its own Normalize, sent with the playlist sync; "A" gets audio)',
    re: new RegExp(`^the show player has normalized ${q} by (-?[0-9.]+) dB$`, 'i'),
    fn: async (ctx, name, db) => {
      ctx.player.gains = Object.assign(ctx.player.gains || {}, { [name]: Number(db) });
      await syncWithAudio(ctx);
    } },
  { doc: 'the show player syncs again without Normalize settings   (e.g. a song was replaced, or an older plugin)',
    re: /^the show player syncs again without normalize settings$/i,
    fn: async (ctx) => { ctx.player.gains = {}; await syncWithAudio(ctx); } },
  { doc: 'the phone player plays "A" -4.5 dB changed | the phone player plays "A" unchanged   (the volume change in the stream URL)',
    re: new RegExp(`^the phone player plays ${q} (?:(-?[0-9.]+) dB changed|unchanged)$`, 'i'),
    fn: async (ctx, name, db) => eventually(async () => {
      const r = await http(ctx, 'GET', '/api/now-playing-audio', { cookie: ctx.sp.viewerCookie('player') });
      assert(r.body.sequenceName === name && r.body.streamUrl, `expected the audio of "${name}", got ${JSON.stringify(r.body).slice(0, 200)}`);
      const g = new URLSearchParams(r.body.streamUrl.split('?')[1] || '').get('g');
      if (db == null) assert(g == null, `expected no volume change, the stream URL is ${r.body.streamUrl}`);
      else assert(g != null && Math.abs(Number(g) - Number(db)) < 0.01, `expected ${db} dB, the stream URL is ${r.body.streamUrl}`);
    }) },
  { doc: 'the show player syncs its playlist again   (the same songs, no lead-in)',
    re: /^the show player syncs its playlist again$/i,
    fn: async (ctx) => { await ctx.player.sync(ctx.player.playlist); } },
  // ===== Song list order (GitHub #112) =====
  { doc: 'the songs are sorted A-Z on the Sequences page   (the Sort A–Z button)',
    re: /^the songs are sorted a[-–]z on the sequences page$/i,
    fn: async (ctx) => { await adminOk(ctx, 'POST', '/sequences/sort-alphabetically'); } },
  { doc: 'the songs are dragged into the order "C", "A" and "B"   (the drag handles on the Sequences page)',
    re: new RegExp(`^the songs are dragged into the order ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      await adminOk(ctx, 'POST', '/sequences/reorder', { ids: names(list).map((n) => seqId(ctx, n)) });
    } },
  { doc: 'the show player adds "D" to its playlist | the show player adds "D" and "E" to its playlist   (new songs at the end of the FPP playlist)',
    re: new RegExp(`^the show player adds ${LIST} to its playlist$`, 'i'),
    fn: async (ctx, list) => {
      const songs = names(list);
      await ctx.player.sync(ctx.player.playlist.concat(songs));
      ctx.sp.db.prepare(`UPDATE sequences SET visible = 1, votable = 1, jukeboxable = 1, cooldown_minutes = 0 WHERE name IN (${songs.map(() => '?').join(',')})`).run(...songs);
    } },
  { doc: 'the title of "A" is changed to "Zed"   (the Display Name box or a title lookup on the Sequences page)',
    re: new RegExp(`^the title of ${q} is changed to ${q}$`, 'i'),
    fn: async (ctx, name, title) => {
      await adminOk(ctx, 'PATCH', `/sequences/${seqId(ctx, name)}`, { display_name: title });
    } },
  { doc: 'the song list is "A", "B" and "C"   (the Sequences page and viewer order, top to bottom)',
    re: new RegExp(`^the song list is ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const want = names(list);
      const got = ctx.sp.db.prepare(`SELECT name FROM sequences WHERE audio_only = 0 ORDER BY display_order, display_name`).all().map((r) => r.name);
      assert(JSON.stringify(got) === JSON.stringify(want), `expected the list ${JSON.stringify(want)}, it is ${JSON.stringify(got)}`);
    } },
  { doc: 'songs are listed under every category they are in | songs are listed under their main category only',
    re: /^songs are listed under (every category they are in|their main category only)$/i,
    fn: async (ctx, how) => { await adminOk(ctx, 'PUT', '/config', { viewer_multi_category: /^every/i.test(how) ? 1 : 0 }); } },
  { doc: 'on phone 1, the heading "Movies" has "A" and "B" | on phone 1, there is no heading "Movies"',
    re: new RegExp(`^on phone (\\w+), (?:the heading ${q} has ${LIST}|there is no heading ${q})$`, 'i'),
    fn: async (ctx, phone, head, list, none) => eventually(async () => {
      const got = await pageOf(ctx, 'phone ' + phone).evaluate(() => {
        const out = {}; let h = '';
        document.querySelectorAll('.sequence-category-header, .sequence-item[data-seq], .race-row').forEach(e => {
          if (!e.getClientRects().length) return;
          if (e.classList.contains('sequence-category-header')) { h = e.getAttribute('data-showpilot-category'); out[h] = out[h] || []; }
          else (out[h] = out[h] || []).push(e.getAttribute('data-seq') || e.getAttribute('data-race-seq'));
        });
        return out;
      });
      if (none) { assert(!got[none], `it lists ${JSON.stringify(got)}`); return; }
      assert(JSON.stringify(got[head]) === JSON.stringify(names(list)), `the page lists ${JSON.stringify(got)}`);
    }) },
  { doc: 'on phone 1, all 2 copies of "A" show 1 vote | are marked as in the queue | show 3 taps',
    re: new RegExp(`^on phone (\\w+), all (\\d+) copies of ${q} (?:show (\\d+) (votes?|taps?)|(are marked as in the queue))$`, 'i'),
    fn: async (ctx, phone, n, name, count, what, queued) => eventually(async () => {
      const got = await pageOf(ctx, 'phone ' + phone).evaluate(([nm, w]) => {
        const all = (sel) => [...document.querySelectorAll(sel)].filter(e => [...e.attributes].some(a => a.value === nm) && e.getClientRects().length);
        return w === 'queued' ? all('.sequence-item[data-seq]').map(e => e.classList.contains('showpilot-queued') ? 1 : 0)
          : all(w === 'tap' ? '[data-race-count]' : '[data-seq-count]').map(e => parseInt(e.textContent, 10));
      }, [name, queued ? 'queued' : /tap/i.test(what) ? 'tap' : 'vote']);
      const want = Array(Number(n)).fill(queued ? 1 : Number(count));
      assert(JSON.stringify(got) === JSON.stringify(want), `the copies show ${JSON.stringify(got)}`);
    }) },
  { doc: '"A" is offered to viewers | "A" is not offered to viewers   (the viewer page\'s song list)',
    re: new RegExp(`^${q} is (not )?offered to viewers$`, 'i'),
    fn: async (ctx, name, not) => eventually(async () => {
      const st = await state(ctx);
      const has = (st.sequences || []).some((x) => x.name === name);
      assert(not ? !has : has, not ? `"${name}" is on the viewer page` : `"${name}" is not on the viewer page`);
    }) },
  { doc: 'the Sequences page marks "A" as having lyrics | as having no lyrics   (the Aa mark)',
    re: new RegExp(`^the sequences page marks ${q} as having (no )?lyrics$`, 'i'),
    fn: async (ctx, name, no) => {
      const page = await openAdmin(ctx, 'sequences');
      await eventually(async () => {
        const v = await page.evaluate((n) => {
          const row = [...document.querySelectorAll('#sequencesBody tr')].find((tr) => (tr.querySelector('.col-seqname code, code.sps-file') || {}).textContent === n);
          const b = row && row.querySelector('.seq-lyr');
          return b && b.offsetParent ? b.dataset.lyrics : null;
        }, name);
        assert(v === (no ? 'no' : 'yes'), `"${name}" lyrics mark: ${v}`);
      });
    } },
  { doc: 'the Sequences page marks "A" as lead-in or lead-out   (blue status dot)',
    re: new RegExp(`^the sequences page marks ${q} as lead-in or lead-out$`, 'i'),
    fn: async (ctx, name) => {
      const page = await openAdmin(ctx, 'sequences');
      await eventually(async () => {
        const cls = await page.evaluate((n) => {
          const row = [...document.querySelectorAll('#sequencesBody tr')].find((tr) => (tr.querySelector('.col-seqname code, code.sps-file') || {}).textContent === n);
          const dot = row && row.querySelector('.seq-dot');
          return dot ? dot.className + ' | ' + dot.getAttribute('aria-label') : null;
        }, name);
        assert(cls && /\baudio\b/.test(cls) && /lead-in/i.test(cls), `"${name}" status: ${cls}`);
      });
    } },
  { doc: 'the phone player is sent the audio of "A"   (Listen on Phone)',
    re: new RegExp(`^the phone player is sent the audio of ${q}$`, 'i'),
    fn: async (ctx, name) => eventually(async () => {
      const r = await http(ctx, 'GET', '/api/now-playing-audio', { cookie: ctx.sp.viewerCookie('player') });
      assert(r.body.playing && r.body.hasAudio === true && r.body.sequenceName === name, `expected the audio of "${name}", got ${JSON.stringify(r.body).slice(0, 200)}`);
    }) },
  { doc: '"A" is a PSA',
    re: new RegExp(`^${q} is a PSA$`, 'i'),
    fn: async (ctx, name) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { is_psa: 1 }); } },
  { doc: 'a PSA plays after every N songs',
    re: /^a PSA plays after every (\d+) songs?$/i,
    fn: async (ctx, n) => { await adminOk(ctx, 'PUT', '/config', { play_psa_enabled: 1, psa_frequency: Number(n), psa_trigger_mode: 'sequences' }); } },
  { doc: '"A" has the artist "Name"',
    re: new RegExp(`^${q} has the artist ${q}$`, 'i'),
    fn: async (ctx, name, artist) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { artist }); } },
  { doc: '"A" has the badge "New"',
    re: new RegExp(`^${q} has the badge ${q}$`, 'i'),
    fn: async (ctx, name, badge) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { badge }); } },
  { doc: '"A" has the badges "New" and "Funny"   (all of them, in order)',
    re: new RegExp(`^${q} has the badges ${LIST}$`, 'i'),
    fn: async (ctx, name, list) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { badges: names(list) }); } },
  { doc: '"A" is in the categories "Classic" and "Movies"   (the first one is its main category)',
    re: new RegExp(`^${q} is in the categories ${LIST}$`, 'i'),
    fn: async (ctx, name, list) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { categories: names(list) }); } },
  { doc: 'the saved badges of "A" are "New" and "Funny" | the saved categories of "A" are "Classic" and "Movies"   (on the Sequences page, in order)',
    re: new RegExp(`^the saved (badges|categories) of ${q} are ${LIST}$`, 'i'),
    fn: async (ctx, what, name, list) => eventually(async () => {
      const row = (await adminOk(ctx, 'GET', '/sequences')).find(x => x.name === name);
      const got = JSON.stringify(row[what.toLowerCase()]);
      assert(got === JSON.stringify(names(list)), `the ${what} of "${name}" are ${got}`);
    }) },
  { doc: 'the admin adds the badge "Funny" to "A" and "B" at once | the admin also puts "A" and "B" in the category "Movies" at once   (the selection toolbar)',
    re: new RegExp(`^the admin (?:adds the badge ${q} to ${LIST}|also puts ${LIST} in the category ${q}) at once$`, 'i'),
    fn: async (ctx, badge, l1, l2, category) => {
      const ids = names(l1 || l2).map(n => seqId(ctx, n));
      await adminOk(ctx, 'POST', badge ? '/sequences/bulk-badge' : '/sequences/bulk-category', { ids, mode: 'add', ...(badge ? { badge } : { category }) });
    } },
  { doc: 'the admin renames the category "Movies" to "Films" | the admin deletes the category "Movies"',
    re: new RegExp(`^the admin (?:renames the category ${q} to ${q}|deletes the category ${q})$`, 'i'),
    fn: async (ctx, from, to, del) => { await adminOk(ctx, 'POST', del ? '/categories/delete' : '/categories/rename', del ? { name: del } : { name: from, new_name: to }); } },
  { doc: 'the song list goes out as a CSV file, "A" loses its badges and categories, and the file is imported again | ... a snapshot, ..., and the snapshot is restored',
    re: new RegExp(`^the song list goes out as a (CSV file|snapshot), ${q} loses its badges and categories, and the (?:file is imported again|snapshot is restored)$`, 'i'),
    fn: async (ctx, how, name) => {
      const wipe = async () => {
        await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { badges: [], categories: [] });
        const row = (await adminOk(ctx, 'GET', '/sequences')).find(x => x.name === name);
        assert(!row.badge && !row.category && !row.badges.length && !row.categories.length, `"${name}" still has some`);
      };
      if (/csv/i.test(how)) {
        const csv = await adminOk(ctx, 'GET', '/sequences/export?format=showpilot');
        await wipe();
        await adminOk(ctx, 'POST', '/sequences/import', { csv });
      } else {
        await adminOk(ctx, 'POST', '/snapshots', { name: 'Test' });
        const id = ctx.sp.db.prepare('SELECT MAX(id) AS id FROM sequence_snapshots').get().id;
        await wipe();
        await adminOk(ctx, 'POST', '/snapshots/' + id + '/restore', {});
      }
    } },
  { doc: 'the badge and category menus on the Sequences page are wide enough to read',
    re: /^the badge and category menus on the Sequences page are wide enough to read$/i,
    fn: async (ctx) => eventually(async () => {
      const w = await pageOf(ctx, 'admin').$$eval('#sequencesBody :is(.seq-badge-select, .seq-category-select)', els => els.map(e => Math.round(e.getBoundingClientRect().width)));
      assert(w.length && w.every(x => x >= 78), `menu widths: ${w.join(', ')}px`);
    }) },
  { doc: 'the admin clicks + on the badge of "A", picks "Funny" and "Classic", types the badge "2026 Debut", adds the category "Movies" and saves',
    re: new RegExp(`^the admin clicks \\+ on the badge of ${q}, picks ${LIST}, (?:types the badge ${q}, )?adds the category ${q} and saves$`, 'i'),
    fn: async (ctx, name, picks, own, cat) => {
      const p = pageOf(ctx, 'admin');
      await p.locator(`#sequencesBody tr[data-seq-name="${name}"] td.col-badge .seq-tags-btn`).click();
      const m = p.locator('#songTagsModal');
      for (const n of names(picks)) await m.locator(`[data-tags="badges"] button[data-tag="${n}"]`).click();
      if (own) { await m.getByLabel('Your own badge').fill(own); await m.getByLabel('Your own badge').press('Enter'); }
      await m.getByLabel('New category').fill(cat); // left typed: Save takes it
      if (process.env.SP_SHOT) await p.screenshot({ path: process.env.SP_SHOT + '-modal.png' });
      await m.locator('.tag-save').click();
      await m.waitFor({ state: 'detached' });
      if (process.env.SP_SHOT) { await p.waitForTimeout(800); await p.screenshot({ path: process.env.SP_SHOT + '-list.png' }); }
    } },
  { doc: '"A" has a cover',
    re: new RegExp(`^${q} has a cover$`, 'i'),
    fn: async (ctx, name) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { image_url: '/favicons/favicon-monogram.svg#' + encodeURIComponent(name) }); } },
  { doc: '"A" has a real 600 pixel cover   (a photo-like JPEG, made with ffmpeg)',
    re: new RegExp(`^${q} has a real 600 pixel cover$`, 'i'),
    fn: async (ctx, name) => {
      const id = seqId(ctx, name), dir = require('path').join(ctx.sp.dir, 'app', 'data', 'covers'); require('fs').mkdirSync(dir, { recursive: true });
      require('child_process').execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'mandelbrot=s=600x600,noise=alls=12', '-frames:v', '1', '-q:v', '2', require('path').join(dir, id + '.jpg')]);
      await adminOk(ctx, 'PATCH', '/sequences/' + id, { image_url: '/covers/' + id + '.jpg' });
    } },
  { doc: 'phone 1 has a cover N pixels wide for "A" in the list   (0 = none; the one the browser really got)',
    re: new RegExp(`^phone (\\w+) has a cover (\\d+) pixels wide for ${q} in the list$`, 'i'), browser: true,
    fn: async (ctx, phone, width, name) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await eventually(async () => { const w = await p.evaluate((n) => { const i = [...document.querySelectorAll('img.sequence-image')].find((x) => x.dataset.seqName === n && x.offsetParent); if (i) i.scrollIntoView(); return i && i.complete ? i.naturalWidth : 0; }, name); assert(w === Number(width), 'it got ' + w); }, { timeout: 8000 });
    } },
  { doc: 'the list on phone 1 shows its covers N pixels wide   (like a template with big cards)', re: /^the list on phone (\w+) shows its covers (\d+) pixels wide$/i, browser: true,
    fn: async (ctx, phone, px) => { const p = pageOf(ctx, 'phone ' + phone); await p.addStyleTag({ content: 'img.sequence-image{width:' + px + 'px!important;height:' + px + 'px!important;max-width:none!important}' }); await p.evaluate(() => window.dispatchEvent(new Event('resize'))); } },
  { doc: 'phone 1 never saw the loading dot, and the page source hides the songs', re: /^phone (\w+) never saw the loading dot, and the page source hides the songs$/i, browser: true,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone), r = await p.request.get(ctx.sp.base + '/'), t = await r.text();
      assert(/of-stub-loading/.test(t), 'not the protected page'); assert(!/sequence-image|rf-compat|data-seq-name/.test(t.replace(/<link rel="preload"[^>]*>/g, '')), 'the source is readable');
      assert(/<link rel="preload" as="script" href="\/rf-compat\.js/.test(t), 'no hint for the player script');
      assert(!(await p.$('.of-stub-loading')), 'still on the loading screen');
    } },
  { doc: '"A" has a cooldown of N minutes',
    re: new RegExp(`^${q} has a cooldown of (\\d+) minutes?$`, 'i'),
    fn: async (ctx, name, n) => { await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, name), { cooldown_minutes: Number(n) }); } },
  { doc: 'the category "Kids" has "A" and "B"',
    re: new RegExp(`^the category ${q} has ${LIST}$`, 'i'),
    fn: async (ctx, cat, list) => {
      await admin(ctx, 'POST', '/categories', { name: cat });
      for (const n of names(list)) await adminOk(ctx, 'PATCH', '/sequences/' + seqId(ctx, n), { category: cat });
    } },
  { doc: 'the viewer page is the built-in Default template',
    re: /^the viewer page is the built-in default template$/i,
    fn: async (ctx) => {
      const n = ctx.sp.db.prepare("UPDATE viewer_page_templates SET is_active = (name = 'Default (ShowPilot)')").run().changes;
      assert(ctx.sp.db.prepare("SELECT 1 FROM viewer_page_templates WHERE name = 'Default (ShowPilot)' AND is_active = 1").get(), `no built-in Default template (${n} templates)`);
    } },
  { doc: 'the viewer page uses the test template (Remote Falcon style)',
    re: /^the viewer page uses the test template$/i,
    fn: async (ctx) => {
      const html = fs.readFileSync(path.join(__dirname, '..', 'templates', 'rf-test.html'), 'utf8');
      const db = ctx.sp.db;
      db.prepare("DELETE FROM viewer_page_templates WHERE name = 'Scenario test template'").run();
      db.prepare("INSERT INTO viewer_page_templates (name, html, is_active) VALUES ('Scenario test template', ?, 0)").run(html);
      db.prepare("UPDATE viewer_page_templates SET is_active = (name = 'Scenario test template')").run();
    } },
  { doc: 'there is also a viewer page "Name"   (a copy of the test template with that name in its title)',
    re: new RegExp(`^there is (?:also )?a viewer page ${q}$`, 'i'),
    fn: async (ctx, name) => {
      const html = fs.readFileSync(path.join(__dirname, '..', 'templates', 'rf-test.html'), 'utf8').replace(/<body[^>]*>/i, (b) => `${b}<h1 class="page-name">${name}</h1>`);
      ctx.sp.db.prepare('INSERT INTO viewer_page_templates (name, html, is_active) VALUES (?, ?, 0)').run(name, html);
    } },
  { doc: 'the viewer page "Name" is the admin preview | is not the admin preview   (Viewer Page → Admin preview)',
    re: new RegExp(`^the viewer page ${q} (is|is not) the admin preview$`, 'i'),
    fn: async (ctx, name, is) => {
      const t = (await adminOk(ctx, 'GET', '/templates')).find(x => x.name === name);
      assert(t, 'no viewer page ' + name);
      await adminOk(ctx, 'POST', `/templates/${t.id}/admin-preview`, { on: is.toLowerCase() === 'is' });
    } },
  { doc: 'phone 1 opens the address "/admin-preview"   (in a browser)',
    re: new RegExp(`^phone (\\w+) opens the address ${q}$`, 'i'),
    fn: async (ctx, phone, url) => {
      const page = await openPhone(ctx, phone, '');
      await page.goto(ctx.sp.base + url, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(500);
    } },
  { doc: 'the viewer page "Name" goes live   (Set Active)',
    re: new RegExp(`^the viewer page ${q} goes live$`, 'i'),
    fn: async (ctx, name) => {
      const t = (await adminOk(ctx, 'GET', '/templates')).find(x => x.name === name);
      assert(t, 'no viewer page ' + name);
      await adminOk(ctx, 'POST', `/templates/${t.id}/activate`, {});
    } },
  { doc: 'the template\'s draft is the file "name.html"   (from tests/templates)',
    re: new RegExp(`^the template's draft is the file ${q}$`, 'i'),
    fn: async (ctx, file) => {
      const html = fs.readFileSync(path.join(__dirname, '..', 'templates', file), 'utf8');
      ctx.sp.db.prepare("UPDATE viewer_page_templates SET draft_html = ?, mode = 'code' WHERE is_active = 1").run(html);
    } },
  { doc: 'the live viewer page is the file "name.html"   (from tests/templates)',
    re: new RegExp(`^the live viewer page is the file ${q}$`, 'i'),
    fn: async (ctx, file) => {
      const html = fs.readFileSync(path.join(__dirname, '..', 'templates', file), 'utf8');
      ctx.sp.db.prepare('UPDATE viewer_page_templates SET html = ? WHERE is_active = 1').run(html);
    } },
  { doc: 'the global CSS is "css"',
    re: new RegExp(`^the global CSS is ${q}$`, 'i'),
    fn: async (ctx, css) => { await adminOk(ctx, 'PUT', '/global-css', { css, enabled: true }); } },
  { doc: 'the global CSS is turned off | on',
    re: /^the global CSS is turned (off|on)$/i,
    fn: async (ctx, onoff) => { await adminOk(ctx, 'PUT', '/global-css', { enabled: onoff.toLowerCase() === 'on' }); } },
  { doc: 'the admin restores the previous global CSS',
    re: /^the admin restores the previous global CSS$/i,
    fn: async (ctx) => { await adminOk(ctx, 'POST', '/global-css/restore'); } },
  { doc: 'the viewer page is built from the Now Playing and Up Next blocks | the Settings designer   (saved like the admin does)',
    re: /^the viewer page is built (?:from the now playing and up next blocks|with the (settings) designer)$/i,
    fn: async (ctx, settings) => {
      const id = ctx.sp.db.prepare('SELECT id FROM viewer_page_templates WHERE is_active = 1').get().id;
      const body = settings ? { mode: 'settings', settings: {} }
        : { mode: 'blocks', settings: {}, blocks: [{ type: 'nowPlaying', props: {} }, { type: 'nextUp', props: {} }] };
      await adminOk(ctx, 'POST', `/templates/${id}/draft`, body);
      await adminOk(ctx, 'POST', `/templates/${id}/commit`);
    } },
  { doc: 'the viewer page is built from a Countdown block shown only after hours   (Visual Designer, counting to a far-off date)',
    re: /^the viewer page is built from a Countdown block shown only after hours$/i,
    fn: async (ctx) => {
      const id = ctx.sp.db.prepare('SELECT id FROM viewer_page_templates WHERE is_active = 1').get().id;
      await adminOk(ctx, 'POST', `/templates/${id}/draft`, { mode: 'blocks', settings: {}, blocks: [{ type: 'nowPlaying', props: {} }, { type: 'countdown', props: { countTo: 'date', date: '2099-01-01T18:00', showWhen: 'viewerControlOff' } }] });
      await adminOk(ctx, 'POST', `/templates/${id}/commit`);
    } },
  { doc: 'phone 1 sees the countdown counting down | does not see the countdown',
    re: /^phone (\w+) (sees the countdown counting down|does not see the countdown)$/i,
    fn: async (ctx, phone, what) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).evaluate(() => {
        const el = document.querySelector('[data-showpilot-countdown]');
        if (!el) return null;
        const t = el.querySelector('[data-showpilot-countdown-time]');
        return { shown: el.getClientRects().length > 0 && !el.closest('[hidden]'), time: t ? t.textContent.trim() : '' };
      });
      assert(r, 'the page has no countdown');
      if (/sees/i.test(what)) assert(r.shown && /^\d+d \d+h \d\dm$/.test(r.time), `countdown shown: ${r.shown}, it says "${r.time}"`);
      else assert(!r.shown, 'the countdown is showing');
    }) },
  { doc: 'phones must be within N miles to vote or request',
    re: /^phones must be within ([\d.]+) miles? to vote or request$/i,
    fn: async (ctx, mi) => { await adminOk(ctx, 'PUT', '/config', { check_viewer_present: 1, viewer_present_mode: 'GPS', show_latitude: SHOW.lat, show_longitude: SHOW.lng, check_radius_miles: Number(mi) }); } },
  { doc: '"A" was requested N night(s) ago at "19:05" and "00:20"   (already played; times before 4 AM are that night\'s early morning)',
    re: new RegExp(`^${q} was requested (\\d+) nights? ago at ${LIST}$`, 'i'),
    fn: async (ctx, name, n, list) => {
      const id = seqId(ctx, name);
      const date = nightDate(ctx, n);
      const ins = ctx.sp.db.prepare("INSERT INTO jukebox_queue (sequence_id, sequence_name, viewer_token, requested_at, played, played_at) VALUES (?, ?, 'stats-scenario', ?, 1, ?)");
      for (const hm of names(list)) { const t = nightTimeSql(ctx, date, hm); ins.run(id, name, t, t); }
    } },
  { doc: 'the setting "name" is on / off (any admin setting by its database name)',
    re: new RegExp(`^the setting ${q} is (on|off|${q})$`, 'i'),
    fn: async (ctx, key, onoff, val) => { await adminOk(ctx, 'PUT', '/config', { [key]: val !== undefined ? val : (onoff.toLowerCase() === 'on' ? 1 : 0) }); } },

  { doc: 'typing "150" in the settings box "max_listeners" saves it   (the settings page must be open)',
    re: new RegExp(`^typing ${q} in the settings box ${q} saves it$`, 'i'),
    fn: async (ctx, val, key) => {
      await pageOf(ctx, 'admin').evaluate(([k, v]) => { const el = document.getElementById('cfg_' + k); el.value = v; el.dispatchEvent(new Event('change')); }, [key, val]);
      await eventually(async () => { const c = await adminOk(ctx, 'GET', '/config'); assert(String(c[key]) === val, `${key} is ${c[key]}`); });
    } },

  // ===== Viewer problems (master.19) =====
  { doc: 'phone 1 on Android Firefox reports "audio-stopped" during "A"   (what rf-compat.js sends when the phone stops the audio)',
    re: new RegExp(`^phone (\\w+) on (Android Firefox|iPhone Safari|the iOS app) reports ${q} during ${q}$`, 'i'),
    fn: async (ctx, phone, dev, kind, song) => {
      const ua = /app/i.test(dev) ? 'ShowPilotApp/1.4.0 (iOS 18.1)'
        : /android/i.test(dev)
        ? 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0'
        : 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
      const r = await fetch(ctx.sp.base + '/api/viewer-problem', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': ua, cookie: phoneCookie(ctx, phone) },
        body: JSON.stringify({ kind, song, detail: 'screen off', hidden: 1 }),
      });
      assert(r.status === 204, `viewer problem → HTTP ${r.status}`);
    } },
  { doc: 'the viewer problems include "text"   (Settings → Debug → Viewer problems)',
    re: new RegExp(`^the viewer problems include ${q}$`, 'i'),
    fn: async (ctx, text) => {
      const r = await fetch(ctx.sp.base + '/api/admin/viewer-problems', { headers: { cookie: ctx.sp.adminCookie } });
      const body = await r.text();
      assert(r.status === 200, `viewer problems → HTTP ${r.status}`);
      assert(body.includes(text), `the viewer problems don't include "${text}":\n${body.slice(0, 600)}`);
    } },

  { doc: 'the viewer problems count N of "text"   (a line of Settings → Debug → Viewer problems)',
    re: new RegExp(`^the viewer problems count (\\d+) of ${q}$`, 'i'),
    fn: async (ctx, n, text) => {
      const r = await fetch(ctx.sp.base + '/api/admin/viewer-problems', { headers: { cookie: ctx.sp.adminCookie } });
      const line = (await r.text()).split('\n').find(l => l.includes(text)) || '';
      assert(parseInt(line, 10) === Number(n), `the line reads "${line.trim()}"`);
    } },

  // ===== Stats → Listeners (beta.81) =====
  { doc: 'phone 1 [on the iOS app] listens and hears sound after 1.5 seconds   (no browser: what the player sends)',
    re: /^phone (\w+)( on the ios app)? listens and hears sound after ([\d.]+) seconds$/i,
    fn: async (ctx, phone, app, sec) => {
      const headers = { 'content-type': 'application/json', cookie: phoneCookie(ctx, phone), 'user-agent': app ? 'ShowPilotApp/1.4.0 (iOS 18.1)' : IPHONE_UA };
      await fetch(ctx.sp.base + '/api/now-playing-audio', { headers });
      const r = await fetch(ctx.sp.base + '/api/listen-event', { method: 'POST', headers, body: JSON.stringify({ event: 'sound', waitMs: Number(sec) * 1000 }) });
      assert(r.status === 204, `listen event → HTTP ${r.status}`);
    } },
  { doc: 'phone 1 is a "SM-S928U" on Android "16.0.0" in Chrome   (what the page finds out; then it listens and hears sound)',
    re: new RegExp(`^phone (\\w+) is a ${q} on android ${q} in chrome$`, 'i'),
    fn: async (ctx, phone, model, version) => {
      const headers = { 'content-type': 'application/json', cookie: phoneCookie(ctx, phone), 'user-agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' };
      const post = (body) => fetch(ctx.sp.base + '/api/listen-event', { method: 'POST', headers, body: JSON.stringify(body) });
      await post({ event: 'phone', phone: { model, version } });
      await fetch(ctx.sp.base + '/api/now-playing-audio', { headers });
      await post({ event: 'sound', waitMs: 900 });
    } },
  { doc: 'a phone whose browser says "Mozilla/5.0 (...)" is listed as "iPhone 16 Pro, iOS 26.1, Facebook app"',
    re: new RegExp(`^a phone whose browser says ${q} is listed as ${q}$`, 'i'),
    fn: async (ctx, ua, want) => {
      ctx.uaPhones = (ctx.uaPhones || 0) + 1;
      await fetch(ctx.sp.base + '/api/now-playing-audio', { headers: { cookie: phoneCookie(ctx, 'ua' + ctx.uaPhones), 'user-agent': ua } });
      const l = (await adminOk(ctx, 'GET', '/stats/listening')).live;
      const d = l.sort((x, y) => y.id - x.id)[0];
      const got = [d.model, d.system, d.browser + (d.version ? ' ' + d.version : '')].filter(Boolean).join(', ');
      assert(got === want, `listed as "${got}"`);
    } },
  { doc: 'phone 1 opens the player and gets no sound   (no browser)',
    re: /^phone (\w+) opens the player and gets no sound$/i,
    fn: async (ctx, phone) => { await http(ctx, 'GET', '/api/now-playing-audio', { cookie: phoneCookie(ctx, phone) }); } },
  { doc: 'phone 1 asks for the music and gets it | is told it\'s full   (no browser)',
    re: /^phone (\w+) asks for the music and (gets it|is told it's full)$/i,
    fn: async (ctx, phone, what) => {
      const r = await fetch(ctx.sp.base + '/api/now-playing-audio', { headers: { cookie: phoneCookie(ctx, phone) } }).then(x => x.json());
      const full = what !== 'gets it';
      assert(!!r.listenersFull === full && r.playing === !full && !!r.streamUrl === !full, JSON.stringify(r).slice(0, 200));
    } },
  { doc: 'the show player plays "A" with a real tone   (30 seconds a browser can really play)',
    re: new RegExp(`^the show player plays ${q} with a real tone$`, 'i'),
    fn: async (ctx, name) => {
      const rate = 22050; const n = rate * 30; const wav = Buffer.alloc(44 + n * 2);
      wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
      for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i / rate * 440 * 2 * Math.PI) * 4000), 44 + i * 2);
      const media = name + '.wav';
      await ctx.player.call('POST', '/sync-sequences', { playlistName: 'Show', sequences: ctx.player.playlist.map((x, i) => ({ name: x, mediaName: x === name ? media : undefined, playlistIndex: i + 1, durationSeconds: 30 })) });
      const hash = require('crypto').createHash('sha256').update(wav).digest('hex');
      const up = await fetch(`${ctx.sp.base}/api/plugin/audio-cache/upload?hash=${hash}&mediaName=${encodeURIComponent(media)}`, {
        method: 'POST', headers: { authorization: 'Bearer ' + ctx.sp.showToken, 'content-type': 'application/octet-stream' }, body: wav });
      assert(up.status < 400, `audio upload → HTTP ${up.status}`);
      await ctx.player.play(name);
    } },
  { doc: 'the show player plays "A" live, with "B" after it   (60 s tones, and the live position phones follow)',
    re: new RegExp(`^the show player plays ${q} live, with ${q} after it$`, 'i'),
    fn: async (ctx, a, b) => {
      const tone = (hz) => {
        const rate = 11025; const n = rate * 60; const wav = Buffer.alloc(44 + n * 2);
        wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
        for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i / rate * hz * 2 * Math.PI) * 4000), 44 + i * 2);
        return wav;
      };
      await ctx.player.call('POST', '/sync-sequences', { playlistName: 'Show', sequences: ctx.player.playlist.map((x, i) => ({ name: x, mediaName: x === a || x === b ? x + '.wav' : undefined, playlistIndex: i + 1, durationSeconds: 60 })) });
      for (const [name, hz] of [[a, 440], [b, 660]]) {
        const wav = tone(hz);
        const hash = require('crypto').createHash('sha256').update(wav).digest('hex');
        const up = await fetch(`${ctx.sp.base}/api/plugin/audio-cache/upload?hash=${hash}&mediaName=${encodeURIComponent(name + '.wav')}`, { method: 'POST', headers: { authorization: 'Bearer ' + ctx.sp.showToken, 'content-type': 'audio/wav' }, body: wav });
        assert(up.ok, `audio upload → HTTP ${up.status}`);
      }
      const { Server } = require('ws');
      const wss = new Server({ port: 0, host: '127.0.0.1' });
      await new Promise(r => wss.once('listening', r));
      wss._server.unref();
      ctx.live = { wss, song: a, at: Date.now() };
      setInterval(() => {
        const l = ctx.live; const now = Date.now();
        for (const c of l.wss.clients) if (l.song) c.send(JSON.stringify({ type: 'position', playing: true, filename: l.song + (l.ext || '.wav'), positionSec: (now - l.at) / 1000, serverTimestamp: now }));
      }, 500).unref();
      // The plugin's own report, once a second; it notices a new song a little later.
      ctx.live.reported = a;
      setInterval(() => { const l = ctx.live; ctx.player.call('POST', '/position', { sequence: l.reported, position: (Date.now() - l.at) / 1000 }).catch(() => {}); }, 1000).unref();
      ctx.sp.db.prepare("UPDATE config SET plugin_fpp_host = '127.0.0.1', audio_daemon_port = ? WHERE id = 1").run(wss.address().port);
      await ctx.player.play(a);
      ctx.live.at = Date.now();
      await eventually(async () => assert(wss.clients.size > 0, 'ShowPilot has not connected to the live position'), { timeout: 40000 });
    } },
  // ---- Faster music on phones (lib/small-audio.js, loadQuick in rf-compat.js) ----
  { doc: 'the show player is N s into the MP3 "A" live, with "B" after it   (120 s tones, made with ffmpeg)',
    re: new RegExp(`^the show player is (\\d+) s into the MP3 ${q} live, with ${q} after it$`, 'i'),
    fn: async (ctx, sec, a, b) => {
      const { execFileSync } = require('child_process'), path = require('path'), fs = require('fs');
      await STEPS.find((x) => x.re.test(`the show player plays "${a}" live, with "${b}" after it`)).fn(ctx, a, b);
      await ctx.player.call('POST', '/sync-sequences', { playlistName: 'Show', sequences: ctx.player.playlist.map((x, i) => ({ name: x, mediaName: x === a || x === b ? x + '.mp3' : undefined, playlistIndex: i + 1, durationSeconds: 120 })) });
      ctx.mp3s = {};
      for (const [name, hz] of [[a, 440], [b, 660]]) {
        const out = path.join(ctx.sp.dir, name + '.mp3');
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=0.25*sin(2*PI*${hz}*t)|0.25*sin(2*PI*${hz}*t):s=44100:d=120`, '-b:a', '192k', out]);
        const mp3 = fs.readFileSync(out), hash = require('crypto').createHash('sha256').update(mp3).digest('hex'); ctx.mp3s[name] = { mp3, hash };
        const up = await fetch(`${ctx.sp.base}/api/plugin/audio-cache/upload?hash=${hash}&mediaName=${encodeURIComponent(name + '.mp3')}`, { method: 'POST', headers: { authorization: 'Bearer ' + ctx.sp.showToken, 'content-type': 'audio/mpeg' }, body: mp3 });
        assert(up.ok, `audio upload → HTTP ${up.status}`);
      }
      ctx.live.ext = '.mp3'; ctx.live.at = Date.now() - Number(sec) * 1000;
      await ctx.player.play(a); ctx.live.at = Date.now() - Number(sec) * 1000;
    } },
  { doc: 'quick start | smaller songs is on | off   (the switch on Settings, Audio)', re: /^(quick start|smaller songs) is (on|off)$/i,
    fn: async (ctx, what, how) => { await adminOk(ctx, 'PUT', '/config', { [/quick/i.test(what) ? 'audio_quick_start' : 'audio_small']: how.toLowerCase() === 'on' ? 1 : 0 }); } },
  { doc: 'phones can\'t play Ogg [and leave in the start of WebM files]   (like Safari before 18.4; before the page is opened)', re: /^phones can't play Ogg( and leave in the start of WebM files)?$/i,
    fn: async (ctx, leave) => { ctx.oldSafari = leave ? 2 : 1; } },
  { doc: 'phones are on a cell connection: N ms away, N megabits   (before the page is opened)', re: /^phones are on a cell connection: (\d+) ms away, (\d+) megabits$/i,
    fn: async (ctx, ms, mbps) => { ctx.cell = { ms: Number(ms), mbps: Number(mbps) }; } },
  { doc: 'the first piece of music a phone asks for gets stuck   (never answered; before the page is opened)', re: /^the first piece of music a phone asks for gets stuck$/i,
    fn: async (ctx) => { ctx.stuckPiece = true; } },
  { doc: 'the live connection of phones takes N ms to come up   (before the page is opened)', re: /^the live connection of phones takes (\d+) ms to come up$/i,
    fn: async (ctx, ms) => { ctx.liveLate = Number(ms); } },
  { doc: 'phone 1 taps the play button N times while the music loads, and it isn\'t started over   (then Pause and Play still work)', re: /^phone (\w+) taps the play button (\d+) times while the music loads, and it isn't started over$/i,
    browser: true,
    fn: async (ctx, phone, times) => {
      const p = pageOf(ctx, 'phone ' + phone), b = p.locator('#of-listen-playpause'), busy = () => b.getAttribute('aria-busy');
      const shows = async (what) => { const h = await b.innerHTML(); return what === 'pause' ? h.includes('M6 5h4v14') : h.includes('M8 5v14'); };
      for (let i = 0; i < Number(times); i++) { assert(await busy() === 'true', 'not loading any more at tap ' + (i + 1)); await b.click(); await p.waitForTimeout(150); }
      if (process.env.SP_SHOT) await p.screenshot({ path: process.env.SP_SHOT });
      await eventually(async () => assert(await busy() === 'false', 'still loading'), { timeout: 15000 });
      const starts = ctx.phoneLogs[phone].filter((x) => /audio source: CACHE/.test(x)).length;
      assert(starts === 1, 'it was started ' + starts + ' times'); assert(await shows('pause'), 'no pause icon');
      await b.click(); assert(/Paused/.test(await p.innerText('#of-listen-status')), 'not paused'); assert(await shows('play'), 'no play icon');
      await b.click(); await eventually(async () => assert(await shows('pause'), 'Play did not work'), { timeout: 15000 });
    } },
  { doc: 'the live connection\'s script reaches phone 1 late, and the page still connects   (reloads the page)', re: /^the live connection's script reaches phone (\w+) late, and the page still connects$/i, browser: true,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone);
      // Which scripts open a connection: the player's own is the one that counts.
      await p.addInitScript(() => { let io; window.__ioBy = []; Object.defineProperty(window, 'io', { configurable: true, get: () => io, set: (v) => { io = Object.assign(function (...a) { window.__ioBy.push(new Error().stack); return v.apply(this, a); }, v); } }); });
      await p.route('**/socket.io/socket.io.js', async (r) => { await new Promise((ok) => setTimeout(ok, 800)); r.continue(); });
      await p.reload(); await p.waitForTimeout(2500);
      assert(await p.evaluate(() => window.__ioBy.some((x) => x.includes('/rf-compat.js'))), 'the player has no live connection');
    } },
  { doc: 'phones play through an audio element, like Firefox on Android   (?ffout=1; before the page is opened)', re: /^phones play through an audio element, like Firefox on Android$/i,
    fn: async (ctx) => { ctx.audioElement = true; } },
  { doc: 'phones report a speaker delay of N ms, whatever it really is   (before the page is opened)', re: /^phones report a speaker delay of (\d+) ms, whatever it really is$/i,
    fn: async (ctx, ms) => { ctx.saysDelay = Number(ms); } },
  { doc: 'phone 1 made its first sound within N ms of the tap, and is in time with the show N s later   (what the player logs; 30 ms counts as in time, 45 through an audio element, which is left alone up to there)', re: /^phone (\w+) made its first sound within (\d+) ms of the tap, and is in time with the show (\d+) s later$/i,
    fn: async (ctx, phone, ms, sec) => {
      const p = pageOf(ctx, 'phone ' + phone), log = () => ctx.phoneLogs[phone].join('\n');
      const took = await eventually(async () => { const m = log().match(/from the tap to the first sound: (\d+) ms/); assert(m, 'no first sound yet'); return Number(m[1]); }, { timeout: 8000 });
      assert(took <= Number(ms), `it took ${took} ms`); await p.waitForTimeout(Number(sec) * 1000);
      const drift = await p.evaluate(async () => { const v = []; for (let i = 0; i < 8; i++) { const m = document.body.innerText.match(/drift: +([+-]?\d+)ms/); if (m) v.push(Number(m[1])); await new Promise((ok) => setTimeout(ok, 250)); } return v.sort((x, y) => x - y)[v.length >> 1]; });
      assert(drift !== undefined && Math.abs(drift) <= (ctx.audioElement ? 45 : 30), `off by ${drift} ms\n` + log().slice(-900));
    } },
  { doc: 'phone 1 opens the viewer page, recording what it plays   (every later piece of a song comes 3 s late, so the joins are heard while it plays)', re: /^phone (\w+) opens the viewer page, recording what it plays$/i,
    browser: true,
    fn: async (ctx, phone) => {
      await openPhone(ctx, phone, ''); const p = pageOf(ctx, 'phone ' + phone); ctx.asked = [];
      await p.addInitScript(() => {
        const rec = window.__rec = { data: [], rate: 0 }, connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (to, ...x) {
          if (to === this.context.destination && !(this instanceof AudioWorkletNode) && !(this.context instanceof OfflineAudioContext)) {
            const c = this.context, from = this;     // in the audio thread, so a busy page can't lose a block
            c.__tap = c.__tap || c.audioWorklet.addModule(URL.createObjectURL(new Blob(["registerProcessor('rec', class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(4096); this.n = 0; } process(i) { const x = i[0][0]; for (let k = 0; k < 128; k++) this.b[this.n++] = x ? x[k] : 0; if (this.n === 4096) { this.port.postMessage(this.b); this.n = 0; } return true; } });"], { type: 'text/javascript' }))).then(() => { const t = new AudioWorkletNode(c, 'rec'); rec.rate = c.sampleRate; rec.data = []; t.port.onmessage = (e) => rec.data.push(e.data); connect.call(t, c.destination); return t; });
            c.__tap.then((t) => connect.call(from, t));
          }
          return connect.call(this, to, ...x);
        };
      });
      if (ctx.saysDelay) await p.addInitScript((ms) => { Object.defineProperty(AudioContext.prototype, 'outputLatency', { get: () => ms / 1000 }); }, ctx.saysDelay);
      if (ctx.oldSafari) await p.addInitScript((mode) => {
        const real = BaseAudioContext.prototype.decodeAudioData;
        BaseAudioContext.prototype.decodeAudioData = function (buf, ok, no) {
          const u = new Uint8Array(buf), is = (...b) => b.every((v, i) => u[i] === v);
          if (is(0x4f, 0x67, 0x67, 0x53)) { const e = new DOMException('Unable to decode audio data', 'EncodingError'); if (no) no(e); return Promise.reject(e); }
          if (mode === 2 && is(0x1a, 0x45, 0xdf, 0xa3)) {      // no delay in the file: Chrome then leaves the start in, too
            for (let i = 0; i < 400; i++) {
              if (u[i] === 0x56 && u[i + 1] === 0xaa && u[i + 2] === 0x84) u.fill(0, i + 3, i + 7);
              if (u[i] === 0x4f && u[i + 1] === 0x70 && u[i + 2] === 0x75 && u[i + 3] === 0x73 && u[i + 4] === 0x48) u.fill(0, i + 10, i + 12);
            }
          }
          return real.call(this, buf, ok, no);
        };
      }, ctx.oldSafari);
      await p.route('**/api/audio-stream/**', async (route) => { const u = new URL(route.request().url()); const had = ctx.hadPiece = ctx.hadPiece || new Set(), nm = u.pathname; if (u.searchParams.get('for') && had.has(nm) && !ctx.cell && !u.searchParams.get('again')) await new Promise((ok) => setTimeout(ok, 3000)); had.add(nm); if (ctx.stuckPiece && !u.searchParams.get('again')) { ctx.stuckPiece = false; ctx.pieceStuck = true; return; } await route.continue().catch(() => {}); });
      p.on('response', (r) => { if (r.url().includes('/api/audio-stream/')) ctx.asked.push({ q: new URL(r.url()).search, name: decodeURIComponent(new URL(r.url()).pathname.split('/').pop()).replace(/\.sp\.\w+$/, ''), type: r.headers()['content-type'] || '', at: Date.now() }); });
      if (ctx.cell) await (await p.context().newCDPSession(p)).send('Network.emulateNetworkConditions', { offline: false, latency: ctx.cell.ms, downloadThroughput: ctx.cell.mbps * 125000, uploadThroughput: 250000 });
      if (ctx.liveLate) await p.addInitScript((ms) => { let io; const late = (...a) => { const s = io(...a, { autoConnect: false }); setTimeout(() => s.connect(), ms); return s; }; Object.defineProperty(window, 'io', { get: () => io && late, set: (v) => { io = v; } }); }, ctx.liveLate);
      if (ctx.audioElement) await p.addInitScript(() => { const A = window.Audio; window.__els = []; window.Audio = function (...a) { const e = new A(...a); window.__els.push(e); return e; }; window.Audio.prototype = A.prototype; });
      if (ctx.audioElement) await p.goto(ctx.sp.base + '/?ffout=1'); else await p.reload();
    } },
  { doc: 'phone 1 plays "A" without a gap, bump or click for N s   (the recording, from 4 s after its first sound)', re: new RegExp(`^phone (\\w+) plays ${q} without a gap, bump or click for (\\d+) s$`, 'i'),
    fn: async (ctx, phone, name, sec) => {
      const p = pageOf(ctx, 'phone ' + phone); await p.waitForTimeout((Number(sec) + 6) * 1000);
      const check = () => p.evaluate(([hz, sec]) => {
        const { data, rate } = window.__rec, n = data.length * 4096, x = new Float32Array(n); data.forEach((d, i) => x.set(d, i * 4096));
        const a = x.findIndex((v) => Math.abs(v) > 0.1); if (a < 0) return { silent: true, n };
        const from = a + 4 * rate, to = Math.min(n, from + sec * rate), win = Math.round(rate / 40), w = 2 * Math.cos(2 * Math.PI * hz / rate); let lo = 9, hi = 0, click = 0, where = 0;
        for (let i = from; i + win < to; i += win) { let e = 0; for (let k = 0; k < win; k++) e += x[i + k] ** 2; const v = Math.sqrt(2 * e / win); lo = Math.min(lo, v); hi = Math.max(hi, v); }
        for (let i = from + 1; i < to - 1; i++) { const c = Math.abs(x[i + 1] + x[i - 1] - w * x[i]); if (c > click) { click = c; where = (i - a) / rate; } }
        return { heard: (to - from) / rate, lo, hi, click, where };
      }, [name === 'Alpha' ? 440 : 660, Number(sec)]);
      let r = await check();
      // A busy test machine holds the page up, the player then steps back into
      // time, and that step is a bump it's meant to make. Only then: listen
      // once more, from here. Without such a step a bump is a fault.
      const steps = () => ctx.phoneLogs[phone].filter((l) => /crossfade correction|element jump/.test(l)).length;
      if (!r.silent && r.lo <= r.hi * 0.96 && steps() > 0) {
        const had = steps(); console.log('    the player stepped back into time during the recording; listening once more');
        await p.evaluate(() => { window.__rec.data = []; }); await p.waitForTimeout((Number(sec) + 6) * 1000);
        r = await check(); r.stepsAgain = steps() - had;
      }
      ctx.recorded = r;
      assert(!r.silent && r.heard >= Number(sec) - 1, 'not enough sound: ' + JSON.stringify(r) + ' ' + ctx.phoneLogs[phone].slice(-15).join(' / '));
      assert(r.lo > r.hi * 0.96, 'a gap or a bump: ' + JSON.stringify(r)); assert(r.click < r.hi * 0.01, 'a click: ' + JSON.stringify(r));
    } },
  { doc: 'phone 1 listens until it has all of "B", then reloads and listens again: nothing of "B" is downloaded twice, and little of "A"', re: new RegExp(`^phone (\\w+) listens until it has all of ${q}, then reloads and listens again: nothing of ${q} is downloaded twice, and little of ${q}$`, 'i'),
    browser: true,
    fn: async (ctx, phone, next, _n, now) => {
      const p = pageOf(ctx, 'phone ' + phone);
      const got = () => p.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('/api/audio-stream/')).map((r) => ({ u: r.name, song: decodeURIComponent(new URL(r.name).pathname.split('/').pop()).replace(/\.sp\.\w+$/, ''), net: r.transferSize, size: r.encodedBodySize })));
      const sum = (l, n, k) => l.filter((r) => r.song === n).reduce((t, r) => t + r[k], 0);
      const listen = async () => {
        await p.waitForTimeout(2500); await p.click('#of-listen-btn');
        let was = -1, still = 0;
        return eventually(async () => { const l = await got(), n = l.filter((r) => r.song === next).length; still = n && n === was ? still + 1 : 0; was = n; assert(still >= 12, `${n} pieces of the next song so far`); return l; }, { timeout: 60000 });
      };
      const first = await listen(); await p.reload(); const second = await listen();
      const say = JSON.stringify({ first: [sum(first, now, 'net'), sum(first, next, 'net')], second: [sum(second, now, 'net'), sum(second, next, 'net')], pieces: second.map((r) => r.u.split('/').pop() + ' ' + r.net) });
      if (process.env.SP_SAY) console.log('    ' + say);
      for (const r of [...first, ...second]) assert(/\.sp\.(mp3|ogg|webm)\?.*fix=1/.test(r.u), 'not a fixed piece: ' + r.u);
      // What a CDN needs to keep a piece: no cookie, and a long life.
      const h = (await fetch(second[0].u)).headers;
      assert(/max-age=2592000/.test(h.get('cache-control')) && !h.get('set-cookie') && /X-Audio/i.test([...h.keys()].join()), JSON.stringify([...h]));
      assert(sum(first, next, 'net') > 50000, say);
      assert(sum(second, next, 'net') < 5000, say);
      assert(sum(second, now, 'net') < sum(first, now, 'net') / 2, say);
    } },
  { doc: 'phone 1 got "A" in pieces | whole, as MP3 | Opus', re: new RegExp(`^phone (\\w+) got ${q} (in pieces|whole|as before), as (mp3|opus)$`, 'i'),
    fn: async (ctx, phone, name, how, type) => {
      const got = ctx.asked.filter((x) => x.name === name); assert(got.length, 'it never asked: ' + JSON.stringify(ctx.asked));
      assert(how === 'in pieces' ? got.filter((x) => /for=/.test(x.q)).length >= 2 : got.every((x) => !/for=/.test(x.q)), JSON.stringify(got));
      assert(got.every((x) => x.type.includes(/opus/i.test(type) ? 'opus' : 'mpeg')), JSON.stringify(got));
      if (how === 'as before') assert(got.every((x) => !/fmt=|for=/.test(x.q)), JSON.stringify(got));
    } },
  { doc: 'phone 1\'s debug overlay says "text"   (?debug=1, or the switch on Settings, Debug)', re: new RegExp(`^phone (\\w+)'s debug overlay says ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => { const t = await pageOf(ctx, 'phone ' + phone).evaluate(() => document.body.innerText); assert(t.includes(text), (t.match(/song file:.*/) || ['no song file line'])[0]); }, { timeout: 15000 }) },
  { doc: 'every song has a smaller copy, and the songs are unchanged', re: /^every song has a smaller copy, and the songs are unchanged$/i,
    fn: async (ctx) => {
      await admin(ctx, 'POST', '/audio-small/check');
      const s = await eventually(async () => { const d = await adminOk(ctx, 'GET', '/audio-small'); assert(d.on && d.ready >= 2 && d.ready === d.songs, JSON.stringify(d)); return d; }, { timeout: 40000 });
      void s; for (const m of Object.values(ctx.mp3s)) assert(require('fs').readFileSync(require('path').join(ctx.sp.dir, 'app', 'data', 'audio-cache', m.hash + '.bin')).equals(m.mp3), 'a song changed');
    } },
  { doc: 'the admin turns off smaller songs and deletes the copies   (the button on Settings, Audio)', re: /^the admin turns off smaller songs and deletes the copies$/i,
    fn: async (ctx) => {
      const p = await openAdmin(ctx, 'settings'); await p.evaluate(() => { const b = document.getElementById('spSmallAudioDelete'); for (let e = b; e; e = e.parentElement) if (getComputedStyle(e).display === 'none') e.style.display = 'block'; window.spSmallAudio.show(); });
      await p.locator('#spSmallAudioDelete').waitFor(); await eventually(async () => assert(/songs/.test(await p.innerText('#spSmallAudioStatus')), 'no status'));
      await p.locator('#spSmallAudioDelete').click(); await p.locator('#spSmallAudioDelete').waitFor({ state: 'hidden' });
      const d = await adminOk(ctx, 'GET', '/audio-small'); assert(!d.on && d.ready === 0, JSON.stringify(d)); assert(!await p.isChecked('#cfg_audio_small'), 'the switch is still on');
      assert(!require('fs').readdirSync(require('path').join(ctx.sp.dir, 'app', 'data', 'audio-small')).length, 'copies left');
    } },
  { doc: 'the show player moves on to "B" live   (phones only hear it from the live position at first)',
    re: new RegExp(`^the show player moves on to ${q} live$`, 'i'),
    fn: async (ctx, name) => { ctx.live.song = name; ctx.live.at = Date.now(); setTimeout(() => { ctx.live.reported = name; ctx.player.play(name).catch(() => {}); }, 1000); } },
  { doc: 'phone 1\'s screen goes off   (timers then run once a second at most, like in a browser in the background)', re: /^phone (\w+)'s screen goes off$/i, browser: true,
    fn: async (ctx, phone) => {
      await pageOf(ctx, 'phone ' + phone).evaluate(() => {
        Object.defineProperty(document, 'hidden', { get: () => true }); Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));
        const t = window.setTimeout, i = window.setInterval; window.setTimeout = (f, ms, ...a) => t(f, Math.max(1000, ms || 0), ...a); window.setInterval = (f, ms, ...a) => i(f, Math.max(1000, ms || 0), ...a);
      });
    } },
  { doc: 'the show player repeats "A" N times, straight away | N ms after it ends[, saying nothing in between], and phone 1 hears it again each time within N s   (skips to near its end first)',
    re: new RegExp(`^the show player repeats ${q} (\\d+) times, (straight away|(\\d+) ms after it ends(?:, saying nothing in between)?), and phone (\\w+) hears it again each time within (\\d+) s$`, 'i'), browser: true,
    fn: async (ctx, name, times, how, gap, phone, within) => {
      const p = pageOf(ctx, 'phone ' + phone), l = ctx.live, file = name + (l.ext || '.wav'), dur = l.ext ? 120 : 60, wait = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
      const tell = (m) => { for (const c of l.wss.clients) c.send(JSON.stringify(Object.assign({ type: 'position', filename: file, serverTimestamp: Date.now() }, m))); };
      // Where the song is, and whether there's really sound: a player can run along in silence.
      const heard = () => p.evaluate(async () => {
        if (window.__els) {
          const e = window.__els.filter((x) => !x.loop && !x.paused && !x.ended && x.volume > 0.5).pop(); if (!e) return null;
          const all = window.__wavs = window.__wavs || {}, d = all[e.src] = all[e.src] || await fetch(e.src).then((x) => x.arrayBuffer()).catch(() => null); if (!d) return { sec: e.currentTime, loud: -1 };
          const v = new DataView(d), at = Math.floor(e.currentTime * v.getUint32(24, true)) * v.getUint16(32, true) + 44; let m = 0;
          for (let k = 0; k < 2000 && at + k * 2 + 1 < d.byteLength; k++) m = Math.max(m, Math.abs(v.getInt16(at + k * 2, true)) / 32768);
          return { sec: e.currentTime, loud: m };
        }
        const h = window.__spListenPos && window.__spListenPos(); if (!h) return null;
        const last = window.__rec.data.slice(-1)[0]; return { sec: h.sec, loud: last ? last.reduce((m, x) => Math.max(m, Math.abs(x)), 0) : 0 };
      }), pos = (h) => (h && h.loud > 0.1 ? h.sec : null), slow = [], quiet = /saying nothing/.test(how);
      for (let i = 0; i < Number(times); i++) {
        l.at = Date.now() - (dur - (quiet ? 18 : 8)) * 1000;
        await wait(l.at + dur * 1000 - Date.now());
        if (quiet) await wait(Number(gap)); else if (gap) { l.song = null; tell({ playing: false, positionSec: 0 }); await wait(Number(gap)); }
        l.at = Date.now(); l.song = name; tell({ playing: true, positionSec: 0 });
        ctx.player.play(name).catch(() => {});
        const t0 = Date.now(); let ok = null, last;
        while (Date.now() - t0 < 25000 && ok === null) { last = await heard(); const h = pos(last); if (typeof h === 'number' && Math.abs(h - (Date.now() - l.at) / 1000) < 0.6) ok = Date.now() - t0; else await wait(50); }
        slow.push(ok === null ? 'never ' + JSON.stringify(last) : ok);
        await wait(3000);
      }
      if (process.env.SP_SAY) console.log('    heard again after (ms): ' + slow.join(', '));
      assert(slow.every((x) => typeof x === 'number' && x <= Number(within) * 1000), 'heard again after (ms): ' + slow.join(', ') + ' · ' + ctx.phoneLogs[phone].slice(-25).join(' / '));
    } },
  { doc: 'the live position stops coming   (the connection to the show player is lost)',
    re: /^the live position stops coming$/i,
    fn: async (ctx) => { ctx.live.song = null; } },
  { doc: 'phone 1 asks what\'s playing between N and M times in 12 seconds',
    re: /^phone (\w+) asks what's playing between (\d+) and (\d+) times in 12 seconds$/i,
    fn: async (ctx, phone, lo, hi) => {
      const p = pageOf(ctx, 'phone ' + phone);
      let n = 0; const count = (r) => { if (r.url().includes('/api/now-playing-audio')) n++; };
      p.on('request', count); await p.waitForTimeout(12000); p.off('request', count);
      assert(n >= Number(lo) && n <= Number(hi), `it asked ${n} times`);
    } },
  { doc: 'phone 1 gets the song list again at most N time(s) in 10 seconds   (the rest of the answers are short)',
    re: /^phone (\w+) gets the song list again at most (\d+) times? in 10 seconds$/i,
    fn: async (ctx, phone, max) => {
      const p = pageOf(ctx, 'phone ' + phone);
      const got = []; const see = (r) => { if (r.url().includes('/api/state')) got.push(r.text().catch(() => '')); };
      p.on('response', see); await p.waitForTimeout(10000); p.off('response', see);
      const all = (await Promise.all(got)).filter(Boolean).map(t => JSON.parse(t));
      assert(all.length >= 3, `only ${all.length} answers`);
      const full = all.filter(d => d.sequences).length;
      assert(full <= Number(max), `${full} of ${all.length} answers had the song list`);
    } },
  { doc: 'phone 1 is hearing "B" within N seconds   (its sound, not just the title)',
    re: new RegExp(`^phone (\\w+) is hearing ${q} within (\\d+) seconds$`, 'i'),
    fn: async (ctx, phone, name, sec) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await eventually(async () => {
        const got = await p.evaluate(() => ({ title: document.getElementById('of-listen-title').textContent, pos: window.__spListenPos ? window.__spListenPos() : null }));
        assert(got.title === name && got.pos, JSON.stringify(got));
      }, { timeout: Number(sec) * 1000 });
    } },
  { doc: 'on the night 364 night(s) ago, N phones listened from "19:00" to "19:30"   (already over)',
    re: new RegExp(`^on the night (\\d+) nights? ago, (\\d+) phones listened from ${q} to ${q}$`, 'i'),
    fn: async (ctx, n, count, a, b) => {
      await adminOk(ctx, 'GET', '/stats/listening'); // makes sure the table is there
      const date = nightDate(ctx, n);
      const ms = (hm) => Date.parse(nightTimeSql(ctx, date, hm).replace(' ', 'T') + 'Z');
      const ins = ctx.sp.db.prepare("INSERT INTO listen_visits (night, key, started_ms, ended_ms, device, heard, could) VALUES (?, ?, ?, ?, 'iPhone, Safari', 1, 1)");
      for (let i = 0; i < Number(count); i++) ins.run(date, 'test-' + i, ms(a), ms(b));
    } },
  { doc: 'N of those phones left at "19:10"   (from the step above)',
    re: new RegExp(`^(\\d+) of those phones left at ${q}$`, 'i'),
    fn: async (ctx, n, hm) => {
      const { night } = ctx.sp.db.prepare("SELECT night FROM listen_visits WHERE key LIKE 'test-%' ORDER BY id DESC LIMIT 1").get();
      for (let i = 0; i < Number(n); i++) ctx.sp.db.prepare('UPDATE listen_visits SET ended_ms = ? WHERE night = ? AND key = ?').run(Date.parse(nightTimeSql(ctx, night, hm).replace(' ', 'T') + 'Z'), night, 'test-' + i);
    } },
  { doc: '"A" played on the night 1 night(s) ago at "19:05" for 10 minutes',
    re: new RegExp(`^${q} played on the night (\\d+) nights? ago at ${q} for (\\d+) minutes$`, 'i'),
    fn: async (ctx, name, n, hm, min) => {
      ctx.sp.db.prepare('UPDATE sequences SET duration_seconds = ? WHERE name = ?').run(Number(min) * 60, name);
      ctx.sp.db.prepare("INSERT INTO play_history (sequence_name, played_at, source) VALUES (?, ?, 'schedule')").run(name, nightTimeSql(ctx, nightDate(ctx, n), hm));
    } },
  { doc: 'for "A" on the night 1 night(s) ago, 4 phones were there, 0 joined and 1 left',
    re: new RegExp(`^for ${q} on the night (\\d+) nights? ago, (\\d+) phones were there, (\\d+) joined and (\\d+) left$`, 'i'),
    fn: async (ctx, name, n, there, joined, left) => {
      const d = await adminOk(ctx, 'GET', '/stats/listening?night=' + nightDate(ctx, n));
      const s = d.songs.find(x => x.title === name);
      assert(s, `songs: ${d.songs.map(x => x.title).join(', ') || 'none'}`);
      assert(s.there === Number(there) && s.joined === Number(joined) && s.left === Number(left), `${s.there} there, ${s.joined} joined, ${s.left} left`);
    } },
  { doc: 'tonight\'s listeners compared with last year show N phones then',
    re: /^tonight's listeners compared with last year show (\d+) phones then$/i,
    fn: async (ctx, n) => {
      const d = await adminOk(ctx, 'GET', '/stats/listening?against=year');
      assert(d.other && d.other.night === nightDate(ctx, 364), `compared with ${d.other && d.other.night}`);
      assert(d.other.phones === Number(n) && d.other.peak === Number(n), `${d.other.phones} phones, ${d.other.peak} at once`);
      assert(new Date(d.other.night).getUTCDay() === new Date(d.night).getUTCDay(), 'not the same weekday');
    } },
  { doc: 'the Listeners tab counts N phone(s) tapping Listen and M hearing the show',
    re: /^the listeners tab counts (\d+) phones? tapping listen and (\d+) hearing the show$/i,
    fn: async (ctx, tapped, heard) => eventually(async () => {
      const f = (await adminOk(ctx, 'GET', '/stats/listening')).funnel;
      assert(f.tapped === Number(tapped) && f.heard === Number(heard), JSON.stringify(f));
    }) },
  { doc: 'the Listeners tab shows N phone(s) there now, the first a "iPhone, Safari" with 1 song',
    re: new RegExp(`^the listeners tab shows (\\d+) phones? there now(?:, the first (?:an? )?${q} with (\\d+) songs?)?$`, 'i'),
    fn: async (ctx, n, dev, songs) => eventually(async () => {
      const l = (await adminOk(ctx, 'GET', '/stats/listening')).live;
      assert(l.length === Number(n), `${l.length} phones: ${l.map(x => x.model).join('; ')}`);
      const name = l[0] && [l[0].model, l[0].system, l[0].browser + (l[0].version ? ' ' + l[0].version : '')].filter(Boolean).join(', ');
      if (dev) assert(name === dev && l[0].songs.length === Number(songs), `${name}, ${l[0].songs.length} songs`);
    }) },
  { doc: 'the admin points at "A" in the listeners chart',
    re: new RegExp(`^the admin points at ${q} in the listeners chart$`, 'i'),
    browser: true,
    fn: async (ctx, name) => { await pageOf(ctx, 'admin').locator(`.ls-bar[aria-label^="${name},"]`).first().hover({ timeout: 8000 }); } },
  { doc: 'the admin clicks the number of phones listening on the Dashboard',
    re: /^the admin clicks the number of phones listening$/i,
    browser: true,
    fn: async (ctx) => { await pageOf(ctx, 'admin').locator('#headerListenerCount').click({ timeout: 8000 }); } },
  { doc: 'the admin picks the night N night(s) ago on the Listeners tab',
    re: /^the admin picks the night (\d+) nights? ago on the listeners tab$/i,
    browser: true,
    fn: async (ctx, n) => { await pageOf(ctx, 'admin').selectOption('#listenNight', nightDate(ctx, n)); } },

  // ===== Requests and votes that went through (beta.80) =====
  { doc: 'the Stats page counts N of M request(s) | vote(s) as gone through',
    re: /^the stats page counts (\d+) of (\d+) (request|vote)s? as gone through$/i,
    fn: async (ctx, ok, tried, kind) => eventually(async () => {
      const p = (await adminOk(ctx, 'GET', '/stats/outcomes'))[kind.toLowerCase() + 's'];
      assert(p.ok === Number(ok) && p.tried === Number(tried), `${p.ok} of ${p.tried} ${kind}s: ${JSON.stringify(p.reasons.map(r => [r.reason, r.n]))}`);
    }) },
  { doc: 'the Stats page gives "Queue was full" as the reason for N request(s) | vote(s)',
    re: new RegExp(`^the stats page gives ${q} as the reason for (\\d+) (request|vote)s?$`, 'i'),
    fn: async (ctx, label, n, kind) => eventually(async () => {
      const p = (await adminOk(ctx, 'GET', '/stats/outcomes'))[kind.toLowerCase() + 's'];
      const r = p.reasons.find(x => x.label.replace(/’/g, "'") === label); // scenario files get straight apostrophes
      assert((r ? r.n : 0) === Number(n), `reasons: ${JSON.stringify(p.reasons.map(x => [x.label, x.n]))}`);
    }) },

  // ===== Send to support (master.15) =====
  { doc: 'the show is called "Name" at 36.1, -94.1 with its show player at "10.1.2.3"   (private details the support report must leave out)',
    re: new RegExp(`^the show is called ${q} at (-?[0-9.]+), (-?[0-9.]+) with its show player at ${q}$`, 'i'),
    fn: async (ctx, name, lat, lng, host) => {
      ctx.sp.db.prepare('UPDATE config SET show_name = ?, show_latitude = ?, show_longitude = ?, plugin_fpp_host = ? WHERE id = 1')
        .run(name, Number(lat), Number(lng), host);
    } },
  { doc: 'the show town is "Town", its listing spot is 36.09, -93.74 and its location code is "4821"',
    re: new RegExp(`^the show town is ${q}, its listing spot is (-?[0-9.]+), (-?[0-9.]+) and its location code is ${q}$`, 'i'),
    fn: async (ctx, town, lat, lng, code) => {
      ctx.sp.db.prepare('UPDATE config SET app_listing_town = ?, show_country_coords = ?, location_code = ? WHERE id = 1')
        .run(town, `${lat},${lng}`, code);
    } },
  { doc: 'the Show Display and the Virtual Show have link keys "A" and "B"', re: new RegExp(`^the Show Display and the Virtual Show have link keys ${q} and ${q}$`, 'i'),
    fn: async (ctx, a, b) => {
      const row = ctx.sp.db.prepare('SELECT display_settings, virtual_settings FROM config WHERE id = 1').get() || {};
      const d = JSON.parse(row.display_settings || '{}'), v = JSON.parse(row.virtual_settings || '{}');
      ctx.sp.db.prepare('UPDATE config SET display_settings = ?, virtual_settings = ? WHERE id = 1').run(JSON.stringify({ ...d, key: a }), JSON.stringify({ ...v, key: b }));
    } },
  { doc: 'the support report is made   (Settings → Debug → See what will be sent)',
    re: /^the support report is made$/i,
    fn: async (ctx) => {
      const r = await fetch(ctx.sp.base + '/api/admin/support/preview', { headers: { cookie: ctx.sp.adminCookie } });
      assert(r.status === 200, `support preview → HTTP ${r.status}`);
      ctx.supportReport = await r.text();
    } },
  { doc: 'the support report has "text" | the support report has no "text" | the support report has no show token',
    re: new RegExp(`^the support report has (no )?(?:${q}|(show token))$`, 'i'),
    fn: async (ctx, no, text, token) => {
      const want = token ? ctx.sp.showToken : text;
      assert(ctx.supportReport, 'make the support report first');
      const has = ctx.supportReport.includes(want);
      assert(no ? !has : has, no ? `the support report contains "${token ? 'the show token' : want}"` : `the support report doesn't contain "${want}"`);
    } },

  // ===== Show player (FPP or another show player) =====
  { doc: 'the mode is Voting | Jukebox | Race | Listen only | Off   (set by the show player, like an FPP command)',
    re: /^the mode is (voting|jukebox|race|listen only|off)$/i,
    fn: async (ctx, m) => { await ctx.player.setMode(mode(m)); } },
  { doc: 'the show player switches to Voting | Jukebox | Race | Listen only | Off | On',
    re: /^the show player switches (?:to |viewer control )?(voting|jukebox|race|listen only|off|on)(?: mode)?$/i,
    fn: async (ctx, m) => { await ctx.player.setMode(mode(m)); } },
  { doc: 'the show player gets Voting | Jukebox | Race ready without turning viewer control on   (Set Viewer Mode, "Keep it off")',
    re: /^the show player gets (voting|jukebox|race) ready without turning viewer control on$/i,
    fn: async (ctx, m) => { const r = await ctx.player.call('POST', '/viewer-mode', { mode: mode(m), keepOff: true }); assert(r && r.ok, JSON.stringify(r)); } },
  { doc: 'the show player plays "A"',
    re: new RegExp(`^the show player (?:plays|starts) ${q}$`, 'i'),
    fn: async (ctx, name) => { await ctx.player.play(name); } },
  { doc: 'the song ends   (the show player plays whatever ShowPilot asks for, else the next song)',
    re: /^the song ends$/i,
    fn: async (ctx) => { ctx.last.played = await ctx.player.playNext(); } },
  { doc: 'the show player takes every waiting request   (into its own queue, like the FPP plugin near the end of a song)',
    re: /^the show player takes every waiting request$/i,
    fn: async (ctx) => { ctx.last.taken = await ctx.player.takeAll(); } },
  { doc: 'the show player checks the mode [with peek]   (the plugin\'s once-a-minute check; without peek it ignores everything but the mode)',
    re: /^the show player checks the mode( with peek)?$/i,
    fn: async (ctx, peek) => { await ctx.player.checkMode({ peek: !!peek }); } },
  { doc: 'the mode check tells the show player requests come one at a time   (peek: true; plugin 0.14.21+ relies on it)',
    re: /^the mode check tells the show player requests come one at a time$/i,
    fn: async (ctx) => { assert(ctx.player.lastModeCheck && ctx.player.lastModeCheck.peek === true, `the mode check answered ${JSON.stringify(ctx.player.lastModeCheck)}`); } },
  { doc: 'nothing has been handed to the show player',
    re: /^nothing has been handed to the show player$/i,
    fn: async (ctx) => {
      const n = ctx.sp.db.prepare('SELECT COUNT(*) AS n FROM jukebox_queue WHERE handed_off_at IS NOT NULL').get().n;
      assert(n === 0, `${n} request(s) were handed to the show player`);
    } },
  { doc: '"A" is N seconds long   (its length, as the show player syncs it)',
    re: new RegExp(`^${q} is (\\d+) seconds long$`, 'i'),
    fn: async (ctx, name, n) => { ctx.sp.db.prepare('UPDATE sequences SET duration_seconds = ? WHERE name = ?').run(Number(n), name); } },
  { doc: '"A" has been playing for N seconds   (moves its start time back)',
    re: new RegExp(`^${q} has been playing for (\\d+) seconds$`, 'i'),
    fn: async (ctx, name, n) => {
      const at = new Date(Date.now() - Number(n) * 1000).toISOString().replace('T', ' ').replace('Z', '');
      ctx.sp.db.prepare('UPDATE now_playing SET started_at = ? WHERE id = 1 AND sequence_name = ?').run(at, name);
    } },
  { doc: 'the show player reports "A" at N seconds   (its playback position)',
    re: new RegExp(`^the show player reports ${q} at ([\\d.]+) seconds$`, 'i'),
    fn: async (ctx, name, s) => { ctx.last.positionAnswer = await ctx.player.reportPosition(name, Number(s)); } },
  { doc: 'the show player carries on with "A" at N seconds   (a song resuming part-way, e.g. after a PSA cut in)',
    re: new RegExp(`^the show player carries on with ${q} at ([\\d.]+) seconds$`, 'i'),
    fn: async (ctx, name, s) => { ctx.player.playing = name; await ctx.player.call('POST', '/playing', { sequence: name, seconds_played: Number(s) }); } },
  { doc: 'the song shows N seconds played   (within 2 s, from the viewer state)',
    re: /^the song shows (\d+) seconds played$/i,
    fn: async (ctx, n) => eventually(async () => {
      const st = await state(ctx);
      const el = (Date.now() - Date.parse(st.nowPlayingStartedAtIso)) / 1000;
      assert(Math.abs(el - Number(n)) <= 2, `the song shows ${el.toFixed(1)} s played, expected about ${n}`);
    }) },
  { doc: 'the show player\'s own queue is "A" and "B"',
    re: new RegExp(`^the show player's own queue is ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const want = names(list);
      assert(JSON.stringify(ctx.player.queue) === JSON.stringify(want), `the show player's queue is [${ctx.player.queue.join(', ')}], expected [${want.join(', ')}]`);
    } },
  { doc: 'the show player clears the queue   (the "Clear Queue" FPP command)',
    re: /^the show player clears the queue$/i,
    fn: async (ctx) => { ctx.last.cleared = await ctx.player.clearQueue(); } },
  { doc: 'the show player sets the viewer page to "Name"   (the "Set Viewer Page" command)',
    re: new RegExp(`^the show player sets the viewer page to ${q}$`, 'i'),
    fn: async (ctx, name) => {
      try { ctx.last.result = { ok: true, body: await ctx.player.setViewerPage(name) }; }
      catch (e) { ctx.last.result = { ok: false, error: e.message }; }
    } },
  // ---- Home Assistant (v0.33.288-beta.22, lib/integrations.js) ----
  { doc: 'Home Assistant is connected   (a key made in Settings → Home Assistant)',
    re: /^home assistant is connected$/i,
    fn: async (ctx) => {
      ctx.haKey = await adminOk(ctx, 'POST', '/integrations/keys', { name: 'Test HA' });
      assert(/^sph_/.test(ctx.haKey.key), 'no key came back');
      assert(!JSON.stringify(ctx.sp.db.prepare('SELECT * FROM integration_keys').all()).includes(ctx.haKey.key), 'the key itself is stored');
    } },
  { doc: 'Home Assistant sees "Alpha" playing and "Bravo" up next',
    re: new RegExp(`^home assistant sees ${q} playing and ${q} up next$`, 'i'),
    fn: async (ctx, now, next) => eventually(async () => {
      const s = (await ha(ctx, 'GET', '/state')).body;
      assert(s.playing && s.nowPlaying.title === now, `it sees ${JSON.stringify(s.nowPlaying)}`);
      assert(s.upNext && s.upNext.title === next, `up next is ${JSON.stringify(s.upNext)}`);
    }) },
  { doc: 'Home Assistant sees nothing playing',
    re: /^home assistant sees nothing playing$/i,
    fn: async (ctx) => eventually(async () => {
      const s = (await ha(ctx, 'GET', '/state')).body;
      assert(!s.playing && !s.nowPlaying && !s.upNext, JSON.stringify(s).slice(0, 200));
    }) },
  { doc: 'Home Assistant and the Dashboard both see 2 viewers',
    re: /^home assistant and the dashboard both see (\d+) viewers?$/i,
    fn: async (ctx, n) => eventually(async () => {
      const s = (await ha(ctx, 'GET', '/state')).body;
      const d = await adminOk(ctx, 'GET', '/stats');
      assert(s.viewers === Number(n) && d.activeViewers === Number(n), `Home Assistant ${s.viewers}, Dashboard ${d.activeViewers}`);
    }) },
  { doc: 'a viewer who left 10 minutes ago is cleaned up, and the others stay',
    re: /^a viewer who left 10 minutes ago is cleaned up, and the others stay$/i,
    timeoutMs: 80000,
    fn: async (ctx) => {
      // The server cleans up once a minute.
      const db = ctx.sp.db;
      const count = () => db.prepare('SELECT COUNT(*) AS n FROM active_viewers').get().n;
      const here = count();
      assert(here > 0, 'nobody is on the page');
      db.prepare("INSERT INTO active_viewers (viewer_token, last_seen) VALUES ('gone', datetime('now', '-10 minutes'))").run();
      const until = Date.now() + 70000;
      while (db.prepare("SELECT 1 FROM active_viewers WHERE viewer_token = 'gone'").get()) {
        assert(Date.now() < until, 'never cleaned up');
        await new Promise(r => setTimeout(r, 50));
      }
      assert(count() === here, `${here} viewers before the cleanup, ${count()} right after`);
    } },
  { doc: 'Home Assistant sees 1 vote and 0 requests waiting',
    re: /^home assistant sees (\d+) votes? and (\d+) requests? waiting$/i,
    fn: async (ctx, votes, waiting) => eventually(async () => {
      const s = (await ha(ctx, 'GET', '/state')).body;
      assert(s.votes === Number(votes) && s.queueLength === Number(waiting), `${s.votes} votes, ${s.queueLength} requests`);
    }) },
  { doc: 'Home Assistant sees the request for "Charlie"',
    re: new RegExp(`^home assistant sees the request for ${q}$`, 'i'),
    fn: async (ctx, name) => eventually(async () => {
      const s = (await ha(ctx, 'GET', '/state')).body;
      assert(s.queueLength === 1 && s.recentRequests.some(r => r.name === name), JSON.stringify(s.recentRequests));
      assert(!/viewer_?token|\bip\b/i.test(JSON.stringify(s)), 'viewer details went out');
    }) },
  { doc: 'Home Assistant waits for a change, and hears within 3 seconds that "Bravo" started',
    re: new RegExp(`^home assistant waits for a change, and hears within (\\d+) seconds that ${q} started$`, 'i'),
    fn: async (ctx, secs, name) => {
      // Nothing changing: the call is held open, then answers with the same status.
      let s = (await ha(ctx, 'GET', '/state')).body;
      const t0 = Date.now();
      const same = (await ha(ctx, 'GET', `/state?rev=${s.rev}&wait=2`)).body;
      assert(Date.now() - t0 > 1500 && same.rev === s.rev, `answered after ${Date.now() - t0} ms, rev ${s.rev} → ${same.rev}`);
      const waiting = ha(ctx, 'GET', `/state?rev=${same.rev}&wait=20`);
      await new Promise(r => setTimeout(r, 300));
      const t1 = Date.now();
      await ctx.player.play(name);
      s = (await waiting).body;
      assert(s.nowPlaying && s.nowPlaying.title === name, JSON.stringify(s.nowPlaying));
      assert(Date.now() - t1 < Number(secs) * 1000, `took ${Date.now() - t1} ms`);
    } },
  { doc: 'Home Assistant sets the viewer page to "Name"',
    re: new RegExp(`^home assistant sets the viewer page to ${q}$`, 'i'),
    fn: async (ctx, name) => {
      const s = (await ha(ctx, 'GET', '/state')).body;
      const pg = s.viewerPages.find(p => p.name === name);
      const r = await ha(ctx, 'POST', '/viewer-page', pg ? { id: pg.id } : { name });
      ctx.last.result = r.status < 400 ? { ok: true, body: r.body } : { ok: false, error: `HTTP ${r.status}: ${r.body.error}` };
    } },
  { doc: 'Home Assistant\'s key is deleted | is refused | can\'t be used for anything else',
    re: /^home assistant's key (is deleted|is refused|can't be used for anything else)$/i,
    fn: async (ctx, what) => {
      if (/deleted/i.test(what)) return void await adminOk(ctx, 'DELETE', '/integrations/keys/' + ctx.haKey.id);
      if (/refused/i.test(what)) {
        for (const [m, u] of [['GET', '/state'], ['POST', '/viewer-page']]) assert((await ha(ctx, m, u, m === 'POST' ? {} : undefined)).status === 401, `${u} still works`);
        return;
      }
      const auth = { authorization: 'Bearer ' + ctx.haKey.key };
      for (const u of ['/api/admin/config', '/api/admin/integrations', '/api/plugin/state', '/api/plugin/health']) {
        const r = await fetch(ctx.sp.base + u, { headers: auth });
        assert(r.status === 401, `${u} answered ${r.status}`);
      }
      const st = await fetch(ctx.sp.base + '/api/integration/state', { headers: { authorization: 'Bearer ' + ctx.sp.showToken } });
      assert(st.status === 401, 'the show token opened the Home Assistant address');
    } },
  { doc: 'the health check says ShowPilot is up and the show player is connected | is not connected',
    re: /^the health check says showpilot is up and the show player is (not )?connected$/i,
    fn: async (ctx, not) => {
      const up = await http(ctx, 'GET', '/health');
      assert(up.status === 200 && up.body.ok === true && Object.keys(up.body).length === 2, JSON.stringify(up));
      const pl = await http(ctx, 'GET', '/health?player=1');
      assert(pl.status === (not ? 503 : 200) && pl.body.showPlayerConnected === !not, JSON.stringify(pl));
    } },
  { doc: 'the admin makes a Home Assistant key called "Porch" on the settings page',
    re: new RegExp(`^the admin makes a home assistant key called ${q} on the settings page$`, 'i'),
    browser: true,
    fn: async (ctx, name) => {
      await openAdmin(ctx, 'settings');
      const p = pageOf(ctx, 'admin');
      await p.evaluate(() => window.switchTab('home-assistant'));
      await p.waitForSelector('#haNoKeys', { timeout: 8000 });
      await p.fill('#haKeyName', name);
      await p.click('#haMake');
      await p.waitForSelector('#haNewKey', { timeout: 8000 });
      const key = (await p.textContent('#haNewKey')).trim();
      assert((await p.textContent('#haKeys')).includes(name), 'the new key is not in the list');
      assert(!/\bnull\b|undefined/.test(await p.innerText('#haRoot')), 'stray text on the page');
      ctx.haKey = { id: ctx.sp.db.prepare('SELECT id FROM integration_keys WHERE name = ?').get(name).id, key };
      assert((await ha(ctx, 'GET', '/state')).status === 200, 'the key shown on the page does not work');
    } },
  { doc: 'the admin deletes the Home Assistant key "Porch" on the settings page',
    re: new RegExp(`^the admin deletes the home assistant key ${q} on the settings page$`, 'i'),
    browser: true,
    fn: async (ctx, name) => {
      const p = pageOf(ctx, 'admin');
      await p.click(`#haKeys tr:has-text("${name}") button`);
      await p.click('.sp-modal-backdrop [data-action="ok"]');
      await p.waitForSelector('#haNoKeys', { timeout: 8000 });
    } },
  { doc: 'the show player is the FPP plugin version "0.14.18"   (its heartbeat)',
    re: new RegExp(`^the show player is the FPP plugin version ${q}$`, 'i'),
    fn: async (ctx, v) => { ctx.last.heartbeat = await ctx.player.heartbeat({ pluginVersion: v }); } },
  { doc: 'FPP checks in through a proxy and says it is at "10.9.9.9"   (a show player answers at 10.9.9.9 only; "through a proxy": not from its own address)',
    re: new RegExp(`^FPP checks in through a proxy and says it is at ${q}$`, 'i'),
    fn: async (ctx, ip) => {
      ctx.sp.playerFiles['/health'] = JSON.stringify({ ok: true, wsClients: 0 });
      await ctx.player.heartbeat({ pluginVersion: '0.14.50', ...(ip.includes(',') ? { lanAddresses: ip.split(', ') } : { lanAddress: ip }) });
    } },
  { doc: 'ShowPilot reaches the show player at "10.9.9.9" | doesn\'t know where the show player is',
    re: new RegExp(`^ShowPilot (?:reaches the show player at ${q}|doesn't know where the show player is)$`, 'i'),
    fn: async (ctx, ip) => {
      const at = () => ctx.sp.db.prepare('SELECT plugin_fpp_host AS h FROM config').get().h || '';
      if (ip) return eventually(async () => assert(at() === ip, `it has "${at()}"`));
      await new Promise(r => setTimeout(r, 1500));
      assert(at() === '', `it has "${at()}"`);
    } },
  { doc: 'the show player is version "player-0.13.6" and says "0.13.7" is the newest   (a non-FPP show player\'s heartbeat)',
    re: new RegExp(`^the show player is version ${q} and says ${q} is the newest$`, 'i'),
    fn: async (ctx, v, latest) => { ctx.last.heartbeat = await ctx.player.heartbeat({ pluginVersion: v, latestVersion: latest }); } },
  { doc: 'the show player is told "0.14.21" is the newest plugin | is told nothing about updates',
    re: new RegExp(`^the show player is (?:told ${q} is the newest plugin|told nothing about updates)$`, 'i'),
    fn: async (ctx, v) => {
      const h = ctx.last.heartbeat || {};
      if (v) assert(h.pluginLatest === v, `the heartbeat answer says the newest plugin is ${h.pluginLatest}`);
      else assert(!('pluginLatest' in h), `the heartbeat answer mentions plugin ${h.pluginLatest}`);
    } },
  { doc: 'ShowPilot "9.9.9" is out   (the newest release the update check finds)',
    re: new RegExp(`^ShowPilot ${q} is out$`, 'i'),
    fn: async (ctx, v) => {
      require('fs').writeFileSync(require('path').join(ctx.sp.app, 'data', 'test-release.json'), JSON.stringify({ stable: v }));
    } },
  { doc: 'ShowPilot has news titled "Come say hello"',
    re: new RegExp(`^ShowPilot has news titled ${q}$`, 'i'),
    fn: async (ctx, v) => {
      require('fs').writeFileSync(require('path').join(ctx.sp.app, 'data', 'test-news.json'), JSON.stringify({ messages: [{ id: 'test-1', title: v, text: 'A message.' }] }));
    } },
  { doc: 'the show player switches the category "Kids" off | on',
    re: new RegExp(`^the show player switches the category ${q} (off|on)$`, 'i'),
    fn: async (ctx, name, onoff) => { await ctx.player.setCategory(name, onoff.toLowerCase() === 'on'); } },

  // ===== Phones (quick, no browser) =====
  { doc: 'phone 1 is at the show | is N miles away [with a rough location]',
    re: /^phone (\w+) is (at the show|([\d.]+) miles? away)( with a rough location)?$/i,
    fn: async (ctx, phone, _w, mi, rough) => {
      const loc = mi ? milesNorth(Number(mi)) : { ...SHOW };
      loc.accuracy = rough ? 6000 : 10;
      ctx.phoneLoc.set(phone, loc);
    } },
  { doc: 'phone 1 is signed in to the admin   (its browser also has the admin session cookie)',
    re: /^phone (\w+) is signed in to the admin$/i,
    fn: async (ctx, phone) => { adminPhones(ctx).add(String(phone)); } },
  { doc: 'phone 1 can listen | can\'t listen   (the check the Listen button makes, with the phone\'s location if it has one)',
    re: /^phone (\w+) (can|can't|cannot) listen$/i,
    fn: async (ctx, phone, can) => {
      const loc = ctx.phoneLoc.get(phone);
      const qs = loc ? `?lat=${encodeURIComponent(loc.lat)}&lng=${encodeURIComponent(loc.lng)}` : '';
      const r = await http(ctx, 'GET', '/api/visual-config' + qs, { cookie: phoneCookie(ctx, phone) });
      assert(r.status === 200 && r.body && typeof r.body.audioGateBlocked === 'boolean', `listen check answered HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
      const want = can.toLowerCase() === 'can';
      assert(r.body.audioGateBlocked === !want, want ? `phone ${phone} was refused: "${r.body.audioGateReason}"` : `phone ${phone} was allowed to listen`);
    } },
  { doc: 'phone 1 votes for "A"',
    re: new RegExp(`^phone (\\w+) votes for ${q}$`, 'i'),
    fn: async (ctx, phone, name) => { ctx.last.answer = await http(ctx, 'POST', '/api/vote', { cookie: phoneCookie(ctx, phone), body: phoneBody(ctx, phone, { sequenceName: name }) }); } },
  { doc: 'N phones vote for "A"',
    re: new RegExp(`^(\\d+) phones vote for ${q}$`, 'i'),
    fn: async (ctx, n, name) => {
      for (let i = 0; i < Number(n); i++) {
        const r = await http(ctx, 'POST', '/api/vote', { cookie: ctx.sp.viewerCookie(`bulk-${name}-${ctx.bulk++}`), body: { sequenceName: name } });
        assert(r.status < 400, `vote ${i + 1} refused: ${JSON.stringify(r.body)}`);
      }
    } },
  { doc: 'N phones tap "A" in the race',
    re: new RegExp(`^(\\d+) phones? taps? ${q} in the race$`, 'i'),
    fn: async (ctx, n, name) => {
      for (let i = 0; i < Number(n); i++) {
        const r = await http(ctx, 'POST', '/api/race/tap', { cookie: ctx.sp.viewerCookie(`race-${name}-${ctx.bulk++}`), body: { sequenceName: name } });
        assert(r.status < 400, `tap ${i + 1} refused: ${JSON.stringify(r.body)}`);
      }
    } },
  { doc: 'phone 1 requests "A"',
    re: new RegExp(`^phone (\\w+) requests ${q}$`, 'i'),
    fn: async (ctx, phone, name) => { ctx.last.answer = await http(ctx, 'POST', '/api/jukebox/add', { cookie: phoneCookie(ctx, phone), body: phoneBody(ctx, phone, { sequenceName: name }) }); } },
  { doc: 'phone 1 removes its request for "A"   (no browser)',
    re: new RegExp(`^phone (\\w+) removes (?:its|their) request for ${q}$`, 'i'),
    fn: async (ctx, phone, name) => {
      ctx.last.answer = await http(ctx, 'POST', '/api/jukebox/cancel', { cookie: ctx.sp.viewerCookie(phone), body: { queueId: requestId(ctx, phone, name) } });
    } },
  { doc: 'phone 1 requests and removes "A" N times   (no browser; the last removal is checked with "it is …")',
    re: new RegExp(`^phone (\\w+) requests and removes ${q} (\\d+) times$`, 'i'),
    fn: async (ctx, phone, name, n) => {
      for (let i = 1; i <= Number(n); i++) {
        const a = await http(ctx, 'POST', '/api/jukebox/add', { cookie: ctx.sp.viewerCookie(phone), body: phoneBody(ctx, phone, { sequenceName: name }) });
        assert(a.status < 400, `request ${i} refused: ${JSON.stringify(a.body)}`);
        ctx.last.answer = await http(ctx, 'POST', '/api/jukebox/cancel', { cookie: ctx.sp.viewerCookie(phone), body: { queueId: requestId(ctx, phone, name) } });
        if (i < Number(n)) assert(ctx.last.answer.status === 200, `removal ${i} refused: ${JSON.stringify(ctx.last.answer.body)}`);
      }
    } },
  { doc: 'phone 2 tries to remove phone 1\'s request for "A"',
    re: new RegExp(`^phone (\\w+) tries to remove phone (\\w+)'s request for ${q}$`, 'i'),
    fn: async (ctx, phone, owner, name) => {
      ctx.last.answer = await http(ctx, 'POST', '/api/jukebox/cancel', { cookie: ctx.sp.viewerCookie(phone), body: { queueId: requestId(ctx, owner, name) } });
    } },
  { doc: 'phone 1 removes its request for "A" just as the show player takes it   (both at the same moment)',
    re: new RegExp(`^phone (\\w+) removes (?:its|their) request for ${q} just as the show player takes it$`, 'i'),
    fn: async (ctx, phone, name) => {
      const id = requestId(ctx, phone, name);
      const [answer, taken] = await Promise.all([
        http(ctx, 'POST', '/api/jukebox/cancel', { cookie: ctx.sp.viewerCookie(phone), body: { queueId: id } }),
        ctx.player.takeAll(),
      ]);
      ctx.last.answer = answer;
      ctx.last.taken = taken;
      ctx.last.raceId = id;
    } },
  { doc: 'the request for "A" was either removed or handed to the show player, never both or neither',
    re: new RegExp(`^the request for ${q} was either removed or handed to the show player, never both or neither$`, 'i'),
    fn: async (ctx, name) => {
      const a = ctx.last.answer;
      const removed = a.status === 200;
      const handed = (ctx.last.taken || []).includes(name);
      const row = ctx.sp.db.prepare('SELECT handed_off_at FROM jukebox_queue WHERE id = ?').get(ctx.last.raceId);
      assert(removed !== handed, `removed: ${removed} (HTTP ${a.status} ${JSON.stringify(a.body)}), handed to the show player: ${handed}`);
      if (removed) assert(!row, 'the request was removed but is still in the queue');
      else {
        assert(a.status === 409 && /already on its way/.test(a.body && a.body.error), `refused with HTTP ${a.status} ${JSON.stringify(a.body)}, expected "already on its way"`);
        assert(row && row.handed_off_at, 'the request was neither removed nor handed over');
      }
    } },
  { doc: 'N phones are listening   (Listen on Phone open)',
    re: /^(\d+) phones? (?:are|is) listening$/i,
    fn: async (ctx, n) => {
      for (let i = 0; i < Number(n); i++) await http(ctx, 'GET', '/api/now-playing-audio', { cookie: ctx.sp.viewerCookie('listener-' + i) });
    } },

  // ===== Visitors page: blocks and the spam guard =====
  { doc: 'the admin blocks phone 1 [for 1 hour | tonight | forever] [from the whole page]',
    re: /^the admin blocks phone (\w+)(?: (?:for )?(1 hour|an hour|tonight|forever))?( from the whole page)?$/i,
    fn: async (ctx, phone, dur, page) => {
      ctx.last.answer = await admin(ctx, 'POST', '/visitors/block', { visitor: visitorKey(ctx, phone), duration: DURATION[(dur || 'tonight').toLowerCase()], scope: page ? 'page' : 'actions' });
      assert(ctx.last.answer.status < 400, `block refused: ${JSON.stringify(ctx.last.answer.body)}`);
    } },
  { doc: 'the admin blocks the IP "203.0.113.0/24" [from the whole page]   ("it is accepted" / "it is refused" check it)',
    re: new RegExp(`^the admin blocks the IP ${q}( from the whole page)?$`, 'i'),
    fn: async (ctx, ip, page) => {
      ctx.last.answer = await admin(ctx, 'POST', '/visitors/block', { ip, duration: '1h', scope: page ? 'page' : 'actions' });
    } },
  { doc: 'the admin unblocks phone 1',
    re: /^the admin unblocks phone (\w+)$/i,
    fn: async (ctx, phone) => {
      const key = visitorKey(ctx, phone);
      const rows = ctx.sp.db.prepare(`SELECT id FROM visitor_blocks WHERE kind = 'visitor' AND value = ?`).all(key);
      assert(rows.length, `phone ${phone} isn't blocked`);
      for (const r of rows) await adminOk(ctx, 'DELETE', '/visitors/block/' + r.id);
    } },
  { doc: 'phone 1 votes for "A" from the IP "203.0.113.7"',
    re: new RegExp(`^phone (\\w+) votes for ${q} from the IP ${q}$`, 'i'),
    fn: async (ctx, phone, name, ip) => { ctx.last.answer = await fromIp(ctx, 'POST', '/api/vote', phone, ip, { sequenceName: name }); } },
  { doc: 'phone 1 loads the viewer page   (no browser; "it is accepted" / "it is refused" check it)',
    re: /^phone (\w+) loads the viewer page$/i,
    fn: async (ctx, phone) => { ctx.last.answer = await http(ctx, 'GET', '/', { cookie: ctx.sp.viewerCookie(phone) }); } },
  { doc: 'phone 1 asks for the show audio   (no browser)',
    re: /^phone (\w+) asks for the show audio$/i,
    fn: async (ctx, phone) => { ctx.last.answer = await http(ctx, 'GET', '/api/now-playing-audio', { cookie: ctx.sp.viewerCookie(phone) }); } },
  { doc: 'phone 1 votes for "A" N times   (no browser; the last vote is checked with "it is …")',
    re: new RegExp(`^phone (\\w+) votes for ${q} (\\d+) times$`, 'i'),
    fn: async (ctx, phone, name, n) => {
      for (let i = 0; i < Number(n); i++) ctx.last.answer = await http(ctx, 'POST', '/api/vote', { cookie: ctx.sp.viewerCookie(phone), body: { sequenceName: name } });
    } },
  { doc: 'another website "https://x.example" reads the show state   (GET /api/state with that Origin)',
    re: new RegExp(`^another website ${q} reads the show state$`, 'i'),
    fn: async (ctx, origin) => {
      const r = await fetch(ctx.sp.base + '/api/state', { headers: { origin } });
      ctx.last.cors = { origin, status: r.status, allow: r.headers.get('access-control-allow-origin'), creds: r.headers.get('access-control-allow-credentials') };
    } },
  { doc: 'that website may read the answer, without the visitor\'s cookies',
    re: /^that website may read the answer, without the visitor's cookies$/i,
    fn: async (ctx) => {
      const c = ctx.last.cors; assert(c, 'no cross-site request made');
      assert(c.status === 200, `status ${c.status}`);
      assert(c.allow === c.origin, `Access-Control-Allow-Origin was ${c.allow}`);
      assert(!c.creds, `Access-Control-Allow-Credentials was ${c.creds}`);
    } },
  { doc: 'phone 1 clears its cookies and comes back   (the page sends its saved copy of the visitor ID)',
    re: /^phone (\w+) clears its cookies and comes back$/i,
    fn: async (ctx, phone) => {
      const r = await fetch(ctx.sp.base + '/api/heartbeat', { method: 'POST', headers: { 'x-sp-viewer': ctx.sp.viewerValue(phone) } });
      ctx.last.heartbeat = await r.json();
    } },
  { doc: 'a phone makes up the visitor ID of phone 1   (an unsigned or wrongly signed cookie)',
    re: /^a phone makes up the visitor ID of phone (\w+)$/i,
    fn: async (ctx, phone) => {
      const id = ctx.sp.viewerId(phone);
      const r = await fetch(ctx.sp.base + '/api/heartbeat', { method: 'POST', headers: { cookie: `${ctx.sp.cookieName}_viewer=${id}.0000000000000000` } });
      ctx.last.heartbeat = await r.json();
    } },
  { doc: 'ShowPilot knows it is phone 1 | ShowPilot doesn\'t think it is phone 1',
    re: /^ShowPilot (knows|doesn't think) it is phone (\w+)$/i,
    fn: async (ctx, verb, phone) => {
      const h = ctx.last.heartbeat;
      assert(h && h.token, 'no heartbeat answer');
      const same = h.token === ctx.sp.viewerId(phone);
      assert(verb.toLowerCase() === 'knows' ? same : !same, same ? `it was taken for phone ${phone}` : `it got a new visitor ID`);
    } },
  { doc: 'the admin removes phone 1 from the Visitors list',
    re: /^the admin removes phone (\w+) from the visitors list$/i,
    fn: async (ctx, phone) => { await adminOk(ctx, 'DELETE', '/visitors/activity?key=' + visitorKey(ctx, phone)); } },
  { doc: 'the Visitors page shows phone 1 in the country "US"   ("" = no country known)',
    re: /^the visitors page shows phone (\w+) in the country "([A-Z]*)"$/i,
    fn: async (ctx, phone, code) => {
      const d = await adminOk(ctx, 'GET', '/visitors?hours=1');
      const v = d.visitors.find(x => x.key === visitorKey(ctx, phone));
      assert(v, `phone ${phone} isn't on the Visitors page`);
      const got = d.countries[v.ips[0]];
      assert(got === code, `it shows the country "${got}"`);
    } },
  { doc: 'the Visitors page counts N visitors and N actions from "US"',
    re: /^the visitors page counts (\d+) visitors? and (\d+) actions? from "([A-Z]*)"$/i,
    fn: async (ctx, visitors, actions, code) => {
      const d = await adminOk(ctx, 'GET', '/visitors?hours=1');
      const c = d.byCountry.find(x => x.code === code) || { visitors: 0, actions: 0 };
      assert(c.visitors === Number(visitors) && c.actions === Number(actions), `it counts ${c.visitors} visitors and ${c.actions} actions`);
    } },
  { doc: 'the Visitors page doesn\'t show phone 1',
    re: /^the visitors page doesn't show phone (\w+)$/i,
    fn: async (ctx, phone) => {
      const d = await adminOk(ctx, 'GET', '/visitors?hours=1');
      assert(!d.visitors.some(x => x.key === visitorKey(ctx, phone)), `phone ${phone} is still on the Visitors page`);
    } },
  { doc: 'the Visitors page shows phone 1 with N votes [and blocked | auto-blocked]',
    re: /^the visitors page shows phone (\w+) with (\d+) votes?(?: and (blocked|auto-blocked))?$/i,
    fn: async (ctx, phone, n, how) => {
      const d = await adminOk(ctx, 'GET', '/visitors?hours=1');
      const v = d.visitors.find(x => x.key === visitorKey(ctx, phone));
      assert(v, `phone ${phone} isn't on the Visitors page`);
      assert((v.counts.vote || 0) === Number(n), `it shows ${v.counts.vote || 0} votes`);
      if (how) {
        assert(v.blocked, `phone ${phone} isn't shown as blocked`);
        assert((v.blocked.source === 'auto') === (how.toLowerCase() === 'auto-blocked'), `blocked by ${v.blocked.source}`);
      }
    } },

  // ===== Show buttons =====
  { doc: 'the show has a button "Fog" that runs the effect | command preset | script "Fog.eseq" [with a wait of N seconds]',
    re: new RegExp(`^the show has a button ${q} that runs the (effect|command preset|script) ${q}(?: with a wait of (\\d+) seconds?)?$`, 'i'),
    fn: async (ctx, label, kind, target, wait) => {
      const action = { effect: 'effect', 'command preset': 'preset', script: 'script' }[kind.toLowerCase()];
      await adminOk(ctx, 'POST', '/show-buttons', { label, action, target, cooldownSeconds: wait === undefined ? 30 : Number(wait) });
    } },
  { doc: 'the admin drags the "Snow" button above "Fog" [by touch]   (Settings → Show Buttons, by its dots; beta.18)', re: new RegExp(`^the admin drags the ${q} button above ${q}( by touch)?$`, 'i'),
    fn: async (ctx, from, to, touch) => {
      const p = await openAdmin(ctx, 'settings');
      await p.evaluate(() => window.switchTab('show-buttons'));
      const row = (n) => p.locator('#sbList .sb-row', { hasText: n });
      await row(to).waitFor({ timeout: 8000 });
      const a = await row(from).locator('.sp-grip').boundingBox(), b = await row(to).boundingBox();
      const x = a.x + a.width / 2, y = a.y + a.height / 2, ey = b.y + 4;
      if (touch) {
        const c = await p.context().newCDPSession(p), send = (type, py) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: py }] });
        await send('touchStart', y); for (let i = 1; i <= 10; i++) await send('touchMove', y + (ey - y) * i / 10); await send('touchEnd');
      } else { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, ey, { steps: 10 }); await p.mouse.up(); }
      await p.waitForTimeout(400);
    } },
  { doc: 'the admin moves the "Fog" button down with the keyboard   (Alt+↓ on its Edit button)', re: new RegExp(`^the admin moves the ${q} button (up|down) with the keyboard$`, 'i'),
    fn: async (ctx, n, dir) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('#sbList .sb-row', { hasText: n }).locator('button', { hasText: 'Edit' }).focus();
      await p.keyboard.press(dir.toLowerCase() === 'up' ? 'Alt+ArrowUp' : 'Alt+ArrowDown');
      await p.waitForTimeout(400);
    } },
  { doc: 'the show buttons are in the order "A", "B" and "C" with no up or down buttons', re: new RegExp(`^the show buttons are in the order ${LIST} with no up or down buttons$`, 'i'),
    fn: async (ctx, list) => {
      await eventually(async () => { const rows = ctx.sp.db.prepare('SELECT label FROM show_buttons ORDER BY sort_order, id').all().map((r) => r.label); assert(rows.join() === names(list).join(), 'order: ' + rows.join(', ')); });
      const p = pageOf(ctx, 'admin');
      assert(await p.locator('#sbList button', { hasText: /^[↑↓]$/ }).count() === 0, 'there are still arrow buttons');
    } },
  { doc: 'show buttons are on [any time]   (Settings → Show Buttons)',
    re: /^show buttons are on( any time)?$/i,
    fn: async (ctx, any) => { await adminOk(ctx, 'PUT', '/config', { show_buttons_enabled: 1, show_buttons_when: any ? 'always' : 'show' }); } },
  { doc: 'show buttons are off',
    re: /^show buttons are off$/i,
    fn: async (ctx) => { await adminOk(ctx, 'PUT', '/config', { show_buttons_enabled: 0 }); } },
  { doc: 'phone 1 presses the "Fog" button   (no browser)',
    re: new RegExp(`^phone (\\w+) presses the ${q} button$`, 'i'),
    fn: async (ctx, phone, label) => {
      const row = ctx.sp.db.prepare('SELECT id FROM show_buttons WHERE label = ?').get(label);
      assert(row, `no button "${label}"`);
      ctx.last.answer = await http(ctx, 'POST', '/api/show-button', { cookie: ctx.sp.viewerCookie(phone), body: phoneBody(ctx, phone, { id: row.id }) });
    } },
  { doc: 'the admin tests the "Fog" button   (Settings → Show Buttons → Test)',
    re: new RegExp(`^the admin tests the ${q} button$`, 'i'),
    fn: async (ctx, label) => {
      const row = ctx.sp.db.prepare('SELECT id FROM show_buttons WHERE label = ?').get(label);
      assert(row, `no button "${label}"`);
      await adminOk(ctx, 'POST', '/show-buttons/test', { id: row.id });
    } },
  { doc: 'the heartbeat tells the show player to check for button presses | not to check',
    re: /^the heartbeat tells the show player (to|not to) check for button presses$/i,
    fn: async (ctx, to) => {
      const r = await ctx.player.heartbeat({ pluginVersion: '0.14.30' });
      const want = to.toLowerCase() === 'to';
      assert(r && r.showButtons === want, `heartbeat said showButtons: ${JSON.stringify(r && r.showButtons)}`);
    } },
  { doc: 'the show player checks for button presses',
    re: /^the show player checks for button presses$/i,
    fn: async (ctx) => {
      const r = await ctx.player.call('GET', '/show-buttons');
      assert(r && Array.isArray(r.presses), `no presses list: ${JSON.stringify(r)}`);
      ctx.last.presses = r.presses;
    } },
  { doc: 'the show player runs "Effect Start" with "Fog.eseq"   (from the last check)',
    re: new RegExp(`^the show player runs ${q} with ${q}$`, 'i'),
    fn: async (ctx, command, arg) => {
      const p = ctx.last.presses || [];
      assert(p.some(x => x.command === command && x.args[0] === arg), `presses were ${JSON.stringify(p)}`);
    } },
  { doc: 'the show player is given N button presses | no button presses   (from the last check)',
    re: /^the show player is given (no|\d+) button press(?:es)?$/i,
    fn: async (ctx, n) => {
      const want = n.toLowerCase() === 'no' ? 0 : Number(n);
      const got = (ctx.last.presses || []).length;
      assert(got === want, `got ${got}: ${JSON.stringify(ctx.last.presses)}`);
    } },

  // ===== Custom Triggers (v0.33.288-beta.9, GitHub #117) =====
  { doc: 'the show has a trigger "Santa" that runs the effect | command preset | script | song next | song now | random song from category next | random song from category now "X" [with a wait of N seconds]',
    re: new RegExp(`^the show has a trigger ${q} that runs the (effect|command preset|script|song next|song now|random song from category next|random song from category now) ${q}(?: with a wait of (\\d+) seconds?)?$`, 'i'),
    fn: async (ctx, code, kind, target, wait) => {
      const action = { effect: 'effect', 'command preset': 'preset', script: 'script', 'song next': 'song_next', 'song now': 'song_now',
        'random song from category next': 'random_next', 'random song from category now': 'random_now' }[kind.toLowerCase()];
      await adminOk(ctx, 'POST', '/triggers', { code, name: code, action, target, cooldownSeconds: wait === undefined ? null : Number(wait) });
    } },
  { doc: 'the admin adds a trigger at "admin"   ("it is accepted" / "it is refused" check it)',
    re: new RegExp(`^the admin adds a trigger at ${q}$`, 'i'),
    fn: async (ctx, code) => { ctx.last.answer = await admin(ctx, 'POST', '/triggers', { code, name: code, action: 'effect', target: 'x.eseq' }); } },
  { doc: 'triggers are on [any time]   (Triggers page)',
    re: /^triggers are on( any time)?$/i,
    fn: async (ctx, any) => { await adminOk(ctx, 'PUT', '/config', { custom_triggers_enabled: 1, custom_triggers_when: any ? 'always' : 'show' }); } },
  // ---- Lyrics (v0.33.290-beta.1+) ----
  { doc: 'lyrics are on | off   (Lyrics page)',
    re: /^lyrics are (on|off)$/i,
    fn: async (ctx, on) => { await adminOk(ctx, 'PUT', '/config', { lyrics_enabled: on.toLowerCase() === 'on' ? 1 : 0 }); } },
  // Automatic timing (v0.33.290-beta.25+). The real engine is 650 MB, so a
  // test server gets a stand-in: a marker that says it's installed, and the
  // song's cache already holding its vocals (silence) and the words Whisper
  // "heard", so the worker does the matching and saving for real.
  { doc: 'the automatic timing engine has heard "Song" as "Jingle@1000 bells@1500 …"   (word@ms; needs the song\'s audio shared first)',
    re: new RegExp(`^the automatic timing engine has heard ${q} as ${q}$`, 'i'),
    fn: async (ctx, song, heardText) => {
      const fs = require('fs'), path = require('path');
      const row = ctx.sp.db.prepare('SELECT audio_hash FROM sequences WHERE name = ?').get(song);
      assert(row && row.audio_hash, `"${song}" has no audio yet (share it first)`);
      const dir = path.join(ctx.sp.app, 'data', 'auto-lyrics');
      fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'test-engine.json'), '{}');
      fs.writeFileSync(path.join(dir, 'cache', row.audio_hash + '.vocals16k.f32'), Buffer.alloc(16000 * 4 * 10));
      const heard = heardText.trim().split(/\s+/).map((t) => { const [w, ms] = t.split('@'); return [Number(ms), Number(ms) + 350, w]; });
      const WHISPER = require(path.join(ctx.sp.app, 'lib', 'auto-lyrics.js')).whisper();
      fs.writeFileSync(path.join(dir, 'cache', row.audio_hash + '.' + WHISPER.model.replace(/\W/g, '_') + '.' + WHISPER.dtype + '.heard.json'), JSON.stringify(heard));
    } },
  { doc: 'the server\'s disk has only N MB free   (automatic timing; after the engine stand-in)',
    re: /^the server's disk has only (\d+) MB free$/i,
    fn: async (ctx, n) => {
      const fs = require('fs'), path = require('path');
      fs.writeFileSync(path.join(ctx.sp.app, 'data', 'auto-lyrics', 'test-engine.json'), JSON.stringify({ freeBytes: Number(n) * 1048576 }));
    } },
  { doc: 'the admin opens Auto-time for "Song"   (Lyrics page)',
    re: new RegExp(`^the admin opens Auto-time for ${q}$`, 'i'),
    fn: async (ctx, song) => {
      const p = pageOf(ctx, 'admin');
      await p.locator(`#lyrBody tr[data-song="${song}"] button`, { hasText: 'Auto-time' }).click();
      await p.waitForSelector('#lyrAutoText', { timeout: 10000 });
    } },
  { doc: 'the "Time these lyrics" button is greyed out',
    re: /^the "Time these lyrics" button is greyed out$/i,
    fn: async (ctx) => {
      assert(await pageOf(ctx, 'admin').locator('#lyrAuto button', { hasText: 'Time these lyrics' }).isDisabled(), 'the button can still be pressed');
    } },
  { doc: 'the lyrics database has "Song" as "line one / line two" [with line times 1000 and 5000]   (a stand-in for lrclib.net; after the engine stand-in)',
    re: new RegExp(`^the lyrics database has ${q} as ${q}(?: with line times ([\\d ,and]+))?$`, 'i'),
    fn: async (ctx, song, text, times) => {
      const fs = require('fs'), path = require('path');
      const f = path.join(ctx.sp.app, 'data', 'auto-lyrics', 'test-engine.json');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      let t = {}; try { t = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
      t.lyricsDb = t.lyricsDb || {};
      t.lyricsDb[song] = { text: text.split(/\s*\/\s*/).join('\n'), anchors: times ? times.split(/\s*(?:,|and)\s*/).filter(Boolean).map(Number) : null };
      fs.writeFileSync(f, JSON.stringify(t));
    } },
  { doc: 'the admin picks Faster listening for automatic timing   (Lyrics page, the Auto-time box)',
    re: /^the admin picks (faster|more accurate) listening for automatic timing$/i,
    fn: async (ctx, which) => {
      const p = pageOf(ctx, 'admin');
      await p.selectOption('#lyrSpeed', /faster/i.test(which) ? 'fast' : 'accurate');
      await p.waitForTimeout(1200);
    } },
  { doc: 'automatic timing uses faster | more accurate listening   (saved on the server)',
    re: /^automatic timing uses (faster|more accurate) listening$/i,
    fn: async (ctx, which) => eventually(async () => {
      const st = await adminOk(ctx, 'GET', '/lyrics/auto');
      assert(st.speed === (/faster/i.test(which) ? 'fast' : 'accurate'), `it's set to ${st.speed}`);
    }) },
  { doc: 'the admin waits for the lyrics batch to finish',
    re: /^the admin waits for the lyrics batch to finish$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('#lyrBatch .lyr-batch-box b', { hasText: /^(Done|Stopped)/ }).first().waitFor({ timeout: 60000 });
    } },
  { doc: 'the lyrics batch lists "Song" as "Saved" | "Not found" | …',
    re: new RegExp(`^the lyrics batch lists ${q} as ${q}$`, 'i'),
    fn: async (ctx, song, state) => eventually(async () => {
      const t = await pageOf(ctx, 'admin').evaluate((n) => { const e = document.querySelector('#lyrBatch .lyr-batch-item[data-song="' + CSS.escape(n) + '"] .lyr-batch-state'); return e ? e.textContent : null; }, song);
      assert(t === state, `"${song}" is listed as ${t}`);
    }) },
  { doc: 'the auto-time box holds "text"   (the words in the paste box)',
    re: new RegExp(`^the auto-time box holds ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const v = await pageOf(ctx, 'admin').inputValue('#lyrAutoText');
      assert(v === text.split(/\s*\/\s*/).join('\n'), `the box holds ${JSON.stringify(v)}`);
    }) },
  { doc: 'the admin auto-times "Song" with the lyrics "line one / line two"   (Lyrics page: Auto-time, paste, Time these lyrics, wait for the result)',
    re: new RegExp(`^the admin auto-times ${q} with the lyrics ${q}$`, 'i'),
    fn: async (ctx, song, lyrics) => {
      const p = pageOf(ctx, 'admin');
      await p.locator(`#lyrBody tr[data-song="${song}"] button`, { hasText: 'Auto-time' }).click();
      await p.waitForSelector('#lyrAutoText', { timeout: 10000 });
      await p.fill('#lyrAutoText', lyrics.split(/\s*\/\s*/).join('\n'));
      await p.locator('#lyrAuto button', { hasText: 'Time these lyrics' }).click();
      await p.waitForSelector('#lyrAuto .lyr-auto-lines', { timeout: 30000 });
    } },
  { doc: 'the timing cache for "Song" still has its vocals | is cleared   (data/auto-lyrics/cache)',
    re: new RegExp(`^the timing cache for ${q} (still has its vocals|is cleared)$`, 'i'),
    fn: async (ctx, song, what) => eventually(async () => {
      const fs = require('fs'), path = require('path');
      const row = ctx.sp.db.prepare('SELECT audio_hash FROM sequences WHERE name = ?').get(song);
      const dir = path.join(ctx.sp.app, 'data', 'auto-lyrics', 'cache');
      const files = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => f.startsWith(row.audio_hash + '.'));
      if (/still/i.test(what)) assert(files.some(f => f.endsWith('.vocals16k.f32')), `cache: ${JSON.stringify(files)}`);
      else assert(files.length === 0, `still in the cache: ${JSON.stringify(files)}`);
    }) },
  { doc: 'the automatic timing result for "Song" is kept on disk   (survives a restart)',
    re: new RegExp(`^the automatic timing result for ${q} is kept on disk$`, 'i'),
    fn: async (ctx, song) => {
      const f = require('path').join(ctx.sp.app, 'data', 'auto-lyrics', 'last-job.json');
      assert(require('fs').existsSync(f), 'no data/auto-lyrics/last-job.json');
      const j = JSON.parse(require('fs').readFileSync(f, 'utf8'));
      assert(j.sequence === song && j.result && j.result.lines.length && j.text, `kept: ${JSON.stringify(j).slice(0, 200)}`);
    } },
  { doc: 'the admin downloads the lyrics track "Track" of "Song" and it has N lines and M words   (an xLights .xtiming file)',
    re: new RegExp(`^the admin downloads the lyrics track ${q} of ${q} and it has (\\d+) lines and (\\d+) words$`, 'i'),
    fn: async (ctx, track, song, nl, nw) => {
      const r = await fetch(ctx.sp.base + '/api/admin/lyrics/xtiming?sequence=' + encodeURIComponent(song) + '&track=' + encodeURIComponent(track), { headers: { cookie: ctx.sp.adminCookie } });
      const xml = await r.text();
      assert(r.status === 200, `HTTP ${r.status}: ${xml.slice(0, 200)}`);
      assert(/attachment; filename=.*\.xtiming/.test(r.headers.get('content-disposition') || ''), `download name: ${r.headers.get('content-disposition')}`);
      const layers = xml.split('<EffectLayer>').slice(1).map(l => (l.match(/<Effect /g) || []).length);
      assert(layers[0] === Number(nl) && layers[1] === Number(nw), `layers have ${JSON.stringify(layers)} marks`);
      ctx.downloadedTiming = Buffer.from(xml);
    } },
  { doc: 'the admin uploads the downloaded timing file for "Song"',
    re: new RegExp(`^the admin uploads the downloaded timing file for ${q}$`, 'i'),
    fn: async (ctx, song) => {
      const r = await fetch(ctx.sp.base + '/api/admin/lyrics/upload?name=' + encodeURIComponent('downloaded.xtiming') + '&sequence=' + encodeURIComponent(song), { method: 'POST', headers: { cookie: ctx.sp.adminCookie, 'content-type': 'application/octet-stream' }, body: ctx.downloadedTiming });
      assert(r.status < 400, `upload → HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    } },
  { doc: 'the admin presses Starts here on the line "words"   (automatic timing panel)',
    re: new RegExp(`^the admin presses Starts here on the line ${q}$`, 'i'),
    fn: async (ctx, words) => {
      const p = pageOf(ctx, 'admin');
      ctx.startsHereAt = await p.evaluate(() => { const a = [...document.querySelectorAll('.lyr-time')][0]; return a ? a.textContent : ''; });
      await p.locator('#lyrPreview > div[data-i]', { hasText: words }).first().locator('button', { hasText: 'Starts here' }).click();
      await p.waitForTimeout(400);
    } },
  { doc: 'the lyrics of "Song" have the line "words" starting between A and B ms',
    re: new RegExp(`^the lyrics of ${q} have the line ${q} starting between (\\d+) and (\\d+) ms$`, 'i'),
    fn: async (ctx, song, words, a, b) => {
      const r = await adminOk(ctx, 'GET', '/lyrics/lines?sequence=' + encodeURIComponent(song));
      const l = (r.lines || []).find(x => x.w.map(w => w[2]).join(' ').includes(words));
      assert(l, `no line "${words}" (lines: ${(r.lines || []).map(x => x.s + ' ' + x.w.map(w => w[2]).join(' ')).join(' | ')})`);
      assert(l.s >= Number(a) && l.s <= Number(b), `"${words}" starts at ${l.s} ms`);
    } },
  { doc: 'the lyrics of "Song" are in time order',
    re: new RegExp(`^the lyrics of ${q} are in time order$`, 'i'),
    fn: async (ctx, song) => {
      const r = await adminOk(ctx, 'GET', '/lyrics/lines?sequence=' + encodeURIComponent(song));
      const starts = (r.lines || []).map(x => x.s);
      assert(starts.every((v, i) => !i || v >= starts[i - 1]), `line starts: ${starts.join(', ')}`);
    } },
  // Audio preview on the Lyrics page (v0.33.290-beta.22+)
  { doc: 'the show player shares N seconds of audio for "Song"   (a real, silent WAV, so a browser can play it)',
    re: new RegExp(`^the show player shares (\\d+) seconds of audio for ${q}$`, 'i'),
    fn: async (ctx, secs, name) => {
      const songs = ctx.player.playlist;
      await ctx.player.call('POST', '/sync-sequences', { playlistName: 'Show', sequences: songs.map((n, i) => ({ name: n, mediaName: n + '.wav', playlistIndex: i + 1, durationSeconds: Number(secs) })) });
      const rate = 8000, n = rate * Number(secs);
      const b = Buffer.alloc(44 + n * 2);
      b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
      b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
      b.write('data', 36); b.writeUInt32LE(n * 2, 40);
      const hash = require('crypto').createHash('sha256').update(b).digest('hex');
      const up = await fetch(`${ctx.sp.base}/api/plugin/audio-cache/upload?hash=${hash}&mediaName=${encodeURIComponent(name + '.wav')}&mimeType=audio%2Fwav`, {
        method: 'POST', headers: { authorization: 'Bearer ' + ctx.sp.showToken, 'content-type': 'application/octet-stream' }, body: b,
      });
      assert(up.status < 400, `audio upload → HTTP ${up.status}: ${(await up.text()).slice(0, 200)}`);
    } },
  { doc: 'the admin plays the lyrics preview from the line "words"   (clicks that line)',
    re: new RegExp(`^the admin plays the lyrics preview from the line ${q}$`, 'i'),
    fn: async (ctx, words) => {
      const p = pageOf(ctx, 'admin');
      const row = p.locator('#lyrPreview > div[data-i]', { hasText: words }).first();
      await row.click();
      await p.waitForTimeout(1500);
    } },
  { doc: 'the lyrics preview is playing, on the line "words"',
    re: new RegExp(`^the lyrics preview is playing, on the line ${q}$`, 'i'),
    fn: async (ctx, words) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate(() => ({ btn: (document.querySelector('.lyr-play') || {}).textContent, cur: (document.querySelector('#lyrPreview > div.cur') || { innerText: '' }).innerText, sung: document.querySelectorAll('#lyrPreview .w.sung').length, time: (document.querySelector('.lyr-time') || {}).textContent, err: (document.querySelector('.lyr-player .lyr-help[style*="danger"]') || {}).textContent }));
      assert(r.btn === '❚❚', `not playing (${JSON.stringify(r)})`);
      assert(r.cur.includes(words), `the line lit up is "${r.cur}" (${JSON.stringify(r)})`);
      assert(r.sung > 0, 'no words lit up');
    }, { timeout: 8000 }) },
  { doc: 'the admin replaces the lyrics of "Song" with "comma-test.xsq" on the Lyrics page   (its Replace button, as a person would)',
    re: new RegExp(`^the admin replaces the lyrics of ${q} with ${q} on the Lyrics page$`, 'i'),
    fn: async (ctx, song, file) => {
      const p = pageOf(ctx, 'admin');
      await p.evaluate((song) => document.getElementById('lyrRowFile').setAttribute('data-seq', song), song);
      await (await p.$('#lyrRowFile')).setInputFiles(require('path').join(__dirname, '..', 'fixtures', file));
      await p.waitForTimeout(2500);
    } },
  { doc: 'the admin uploads the lyrics file "lyrics-test.xsq" [for "A"]   (from tests/fixtures; "it is accepted" / "it is refused" check it)',
    re: new RegExp(`^the admin uploads the lyrics file ${q}(?: for ${q})?$`, 'i'),
    fn: async (ctx, file, song) => {
      const body = require('fs').readFileSync(require('path').join(__dirname, '..', 'fixtures', file));
      const r = await fetch(ctx.sp.base + '/api/admin/lyrics/upload?name=' + encodeURIComponent(file) + (song ? '&sequence=' + encodeURIComponent(song) : ''), {
        method: 'POST', headers: { cookie: ctx.sp.adminCookie, 'content-type': 'application/octet-stream' }, body,
      });
      const text = await r.text();
      let json; try { json = JSON.parse(text); } catch { json = text; }
      ctx.last.answer = { status: r.status, body: json };
    } },
  { doc: 'the admin picks the lyrics files "a.xsq" and "nope.xsq" on the Lyrics page   (the file picker; a name not in tests/fixtures is a made-up broken file)',
    re: new RegExp(`^the admin picks the lyrics files ${LIST} on the Lyrics page$`, 'i'),
    fn: async (ctx, list) => {
      const fs = require('fs'), path = require('path');
      const files = names(list).map(n => { const f = path.join(__dirname, '..', 'fixtures', n); return { name: n, mimeType: 'application/xml', buffer: fs.existsSync(f) ? fs.readFileSync(f) : Buffer.from('<xsequence>not really</xsequence>') }; });
      await pageOf(ctx, 'admin').setInputFiles('#lyrFiles', files);
    } },
  { doc: 'the admin shows the songs without lyrics | with lyrics | all songs on the Lyrics page',
    re: /^the admin shows (the songs without lyrics|the songs with lyrics|all songs) on the Lyrics page$/i,
    fn: async (ctx, which) => {
      const k = /without/i.test(which) ? 'without' : /with/i.test(which) ? 'with' : 'all';
      await pageOf(ctx, 'admin').locator(`#lyrShow [data-show="${k}"]`).click();
    } },
  { doc: 'the Lyrics page lists "A" and "B"   (exactly, in order)',
    re: new RegExp(`^the Lyrics page lists ${LIST}$`, 'i'),
    fn: async (ctx, list) => eventually(async () => {
      const got = await pageOf(ctx, 'admin').evaluate(() => [...document.querySelectorAll('#lyrBody tr[data-song]')].map(t => t.dataset.song));
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `the list is ${JSON.stringify(got)}`);
    }) },
  { doc: '"A" has N lines of lyrics [from the track "Lyrics"]',
    re: new RegExp(`^${q} has (\\d+) lines? of lyrics(?: from the tracks? ${LIST})?$`, 'i'),
    fn: async (ctx, song, n, tracks) => {
      const row = ctx.sp.db.prepare('SELECT lines_json, selected_json FROM sequence_lyrics WHERE sequence_name = ?').get(song);
      assert(row, `"${song}" has no lyrics`);
      const lines = JSON.parse(row.lines_json);
      assert(lines.length === Number(n), `"${song}" has ${lines.length} lines of lyrics`);
      if (tracks) assert(JSON.stringify(JSON.parse(row.selected_json)) === JSON.stringify(names(tracks)), `tracks picked: ${row.selected_json}`);
    } },
  { doc: 'the lyrics of "A" show "text" once | nowhere',
    re: new RegExp(`^the lyrics of ${q} show ${q} (once|nowhere)$`, 'i'),
    fn: async (ctx, song, text, how) => {
      const row = ctx.sp.db.prepare('SELECT lines_json FROM sequence_lyrics WHERE sequence_name = ?').get(song);
      assert(row, `"${song}" has no lyrics`);
      const n = JSON.parse(row.lines_json).filter(l => l.w.map(w => w[2]).join(' ') === text).length;
      assert(n === (/once/i.test(how) ? 1 : 0), `"${text}" is shown ${n} times`);
    } },
  { doc: 'the admin shows the tracks "Lyrics" and "Backup Vocals" for "A"   (Lyrics page)',
    re: new RegExp(`^the admin shows the tracks? ${LIST} for ${q}$`, 'i'),
    fn: async (ctx, tracks, song) => {
      const b = await adminOk(ctx, 'POST', '/lyrics/tracks', { sequence: song, selected: names(tracks) });
      assert(b.ok, 'not saved');
    } },
  { doc: 'the admin opens Tracks & preview for "A"   (Lyrics page)',
    re: new RegExp(`^the admin opens tracks & preview for ${q}$`, 'i'),
    browser: true,
    fn: async (ctx, song) => {
      const p = pageOf(ctx, 'admin');
      await p.click(`#lyrBody tr[data-song="${song.replace(/"/g, '\\"')}"] button:has-text("Tracks & preview")`);
      await p.waitForSelector('#lyrPreview div:not(.muted)', { timeout: 8000 });
    } },
  // ---- Page not found (lib/not-found.js) ----
  { doc: 'a browser that opens "/x" gets | doesn\'t get the page-not-found page', re: new RegExp(`^a browser that opens ${q} (gets|doesn't get) the page-not-found page$`, 'i'),
    fn: async (ctx, url, how) => {
      const r = await fetch(ctx.sp.base + encodeURI(url), { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } }), t = await r.text();
      if (/^doesn/i.test(how)) return assert(r.status === 200 && !t.includes('<h1>Page not found</h1>'), `HTTP ${r.status}`);
      assert(r.status === 404 && /text\/html/.test(r.headers.get('content-type')), `HTTP ${r.status} ${r.headers.get('content-type')}`);
      assert(t.includes('<h1>Page not found</h1>') && t.includes('<a href="/">') && !t.includes('Cannot GET') && !t.includes('no-such-page') && !t.includes('<b>x'), t.slice(-300));
    } },
  { doc: 'the API answers "/api/x" with a JSON 404', re: new RegExp(`^the API answers ${q} with a JSON 404$`, 'i'),
    fn: async (ctx, url) => { const r = await fetch(ctx.sp.base + url, { headers: { accept: 'text/html' } }), t = await r.text(); assert(r.status === 404 && t === '{"error":"Not found."}', `HTTP ${r.status}: ${t.slice(0, 200)}`); } },
  { doc: 'a missing picture "/x.png" gets a short 404', re: new RegExp(`^a missing picture ${q} gets a short 404$`, 'i'),
    fn: async (ctx, url) => { const r = await fetch(ctx.sp.base + url, { headers: { accept: 'image/avif,image/webp,*/*;q=0.8' } }), t = await r.text(); assert(r.status === 404 && t === 'Not found', `HTTP ${r.status}: ${t.slice(0, 200)}`); } },
  // ---- Virtual show (tests/lib/virtualfixture.js makes the fake player's files) ----
  { doc: 'the show player has a layout and sequences for "A" and "B"   (30 s songs: lights flash and sound beeps at every second)',
    re: new RegExp(`^the show player has a layout and sequences for ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const F = require('./virtualfixture');
      const map = F.buildMap(), files = ctx.sp.playerFiles, all = names(list);
      files['/api/configfile/virtualdisplaymap'] = map.text;
      all.forEach((n, i) => {
        files[`/api/file/Sequences/${n}.fseq`] = F.buildFseq({ channels: map.channels, frames: 1200, stepMs: 25, comp: [0, 2][i % 2], paint: F.flash });
        files[`/api/file/Music/${n}.wav`] = F.buildWav(30);
        ctx.sp.db.prepare('UPDATE sequences SET media_name = ?, duration_seconds = 30 WHERE name = ?').run(n + '.wav', n);
      });
      files['/api/files/Sequences'] = JSON.stringify({ files: all.map((n) => ({ name: n + '.fseq', sizeBytes: files[`/api/file/Sequences/${n}.fseq`].length, playtimeSeconds: 30 })) });
    } },
  { doc: 'the show player has a layout with a big garage matrix and a sequence for "A"   (160×160 lights, more than is sent per picture)',
    re: new RegExp(`^the show player has a layout with a big garage matrix and a sequence for ${q}$`, 'i'),
    fn: async (ctx, n) => {
      const F = require('./virtualfixture'), map = F.buildMap({ garage: true }), files = ctx.sp.playerFiles;
      files['/api/configfile/virtualdisplaymap'] = map.text;
      files[`/api/file/Sequences/${n}.fseq`] = F.buildFseq({ channels: map.channels, frames: 1200, stepMs: 25, comp: 2, paint: F.flash });
      files[`/api/file/Music/${n}.wav`] = F.buildWav(30);
      ctx.sp.db.prepare('UPDATE sequences SET media_name = ?, duration_seconds = 30 WHERE name = ?').run(n + '.wav', n);
      files['/api/files/Sequences'] = JSON.stringify({ files: [{ name: n + '.fseq', sizeBytes: files[`/api/file/Sequences/${n}.fseq`].length, playtimeSeconds: 30 }] });
      ctx.layoutNodes = 2732 + 54 * 54;   // the matrix sends one color per 3×3 block
    } },
  { doc: 'the show player gets a new version of "A" | a new layout   (FPP Connect uploaded again)', re: new RegExp(`^the show player gets (a new version of ${q}|a new layout)$`, 'i'),
    fn: async (ctx, what, n) => {
      const files = ctx.sp.playerFiles;
      if (n) {
        const k = `/api/file/Sequences/${n}.fseq`, b = Buffer.concat([files[k], Buffer.alloc(64)]);
        files[k] = b;
        const list = JSON.parse(files['/api/files/Sequences']); list.files.find((f) => f.name === n + '.fseq').sizeBytes = b.length; files['/api/files/Sequences'] = JSON.stringify(list);
      } else files['/api/configfile/virtualdisplaymap'] = files['/api/configfile/virtualdisplaymap'] + '# changed\n';
    } },
  { doc: 'the Virtual Show page says "A" is out of date because it changed | the layout changed', re: new RegExp(`^the Virtual Show page says (?:${q} is out of date because it changed|(the layout changed))$`, 'i'),
    fn: async (ctx, n, lay) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/virtual');
      if (lay) return assert(d.layoutNews && d.layoutNews.at, 'no news of a new layout');
      const q = d.songs.find((x) => x.title === n);
      assert(q && q.state === 'old' && q.why === 'changed', JSON.stringify(q));
    }, { timeout: 15000 }) },
  { doc: 'adding "A" to the virtual show waits until the layout is got again', re: new RegExp(`^adding ${q} to the virtual show waits until the layout is got again$`, 'i'),
    fn: async (ctx, n) => {
      const d = await adminOk(ctx, 'GET', '/virtual'), q = d.songs.find((x) => x.title === n);
      const r = await http(ctx, 'POST', '/api/admin/virtual/songs/' + q.id, { cookie: ctx.sp.adminCookie });
      assert(r.status === 400 && /Get the layout again first/.test(JSON.stringify(r.body)), `HTTP ${r.status}: ${JSON.stringify(r.body)}`);
    } },
  { doc: 'the admin menu has | has no dot on Virtual Show', re: /^the admin menu has (no )?a dot on Virtual Show$|^the admin menu has (no) dot on Virtual Show$/i,
    fn: async (ctx, no1, no2) => {
      const no = !!(no1 || no2), p = await openAdmin(ctx, 'dashboard');
      await eventually(async () => { const on = await p.locator('.spn-item[data-tab="virtual"][data-dot], .tab-btn[data-tab="virtual"][data-dot]').count(); assert(no ? on === 0 : on > 0, no ? 'there is a dot' : 'no dot'); }, { timeout: 12000 });
    } },
  { doc: 'the admin gets the virtual show\'s layout again', re: /^the admin gets the virtual show's layout again$/i,
    fn: async (ctx) => { await adminOk(ctx, 'POST', '/virtual/layout'); } },
  { doc: 'the admin updates the virtual show\'s out-of-date songs   (and waits for them)', re: /^the admin updates the virtual show's out-of-date songs$/i,
    fn: async (ctx) => {
      await adminOk(ctx, 'POST', '/virtual/songs?old=1');
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); const o = d.songs.filter((q) => q.state === 'old' || q.state === 'waiting' || q.state === 'working'); assert(!o.length, 'still: ' + o.map((q) => q.title + ' ' + q.state)); }, { timeout: 60000 });
    } },
  { doc: 'the admin uploads "A.fseq" to the virtual show in pieces, picking up after a stop   (the full file from xLights; the show player doesn\'t have it)', re: new RegExp(`^the admin uploads ${q} to the virtual show in pieces, picking up after a stop$`, 'i'),
    fn: async (ctx, name) => {
      const F = require('./virtualfixture'), map = F.buildMap();
      const b = F.buildFseq({ channels: map.channels, frames: 1200, stepMs: 25, comp: 2, paint: F.flash });
      delete ctx.sp.playerFiles['/api/file/Sequences/' + name];
      const start = async () => adminOk(ctx, 'POST', '/virtual/upload', { name, size: b.length });
      const put = async (id, at, part) => { const r = await fetch(`${ctx.sp.base}/api/admin/virtual/upload/${id}?at=${at}`, { method: 'PUT', headers: { cookie: ctx.sp.adminCookie, 'content-type': 'application/octet-stream' }, body: part }); return { status: r.status, body: await r.json() }; };
      const s1 = await start(); assert(s1.at === 0, JSON.stringify(s1));
      const third = Math.floor(b.length / 3);
      assert((await put(s1.id, 0, b.subarray(0, third))).body.at === third, 'the first piece');
      const wrong = await put(s1.id, 0, b.subarray(0, 10)); assert(wrong.status === 409 && wrong.body.at === third, 'a piece out of step: ' + JSON.stringify(wrong));
      const s2 = await start(); assert(s2.id === s1.id && s2.at === third, 'it did not pick up where it stopped: ' + JSON.stringify(s2));
      assert((await put(s2.id, third, b.subarray(third))).body.at === b.length, 'the rest');
      await adminOk(ctx, 'POST', `/virtual/upload/${s2.id}/done`);
      ctx.uploadedSize = b.length;
    } },
  { doc: 'the virtual show has "A" ready, uploaded', re: new RegExp(`^the virtual show has ${q} ready, uploaded$`, 'i'),
    fn: async (ctx, n) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/virtual'), q = d.songs.find((x) => x.title === n);
      assert(q && q.state === 'ready' && q.uploaded && !q.missing.length, JSON.stringify(q));
    }, { timeout: 30000 }) },
  { doc: 'uploading "X.fseq" to the virtual show says "text"', re: new RegExp(`^uploading ${q} to the virtual show says ${q}$`, 'i'),
    fn: async (ctx, name, text) => {
      const r = await http(ctx, 'POST', '/api/admin/virtual/upload', { cookie: ctx.sp.adminCookie, body: { name, size: 1000 } });
      assert(r.status === 400 && JSON.stringify(r.body).includes(text), `HTTP ${r.status}: ${JSON.stringify(r.body)}`);
    } },
  { doc: 'the admin drops "A.fseq" on the Virtual Show page   (Choose files…, in the browser)', re: new RegExp(`^the admin drops ${q} on the Virtual Show page$`, 'i'),
    fn: async (ctx, name) => {
      const F = require('./virtualfixture'), map = F.buildMap();
      const b = F.buildFseq({ channels: map.channels, frames: 1200, stepMs: 25, comp: 0, paint: F.flash });   // uncompressed: over 8 MB, so more than one piece
      delete ctx.sp.playerFiles['/api/file/Sequences/' + name];
      const p = await openAdmin(ctx, 'virtual show');
      await p.waitForSelector('#vsRoot input[type=file][accept=".fseq"]', { state: 'attached', timeout: 10000 });
      await p.setInputFiles('#vsRoot input[type=file][accept=".fseq"]', { name, mimeType: 'application/octet-stream', buffer: b });
      // Each file has a row that follows it to the end (beta.22): uploading, adding, ready.
      await eventually(async () => { const t = await p.innerText('#vsUps'); assert(new RegExp(name.replace('.', '\\.') + '[\\s\\S]*Ready ✓').test(t), 'its row says: ' + t); }, { timeout: 40000 });
      assert(/1 of 1 done/.test(await p.innerText('#vsUpsHead')), 'the heading: ' + await p.innerText('#vsUpsHead'));
    } },
  { doc: 'the virtual show draws "Garage Matrix" lighter, 3×3, with all its lights', re: new RegExp(`^the virtual show draws ${q} lighter, (\\d)×\\d, with all its lights$`, 'i'),
    fn: async (ctx, name, b) => {
      const d = await adminOk(ctx, 'GET', '/virtual'), m = d.layout.models.find((x) => x.name === name);
      assert(m && !m.big && m.thin === Number(b) && m.count === 25600, JSON.stringify(m));
    } },
  { doc: 'every light of the virtual show lights up, the big matrix\'s too   (with the flashes)', re: /^every light of the virtual show lights up, the big matrix's too$/i,
    fn: async (ctx) => {
      const p = ctx.pages.get('virtual show');
      const n = await p.evaluate(() => window.__virtual().count);
      assert(n === 2732 + 25600, 'lights drawn: ' + n);
      let best = 0;
      for (let i = 0; i < 120 && best < 0.97; i++) { best = Math.max(best, await p.evaluate(() => window.__virtual().litShare)); await p.waitForTimeout(40); }
      assert(best >= 0.97, `only ${Math.round(best * 100)}% of the lights lit up together`);
    } },
  { doc: 'the show player has "A" in full, and only pieces of "B" and "C" are on the show\'s other FPPs', re: new RegExp(`^the show player has ${q} in full, and only pieces of ${q} and ${q} are on the show's other FPPs$`, 'i'),
    fn: async (ctx, whole, split, part) => {
      const F = require('./virtualfixture'), files = ctx.sp.playerFiles, map = F.buildMap(), N = map.channels, t = { frames: 240, stepMs: 25 };
      const at = (n) => `/api/file/Sequences/${n}.fseq`, share = (ranges, x) => F.buildShare({ ...t, ranges, ...x });
      const odd = Array.from({ length: 300 }, (_, i) => [i * 6, 3]), even = Array.from({ length: 300 }, (_, i) => [i * 6 + 3, 3]);
      files['/api/configfile/virtualdisplaymap'] = map.text;
      files[at(whole)] = share([[0, N]]);
      files[at(split)] = share([[N + 1000, 12]]);             // the player runs none of the lights
      files[at(part)] = share([[0, 900]]);
      const fpps = await Promise.all([
        { [at(split)]: share([[0, N]], { frames: 200 }) },     // an older version of the song: has everything, doesn't fit
        { [at(split)]: share(odd, { sr: true }), [at(part)]: share([[900, N - 903]]) },
        { [at(split)]: share([...even, [1800, N - 1800]]) },
        { [at(split)]: share([[0, N]]) },                      // not an FPP
      ].map((x) => F.startPlayer(x)));
      const host = (u) => u.replace('http://', '');
      files['/api/fppd/multiSyncSystems'] = JSON.stringify({ systems: [{ address: host(ctx.sp.playerUrl), hostname: 'Main', local: 1, typeId: 1 },
        ...fpps.map((p, i) => ({ address: host(p.url), hostname: 'Unit' + i, local: 0, typeId: i === 3 ? 0x88 : 1 }))] });
      files['/api/files/Sequences'] = JSON.stringify({ files: [whole, split, part].map((n) => ({ name: n + '.fseq', sizeBytes: files[at(n)].length, playtimeSeconds: 6 })) });
      ctx.otherFpps = fpps;
    } },
  { doc: 'those other FPPs can only be reached through the show player   (their own addresses go nowhere)', re: /^those other FPPs can only be reached through the show player$/i,
    fn: async (ctx) => {
      const files = ctx.sp.playerFiles, j = JSON.parse(files['/api/fppd/multiSyncSystems']); let i = 0;
      for (const x of j.systems) { if (x.local) continue; x.address = '10.2.0.' + (++i); for (const [k, v] of Object.entries(ctx.otherFpps[i - 1].files)) files[`/proxy/${x.address}${k}`] = v; }
      files['/api/fppd/multiSyncSystems'] = JSON.stringify(j);
    } },
  { doc: 'ShowPilot can\'t reach the show player at "10.1.1.1", so the show player connects to it   (a rented server; uses the plugin\'s own showpilot_carry.js, a copy of which is plugin-carry.js)',
    re: new RegExp(`^ShowPilot can't reach the show player at ${q}, so the show player connects to it$`, 'i'),
    fn: async (ctx, ip) => {
      const WebSocket = require('ws'), hb = () => ctx.player.heartbeat({ pluginVersion: '0.14.51', lanAddresses: ip.split(', '), features: ['files'] });
      await eventually(async () => assert((await hb()).link === true, 'it never asked the show player to connect'));
      const token = ctx.sp.showToken;
      ctx.carrier = require('./plugin-carry').createCarrier({ WebSocket, base: ctx.sp.playerUrl, target: () => ({ url: ctx.sp.base, token }), busy: () => false, log() {} });
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); assert(d.away && d.player, `away ${d.away}, player ${d.player}, why ${d.playerWhy}`); });
      ctx.live = new WebSocket(ctx.sp.base.replace('http', 'ws') + '/api/plugin/link', { headers: { authorization: 'Bearer ' + token } });
      await new Promise((ok, no) => { ctx.live.on('open', ok); ctx.live.on('error', no); });
    } },
  { doc: 'that connection drops, and comes back', re: /^that connection drops, and comes back$/i,
    fn: async (ctx) => {
      const was = () => (ctx.sp.log().match(/sends its files itself/g) || []).length, n = was();
      // A second one with the same token takes its place, which ends the first.
      const w = new (require('ws'))(ctx.sp.base.replace('http', 'ws') + '/api/plugin/files', { headers: { authorization: 'Bearer ' + ctx.sp.showToken } });
      await new Promise((ok, no) => { w.on('open', ok); w.on('error', no); });
      await eventually(async () => assert(!ctx.carrier.connected() || was() > n + 1, 'the first one is still there')); w.terminate();
      await eventually(async () => assert(ctx.carrier.connected(), 'it did not come back'), { timeout: 10000 });
    } },
  { doc: 'ShowPilot reaches the show player at "10.9.9.9" only on its audio port, so the show player connects to it   (a firewall that lets through 8090 but not FPP\'s web server)',
    re: new RegExp(`^ShowPilot reaches the show player at ${q} only on its audio port( by choice)?, so the show player connects to it$`, 'i'),
    fn: async (ctx, ip, choice) => {
      ctx.sp.playerFiles['/health'] = JSON.stringify({ ok: true, wsClients: 0 });
      if (choice) { ctx.sp.playerFiles['/api/system/status'] = JSON.stringify({ fppd: 'running', mode_name: 'player' }); await adminOk(ctx, 'PUT', '/config', { fpp_web_off: 1 }); }
      else delete ctx.sp.playerFiles['/api/system/status'];
      const hb = () => ctx.player.heartbeat({ pluginVersion: '0.14.51', lanAddresses: [ip], features: ['files'] });
      await eventually(async () => assert((await hb()).link === true, 'it never asked the show player to connect'));
      if (!choice) assert(/on its audio port, but not FPP's web server/.test(ctx.sp.log()), 'the server log does not say why');
      // Only the plugin's connection from here on: nothing at the address serves the files.
      const files = { ...ctx.sp.playerFiles }, token = ctx.sp.showToken;
      for (const k of Object.keys(ctx.sp.playerFiles)) if (k !== '/health') delete ctx.sp.playerFiles[k];
      const srv = require('http').createServer((q, r) => { const f = files[q.url.split('?')[0]]; if (f == null) { r.statusCode = 404; return r.end(); } r.end(f); });
      await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
      srv.unref();
      ctx.carrier = require('./plugin-carry').createCarrier({ WebSocket: require('ws'), base: `http://127.0.0.1:${srv.address().port}`, target: () => ({ url: ctx.sp.base, token }), busy: () => false, log() {} });
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); assert(d.away && d.player, `away ${d.away}, player ${d.player}, why ${d.playerWhy}`); });
    } },
  { doc: 'a show player that ShowPilot reaches at "10.9.9.9" isn\'t asked to connect, and can\'t', re: new RegExp(`^a show player that ShowPilot reaches at ${q} isn't asked to connect, and can't$`, 'i'),
    fn: async (ctx, ip) => {
      ctx.sp.playerFiles['/health'] = JSON.stringify({ ok: true, wsClients: 0 });
      ctx.sp.playerFiles['/api/system/status'] = JSON.stringify({ fppd: 'running', mode_name: 'player' });
      const hb = () => ctx.player.heartbeat({ pluginVersion: '0.14.51', lanAddresses: [ip], features: ['files'] });
      for (let i = 0; i < 4; i++) { assert((await hb()).link === false, 'it was asked to connect'); await new Promise((r) => setTimeout(r, 400)); }
      const code = (path, auth) => new Promise((ok) => { const w = new (require('ws'))(ctx.sp.base.replace('http', 'ws') + path, { headers: { authorization: 'Bearer ' + auth } }); w.on('open', () => { w.terminate(); ok(101); }); w.on('unexpected-response', (q, r) => ok(r.statusCode)); w.on('error', () => {}); });
      for (const p of ['/api/plugin/files', '/api/plugin/link']) { assert(await code(p, ctx.sp.showToken) === 403, p + ' let it in'); assert(await code(p, 'wrong') === 401, p + ' took a wrong token'); }
    } },
  { doc: 'the virtual show has the same lights for "A" as for "B"', re: new RegExp(`^the virtual show has the same lights for ${q} as for ${q}$`, 'i'),
    fn: async (ctx, a, b) => {
      const { songs } = await adminOk(ctx, 'GET', '/virtual');
      const [x, y] = [a, b].map((n) => { const s = songs.find((z) => z.title === n); assert(!s.missing.length, `${n} lacks ${s.missing.join(', ')}`); return require('fs').readFileSync(require('path').join(ctx.sp.app, 'data', 'virtual-show', 'songs', s.id + '.bin')); });
      assert(x.length > 1000 && x.equals(y), `the lights differ (${x.length} and ${y.length} bytes)`);
      const asked = ctx.otherFpps[3].asked; assert(!asked.length, 'a controller that is no FPP was asked for ' + asked.join(', '));
    } },
  { doc: 'the virtual show says which prop of "A" no FPP has   (Flood 4)', re: new RegExp(`^the virtual show says which prop of ${q} no FPP has$`, 'i'),
    fn: async (ctx, n) => {
      const s = (await adminOk(ctx, 'GET', '/virtual')).songs.find((x) => x.title === n);
      for (const p of ctx.otherFpps) p.close();
      assert(s.missing.join() === 'Flood 4', 'missing: ' + s.missing.join(', '));
    } },
  { doc: 'the virtual show has the layout and the songs "A" and "B"   (fetched from the show player)',
    re: new RegExp(`^the virtual show has the layout and the songs? ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      let d = await adminOk(ctx, 'POST', '/virtual/layout');
      assert(d.layout && d.layout.nodes === (ctx.layoutNodes || 2732), `pixels in the layout: ${d.layout && d.layout.nodes}`);
      for (const n of names(list)) await adminOk(ctx, 'POST', '/virtual/songs/' + d.songs.find((x) => x.title === n).id);
      await eventually(async () => {
        d = await adminOk(ctx, 'GET', '/virtual');
        const left = d.songs.filter((x) => names(list).includes(x.title) && x.state !== 'ready');
        assert(!left.length, 'not ready: ' + left.map((x) => `${x.title} (${x.state} ${x.error})`).join(', '));
      }, { timeout: 20000 });
    } },
  { doc: 'the virtual show is off / private / public [and lets people pick songs]',
    re: /^the virtual show is (off|private|public)( and lets people pick songs)?$/i,
    fn: async (ctx, access, replay) => { const d = await adminOk(ctx, 'PUT', '/virtual', { access: access.toLowerCase(), replay: !!replay }); ctx.virtualUrl = d.url.replace(/^https?:\/\/[^/]+/, ctx.sp.base); } },
  { doc: 'the owner adds a 3D house to the virtual show, and a broken one is refused', re: /^the owner adds a 3D house to the virtual show, and a broken one is refused$/i,
    fn: async (ctx) => {
      // One triangle in the page's own format (public/admin/virtual-model.js).
      let head = JSON.stringify({ verts: 3, idx: 3, min: [0, 0, 0], size: [10, 5, 1], groups: [[0, 3, -1]], pics: [] }); while (head.length % 4) head += ' ';
      const b = Buffer.alloc(8 + head.length + 72 + 12); b.write('VSH1', 0, 'latin1'); b.writeUInt32LE(head.length, 4); b.write(head, 8, 'latin1');
      const v = 8 + head.length; b.writeUInt16LE(65535, v + 24); b.writeUInt16LE(65535, v + 50); [0, 1, 2].forEach((n, i) => b.writeUInt32LE(n, v + 72 + i * 4));
      const post = (body) => fetch(ctx.sp.base + '/api/admin/virtual/model?space=free&name=house.glb', { method: 'POST', headers: { cookie: ctx.sp.adminCookie, 'content-type': 'application/octet-stream' }, body });
      assert((await post(b.subarray(0, b.length - 4))).status === 400, 'a cut-off model was accepted');
      const r = await post(b); assert(r.status === 200, `the model was refused (${r.status})`);
      const d = await r.json(); assert(d.settings.scene === 'model' && d.settings.model.name === 'house.glb', JSON.stringify(d.settings.model));
      const pins = (await adminOk(ctx, 'PUT', '/virtual', { model: { pins: { 'Roof Line': [[0, 0.5, 1], [1, 0.5, 1]], Bad: [['x', 0, 0]], Worse: 'no' } } })).settings.model.pins;
      assert(Object.keys(pins).join() === 'Roof Line' && pins['Roof Line'].length === 2, `placed props: ${JSON.stringify(pins)}`);
      const got = await fetch(ctx.sp.base + '/api/virtual/model' + new URL(ctx.virtualUrl).search);
      assert(got.status === 200 && Buffer.from(await got.arrayBuffer()).equals(b), 'the page does not get the same model back');
    } },
  { doc: 'the admin unticks "A" and "B" from the virtual show\'s props   (each counts right away, and the list and the page stay where they are)', re: new RegExp(`^the admin unticks ${LIST} from the virtual show's props$`, 'i'),
    fn: async (ctx, list) => {
      const p = await openAdmin(ctx, 'virtual show'), all = names(list);
      await p.waitForSelector('#vsProps', { timeout: 10000 });
      const at = () => p.evaluate(() => { const e = document.querySelector('.vs-props'); return { list: e.scrollTop, page: document.scrollingElement.scrollTop, same: !!e.sameOne }; });
      await p.evaluate(() => { document.scrollingElement.scrollTop = 120; const e = document.querySelector('.vs-props'); e.scrollTop = 60; e.sameOne = true; });
      const from = await at(); assert(from.list > 0 && from.page > 0, 'nothing to scroll: ' + JSON.stringify(from));
      const stays = async (when) => { const now = await at(); assert(JSON.stringify(now) === JSON.stringify(from), `${when}: ${JSON.stringify(from)} became ${JSON.stringify(now)}`); };
      // Clicked in the page, so that the browser itself doesn't scroll the list.
      const click = (n) => p.evaluate((name) => [...document.querySelectorAll('.vs-props label')].find((l) => l.querySelector('.vs-pn span').textContent === name).querySelector('input').click(), n);
      const saved = (want) => eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); assert(d.settings.hidden.sort().join() === want.slice().sort().join(), 'left out: ' + d.settings.hidden); }, { timeout: 5000 });
      await click(all[0]); await stays('after a tick'); await saved(all.slice(0, 1)); await p.waitForTimeout(400); await stays('after saving');
      for (const n of all.slice(1)) await click(n);
      await saved(all); await p.waitForTimeout(6500); await stays('after a refresh');
      const off = await p.evaluate(() => [...document.querySelectorAll('.vs-props label')].filter((l) => !l.querySelector('input').checked).map((l) => l.querySelector('.vs-pn span').textContent));
      assert(off.sort().join() === all.slice().sort().join(), 'unticked: ' + off);
    } },
  { doc: 'the admin finds "Candy" in the virtual show\'s props and hides all listed   (search, then Hide all N listed)', re: new RegExp(`^the admin finds ${q} in the virtual show's props and hides all listed$`, 'i'),
    fn: async (ctx, text) => {
      const p = await openAdmin(ctx, 'virtual show');
      await p.waitForSelector('#vsProps', { timeout: 10000 });
      const chips = await p.locator('#vsProps .vs-chips').innerText();
      assert(!/null|undefined/.test(chips), 'the filters say: ' + chips);
      await p.fill('#vsProps input[type=search]', text);
      await p.locator('#vsProps button', { hasText: /^Hide all \d+ listed$/ }).click();
    } },
  { doc: 'the virtual show leaves out every prop with "Candy" in its name', re: new RegExp(`^the virtual show leaves out every prop with ${q} in its name$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/virtual'), want = d.layout.models.filter((m) => !m.big && m.name.includes(text)).map((m) => m.name).sort();
      assert(want.length > 1 && want.every((n) => d.settings.hidden.includes(n)), 'left out: ' + d.settings.hidden);
    }, { timeout: 5000 }) },
  { doc: 'the Virtual Show page lists only "A" under Out of date   (its song filter)', re: new RegExp(`^the Virtual Show page lists only ${q} under Out of date$`, 'i'),
    fn: async (ctx, n) => {
      const p = await openAdmin(ctx, 'virtual show');
      await p.locator('#vsRoot .vs-chip', { hasText: /^Out of date \d+$/ }).click();
      await eventually(async () => { const t = await p.$$eval('#vsRoot .vs-song .vs-title', (e) => e.map((x) => x.textContent)); assert(t.join() === n, 'listed: ' + t.join(', ')); });
      assert(await p.locator('#vsRoot .vs-song .vs-note-warn').first().textContent().then((t) => /changed since it was added/.test(t)), 'it does not say why');
    } },
  { doc: 'the admin presses + on the virtual show\'s Glow three times, and the page stays where it is   (a slider\'s number box)', re: /^the admin presses \+ on the virtual show's Glow three times, and the page stays where it is$/i,
    fn: async (ctx) => {
      const p = await openAdmin(ctx, 'virtual show');
      const plus = p.locator('#vsRoot button[aria-label="More Glow"]');
      await plus.scrollIntoViewIfNeeded();
      const y0 = await p.evaluate(() => document.scrollingElement.scrollTop);
      assert(y0 > 100, 'the page did not scroll down to it: ' + y0);
      for (let i = 0; i < 3; i++) { await plus.click(); await p.waitForTimeout(900); }   // each one saves, and the page is drawn again
      await p.waitForTimeout(1500);
      const y1 = await p.evaluate(() => document.scrollingElement.scrollTop);
      assert(Math.abs(y1 - y0) < 5, `the page moved from ${y0} to ${y1}`);
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); assert(Math.abs(d.settings.glow - 1.03) < 0.001, 'glow: ' + d.settings.glow); });
    } },
  { doc: 'the virtual show\'s preview stays in sight all the way down the page', re: /^the virtual show's preview stays in sight all the way down the page$/i,
    fn: async (ctx) => {
      const p = ctx.pages.get('admin') || await openAdmin(ctx, 'virtual show');
      for (const [width, height] of [[1400, 900], [2000, 1100], [1280, 720], [390, 844]]) {
        await p.setViewportSize({ width, height }); await p.waitForTimeout(600);
        // The whole way, short of the end of the page itself.
        for (const part of [0.3, 0.6, 0.9]) {
          const r = await p.evaluate(async (q) => { const e = document.scrollingElement; e.scrollTop = (e.scrollHeight - innerHeight) * q; await new Promise((ok) => setTimeout(ok, 150)); const b = document.querySelector('#vsRoot iframe').getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); const c = document.querySelector('#vsRoot .vs-stage .card').getBoundingClientRect(); return { y: e.scrollTop, top: b.top, bottom: b.bottom, card: Math.round(c.bottom), h: innerHeight, front: !!hit && hit.tagName === 'IFRAME' }; }, part);
          // Beside the panels, the whole preview card stays on the screen too (beta.18).
          assert(r.y > 50 && r.top >= 0 && r.bottom <= r.h && r.front && (width <= 1000 || r.card <= r.h), `at ${width}×${height}, ${part * 100}% down: ${JSON.stringify(r)}`);
        }
      }
      await p.setViewportSize({ width: 1400, height: 900 });
    } },
  { doc: 'the virtual show\'s preview stays in sight on a phone, also with something too wide on the page   (Chromium\'s phone mode, swiped with a finger)', re: /^the virtual show's preview stays in sight on a phone, also with something too wide on the page$/i,
    fn: async (ctx) => {
      // A phone sizes the page after the widest thing on it, and then "the top"
      // is above the screen. Only the visual viewport shows that.
      const c = await (await ctx.browser()).newContext({ viewport: { width: 384, height: 686 }, hasTouch: true, isMobile: true });
      try {
        await c.addCookies([{ name: ctx.sp.cookieName, value: ctx.sp.adminToken, url: ctx.sp.base }]);
        for (const where of ['', '#vsRoot', 'body']) {
          const p = await c.newPage(); await p.goto(ctx.sp.base + '/admin/?section=virtual'); await p.waitForSelector('#vsRoot iframe'); await p.waitForTimeout(800);
          if (where) await p.evaluate((w) => { const d = document.createElement('div'); d.style.cssText = 'width:560px;height:9px'; document.querySelector(w).append(d); }, where);
          const touch = await c.newCDPSession(p), send = (type, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 379, y }] });
          for (let i = 0; i < 3; i++) {
            await send('touchStart', 620); for (let y = 600; y >= 140; y -= 20) { await send('touchMove', y); await p.waitForTimeout(12); } await p.waitForTimeout(120); await send('touchEnd'); await p.waitForTimeout(150);
            const r = await p.evaluate(() => { const v = visualViewport, b = document.querySelector('#vsRoot iframe').getBoundingClientRect(); return { y: v.pageTop, top: b.top - v.offsetTop, bottom: b.bottom - v.offsetTop, h: v.height }; });
            assert(r.y > 300 * (i + 1) && r.top >= 0 && r.bottom <= r.h, `too wide in "${where}", swipe ${i + 1}: ${JSON.stringify(r)}`);
          }
          await p.close();
        }
      } finally { await c.close(); }
    } },
  { doc: 'the admin gives the virtual show the xLights file with the moving head in it', re: /^the admin gives the virtual show the xLights file with the moving head in it$/i,
    fn: async (ctx) => {
      const p = await openAdmin(ctx, 'virtual show'), F = require('./virtualfixture'); await p.waitForSelector('#vsHeadsFile', { state: 'attached', timeout: 10000 });
      await p.setInputFiles('#vsHeadsFile', { name: 'xlights_rgbeffects.xml', mimeType: 'text/xml', buffer: Buffer.from(F.RGBEFFECTS) });
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); assert(d.heads && d.heads.names.join() === 'Head 1', JSON.stringify(d.heads)); assert(d.songs.filter((s) => s.state === 'ready').every((s) => s.beams === 'old'), 'the songs aren\'t marked as needing to be added again'); }, { timeout: 5000 });
    } },
  { doc: 'the admin adds all the virtual show\'s songs again   (and they have the moving heads)', re: /^the admin adds all the virtual show's songs again$/i,
    fn: async (ctx) => {
      const p = ctx.pages.get('admin') || await openAdmin(ctx, 'virtual show'), press = (t) => p.click(`#vsRoot button:text-is("${t}")`);
      const before = (await adminOk(ctx, 'GET', '/virtual')).songs.filter((s) => s.state === 'ready').map((s) => s.id); assert(before.length, 'no songs to add again');
      await press('Add all songs again'); await press('Yes, copy them all again');
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'), q = d.songs.filter((s) => before.includes(s.id)); assert(!d.job && !d.queued && q.every((s) => s.state === 'ready' && s.beams === 'ok'), JSON.stringify(q)); }, { timeout: 30000 });
    } },
  { doc: 'the virtual show has N moving head beam(s) when the lights flash', re: /^the virtual show has (\d+) moving head beams? when the lights flash$/i,
    fn: async (ctx, n) => { await ctx.pages.get('virtual show').waitForFunction((k) => window.__virtual().beams === k, Number(n), { timeout: 15000, polling: 'raf' }); } },
  { doc: 'the admin removes the virtual show\'s moving heads', re: /^the admin removes the virtual show's moving heads$/i,
    fn: async (ctx) => { const d = await adminOk(ctx, 'DELETE', '/virtual/heads'); assert(d.heads === null, JSON.stringify(d.heads)); } },
  { doc: 'the virtual show\'s songs with moving heads need adding again', re: /^the virtual show's songs with moving heads need adding again$/i,
    fn: async (ctx) => { const q = (await adminOk(ctx, 'GET', '/virtual')).songs.filter((s) => s.state === 'ready'); assert(q.length && q.every((s) => s.beams === 'old'), JSON.stringify(q)); } },
  { doc: 'nothing is lit where the moving head hangs   (while the lights flash)', re: /^nothing is lit where the moving head hangs$/i,
    fn: async (ctx) => {
      const p = ctx.pages.get('virtual show');
      await p.waitForFunction(() => { const v = window.__virtual(); return v.frame >= 0 && v.lit; }, null, { timeout: 15000 });
      // Over two seconds, so also while everything else flashes.
      const most = await p.evaluate(() => new Promise((ok) => { let m = 0; const t = performance.now(), look = () => { const l = window.__virtual().lit; if (l) m = Math.max(m, ...l.flat()); if (performance.now() - t < 2500) requestAnimationFrame(look); else ok(m); }; look(); }));
      assert(most === 0, 'as bright as ' + most);
    } },
  { doc: 'the virtual show plays the player\'s file "X" after the show | when nothing is playing   (30 s, no music, not a ShowPilot song)', re: new RegExp(`^the virtual show plays the player's file ${q} (after the show|when nothing is playing)$`, 'i'),
    fn: async (ctx, n, when) => {
      const key = /after/i.test(when) ? 'after' : 'rest';
      const F = require('./virtualfixture'), files = ctx.sp.playerFiles;
      files[`/api/file/Sequences/${n}.fseq`] = F.buildFseq({ channels: F.buildMap().channels, frames: 1200, stepMs: 25, comp: 2, paint: F.flash });
      const list = JSON.parse(files['/api/files/Sequences']); list.files.push({ name: n + '.fseq', sizeBytes: files[`/api/file/Sequences/${n}.fseq`].length, playtimeSeconds: 30 });
      files['/api/files/Sequences'] = JSON.stringify(list);
      await adminOk(ctx, 'POST', '/virtual/layout');           // reads the list of files again
      await adminOk(ctx, 'POST', '/virtual/' + key, { name: n });
      await eventually(async () => { const d = await adminOk(ctx, 'GET', '/virtual'); assert(d[key] && d[key].state === 'ready' && !d.songs.some((x) => x.id === d[key].id), JSON.stringify(d[key])); }, { timeout: 20000 });
    } },
  { doc: 'the show player runs "X" without music, N seconds in', re: new RegExp(`^the show player runs ${q} without music, (\\d+) seconds in$`, 'i'),
    fn: async (ctx, n, sec) => { await ctx.player.call('POST', '/playing', { sequence: n, seconds_played: Number(sec) }); } },
  { doc: 'the virtual show shows | doesn\'t show its resting sequence', re: /^the virtual show (shows|doesn't show) its resting sequence$/i,
    fn: async (ctx, how) => eventually(async () => { const v = await ctx.pages.get('virtual show').evaluate(() => window.__virtual()); assert(v.resting === /^shows/i.test(how) && v.frame >= 0, JSON.stringify(v)); }, { timeout: 15000 }) },
  { doc: 'the virtual show starts from a view of the owner\'s choice', re: /^the virtual show starts from a view of the owner's choice$/i,
    fn: async (ctx) => {
      const bad = (await adminOk(ctx, 'PUT', '/virtual', { view: { yaw: 'x', pitch: 0, zoom: 1 } })).settings.view; assert(bad === null, 'a broken view was kept');
      const v = (await adminOk(ctx, 'PUT', '/virtual', { view: { yaw: 0.8, pitch: 0.3, zoom: 0.6 } })).settings.view; assert(v && v.yaw === 0.8, JSON.stringify(v));
    } },
  { doc: 'the virtual show has the owner\'s view   (it sways a little)', re: /^the virtual show has the owner's view$/i,
    fn: async (ctx) => eventually(async () => { const { view: v } = await ctx.pages.get('virtual show').evaluate(() => window.__virtual()); assert(Math.abs(v.yaw - 0.8) < 0.2 && Math.abs(v.pitch - 0.3) < 0.02 && Math.abs(v.zoom - 0.6) < 0.02, JSON.stringify(v)); }, { timeout: 15000 }) },
  { doc: 'they look somewhere else in the virtual show', re: /^they look somewhere else in the virtual show$/i,
    fn: async (ctx) => { const p = ctx.pages.get('virtual show'); await p.mouse.move(300, 200); await p.mouse.down(); await p.mouse.move(700, 120, { steps: 6 }); await p.mouse.up(); await eventually(async () => { const { view: v } = await p.evaluate(() => window.__virtual()); assert(v.yaw < 0, JSON.stringify(v)); }); } },
  { doc: 'they press the virtual show\'s reset button', re: /^they press the virtual show's reset button$/i, fn: async (ctx) => { await ctx.pages.get('virtual show').click('#center'); } },
  { doc: 'the virtual show starts with plain ground and a starry sky', re: /^the virtual show starts with plain ground and a starry sky$/i,
    fn: async (ctx) => { const { settings: s } = await adminOk(ctx, 'GET', '/virtual'); assert(s.ground === 'plain' && s.back === 'plain', JSON.stringify([s.ground, s.back])); } },
  { doc: 'the admin adds a background picture to the virtual show', re: /^the admin adds a background picture to the virtual show$/i,
    fn: async (ctx) => {
      const headers = { cookie: ctx.sp.adminCookie, 'content-type': 'application/octet-stream' }, post = (body) => fetch(ctx.sp.base + '/api/admin/virtual/backdrop', { method: 'POST', headers, body });
      assert((await post(Buffer.from('not a picture'))).status === 400, 'something that isn’t a picture was taken');
      ctx.backdrop = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      const r = await post(ctx.backdrop); assert(r.status === 200, 'HTTP ' + r.status);
    } },
  { doc: 'the virtual show has the owner\'s background picture', re: /^the virtual show has the owner's background picture$/i,
    fn: async (ctx) => {
      const { settings: s } = await adminOk(ctx, 'GET', '/virtual'); assert(s.back === 'picture' && s.backdrop.rev, JSON.stringify(s.backdrop));
      const get = () => fetch(ctx.sp.base + '/api/virtual/backdrop', { headers: { cookie: ctx.sp.adminCookie } });
      const r = await get(); assert(r.status === 200 && r.headers.get('content-type') === 'image/png' && Buffer.from(await r.arrayBuffer()).equals(ctx.backdrop), 'HTTP ' + r.status);
      const after = (await adminOk(ctx, 'DELETE', '/virtual/backdrop')).settings; assert(after.back === 'plain' && !after.backdrop.rev && (await get()).status === 404, JSON.stringify(after.backdrop));
    } },
  { doc: 'the virtual show\'s lyrics go above the controls', re: /^the virtual show's lyrics go above the controls$/i,
    fn: async (ctx) => { const s = (await adminOk(ctx, 'PUT', '/virtual', { lyrics: 'bar' })).settings; assert(s.lyrics === 'bar', JSON.stringify(s.lyrics)); } },
  { doc: 'the virtual show offers lyrics but doesn\'t show them', re: /^the virtual show offers lyrics but doesn't show them$/i,
    fn: async (ctx) => { const p = ctx.pages.get('virtual show'); await p.waitForSelector('#words:not([hidden])', { timeout: 15000 }); assert(await p.locator('#lyrics').isHidden(), 'the lyrics are on by themselves'); } },
  { doc: 'they press Aa in the virtual show', re: /^they press Aa in the virtual show$/i, fn: async (ctx) => { await ctx.pages.get('virtual show').click('#words'); } },
  { doc: 'the virtual show has the words of "Song" above the controls', re: new RegExp(`^the virtual show has the words of ${q} above the controls$`, 'i'),
    fn: async (ctx, song) => {
      const p = ctx.pages.get('virtual show'), row = ctx.sp.db.prepare('SELECT lines_json FROM sequence_lyrics WHERE sequence_name = ?').get(song);
      const want = JSON.parse(row.lines_json).map((l) => l.w.map((w) => w[2]).join(' '));
      const id = ctx.sp.db.prepare('SELECT id FROM sequences WHERE name = ?').get(song).id;
      const got = await p.evaluate((n) => fetch('/api/virtual/lyrics/' + n).then((r) => r.json()), id);
      assert(JSON.stringify(got.lines.map((l) => l.w.map((w) => w[2]).join(' '))) === JSON.stringify(want), JSON.stringify(got));
      assert(await p.locator('#lyrics.bar').count() === 1 && !(await p.evaluate(() => document.getElementById('lyrics').hidden)), 'the lyrics are not above the controls');
    } },
  { doc: 'the show player goes quiet', re: /^the show player goes quiet$/i, fn: async (ctx) => { await new Promise((ok) => setTimeout(ok, 5500)); await ctx.player.call('POST', '/playing', { sequence: '' }); } },
  { doc: 'the virtual show runs "X" live, without sound, past its end', re: new RegExp(`^the virtual show runs ${q} live, without sound, past its end$`, 'i'),
    fn: async (ctx, n) => {
      const now = () => ctx.pages.get('virtual show').evaluate(() => window.__virtual());
      await eventually(async () => { const v = await now(); assert(v.title === n && v.live && !v.sounding && v.pos > 1 && v.pos < 20 && v.frame >= 0, JSON.stringify(v)); }, { timeout: 15000 });
    } },
  { doc: 'someone far away opens the virtual show [without its key]',
    re: /^someone far away opens the virtual show( without its key)?$/i,
    fn: async (ctx, nokey) => {
      const c = await (await ctx.browser()).newContext({ viewport: { width: 640, height: 400 } });
      const p = await c.newPage();
      p.on('pageerror', (e) => ctx.pageErrors.push(e.message));
      ctx.pages.set('virtual show', p);
      await p.goto(nokey || !ctx.virtualUrl ? ctx.sp.base + '/virtual' : ctx.virtualUrl);
    } },
  { doc: 'phone tv opens the virtual show, recording what it plays   (every later piece of a song comes 3 s late, so the joins are heard while it plays)', re: /^phone tv opens the virtual show, recording what it plays$/i,
    browser: true,
    fn: async (ctx) => {
      await STEPS.find((x) => x.re.test('phone tv opens the viewer page, recording what it plays')).fn(ctx, 'tv');
      const p = pageOf(ctx, 'phone tv'), had = new Set(); ctx.pages.set('virtual show', p); ctx.asked = [];
      const nameOf = (u) => ctx.sp.db.prepare('SELECT name FROM sequences WHERE id = ?').get(Number(new URL(u).pathname.split('/').pop().split('.')[0])).name;
      await p.route('**/api/virtual/sound/**', async (r) => { const u = r.request().url(), k = nameOf(u); if (/for=/.test(u) && had.has(k) && !ctx.cell) await new Promise((ok) => setTimeout(ok, 3000)); had.add(k); await r.continue().catch(() => {}); });
      p.on('response', (r) => { if (r.url().includes('/api/virtual/sound/')) ctx.asked.push({ q: new URL(r.url()).search, name: nameOf(r.url()), type: r.headers()['x-audio-skip-sec'] ? 'opus' : 'mpeg', at: Date.now() }); });
      await p.goto(ctx.virtualUrl);
    } },
  { doc: 'the virtual show made its first sound within N ms of the tap, and is in time with the show N s later   (30 ms counts as in time)', re: /^the virtual show made its first sound within (\d+) ms of the tap, and is in time with the show (\d+) s later$/i,
    fn: async (ctx, ms, sec) => {
      const p = ctx.pages.get('virtual show'), v = () => p.evaluate(() => window.__virtual());
      const took = await eventually(async () => { const x = await v(); assert(x.startMs !== null, 'no sound yet'); return x.startMs; }, { timeout: 15000 });
      if (process.env.SP_SAY) console.log('    first sound after ' + took + ' ms');
      assert(took <= Number(ms), `it took ${took} ms`); await p.waitForTimeout(Number(sec) * 1000);
      const late = []; for (let i = 0; i < 8; i++) { const x = await v(); if (x.sync) late.push(x.sync.lateMs); await p.waitForTimeout(250); }
      const mid = late.sort((a, b) => a - b)[late.length >> 1]; assert(late.length && Math.abs(mid) <= 30, `off by ${mid} ms`);
    } },
  { doc: 'the virtual show says "X"', re: new RegExp(`^the virtual show says ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => { const t = (await ctx.pages.get('virtual show').innerText('body')).replace(/’/g, "'"); assert(t.includes(text), `it says: ${t.slice(0, 200)}`); }, { timeout: 12000 }) },
  { doc: 'they press Watch   (on the virtual show)', re: /^they press Watch$/i,
    fn: async (ctx) => { await ctx.pages.get('virtual show').click('#go'); } },
  { doc: 'they pick "A" from the virtual show\'s list', re: new RegExp(`^they pick ${q} from the virtual show's list$`, 'i'),
    fn: async (ctx, n) => { const p = ctx.pages.get('virtual show'); if (await p.locator('#list').isHidden()) await p.click('#songs'); await p.locator('#list button', { hasText: n }).last().click(); } },
  { doc: 'the virtual show plays "A" with its sound, live   (or: as a replay)',
    re: new RegExp(`^the virtual show plays ${q} with its sound, (live|as a replay)$`, 'i'),
    fn: async (ctx, n, how) => eventually(async () => {
      const v = await ctx.pages.get('virtual show').evaluate(() => window.__virtual());
      assert(v.title === n && v.sounding && v.frame >= 0 && v.live === (how.toLowerCase() === 'live'), JSON.stringify(v));
    }, { timeout: 15000 }) },
  { doc: 'the show\'s audio offset is N ms', re: /^the show's audio offset is (\d+) ms$/i,
    fn: async (ctx, ms) => { await adminOk(ctx, 'PUT', '/config', { audio_sync_offset_ms: Number(ms) }); } },
  { doc: 'the virtual show\'s sound is N ms behind the show player   (give or take 150 ms)', re: /^the virtual show's sound is (\d+) ms behind the show player$/i,
    fn: async (ctx, ms) => eventually(async () => {
      const behind = await ctx.pages.get('virtual show').evaluate(async () => {
        // The answer can wait a second for the page when drawing is slow (GitHub's
        // machines have no graphics chip), and the show plays on meanwhile. The
        // browser notes when it really came in: count from there.
        const u = new URL('/api/virtual/state' + location.search, location.href); u.searchParams.set('t', Math.random());
        performance.clearResourceTimings();
        const j = await (await fetch(u, { cache: 'no-store' })).json(), now = performance.now(), pos = window.__virtual().pos;
        let came; for (let i = 0; i < 40 && !came; i++) { came = performance.getEntriesByName(u.href)[0]; if (!came) await new Promise((ok) => setTimeout(ok, 25)); }
        if (!came) throw new Error('the browser did not note when the answer came in');
        return Math.round((j.live.pos + (j.serverNowMs - j.live.atMs + now - came.responseStart) / 1000 - pos) * 1000);
      });
      assert(Math.abs(behind - Number(ms)) <= 150, `it is ${behind} ms behind`);
    }, { timeout: 12000 }) },
  { doc: 'the virtual show\'s lights stay within N ms of its sound', re: /^the virtual show's lights stay within (\d+) ms of its sound$/i,
    fn: async (ctx, ms) => {
      // Each time a new picture goes up: how far is it from what's being heard?
      const gaps = await ctx.pages.get('virtual show').evaluate(() => new Promise((ok) => {
        const out = []; let f = null; const t = performance.now();
        (function g() { const v = window.__virtual(); if (v.frame !== f && v.frame >= 0) { if (f !== null) out.push(Math.abs(v.pos * 1000 - v.frame * v.stepMs)); f = v.frame; } if (performance.now() - t < 4000) requestAnimationFrame(g); else ok(out); })();
      }));
      gaps.sort((a, b) => a - b);
      assert(gaps.length > 5, 'hardly any pictures were drawn');
      const mid = gaps[gaps.length >> 1];
      assert(mid <= Number(ms), `the typical gap is ${mid.toFixed(0)} ms`);
    } },
  { doc: 'the virtual show has no media player, and its sound isn\'t sent as a playable file',
    re: /^the virtual show has no media player, and its sound isn't sent as a playable file$/i,
    fn: async (ctx) => {
      const r = await ctx.pages.get('virtual show').evaluate(async () => {
        const s = await (await fetch('/api/virtual/state' + location.search)).json();
        const t = await (await fetch('/api/virtual/sound-ticket/' + s.live.id + location.search)).json();
        const b = new Uint8Array(await (await fetch(t.url + location.search)).arrayBuffer());
        return { players: document.querySelectorAll('audio, video').length, start: String.fromCharCode(...b.slice(0, 4)), size: b.length };
      });
      assert(r.players === 0, 'there is a media player on the page');
      assert(r.size > 1000 && r.start !== 'RIFF', `the file starts with ${r.start} (${r.size} bytes)`);
    } },
  { doc: 'the virtual show won\'t give out the lights or sound of "A"', re: new RegExp(`^the virtual show won't give out the lights or sound of ${q}$`, 'i'),
    fn: async (ctx, n) => {
      const id = (await adminOk(ctx, 'GET', '/virtual')).songs.find((x) => x.title === n).id;
      const meta = JSON.parse(require('fs').readFileSync(require('path').join(ctx.sp.app, 'data', 'virtual-show', 'songs', id + '.json'), 'utf8'));
      for (const u of [`/sound-ticket/${id}`, `/lights/${id}/${meta.rev}/0`]) { const r = await fetch(ctx.sp.base + '/api/virtual' + u + new URL(ctx.virtualUrl).search); assert(r.status === 403, `${u} answered ${r.status}`); }
    } },
  // ---- Show display (v0.33.290-beta.7+) ----
  { doc: 'the show display is on [without a key] [with panels "qr" and "board"] [showing each panel for N seconds]',
    re: new RegExp(`^the show display is on( without a key)?(?: with panels ${LIST})?(?: showing each panel for (\\d+) seconds)?$`, 'i'),
    fn: async (ctx, nokey, panels, secs) => {
      const body = { enabled: true, keyRequired: !nokey };
      if (panels) { const want = names(panels); body.panels = ['qr', 'now', 'board', 'messages', 'custom', 'countdown'].map(id => ({ id, on: want.includes(id) })); }
      if (secs) body.seconds = Number(secs);
      const d = await adminOk(ctx, 'PUT', '/display', body);
      ctx.displayKey = d.settings.key;
    } },
  { doc: 'the show display shows "X" when the show is off, and the show starts at "17:30"',
    re: new RegExp(`^the show display shows (countdown|qr|custom|dim|black) when the show is off, and the show starts at ${q}$`, 'i'),
    fn: async (ctx, action, at) => { await adminOk(ctx, 'PUT', '/display', { offAction: action.toLowerCase(), showStart: at }); } },
  { doc: 'the show display has a show every night that\'s on now and ends in N hours',
    re: /^the show display has a show every night that's on now and ends in (\d+) hours?$/i,
    fn: async (ctx, n) => {
      const hm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
      const start = hm(Date.now() - 3600000), end = hm(Date.now() + Number(n) * 3600000 + 60000);
      await adminOk(ctx, 'PUT', '/display', { week: [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start, end })), dates: [] });
    } },
  { doc: 'the show display has a show every night starting in under a minute   (the next whole minute; waits if that\'s under 20 seconds away)',
    re: /^the show display has a show every night starting in under a minute$/i,
    fn: async (ctx) => {
      while (new Date().getSeconds() > 40) await new Promise(r => setTimeout(r, 1000));
      const d = new Date(Date.now() + 60000);
      const start = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      const e = new Date(Date.now() + 3 * 3600000);
      const end = String(e.getHours()).padStart(2, '0') + ':' + String(e.getMinutes()).padStart(2, '0');
      await adminOk(ctx, 'PUT', '/display', { offAction: 'countdown', week: [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start, end })), dates: [] });
    } },
  { doc: 'the countdown says "N seconds", not "0:N"',
    re: /^the countdown says "N seconds", not "0:N"$/i,
    fn: async (ctx) => eventually(async () => {
      const t = await pageOf(ctx, 'screen').evaluate(() => { const c = document.querySelector('[data-countdown]'); return c ? c.textContent : null; });
      assert(/^\d{1,2} seconds?$/.test(t || ''), `the countdown says ${JSON.stringify(t)}`);
    }, { timeout: 15000 }) },
  { doc: 'the show display counts the show as on "While songs play" | "During show times" | "Always on" | "Always off"   (saved)',
    re: new RegExp(`^the show display counts the show as on ${q}$`, 'i'),
    fn: async (ctx, w) => { const v = { 'while songs play': 'playing', 'during show times': 'times', 'always on': 'on', 'always off': 'off' }[w.toLowerCase()]; assert(v, 'no such choice'); await adminOk(ctx, 'PUT', '/display', { onWhen: v }); } },
  { doc: 'the show player sets the show display mode to "Always off"   (the FPP command)',
    re: new RegExp(`^the show player sets the show display mode to ${q}$`, 'i'),
    fn: async (ctx, w) => { const r = await ctx.player.call('POST', '/display-state', { onWhen: w }); assert(r && r.ok, JSON.stringify(r)); } },
  { doc: 'the show player turns the show display off | on   (the FPP command)',
    re: /^the show player turns the show display (off|on)$/i,
    fn: async (ctx, w) => {
      const r = await ctx.player.call('POST', '/display-state', { enabled: w.toLowerCase() });
      assert(r && r.ok && r.enabled === (w.toLowerCase() === 'on' ? 1 : 0), JSON.stringify(r));
      const g = await ctx.player.call('GET', '/display-state');
      assert(g.enabled === r.enabled, JSON.stringify(g));
    } },
  { doc: 'the show display has a show only tomorrow, from "17:30" to "22:00"   (Show times: every other day off; the test server\'s time zone)',
    re: new RegExp(`^the show display has a show only tomorrow, from ${q} to ${q}$`, 'i'),
    fn: async (ctx, start, end) => {
      const tomorrow = new Date(Date.now() + 86400000).getDay();
      const week = [0, 1, 2, 3, 4, 5, 6].map((i) => (i === tomorrow ? { on: true, start, end } : { on: false, start: '', end: '' }));
      await adminOk(ctx, 'PUT', '/display', { offAction: 'countdown', week, dates: [] });
    } },
  { doc: 'the screen opens the show display [with its key | without the key]',
    re: /^the screen opens the show display(?: (with its key|without the key))?$/i,
    browser: true,
    fn: async (ctx, how) => {
      const browser = await ctx.browser();
      const c = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await c.newPage();
      page.on('pageerror', e => ctx.pageErrors.push(`screen: ${e.message}`));
      ctx.pages.set('screen', page);
      const key = how && /with its key/i.test(how) ? '?key=' + encodeURIComponent(ctx.displayKey || '') : '';
      await page.goto(ctx.sp.base + '/display' + key, { timeout: 15000 });
      await page.waitForTimeout(1500);
    } },
  { doc: 'the screen shows "text"   (the panel showing now, or a message)',
    re: new RegExp(`^the screen shows ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const t = await pageOf(ctx, 'screen').evaluate(() => {
        const on = document.querySelector('.sp-screen.on, .panel.on, .combined, .msg, .sp-custom');
        // Seen, not just there: a note inside a stage with no size is a black screen.
        if (on && on.getBoundingClientRect().width < 50) return '(nothing visible)';
        return (on ? on.innerText : '') + '\n' + (document.querySelector('.top') || { innerText: '' }).innerText;
      });
      assert(t.includes(text), `the screen doesn't show "${text}" (shows: ${t.replace(/\s+/g, ' ').slice(0, 160)})`);
    }, { timeout: 20000 }) },
  { doc: 'the screen does not show "text"   (the panel showing now)',
    re: new RegExp(`^the screen does not show ${q}$`, 'i'),
    fn: async (ctx, text) => {
      await pageOf(ctx, 'screen').waitForTimeout(1500);
      const t = await pageOf(ctx, 'screen').evaluate(() => { const on = document.querySelector('.sp-screen.on, .panel.on, .combined, .msg, .sp-custom'); return on ? on.innerText : ''; });
      assert(!t.includes(text), `the screen shows "${text}" (shows: ${t.replace(/\s+/g, ' ').slice(0, 160)})`);
    } },
  // Sections (v0.33.290-beta.19+)
  { doc: 'the show display\'s "now" panel gets the line "text" [in Large]   (a line of the owner\'s own, at the end; Small | Medium | Large | Extra large | Huge)',
    re: new RegExp(`^the show display's ${q} panel gets the line ${q}(?: in (Small|Medium|Large|Extra large|Huge))?$`, 'i'),
    fn: async (ctx, panel, text, size) => {
      const d = await adminOk(ctx, 'GET', '/display');
      const secs = d.settings.sections;
      const key = { small: 's', medium: 'm', large: 'ml', 'extra large': 'mxl', huge: 'l' }[String(size || 'medium').toLowerCase()];
      secs[panel] = secs[panel].concat([{ id: 'line-t' + Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 5), on: true, text, size: key }]);
      await adminOk(ctx, 'PUT', '/display', { sections: secs });
    } },
  { doc: 'the screen shows "A" bigger than "B"   (text size on the screen)',
    re: new RegExp(`^the screen shows ${q} bigger than ${q}$`, 'i'),
    fn: async (ctx, a, b) => eventually(async () => {
      const sz = await pageOf(ctx, 'screen').evaluate(([a, b]) => {
        const f = (t) => { const e = [...document.querySelectorAll('.panel.on div, .panel div')].find(x => x.children.length === 0 && x.textContent.trim() === t); return e ? parseFloat(getComputedStyle(e).fontSize) : null; };
        return [f(a), f(b)];
      }, [a, b]);
      assert(sz[0] && sz[1] && sz[0] > sz[1], `"${a}" is ${sz[0]}px and "${b}" is ${sz[1]}px`);
    }) },
  { doc: 'the admin drags the "Cover art" part above "Title" in Sections | the "Now playing" panel … in Panels   (by its handle, with the mouse)',
    re: new RegExp(`^the admin drags the ${q} (?:part|panel) (above|below) ${q} in (Sections|Panels)$`, 'i'),
    fn: async (ctx, a, where, b, card) => {
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdPanels');
      const row = (t) => p.locator((/panels/i.test(card) ? '#sdPanels' : '#sdSections') + ' .sd-panel', { has: p.locator('b', { hasText: new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) }).first();
      await row(b).scrollIntoViewIfNeeded(); await row(a).scrollIntoViewIfNeeded();
      const g = await row(a).locator('.sd-grip').boundingBox();
      const t = await row(b).boundingBox();
      assert(g && t, 'no such parts');
      await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await p.mouse.down();
      const y = where.toLowerCase() === 'above' ? t.y + 4 : t.y + t.height - 4;
      for (let k = 1; k <= 12; k++) await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + (y - g.y - g.height / 2) * k / 12);
      await p.mouse.up();
      await p.waitForTimeout(1500);
    } },
  { doc: 'the show display\'s panels are in the order "now", "qr", …   (saved)',
    re: new RegExp(`^the show display's panels are in the order ${LIST}$`, 'i'),
    fn: async (ctx, list) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/display');
      const got = d.settings.panels.map(x => x.id).slice(0, names(list).length);
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `the panels start ${JSON.stringify(d.settings.panels.map(x => x.id))}`);
    }) },
  { doc: 'the admin moves the "Artist" part up with the keyboard   (Sections: focus its handle, press the up arrow)',
    re: new RegExp(`^the admin moves the ${q} part (up|down) with the keyboard$`, 'i'),
    fn: async (ctx, a, dir) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('#sdSections .sd-panel', { has: p.locator('b', { hasText: a }) }).first().locator('.sd-grip').focus();
      await p.keyboard.press(dir.toLowerCase() === 'up' ? 'ArrowUp' : 'ArrowDown');
      await p.waitForTimeout(1500);
    } },
  { doc: 'the show display\'s "now" panel parts are in the order "cover", "kicker", …   (saved)',
    re: new RegExp(`^the show display's ${q} panel parts are in the order ${LIST}$`, 'i'),
    fn: async (ctx, panel, list) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/display');
      const got = (d.settings.sections[panel] || []).map(x => x.id).filter(id => !/^line-/.test(id));
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `the order is ${JSON.stringify(got)}`);
    }) },
  { doc: 'the show display\'s "qr" panel shows only "headline", "code" and "line"   (Sections: these parts on, in this order; the rest off)',
    re: new RegExp(`^the show display's ${q} panel shows only ${LIST}$`, 'i'),
    fn: async (ctx, panel, list) => {
      const d = await adminOk(ctx, 'GET', '/display');
      const secs = d.settings.sections;
      const want = names(list);
      const byId = new Map(secs[panel].map(x => [x.id, x]));
      want.forEach(id => assert(byId.has(id), `no "${id}" part on the "${panel}" panel`));
      secs[panel] = want.map(id => ({ ...byId.get(id), on: true })).concat(secs[panel].filter(x => !want.includes(x.id)).map(x => ({ ...x, on: false })));
      await adminOk(ctx, 'PUT', '/display', { sections: secs });
    } },
  { doc: 'the show display is turned for a portrait screen',
    re: /^the show display is turned for a portrait screen$/i,
    fn: async (ctx) => { await adminOk(ctx, 'PUT', '/display', { orientation: 'portrait' }); } },
  { doc: 'the screen shows, top to bottom, "text", the QR code, "text"   (the panel on screen; "the QR code" and "the cover" stand for pictures)',
    re: /^the screen shows, top to bottom, (.+)$/i,
    fn: async (ctx, spec) => eventually(async () => {
      const want = [...spec.matchAll(/"([^"]*)"|the (QR code|cover)/gi)].map(m => m[1] !== undefined ? m[1] : '[' + m[2].toLowerCase() + ']');
      const got = await pageOf(ctx, 'screen').evaluate(() => {
        const p = document.querySelector('.panel.on') || document.querySelector('.panel');
        if (!p) return null;
        const out = [];
        const walk = (e) => {
          if (e.classList && e.classList.contains('qrbox')) { out.push({ y: e.getBoundingClientRect(), t: '[qr code]' }); return; }
          if (e.classList && e.classList.contains('cover')) { out.push({ y: e.getBoundingClientRect(), t: '[cover]' }); return; }
          if (e.children.length === 0 || [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) { const t = e.innerText.trim(); if (t) out.push({ y: e.getBoundingClientRect(), t }); return; }
          [...e.children].forEach(walk);
        };
        walk(p);
        // In the screen's own up-down direction: a turned screen's "down" is sideways on the page.
        const st = document.querySelector('#stage') || document.body;
        const m = (getComputedStyle(st).transform || '').match(/matrix\(([^)]+)\)/);
        const rot = m ? Math.round(Math.atan2(Number(m[1].split(',')[1]), Number(m[1].split(',')[0])) * 180 / Math.PI) : 0;
        const key = (r) => rot === 90 ? -r.left : rot === -90 ? r.left : r.top;
        return out.map(o => ({ k: key(o.y), t: o.t.replace(/^(127\.0\.0\.1|localhost):\d+$/, '$1') })).sort((a, b) => a.k - b.k).map(o => o.t);
      });
      assert(got && JSON.stringify(got) === JSON.stringify(want), `the screen shows ${JSON.stringify(got)}`);
    }) },
  { doc: 'the show display\'s "now" panel shows its "lyrics" part   (Sections: tick a built-in part)',
    re: new RegExp(`^the show display's ${q} panel shows its ${q} part$`, 'i'),
    fn: async (ctx, panel, id) => {
      const d = await adminOk(ctx, 'GET', '/display');
      const secs = d.settings.sections;
      secs[panel] = secs[panel].map(x => x.id === id ? { ...x, on: true } : x);
      assert(secs[panel].some(x => x.id === id && x.on), `no "${id}" part on the "${panel}" panel`);
      await adminOk(ctx, 'PUT', '/display', { sections: secs });
    } },
  { doc: 'the admin ticks the word highlight on the Live lyrics part   (Show Display → Sections → Now playing; saves by itself)',
    re: /^the admin ticks the word highlight on the Live lyrics part$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      const box = p.locator('#sdSections [data-lyrics-highlight]').first();
      await box.waitFor({ timeout: 8000 });
      await box.scrollIntoViewIfNeeded();
      await box.check();
      await eventually(async () => {
        const d = await adminOk(ctx, 'GET', '/display');
        const x = d.settings.sections.now.find(y => y.id === 'lyrics');
        assert(x && x.highlight === true, `the lyrics part saved ${JSON.stringify(x)}`);
      });
    } },
  { doc: 'the screen lights up "A" as sung and "B" as being sung   (the word highlight on the live lyrics)',
    re: new RegExp(`^the screen lights up ${q} as sung and ${q} as being sung$`, 'i'),
    fn: async (ctx, a, b) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => {
        const e = document.querySelector('.panel.on [data-lyr] .lyr-cur, [data-lyr] .lyr-cur');
        if (!e) return null;
        const ws = [...e.querySelectorAll('.lyr-w')];
        const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || getComputedStyle(e.closest('[data-lyr]')).getPropertyValue('--accent').trim();
        return { sung: ws.filter(w => w.classList.contains('sung')).map(w => w.textContent), now: ws.filter(w => w.classList.contains('now')).map(w => w.textContent),
          rest: ws.filter(w => !w.classList.contains('sung') && !w.classList.contains('now')).map(w => w.textContent),
          colorNow: ws.find(w => w.classList.contains('now')) ? getComputedStyle(ws.find(w => w.classList.contains('now'))).color : '',
          colorRest: ws.find(w => !w.classList.contains('sung') && !w.classList.contains('now')) ? getComputedStyle(ws.find(w => !w.classList.contains('sung') && !w.classList.contains('now'))).color : '' };
      });
      assert(r, 'no lyrics on the screen');
      assert(r.sung.includes(a) && r.now.includes(b), `sung ${JSON.stringify(r.sung)}, being sung ${JSON.stringify(r.now)}`);
      assert(r.rest.length > 0 && r.colorNow !== r.colorRest, `the lit word isn't a different color (${r.colorNow} vs ${r.colorRest})`);
    }, { timeout: 15000 }) },
  { doc: 'the screen shows the lyric line "text" as plain text   (no word highlight)',
    re: new RegExp(`^the screen shows the lyric line ${q} as plain text$`, 'i'),
    fn: async (ctx, line) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => { const e = document.querySelector('[data-lyr] .lyr-cur'); return e ? [e.textContent, e.querySelectorAll('.lyr-w').length] : null; });
      assert(r && r[0] === line, `the lyric line is ${JSON.stringify(r && r[0])}`);
      assert(r[1] === 0, `the line is split into ${r[1]} highlighted words`);
    }, { timeout: 15000 }) },
  { doc: 'the screen shows the lyric line "text" with "next line" under it',
    re: new RegExp(`^the screen shows the lyric line ${q} with ${q} under it$`, 'i'),
    fn: async (ctx, line, next) => eventually(async () => {
      const t = await pageOf(ctx, 'screen').evaluate(() => { const e = document.querySelector('.panel.on [data-lyr], [data-lyr]'); return e ? [e.querySelector('.lyr-cur').textContent, e.querySelector('.lyr-next').textContent, getComputedStyle(e).visibility] : null; });
      assert(t && t[0] === line && t[1] === next && t[2] === 'visible', `the lyrics part shows ${JSON.stringify(t)}`);
    }, { timeout: 15000 }) },
  // My own layout (v0.33.290-beta.20+)
  { doc: 'the show display uses its own layout "HTML"   (saved as the only layout and picked)',
    re: new RegExp(`^the show display uses its own layout ${q}$`, 'i'),
    fn: async (ctx, html) => {
      await adminOk(ctx, 'PUT', '/display', { design: 'code', layouts: [{ id: 'testlay1', name: 'Test', html, css: '.sp-custom h2 { font-size: 90px; margin: 120px; }' }], activeLayout: 'testlay1' });
    } },
  { doc: 'the screen\'s layout has no scripts or on…= handlers',
    re: /^the screen's layout has no scripts or on…= handlers$/i,
    fn: async (ctx) => {
      const r = await pageOf(ctx, 'screen').evaluate(() => { const c = document.querySelector('.sp-custom'); return c ? { scripts: c.querySelectorAll('script').length, on: [...c.querySelectorAll('*')].filter(e => [...e.attributes].some(a => /^on/i.test(a.name))).length, hacked: document.title === 'hacked' || !!window.__h } : null; });
      assert(r, 'no layout on the screen');
      assert(!r.scripts && !r.on && !r.hacked, `left in: ${JSON.stringify(r)}`);
    } },
  { doc: 'the show player switches the show display to "Layout name" (on the "Garage" screen | on all screens)   (the FPP command; "Built-in panels" for the panels)',
    re: new RegExp(`^the show player switches the show display to ${q}(?: on (?:the ${q} screen|(all screens)))?$`, 'i'),
    fn: async (ctx, name, screen, all) => { ctx.lastResponse = await ctx.player.call('POST', '/display-layout', Object.assign({ name }, screen ? { screen } : all ? { screen: 'All screens' } : {})); } },
  { doc: 'the show player\'s list of show display screens is "Main screen", "Garage", …',
    re: new RegExp(`^the show player's list of show display screens is ${LIST}$`, 'i'),
    fn: async (ctx, list) => { const r = await ctx.player.call('GET', '/display-screens'); assert(JSON.stringify(r.screens) === JSON.stringify(names(list)), `the list is ${JSON.stringify(r.screens)}`); } },
  // More screens (v0.33.290-beta.35+)
  { doc: 'the show display has a screen "Garage" showing "Built-in panels" | "Layout name" | the main screen\'s layout',
    re: new RegExp(`^the show display has a screen ${q} showing (?:${q}|the main screen's layout)$`, 'i'),
    fn: async (ctx, name, layoutName) => {
      const cur = await adminOk(ctx, 'GET', '/display');
      let layout = 'main';
      if (layoutName) layout = /built-in/i.test(layoutName) ? 'sections' : ((cur.settings.layouts || []).find(l => l.name === layoutName) || {}).id;
      assert(layout, `no layout named "${layoutName}"`);
      const list = (cur.settings.screens || []).concat([{ id: 'scr' + Date.now().toString(36).slice(-8), name, layout }]);
      const d = await adminOk(ctx, 'PUT', '/display', { screens: list });
      ctx.screenKeys = ctx.screenKeys || {};
      for (const sc of d.settings.screens) ctx.screenKeys[sc.name] = sc.key;
      assert(ctx.screenKeys[name], 'the screen wasn\'t saved');
    } },
  { doc: 'the "Garage" screen gets its own look on the Show Display page, turned for a portrait screen   (admin page: Its own look, then Portrait, turned right)',
    re: new RegExp(`^the ${q} screen gets its own look on the Show Display page, turned for a portrait screen$`, 'i'),
    fn: async (ctx, name) => {
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdScrBar');
      await p.locator('#sdScreenPick').selectOption({ label: name });
      await p.locator(`#sdLook select[aria-label="Look for ${name}"]`).selectOption('own');
      await p.locator(`#sdScrBar [aria-label="Screen shape for ${name}"] [data-shape="portrait"]`).click();
      await p.waitForTimeout(1500);
    } },
  { doc: 'the "Garage" screen is portrait | landscape   (the page as that screen sees it)',
    re: new RegExp(`^(?:the ${q} screen|the screen) is (portrait|landscape)$`, 'i'),
    fn: async (ctx, name, shape) => eventually(async () => {
      const page = pageOf(ctx, name ? 'screen ' + name : 'screen');
      await page.reload(); await page.waitForTimeout(1200);
      const pt = await page.evaluate(() => document.getElementById('stage').classList.contains('portrait'));
      assert(pt === (shape.toLowerCase() === 'portrait'), `it is ${pt ? 'portrait' : 'landscape'}`);
    }, { timeout: 15000 }) },
  { doc: 'the "Garage" screen opens the show display   (with that screen\'s key)',
    re: new RegExp(`^the ${q} screen opens the show display$`, 'i'),
    browser: true,
    fn: async (ctx, name) => {
      const browser = await ctx.browser();
      const c = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await c.newPage();
      page.on('pageerror', e => ctx.pageErrors.push(`${name}: ${e.message}`));
      ctx.pages.set('screen ' + name, page);
      await page.goto(ctx.sp.base + '/display?key=' + encodeURIComponent((ctx.screenKeys || {})[name] || ''), { timeout: 15000 });
      await page.waitForTimeout(1500);
    } },
  { doc: 'the "Garage" screen shows "text"',
    re: new RegExp(`^the ${q} screen shows ${q}$`, 'i'),
    fn: async (ctx, name, text) => eventually(async () => {
      const t = await pageOf(ctx, 'screen ' + name).evaluate(() => {
        const on = document.querySelector('.sp-screen.on, .panel.on, .combined, .msg, .sp-custom');
        if (on && on.getBoundingClientRect().width < 50) return '(nothing visible)';
        return (on ? on.innerText : '') + '\n' + (document.querySelector('.top') || { innerText: '' }).innerText;
      });
      assert(t.includes(text), `"${name}" doesn't show "${text}" (shows: ${t.replace(/\s+/g, ' ').slice(0, 160)})`);
    }, { timeout: 20000 }) },
  { doc: 'the admin lets "http://localhost:PORT, *" show the display in a frame   (Show Display → Show it inside another page; PORT = the test server\'s port)',
    re: new RegExp(`^the admin lets ${q} show the display in a frame$`, 'i'),
    fn: async (ctx, list) => {
      const port = new URL(ctx.sp.base).port;
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdEmbedOn');
      const on = p.locator('#sdEmbedOn');
      await on.scrollIntoViewIfNeeded();
      if (!(await on.isChecked())) await on.check();
      const box = p.locator('#sdEmbedOrigins');
      await box.waitFor({ state: 'visible' });
      await eventually(async () => assert(!(await box.isDisabled()), 'the list is still greyed out'));
      await box.fill(list.replace(/PORT/g, port).split(/\s*,\s*/).join('\n'));
      await box.blur();
      await p.waitForTimeout(1500);
    } },
  { doc: 'the display page may be framed by "http://localhost:PORT" only | may not be framed by other sites   (its response headers)',
    re: new RegExp(`^the display page (?:may be framed by ${q} only|may not be framed by other sites)$`, 'i'),
    fn: async (ctx, who) => {
      const r = await fetch(ctx.sp.base + '/display');
      const xfo = r.headers.get('x-frame-options'), csp = r.headers.get('content-security-policy') || '';
      if (who) {
        const o = who.replace(/PORT/g, new URL(ctx.sp.base).port);
        assert(!xfo && csp === "frame-ancestors 'self' " + o, `X-Frame-Options: ${xfo}, CSP: ${csp}`);
      } else assert(/sameorigin/i.test(xfo || '') && !/frame-ancestors/.test(csp), `X-Frame-Options: ${xfo}, CSP: ${csp}`);
    } },
  { doc: 'the viewer page still may not be framed by other sites',
    re: /^the viewer page still may not be framed by other sites$/i,
    fn: async (ctx) => {
      for (const u of ['/', '/admin/', '/virtual']) {
        const r = await fetch(ctx.sp.base + u, { redirect: 'manual' });
        assert(/sameorigin/i.test(r.headers.get('x-frame-options') || ''), `${u}: X-Frame-Options is ${r.headers.get('x-frame-options')}`);
      }
    } },
  { doc: 'a page on localhost shows the display in a frame | can\'t show the display in a frame   (a real browser, http://localhost framing http://127.0.0.1)',
    re: /^a page on localhost (shows|can't show) the display in a frame$/i,
    fn: async (ctx, what) => {
      const port = new URL(ctx.sp.base).port;
      const c = await (await ctx.browser()).newContext();
      try {
        const page = await c.newPage();
        await page.goto('http://localhost:' + port + '/robots.txt').catch(() => {});
        await page.evaluate((src) => { document.body.innerHTML = ''; const f = document.createElement('iframe'); f.src = src; f.style.width = '960px'; f.style.height = '540px'; document.body.appendChild(f); }, 'http://127.0.0.1:' + port + '/display?demo=1');
        await page.waitForTimeout(3000);
        const fr = await (await page.$('iframe')).contentFrame();
        // A blocked frame is Chrome's error page; a shown one runs the display's own script.
        const loaded = !!fr && await fr.evaluate(() => location.host.startsWith('127.0.0.1') && !!document.querySelector('script') && document.title !== '').catch(() => false);
        if (what === 'shows') assert(loaded, 'the frame is empty (' + (fr && fr.url()) + ')');
        else assert(!loaded, 'the frame shows the display');
      } finally { await c.close(); }
    } },
  // Layout helpers (beta.22, Kevin's notes)
  { doc: 'the screen\'s fitted text fits its box, at N px or more   (data-sp-fit-text)',
    re: /^the screen's fitted text fits its box, at (\d+) px or more$/i,
    fn: async (ctx, min) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => { const e = document.querySelector('.sp-custom [data-sp-fit-text]'); return e ? { px: parseFloat(e.style.fontSize), fits: e.scrollWidth <= e.clientWidth + 1, text: e.textContent } : null; });
      assert(r, 'no fitted text on the screen');
      assert(r.fits && r.px >= +min, `"${r.text}" is ${r.px}px and ${r.fits ? 'fits' : 'runs over'}`);
      ctx.fitPx = r.px;
    }, { timeout: 15000 }) },
  { doc: 'the screen\'s fitted text got smaller   (than the last check)',
    re: /^the screen's fitted text got smaller$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => { const e = document.querySelector('.sp-custom [data-sp-fit-text]'); return e ? { px: parseFloat(e.style.fontSize), fits: e.scrollWidth <= e.clientWidth + 1 } : null; });
      assert(r && r.fits && r.px < ctx.fitPx, `it is ${r && r.px}px (was ${ctx.fitPx}px), ${r && r.fits ? 'fits' : 'runs over'}`);
    }, { timeout: 15000 }) },
  { doc: 'the show display\'s QR code goes to "https://…" and the address says "text"   (Show Display settings, saved)',
    re: new RegExp(`^the show display's QR code goes to ${q} and the address says ${q}$`, 'i'),
    fn: async (ctx, url, text) => {
      const d = await adminOk(ctx, 'PUT', '/display', { qrUrl: url, linkText: text });
      ctx.qrSaved = d.settings.qrUrl;
    } },
  { doc: 'the QR code is saved as "https://…", and the screen\'s QR code goes there   (state the display page gets)',
    re: new RegExp(`^the QR code is saved as ${q}, and the screen's QR code goes there$`, 'i'),
    fn: async (ctx, url) => {
      assert(ctx.qrSaved === url, `saved as ${JSON.stringify(ctx.qrSaved)}`);
      const st = await (await fetch(ctx.sp.base + '/api/display/state')).json();
      assert(st.qrUrl === url, `the display's QR code goes to ${st.qrUrl}`);
      const svg = await (await fetch(ctx.sp.base + '/api/display/qr.svg')).text();
      assert(/^<svg/.test(svg.trim()), 'no QR picture');
    } },
  { doc: 'the screen loses ShowPilot | gets ShowPilot back   (the display page\'s requests fail, then work again)',
    re: /^the screen (loses ShowPilot|gets ShowPilot back)$/i,
    fn: async (ctx, what) => {
      const page = pageOf(ctx, 'screen');
      if (/loses/i.test(what)) await page.route('**/api/display/state*', (r) => r.abort('connectionrefused'));
      else await page.unroute('**/api/display/state*');
    } },
  { doc: 'the screen still shows its last picture with "Reconnecting…" on top',
    re: /^the screen still shows its last picture with "Reconnecting…" on top$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => ({ tag: !!document.querySelector('#sp-conn.on'), text: (document.querySelector('#sp-conn') || {}).textContent, msg: !!document.querySelector('.msg'), custom: !!document.querySelector('.sp-custom, .panel.on') }));
      assert(r.tag && r.text === 'Reconnecting…' && !r.msg && r.custom, JSON.stringify(r));
    }, { timeout: 20000 }) },
  { doc: 'after a minute the screen says "text" with the QR code, not old numbers',
    re: new RegExp(`^after a minute the screen says ${q} with the QR code, not old numbers$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => { const o = document.querySelector('#sp-offline.on'); return o ? { text: o.innerText, qr: !!o.querySelector('img'), w: o.getBoundingClientRect().width } : null; });
      assert(r && r.text.replace(/’/g, "'").includes(text.replace(/’/g, "'")) && r.qr && r.w > 100, JSON.stringify(r));
    }, { timeout: 90000 }) },
  { doc: 'the screen is back to normal',
    re: /^the screen is back to normal$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'screen').evaluate(() => ({ tag: !!document.querySelector('#sp-conn.on'), off: !!document.querySelector('#sp-offline.on') }));
      assert(!r.tag && !r.off, JSON.stringify(r));
    }, { timeout: 20000 }) },
  { doc: 'the admin turns on status messages for the framing page   (Show Display → Show it inside another page)',
    re: /^the admin turns on status messages for the framing page$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdEmbedStatus');
      const on = p.locator('#sdEmbedStatus');
      await on.scrollIntoViewIfNeeded();
      if (!(await on.isChecked())) await on.check();
      await p.waitForTimeout(1500);
      const d = await adminOk(ctx, 'GET', '/display');
      assert(d.settings.embedStatus, 'not saved');
    } },
  { doc: 'a page on localhost frames the display and hears "initialized", "connected" (and nothing with a key)   (postMessage status)',
    re: new RegExp(`^a page on localhost frames the display and hears ${q}, ${q}(?: and nothing with a key)?$`, 'i'),
    fn: async (ctx, a, b) => {
      const port = new URL(ctx.sp.base).port;
      const c = await (await ctx.browser()).newContext();
      try {
        const page = await c.newPage();
        await page.goto('http://localhost:' + port + '/robots.txt').catch(() => {});
        await page.evaluate((src) => { window.__got = []; addEventListener('message', (e) => window.__got.push({ origin: e.origin, data: e.data })); document.body.innerHTML = ''; const f = document.createElement('iframe'); f.src = src; f.style.width = '960px'; f.style.height = '540px'; document.body.appendChild(f); }, 'http://127.0.0.1:' + port + '/display');
        await eventually(async () => {
          const got = await page.evaluate(() => window.__got);
          const types = got.map(g => g.data && g.data.type);
          assert(types.includes(a) && types.includes(b), `heard ${JSON.stringify(types)}`);
          assert(got.every(g => g.data.source === 'showpilot-display' && !/key/i.test(JSON.stringify(g.data))), JSON.stringify(got));
        }, { timeout: 15000 });
      } finally { await c.close(); }
    } },
  { doc: 'the admin adds a screen on the Show Display page and it gets its own link',
    re: /^the admin adds a screen on the Show Display page and it gets its own link$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdScrBar');
      await p.locator('#sdAddScreen').click();
      await p.locator('#sdWhat .sd-mono', { hasText: '/display?key=' }).first().waitFor({ timeout: 10000 });
      const d = await adminOk(ctx, 'GET', '/display');
      assert((d.settings.screens || []).length === 1 && d.settings.screens[0].key && d.settings.screens[0].key !== d.settings.key, 'no screen with its own key was saved');
    } },
  { doc: 'the show player\'s list of show display layouts is "A", "B"   (what the FPP command offers)',
    re: new RegExp(`^the show player's list of show display layouts is ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const r = await ctx.player.call('GET', '/display-layouts');
      const got = (r.layouts || []).map(l => l.name);
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `the list is ${JSON.stringify(got)}`);
    } },
  { doc: 'the admin picks the show display design "sections" | "code"   (Settings → Show Display → Layout)',
    re: new RegExp(`^the admin picks the show display design ${q}$`, 'i'),
    fn: async (ctx, d) => {
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdWhat');
      await p.locator('#sdScreenPick').selectOption('main');
      const sel = p.locator('#sdWhat select[aria-label="Layout for Main screen"]');
      // My own layout: the first one, or a new one (which opens the editor).
      const v = d === 'sections' ? 'sections' : await sel.evaluate((s) => { const o = [...s.options].find(x => x.value !== 'sections' && x.value !== 'new'); return o ? o.value : 'new'; });
      await sel.selectOption(v);
      await p.waitForTimeout(1200);
    } },
  { doc: 'the screen has a QR code in the layout',
    re: /^the screen has a QR code in the layout$/i,
    fn: async (ctx) => eventually(async () => {
      const ok = await pageOf(ctx, 'screen').evaluate(() => !!document.querySelector('.sp-custom .sp-qr img'));
      assert(ok, 'no {QR_CODE} on the screen');
    }) },
  { doc: 'the show display\'s "now" panel has a line "text"   (saved)',
    re: new RegExp(`^the show display's ${q} panel has a line ${q}$`, 'i'),
    fn: async (ctx, panel, text) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/display');
      const lines = d.settings.sections[panel].filter(x => /^line-/.test(x.id)).map(x => x.text);
      assert(lines.includes(text), `the ${panel} panel's lines are ${JSON.stringify(lines)}`);
    }, { timeout: 8000 }) },
  { doc: 'the show display\'s "now" panel hides "kicker"   (a built-in part, by its id)',
    re: new RegExp(`^the show display's ${q} panel hides ${q}$`, 'i'),
    fn: async (ctx, panel, id) => {
      const d = await adminOk(ctx, 'GET', '/display');
      const secs = d.settings.sections;
      assert(secs[panel].some(x => x.id === id), `no part "${id}" on the ${panel} panel`);
      secs[panel] = secs[panel].map(x => x.id === id ? Object.assign({}, x, { on: false }) : x);
      await adminOk(ctx, 'PUT', '/display', { sections: secs });
    } },
  { doc: 'the screen notes which panels it shows   (from now on, every 200 ms)',
    re: /^the screen notes which panels it shows$/i,
    fn: async (ctx) => { await pageOf(ctx, 'screen').evaluate(() => { window.__seen = []; setInterval(() => { const p = document.querySelector('.panel.on'); if (p && window.__seen[window.__seen.length - 1] !== p.dataset.panel) window.__seen.push(p.dataset.panel); }, 200); }); } },
  { doc: 'the screen has shown the "board" panel',
    re: new RegExp(`^the screen has shown the ${q} panel$`, 'i'),
    fn: async (ctx, id) => {
      const seen = await pageOf(ctx, 'screen').evaluate(() => window.__seen || []);
      if (process.env.SP_DEBUG_PANELS) console.log('PANELS SEEN: ' + seen.join(' > '));
      assert(seen.includes(id), `panels shown: ${seen.join(' → ') || 'none'}`);
    } },
  { doc: 'the screen has changed panel at least N times',
    re: /^the screen has changed panel at least (\d+) times$/i,
    fn: async (ctx, n) => {
      const seen = await pageOf(ctx, 'screen').evaluate(() => window.__seen || []);
      if (process.env.SP_DEBUG_PANELS) console.log('PANELS SEEN: ' + seen.join(' > '));
      assert(seen.length - 1 >= Number(n), `panels shown: ${seen.join(' → ') || 'none'}`);
    } },
  { doc: 'the screen is on the "board" panel now   (no waiting)',
    re: new RegExp(`^the screen is on the ${q} panel now$`, 'i'),
    fn: async (ctx, id) => {
      const on = await pageOf(ctx, 'screen').evaluate(() => { const p = document.querySelector('.panel.on'); return p ? p.dataset.panel : ''; });
      assert(on === id, `the screen is on the "${on}" panel`);
    } },
  { doc: 'the screen pops up "text"',
    re: new RegExp(`^the screen pops up ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const t = await pageOf(ctx, 'screen').evaluate(() => { const p = document.querySelector('#sp-pop.show'); return p ? p.innerText : ''; });
      assert(t.includes(text), `no "${text}" pop-up (showing: "${t}")`);
    }, { timeout: 12000 }) },
  { doc: 'the show display preview is upright and portrait | landscape   (Show Display page: the box\'s shape, and the screen not turned inside it)',
    re: /^the show display preview is upright and (portrait|landscape)$/i,
    fn: async (ctx, shape) => eventually(async () => {
      const p = pageOf(ctx, 'admin');
      const r = await p.evaluate(() => { const b = document.getElementById('sdPv'); const f = document.getElementById('sdFrame'); if (!b || !f || !f.contentDocument) return null; const st = f.contentDocument.getElementById('stage'); return { w: b.clientWidth, h: b.clientHeight, t: st ? st.style.transform || '' : '?' }; });
      assert(r && r.w > 50, 'no preview');
      const tall = r.h > r.w;
      assert(tall === (shape.toLowerCase() === 'portrait'), `the preview is ${r.w}×${r.h}`);
      assert(!/rotate/.test(r.t), `the screen inside is turned: ${r.t}`);
    }, { timeout: 15000 }) },
  { doc: 'the show display preview doesn\'t cover the cards under it when the page scrolls',
    re: /^the show display preview doesn't cover the cards under it when the page scrolls$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await sdTab(p, '#sdWhat');
      // beta.22: the preview has its own column and stays in view beside the cards.
      for (const sel of ['#sdWhat', '#sdSections', '#sdLook']) {
        await p.locator(sel).first().scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
        const r = await p.evaluate((sel) => { const pv = document.getElementById('sdPvCard'), c = document.querySelector(sel); if (!pv || !c) return null; const a = pv.getBoundingClientRect(), b = c.getBoundingClientRect(); return { right: a.right, left: b.left, top: a.top, bottom: a.bottom, vh: innerHeight }; }, sel);
        assert(r, 'no preview card');
        assert(r.right <= r.left + 1, `the preview reaches ${Math.round(r.right - r.left)}px over the cards beside it`);
        assert(r.bottom > 0 && r.top < r.vh, `the preview is out of view (${Math.round(r.top)}–${Math.round(r.bottom)})`);
      }
    } },
  { doc: 'the Settings side list stays in view when the page scrolls down   (the new look)',
    re: /^the settings side list stays in view when the page scrolls down$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      const r = await p.evaluate(async () => {
        const list = document.querySelector('.tab-pane[data-pane="settings"] > .card:first-child > .sub-tabs');
        if (!list) return null;
        window.scrollTo(0, document.documentElement.scrollHeight);
        document.querySelectorAll('*').forEach(e => { if (e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e !== list) e.scrollTop = e.scrollHeight; });
        await new Promise(r => setTimeout(r, 400));
        const b = list.getBoundingClientRect(), top = (document.querySelector('.spn-top') || { getBoundingClientRect: () => ({ bottom: 0 }) }).getBoundingClientRect();
        const anc = []; for (let e = list.parentElement; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.overflow !== 'visible' || cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.contain !== 'none') anc.push((e.className || e.tagName) + ':' + cs.overflowX + '/' + cs.overflowY + '/' + cs.contain); }
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), bar: Math.round(top.bottom), vh: innerHeight, scrolled: Math.round(scrollY), pos: getComputedStyle(list).position, anc: anc.join(' | ') };
      });
      assert(r, 'no side list');
      assert(r.top >= r.bar - 1 && r.top < r.vh / 2, `the side list's top is at ${r.top}px (top bar ends at ${r.bar}px, page scrolled ${r.scrolled}px; ${r.pos}; ${r.anc})`);
    } },
  { doc: 'the admin scrolls to "#sdScreens"   (a CSS selector; for photos)',
    re: new RegExp(`^the admin scrolls to ${q}$`, 'i'),
    fn: async (ctx, sel) => { await pageOf(ctx, 'admin').locator(sel).first().scrollIntoViewIfNeeded(); await pageOf(ctx, 'admin').waitForTimeout(300); } },
  { doc: 'a photo of phone 1 is saved as "name"   (tests/out/phone-name.png, to look at)',
    re: new RegExp(`^a photo of phone (\\w+) is saved as ${q}$`, 'i'),
    fn: async (ctx, phone, name) => { await pageOf(ctx, 'phone ' + phone).screenshot({ path: require('path').join(__dirname, '..', 'out', 'phone-' + name.replace(/[^a-z0-9-]/gi, '') + '.png') }); } },
  { doc: 'the admin points at the menu   (opens the sidebar that opens on hover; for photos)',
    re: /^the admin points at the menu$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.mouse.move(30, 450); await p.waitForTimeout(700); } },
  { doc: 'the admin opens the Virtual Show page at 1800 by 1000', re: /^the admin opens the Virtual Show page at (\d+) by (\d+)$/i,
    fn: async (ctx, w, h) => { const p = await openAdmin(ctx, 'virtual show'); await p.setViewportSize({ width: Number(w), height: Number(h) }); await p.waitForSelector('#vsProps', { timeout: 10000 }); await p.waitForTimeout(1500); } },
  { doc: 'a photo of the admin page is saved as "name"   (tests/out/admin-name.png, to look at)',
    re: new RegExp(`^a photo of the admin page is saved as ${q}$`, 'i'),
    fn: async (ctx, name) => { await pageOf(ctx, 'admin').screenshot({ path: require('path').join(__dirname, '..', 'out', 'admin-' + name.replace(/[^a-z0-9-]/gi, '') + '.png') }); } },
  { doc: 'a full-length photo of the admin page is saved as "name"   (the whole page, scrolled)',
    re: new RegExp(`^a full-length photo of the admin page is saved as ${q}$`, 'i'),
    fn: async (ctx, name) => { await pageOf(ctx, 'admin').screenshot({ fullPage: true, path: require('path').join(__dirname, '..', 'out', 'admin-' + name.replace(/[^a-z0-9-]/gi, '') + '.png') }); } },
  { doc: 'a photo of the screen is saved as "name"   (tests/out/screen-name.png, to look at)',
    re: new RegExp(`^a photo of the screen is saved as ${q}$`, 'i'),
    fn: async (ctx, name) => { await pageOf(ctx, 'screen').screenshot({ path: require('path').join(__dirname, '..', 'out', 'screen-' + name.replace(/[^a-z0-9-]/gi, '') + '.png') }); } },
  { doc: 'the admin saves the show display layout "combined" | "cycle"',
    re: new RegExp(`^the admin saves the show display layout ${q}$`, 'i'),
    fn: async (ctx, layout) => { await adminOk(ctx, 'PUT', '/display', { layout }); } },
  { doc: 'the admin ticks "Show display on"   (Settings → Show Display; saves straight away)',
    re: /^the admin ticks "show display on"$/i,
    browser: true,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await p.waitForSelector('#sdEnabled', { timeout: 8000 });
      await p.click('#sdEnabled');
      await p.waitForTimeout(1200);
    } },
  { doc: 'the show display is on now   (its state answers)',
    re: /^the show display is on now$/i,
    fn: async (ctx) => {
      const d = await adminOk(ctx, 'GET', '/display');
      assert(d.settings.enabled === true, 'still off');
      ctx.displayKey = d.settings.key;
    } },
  { doc: 'phones vote for "C" and "D" at once   (one phone per song, no browser)',
    re: new RegExp(`^phones vote for ${LIST} at once$`, 'i'),
    fn: async (ctx, list) => {
      const songs = names(list);
      const rs = await Promise.all(songs.map((name, i) => http(ctx, 'POST', '/api/vote', { cookie: ctx.sp.viewerCookie(`at-once-${i}-${ctx.bulk++}`), body: { sequenceName: name } })));
      rs.forEach((r, i) => assert(r.status < 400, `vote for ${songs[i]} refused: ${JSON.stringify(r.body)}`));
    } },
  { doc: 'the show display\'s state is refused without the key',
    re: /^the show display's state is refused without the key$/i,
    fn: async (ctx) => {
      const r = await http(ctx, 'GET', '/api/display/state');
      assert(r.status === 403, `status ${r.status}`);
      const ok = await http(ctx, 'GET', '/api/display/state?key=' + encodeURIComponent(ctx.displayKey));
      assert(ok.status === 200, `with the key: status ${ok.status}`);
    } },
  // ---- Fix words (v0.33.290-beta.5+) ----
  { doc: 'the admin fixes the words of the track "T" in "A" with "text" [on the line at N seconds]',
    re: new RegExp(`^the admin fixes the words of the track ${q} in ${q} with ${q}(?: on the line at (\\d+) seconds)?$`, 'i'),
    fn: async (ctx, track, song, text, at) => {
      const body = { sequence: song, track, text: text.replace(/\\n/g, '\n'), save: true };
      if (at) {
        const t = await adminOk(ctx, 'GET', '/lyrics/track?sequence=' + encodeURIComponent(song) + '&track=' + encodeURIComponent(track));
        const line = t.lines.find(l => l.s === Number(at) * 1000);
        assert(line, `no line at ${at} s`);
        body.s = line.s; body.e = line.e;
      }
      const b = await adminOk(ctx, 'POST', '/lyrics/fix', body);
      assert(b.saved, 'not saved');
    } },
  { doc: 'the admin puts back the original words of the track "T" in "A"',
    re: new RegExp(`^the admin puts back the original words of the track ${q} in ${q}$`, 'i'),
    fn: async (ctx, track, song) => { await adminOk(ctx, 'POST', '/lyrics/restore', { sequence: song, track }); } },
  { doc: 'the lyrics of "A" have the word "w" from N ms',
    re: new RegExp(`^the lyrics of ${q} have the word ${q} from (\\d+) ms$`, 'i'),
    fn: async (ctx, song, word, ms) => {
      const row = ctx.sp.db.prepare('SELECT lines_json FROM sequence_lyrics WHERE sequence_name = ?').get(song);
      assert(row, `"${song}" has no lyrics`);
      const ws = JSON.parse(row.lines_json).flatMap(l => l.w).filter(w => w[2] === word);
      assert(ws.some(w => w[0] === Number(ms)), `"${word}" starts at ${ws.map(w => w[0]).join(', ') || 'nowhere'}`);
    } },
  { doc: 'the admin pastes "text" into the Fix words box   (Lyrics page)',
    re: new RegExp(`^the admin pastes ${q} into the fix words box$`, 'i'),
    browser: true,
    fn: async (ctx, text) => {
      const p = pageOf(ctx, 'admin');
      await p.waitForSelector('#lyrFixText', { timeout: 8000 });
      await p.fill('#lyrFixText', text);
    } },
  { doc: 'phone 1 opens the lyrics from the player   (the microphone button in Listen on Phone)',
    re: /^phone (\w+) opens the lyrics from the player$/i,
    browser: true,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await eventually(async () => {
        const vis = await p.$eval('#sp-lyrics-player-btn', e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0);
        assert(vis, 'no lyrics button in the player');
      });
      await p.click('#sp-lyrics-player-btn');
      await p.waitForSelector('.sp-lyrics-sheet .sp-lyrics__line', { timeout: 10000 });
    } },
  { doc: 'phone 1 has no lyrics button   (none in the player, none on the page)',
    re: /^phone (\w+) has no lyrics button$/i,
    browser: true,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await p.waitForTimeout(3500);
      const r = await p.evaluate(() => {
        const b = document.getElementById('sp-lyrics-player-btn');
        return { player: !!(b && getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().height > 0), page: !!document.querySelector('.sp-lyrics-btn') };
      });
      assert(!r.player, `phone has a lyrics button in the player`);
      assert(!r.page, `phone has a lyrics button on the page`);
    } },
  { doc: 'phone 1 has the lyrics line "text" lit up   (the line being sung, with a word lit)',
    re: new RegExp(`^phone (\\w+) has the lyrics line ${q} lit up$`, 'i'),
    browser: true,
    fn: async (ctx, phone, text) => eventually(async () => {
      const p = pageOf(ctx, 'phone ' + phone);
      const cur = await p.$$eval('.sp-lyrics-sheet .sp-lyrics__line.is-current', els => els.map(e => ({ t: e.textContent, lit: !!e.querySelector('.sp-lyrics__word.is-current, .sp-lyrics__word.is-sung') })));
      const hit = cur.find(c => c.t.includes(text));
      assert(hit, `lit lines: ${JSON.stringify(cur.map(c => c.t))}`);
      assert(hit.lit, 'no word is lit on that line');
    }) },
  { doc: 'triggers are off',
    re: /^triggers are off$/i,
    fn: async (ctx) => { await adminOk(ctx, 'PUT', '/config', { custom_triggers_enabled: 0 }); } },
  { doc: 'the trigger "Santa" has ended   (its expiry is in the past)',
    re: new RegExp(`^the trigger ${q} has ended$`, 'i'),
    fn: async (ctx, code) => { ctx.sp.db.prepare('UPDATE custom_triggers SET expires_at = ? WHERE code_key = ?').run(Date.now() - 1000, code.toLowerCase()); } },
  { doc: 'phone 1 uses the trigger "Santa"   (no browser; "it is accepted" / "it is refused" check it)',
    re: new RegExp(`^phone (\\w+) uses the trigger ${q}$`, 'i'),
    fn: async (ctx, phone, code) => {
      ctx.last.answer = await http(ctx, 'POST', '/api/trigger', { cookie: ctx.sp.viewerCookie(phone), body: phoneBody(ctx, phone, { code }) });
    } },
  { doc: 'the address "/Santa" opens the show page with the trigger | is not a trigger',
    re: new RegExp(`^the address ${q} (opens the show page with the trigger|is not a trigger)$`, 'i'),
    fn: async (ctx, url, what) => {
      const r = await fetch(ctx.sp.base + url, { redirect: 'manual' });
      const loc = r.headers.get('location') || '';
      if (/^opens/i.test(what)) assert(r.status === 302 && /^\/\?trigger=/.test(loc), `GET ${url} → HTTP ${r.status} ${loc}`);
      else assert(r.status !== 302, `GET ${url} → HTTP ${r.status} ${loc}`);
    } },
  { doc: 'phone 1 scans the trigger "Santa"   (opens /Santa in a browser)',
    re: new RegExp(`^phone (\\w+) scans the trigger ${q}$`, 'i'),
    fn: async (ctx, phone, code) => {
      const page = await openPhone(ctx, phone, '');
      await page.goto(ctx.sp.base + '/' + code, { timeout: 15000 }).catch(() => {});
    } },
  { doc: 'on phone 1, the trigger pop-up says "text"',
    re: new RegExp(`^on phone (\\w+), the trigger pop-up says ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => {
      const t = await pageOf(ctx, 'phone ' + phone).evaluate(() => { const e = document.querySelector('.sp-trigger-toast'); return e ? e.textContent : ''; });
      assert(t.toLowerCase().includes(text.toLowerCase()), `the pop-up says "${t}"`);
    }) },
  { doc: 'on phone 1, the page turns off the trigger pop-up and calls ShowPilotTrigger("Santa")   (as a template script would)',
    re: new RegExp(`^on phone (\\w+), the page turns off the trigger pop-up and calls ShowPilotTrigger\\(${q}\\)$`, 'i'),
    fn: async (ctx, phone, code) => {
      ctx.last.triggerCall = await pageOf(ctx, 'phone ' + phone).evaluate(async (c) => {
        document.body.setAttribute('data-showpilot-trigger-toast', 'off');
        const events = [];
        window.addEventListener('showpilot:trigger', (e) => events.push(e.detail.state));
        const result = await window.ShowPilotTrigger(c);
        return { result, events, toast: !!document.querySelector('.sp-trigger-toast') };
      }, code);
    } },
  { doc: 'the page got the trigger events "pending" and "ok", and no pop-up showed',
    re: new RegExp(`^the page got the trigger events ${LIST}, and no pop-up showed$`, 'i'),
    fn: async (ctx, list) => {
      const t = ctx.last.triggerCall || {};
      assert(JSON.stringify(t.events) === JSON.stringify(names(list)), `events ${JSON.stringify(t.events)}`);
      assert(!t.toast, 'a pop-up showed');
      assert(t.result && t.result.state === names(list).at(-1), `result ${JSON.stringify(t.result)}`);
    } },
  { doc: 'on phone 1, the address bar has no trigger',
    re: /^on phone (\w+), the address bar has no trigger$/i,
    fn: async (ctx, phone) => {
      const u = await pageOf(ctx, 'phone ' + phone).evaluate(() => location.href);
      assert(!/[?&]trigger=/.test(u), `the address is ${u}`);
    } },
  { doc: 'the trigger "Santa" has been used N times',
    re: new RegExp(`^the trigger ${q} has been used (\\d+) times?$`, 'i'),
    fn: async (ctx, code, n) => {
      const r = ctx.sp.db.prepare('SELECT fire_count FROM custom_triggers WHERE code_key = ?').get(code.toLowerCase());
      assert(r && r.fire_count === Number(n), `used ${r && r.fire_count} times`);
    } },
  { doc: 'the show player is told to play one of "A" and "B" now | next   (from its last position report)',
    re: new RegExp(`^the show player is told to play one of ${LIST} (now|next)$`, 'i'),
    fn: async (ctx, list, when) => {
      const p = ctx.last.positionAnswer && ctx.last.positionAnswer.psaNow;
      assert(p && names(list).includes(p.sequence) && p.when === when.toLowerCase(), `it was told ${JSON.stringify(p)}`);
    } },
  { doc: 'the show player asks to play "A" next | now by command   ("it is accepted" / "it is refused" check it)',
    re: new RegExp(`^the show player asks to play (?:${q}|a random song from ${q}) (next|now) by command$`, 'i'),
    fn: async (ctx, song, cat, when) => {
      const body = song !== undefined ? { song, when: when.toLowerCase() } : { category: cat, when: when.toLowerCase() };
      const r = await ctx.player.callRaw('POST', '/play-song', body);
      ctx.last.answer = r;
    } },

  // ===== PSAs page / Cockpit: Play now / Play next =====
  { doc: 'we wait N seconds',
    re: /^we wait (\d+) seconds?$/i,
    fn: async (ctx, n) => { await new Promise(r => setTimeout(r, Number(n) * 1000)); } },
  { doc: 'the admin sends the PSA "A" | any PSA to play now | next   (PSAs page or Cockpit; "it is accepted" / "it is refused" check it)',
    re: new RegExp(`^the admin sends (?:the PSA ${q}|any PSA) to play (now|next)$`, 'i'),
    fn: async (ctx, name, when) => { ctx.last.answer = await admin(ctx, 'POST', '/psas/play', { name: name || '', when: when.toLowerCase() }); } },
  { doc: 'the admin cancels the PSA',
    re: /^the admin cancels the psa$/i,
    fn: async (ctx) => { await adminOk(ctx, 'POST', '/psas/cancel', {}); } },
  { doc: 'the show player is told to play "A" now | next | is told to play no PSA   (from its last position report)',
    re: new RegExp(`^the show player is told to play (?:${q} (now|next)|no PSA)$`, 'i'),
    fn: async (ctx, name, when) => {
      const p = ctx.last.positionAnswer && ctx.last.positionAnswer.psaNow;
      if (name === undefined) return assert(!p, `it was told ${JSON.stringify(p)}`);
      assert(p && p.sequence === name && p.when === when.toLowerCase() && p.id, `it was told ${JSON.stringify(p)}`);
      assert(Number(p.playlistIndex) > 0, `no playlist position: ${JSON.stringify(p)}`);
    } },
  { doc: 'the PSAs page says "text"   (status from /api/admin/psas, any field)',
    re: new RegExp(`^the PSAs page (says|does not say) ${q}$`, 'i'),
    fn: async (ctx, how, text) => eventually(async () => {
      const r = await adminOk(ctx, 'GET', '/psas');
      const has = JSON.stringify(r).toLowerCase().includes(text.toLowerCase());
      assert(has === (how.toLowerCase() === 'says'), `/psas: ${JSON.stringify(r.status).slice(0, 400)}`);
    }) },

  // ===== FPP monitor =====
  { doc: 'the show player reports FPP playing "A.fseq" from "Christmas" | idle [, the CPU at N°C] [, N% disk free] [, with the remote "Name" online | offline] [, with MultiSync packets on | off]',
    re: new RegExp(`^the show player reports FPP (playing ${q} from ${q}|idle)(?:, the CPU at (\\d+)°C)?(?:, (\\d+)% disk free)?(?:, with the remote ${q} (online|offline))?(?:, with MultiSync packets (on|off))?$`, 'i'),
    fn: async (ctx, _w, seq, pl, temp, disk, remote, online, msync) => {
      const now = Math.floor(Date.now() / 1000);
      const playing = !!seq;
      const body = {
        source: 'fpp', now,
        status: {
          status_name: playing ? 'playing' : 'idle', mode_name: 'player', host_name: 'ShowFPP',
          ...(msync ? { multisync: msync.toLowerCase() === 'on' } : {}),
          current_playlist: playing ? { playlist: pl, index: '2', count: '12' } : { playlist: '', index: '0', count: '0' },
          current_sequence: playing ? seq : '', seconds_played: playing ? '30' : '0', seconds_remaining: playing ? '150' : '0',
          scheduler: { enabled: 1, nextPlaylist: { playlistName: 'Halloween', scheduledStartTimeStr: 'Sat @ 18:00' } },
          sensors: temp ? [{ label: 'CPU: ', formatted: temp + '.0°C', value: Number(temp), valueType: 'Temperature' }] : [],
          uptimeStr: '3 days, 2 hours',
          advancedView: { HostName: 'ShowFPP', Platform: 'Raspberry Pi', Variant: 'Pi 4', Version: '10.1', Branch: 'master', IPs: ['10.0.0.20'], Utilization: { CPU: 12.5, Memory: 40.2, Uptime: '3 days' } },
        },
        multisync: { systems: [{ local: 1, hostname: 'ShowFPP', address: '10.0.0.20', fppModeString: 'player', lastSeen: now }].concat(remote
          ? [{ local: 0, hostname: remote, address: '10.0.0.21', fppModeString: 'remote', version: '10.1', lastSeen: online.toLowerCase() === 'online' ? now - 5 : now - 1800 }] : []) },
        disk: disk ? { freeBytes: Number(disk) * 1e9, totalBytes: 100e9 } : { freeBytes: 40e9, totalBytes: 100e9 },
        playlists: ['Christmas', 'Halloween'], presets: ['Flood On', 'Fog'],
        results: (ctx.last.fppCommands || []).map(c => ({ id: c.id, ok: true, message: '' })),
      };
      if (ctx.playerSysName) body.systemName = ctx.playerSysName;
      const r = await ctx.player.call('POST', '/fpp-status', body);
      assert(r && Array.isArray(r.commands), `bad answer: ${JSON.stringify(r)}`);
      ctx.last.fppCommands = r.commands;
      ctx.last.fppAnswer = r;
    } },
  { doc: 'the show player calls itself "SPP"   (systemName in its status reports)',
    re: new RegExp(`^the show player calls itself ${q}$`, 'i'),
    fn: async (ctx, name) => { ctx.playerSysName = name; } },
  { doc: 'the heartbeat asks the show player for FPP status',
    re: /^the heartbeat asks the show player for FPP status$/i,
    fn: async (ctx) => {
      const r = await ctx.player.heartbeat({ pluginVersion: '0.14.30' });
      assert(r && r.fppMonitor === true, `heartbeat said fppMonitor: ${JSON.stringify(r && r.fppMonitor)}`);
    } },
  { doc: 'the admin asks FPP to start the playlist "A" [on repeat] | run the preset "A" | stop gracefully | stop now | restart FPPD',
    re: new RegExp(`^the admin asks FPP to (start the playlist ${q}( on repeat)?|run the preset ${q}|stop gracefully|stop now|restart fppd)$`, 'i'),
    fn: async (ctx, what, pl, rep, preset) => {
      const w = what.toLowerCase();
      const action = pl !== undefined ? 'startPlaylist' : preset !== undefined ? 'preset' : w === 'stop gracefully' ? 'stopGracefully' : w === 'stop now' ? 'stopNow' : 'restartFppd';
      ctx.last.answer = await admin(ctx, 'POST', '/fpp/command', { action, name: pl || preset || '', ...(rep ? { repeat: true } : {}) });
    } },
  { doc: 'the show player is told to startPlaylist "A" [on repeat | once] | preset "A" | stopNow | stopGracefully | restartFppd   (from its last report)',
    re: new RegExp(`^the show player is told to (\\w+)(?: ${q})?( on repeat| once)?$`, 'i'),
    fn: async (ctx, action, name, rep) => {
      const c = ctx.last.fppCommands || [];
      const want = rep === undefined ? null : rep.trim().toLowerCase() === 'on repeat';
      assert(c.some(x => x.action === action && (name === undefined || x.name === name) && (want === null || (x.repeat === true) === want)), `commands were ${JSON.stringify(c)}`);
    } },
  { doc: 'the show player is told nothing   (from its last report)',
    re: /^the show player is told nothing$/i,
    fn: async (ctx) => { assert(!(ctx.last.fppCommands || []).length, `commands were ${JSON.stringify(ctx.last.fppCommands)}`); } },
  { doc: 'the show player is asked to report every N seconds',
    re: /^the show player is asked to report every (\d+) seconds?$/i,
    fn: async (ctx, n) => { assert(ctx.last.fppAnswer && ctx.last.fppAnswer.nextInSec === Number(n), `nextInSec ${ctx.last.fppAnswer && ctx.last.fppAnswer.nextInSec}`); } },
  { doc: 'the FPP page shows "text"   (from /api/admin/fpp, any field)',
    re: new RegExp(`^the FPP page (shows|does not show) ${q}$`, 'i'),
    fn: async (ctx, how, text) => {
      await eventually(async () => {
        const r = await adminOk(ctx, 'GET', '/fpp');
        const has = JSON.stringify(r).toLowerCase().includes(text.toLowerCase());
        assert(how.toLowerCase() === 'shows' ? has : !has, `FPP page: ${JSON.stringify(r).slice(0, 400)}`);
      });
    } },
  { doc: 'the last FPP control worked | is waiting   (Recent controls on the FPP page)',
    re: /^the last FPP control (worked|is waiting)$/i,
    fn: async (ctx, how) => {
      await eventually(async () => {
        const r = await adminOk(ctx, 'GET', '/fpp');
        const a = r.activity[0];
        assert(a, 'no controls yet');
        if (how.toLowerCase() === 'worked') assert(a.result && a.result.ok, `last control: ${JSON.stringify(a)}`);
        else assert(!a.result, `last control: ${JSON.stringify(a)}`);
      });
    } },
  { doc: 'phone audio is turned off in Settings',
    re: /^phone audio is turned off in Settings$/i,
    fn: async (ctx) => { ctx.sp.db.prepare('UPDATE config SET audio_enabled = 0 WHERE id = 1').run(); } },
  { doc: 'the FPP health is ok | warn | bad',
    re: /^the FPP health is (ok|warn|bad)$/i,
    fn: async (ctx, level) => {
      const r = await adminOk(ctx, 'GET', '/fpp');
      assert(r.health.level === level.toLowerCase(), `health ${JSON.stringify(r.health)}`);
    } },

  // ===== Phones in a browser =====
  { doc: 'phone 1 opens the viewer page [as an iPhone | as an iPhone with ?calibrate=1 | in Facebook\'s browser | with ?calibrate=1]',
    re: /^phone (\w+) opens the viewer page(?: (as an iphone(?: with \?calibrate=1)?|in facebook's browser|with \?calibrate=1))?$/i,
    browser: true,
    fn: async (ctx, phone, how) => { await openPhone(ctx, phone, how || ''); } },
  { doc: 'phone 1 opens Listen on Phone   (taps the headphones button)',
    re: /^phone (\w+) opens listen on phone$/i,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await p.click('#of-listen-btn');
      await p.waitForTimeout(2500);
    } },
  { doc: 'phone 1\'s player says "Title"   (the title line)',
    re: new RegExp(`^phone (\\w+)'s player says ${q}$`, 'i'),
    fn: async (ctx, phone, title) => eventually(async () => {
      const got = await pageOf(ctx, 'phone ' + phone).evaluate(() => document.getElementById('of-listen-title').textContent);
      assert(got === title, `the player's title is "${got}"`);
    }, { timeout: 15000 }) },
  { doc: 'phone 1\'s player shows "Title" with the cover of "A" | with the no-cover picture',
    re: new RegExp(`^phone (\\w+)'s player shows ${q} with (?:the cover of ${q}|the no-cover picture)$`, 'i'),
    fn: async (ctx, phone, title, coverOf) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).evaluate(() => {
        const c = document.getElementById('of-listen-cover');
        return { title: document.getElementById('of-listen-title').textContent, src: c.getAttribute('src') || '', loaded: c.complete && c.naturalWidth > 0, visible: getComputedStyle(c).visibility !== 'hidden' && c.offsetWidth > 0 };
      });
      assert(r.title === title, `the player's title is "${r.title}"`);
      assert(r.visible && r.loaded, `the player's picture isn't showing properly (${JSON.stringify(r).slice(0, 160)})`);
      if (coverOf) {
        const want = ctx.sp.db.prepare('SELECT image_url FROM sequences WHERE name = ?').get(coverOf).image_url.split('#')[0];
        assert(r.src.startsWith(want), `the player shows ${r.src.slice(0, 80)}, expected the cover of "${coverOf}"`);
      } else {
        assert(r.src.startsWith('data:image/svg'), `expected the no-cover picture, got ${r.src.slice(0, 80)}`);
      }
    }) },
  { doc: 'phone 1 opens Audio timing   (the timing button on the player)',
    re: /^phone (\w+) opens audio timing$/i,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone);
      // On a phone the big player's labelled button (beta.49), else the icon.
      const big = await p.$('#sp-player-adjust');
      if (big && await big.isVisible()) await big.click();
      else { if (await p.$('#of-listen-panel.sp-player-small')) await p.click('#sp-player-grab'); await p.click(await p.isVisible('#sp-player-adjust') ? '#sp-player-adjust' : '#sp-lt-btn'); }
      await p.waitForTimeout(600);
    } },
  // Phone player, big then small (v0.33.290-beta.49, #139)
  { doc: 'phone 1\'s player is big | small',
    re: /^phone (\w+)'s player is (big|small)$/i,
    fn: async (ctx, phone, size) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).evaluate(() => { const p = document.getElementById('of-listen-panel'); return p ? { big: p.classList.contains('sp-player-big'), h: Math.round(p.getBoundingClientRect().height), shown: getComputedStyle(p).display !== 'none' } : null; });
      assert(r && r.shown, 'the player isn\'t open');
      assert(r.big === (size.toLowerCase() === 'big'), `the player is ${r.big ? 'big' : 'small'} (${r.h}px tall)`);
    }, { timeout: 15000 }) },
  { doc: 'phone 1 swipes the player down | up   (a finger drag on the player; the page mustn\'t scroll or refresh)',
    re: /^phone (\w+) swipes the player (down|up)$/i,
    fn: async (ctx, phone, dir) => {
      const p = pageOf(ctx, 'phone ' + phone);
      const r = await p.evaluate(async (down) => {
        const el = document.getElementById('of-listen-panel');
        const b = el.getBoundingClientRect();
        const x = b.left + b.width / 2, y0 = b.top + 30;
        const mk = (y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y, pageX: x, pageY: y });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(y0)], changedTouches: [mk(y0)], bubbles: true, cancelable: true }));
        let prevented = false;
        for (let k = 1; k <= 6; k++) { const y = y0 + (down ? 20 : -15) * k; const ev = new TouchEvent('touchmove', { touches: [mk(y)], changedTouches: [mk(y)], bubbles: true, cancelable: true }); el.dispatchEvent(ev); prevented = prevented || ev.defaultPrevented; await new Promise(r => setTimeout(r, 16)); }
        const yEnd = y0 + (down ? 120 : -90);
        el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(yEnd)], bubbles: true, cancelable: true }));
        return { prevented, touchAction: getComputedStyle(el).touchAction };
      }, dir.toLowerCase() === 'down');
      assert(r.prevented && r.touchAction === 'none', `the swipe would move the page too (${JSON.stringify(r)})`);
      await p.waitForTimeout(500);
    } },
  { doc: 'the lyrics fit on phone 1\'s screen above its player',
    re: /^the lyrics fit on phone (\w+)'s screen above its player$/i,
    fn: async (ctx, phone) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).evaluate(() => { const s = document.querySelector('.sp-lyrics-sheet'), pl = document.getElementById('of-listen-panel'); if (!s) return null; const a = s.getBoundingClientRect(), b = pl.getBoundingClientRect(); return { top: Math.round(a.top), bottom: Math.round(a.bottom), player: Math.round(b.top) }; });
      assert(r, 'no lyrics open');
      assert(r.top >= 0 && r.bottom <= r.player + 1, `the lyrics run from ${r.top}px to ${r.bottom}px; the player starts at ${r.player}px`);
    }) },
  { doc: 'phone 1\'s player logs "text"   (its console, within a few seconds)',
    re: new RegExp(`^phone (\\w+)'s player logs ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => {
      const a = (ctx.phoneLogs || {})[phone] || [];
      assert(a.some(l => l.includes(text)), `nothing like "${text}" in the last lines: ${JSON.stringify(a.filter(l => /ShowPilot/.test(l)).slice(-6))}`);
    }, { timeout: 8000 }) },
  { doc: 'phone 1 scrolls the page',
    re: /^phone (\w+) scrolls the page$/i,
    fn: async (ctx, phone) => { const p = pageOf(ctx, 'phone ' + phone); await p.evaluate(() => { document.body.style.minHeight = '3000px'; window.scrollBy(0, 300); }); await p.waitForTimeout(500); } },
  { doc: 'phone 1 taps the small player   (its song title: opens it big)',
    re: /^phone (\w+) taps the small player$/i,
    fn: async (ctx, phone) => { const p = pageOf(ctx, 'phone ' + phone); await p.click('#of-listen-panel .of-listen-text'); await p.waitForTimeout(400); } },
  { doc: 'phone 1 shrinks the player   (the handle at its top)',
    re: /^phone (\w+) shrinks the player$/i,
    fn: async (ctx, phone) => { const p = pageOf(ctx, 'phone ' + phone); await p.click('#sp-player-grab'); await p.waitForTimeout(400); } },
  { doc: 'phone 1\'s player shows "text"   (anywhere in it, visible)',
    re: new RegExp(`^phone (\\w+)'s player shows ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => {
      const t = await pageOf(ctx, 'phone ' + phone).evaluate(() => (document.getElementById('of-listen-panel') || { innerText: '' }).innerText);
      assert(t.includes(text), `the player shows ${JSON.stringify(t.replace(/\s+/g, ' ').slice(0, 200))}`);
    }) },
  { doc: 'phone 1 nudges the timing "later" | "earlier"   (one tap in the Audio timing sheet)',
    re: new RegExp(`^phone (\\w+) nudges the timing ${q}$`, 'i'),
    fn: async (ctx, phone, dir) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await p.click(/earlier/i.test(dir) ? '.sp-lt-nudge[data-lt-nudge^="-"]' : '.sp-lt-nudge:not([data-lt-nudge^="-"])');
      await p.waitForTimeout(200);
    } },
  { doc: 'phone 1 saves the timing as "My car"   (My speakers in the Audio timing sheet)',
    re: new RegExp(`^phone (\\w+) saves the timing as ${q}$`, 'i'),
    fn: async (ctx, phone, name) => {
      const p = pageOf(ctx, 'phone ' + phone);
      await p.fill('.sp-lt-spk-form input', name);
      await p.click('.sp-lt-spk-form button[type="submit"]');
      await p.waitForTimeout(300);
    } },
  { doc: 'phone 1 comes back from the ShowPilot app with "Android Auto" measured at 446 ms   (app sync handoff; the directory server is answered in the test)',
    re: new RegExp(`^phone (\\w+) comes back from the ShowPilot app with ${q} measured at (-?\\d+) ms$`, 'i'),
    fn: async (ctx, phone, routeName, ms) => {
      const p = pageOf(ctx, 'phone ' + phone);
      const origin = new URL(ctx.sp.base).origin;
      const token = 'TestHandoffToken000001';
      await p.evaluate(([t, o]) => localStorage.setItem('sp_sync_handoff', JSON.stringify({ token: t, show: o, at: Date.now() })), [token, origin]);
      await p.route('https://sync.showpilot.dev/api/sync/**', (route) => route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ show: origin, totalMs: Number(ms) + 260, extraMs: Number(ms), osLatencyMs: 260, routeName, routeType: 'android_auto', platform: 'android' }),
      }));
      await p.goto(ctx.sp.base + '/?spsync=' + token, { timeout: 15000 });
      await p.waitForTimeout(2500);
    } },
  { doc: 'phone 1 taps Measure with the ShowPilot app and lands on the sync page for this show',
    re: /^phone (\w+) taps measure with the showpilot app and lands on the sync page for this show$/i,
    fn: async (ctx, phone) => {
      const p = pageOf(ctx, 'phone ' + phone);
      const origin = new URL(ctx.sp.base).origin;
      await p.route('https://sync.showpilot.dev/sync**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>sync page</p>' }));
      await Promise.all([p.waitForURL(/sync\.showpilot\.dev\/sync/, { timeout: 15000 }), p.click('.sp-lt-appgo')]);
      const u = new URL(p.url());
      const t = u.searchParams.get('t'), s = u.searchParams.get('s'), r = u.searchParams.get('r');
      if (!/^[A-Za-z0-9_-]{32}$/.test(t || '')) throw new Error('bad token in ' + p.url());
      if (s !== origin) throw new Error('s is ' + s + ', expected ' + origin);
      const back = new URL(r);
      if (back.origin !== origin || back.searchParams.get('spsync') !== t) throw new Error('bad return link ' + r);
      // The token lives on the show's site, so look from there.
      await p.goBack({ timeout: 15000 });
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('sp_sync_handoff') || 'null'));
      if (!saved || saved.token !== t || saved.show !== origin) throw new Error('token not saved on the phone');
    } },
  { doc: 'phone 1 reloads the page',
    re: /^phone (\w+) reloads the page$/i,
    fn: async (ctx, phone) => { const p = pageOf(ctx, 'phone ' + phone); await p.reload({ timeout: 15000 }).catch(() => {}); await p.waitForTimeout(1500); } },
  { doc: 'phone 1\'s player has the "christmas" decoration',
    re: new RegExp(`^phone (\\w+)'s player has the ${q} decoration$`, 'i'),
    fn: async (ctx, phone, theme) => eventually(async () => {
      const cls = await pageOf(ctx, 'phone ' + phone).evaluate(() => document.getElementById('of-listen-panel').className);
      assert(cls.split(/\s+/).includes('of-theme-' + theme), `the player's classes are "${cls}"`);
    }) },
  { doc: 'phone 1 taps "A"',
    re: new RegExp(`^phone (\\w+) taps ${q}$`, 'i'),
    browser: true,
    fn: async (ctx, phone, name) => {
      const page = pageOf(ctx, 'phone ' + phone);
      await page.click(tileSel(name));
      await page.waitForTimeout(1200);
    } },
  { doc: 'phone 1 taps the "Fog" button   (a show button on the page)',
    re: new RegExp(`^phone (\\w+) taps the ${q} button$`, 'i'),
    browser: true,
    fn: async (ctx, phone, label) => {
      const page = pageOf(ctx, 'phone ' + phone);
      await page.locator('[data-showpilot-show-buttons]:not([hidden]) .sp-sb-btn', { hasText: label }).click({ timeout: 8000 });
      await page.waitForTimeout(800);
    } },
  { doc: 'on phone 1, the "Fog" button can be pressed | is greyed out | is not shown',
    re: new RegExp(`^on phone (\\w+), the ${q} button (can be pressed|is greyed out|is not shown)$`, 'i'),
    browser: true,
    fn: async (ctx, phone, label, how) => {
      const page = pageOf(ctx, 'phone ' + phone);
      const h = how.toLowerCase();
      await eventually(async () => {
        const st = await page.evaluate((label) => {
          const sec = document.querySelector('[data-showpilot-show-buttons]');
          if (!sec || sec.hidden || getComputedStyle(sec).display === 'none') return 'hidden';
          const b = [...sec.querySelectorAll('.sp-sb-btn')].find(x => x.querySelector('.sp-sb-label').textContent === label);
          if (!b) return 'hidden';
          return b.disabled ? 'grey' : 'ready';
        }, label);
        const want = h.startsWith('can') ? 'ready' : h.includes('grey') ? 'grey' : 'hidden';
        assert(st === want, `the button is ${st}`);
      });
    } },
  { doc: 'the admin opens the Dashboard | Sequences | PSAs | Triggers | Lyrics | Viewer Page | Queue | Stats | Users page',
    re: /^the admin opens the (dashboard|fpp monitor|sequences|psas|triggers|lyrics|visitors|viewer page|queue|stats|settings|tools|users|messages|plugin|show display) page$/i,
    browser: true,
    fn: async (ctx, section) => { await openAdmin(ctx, section); } },
  { doc: 'the admin is on a phone   (the admin page at 390×844)',
    re: /^the admin is on a phone$/i,
    fn: async (ctx) => { await pageOf(ctx, 'admin').setViewportSize({ width: 390, height: 844 }); } },
  { doc: 'the admin taps "Settings" in the phone menu, and the Settings page shows   (the slide-out menu)',
    re: new RegExp(`^the admin taps ${q} in the phone menu, and the ${q} page shows$`, 'i'),
    fn: async (ctx, label, title) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('#spnMenuBtn').click();
      const item = p.locator('.spn-rail .spn-item[data-tab]', { hasText: label }).first();
      await item.waitFor({ state: 'visible', timeout: 5000 });
      await item.tap().catch(() => item.click());
      await eventually(async () => {
        const r = await p.evaluate(() => ({ title: (document.getElementById('spnTitle') || {}).textContent, open: document.body.classList.contains('spn-drawer-open'), pane: (document.querySelector('.tab-pane.active') || {}).dataset }));
        assert(!r.open, 'the menu is still open');
        assert(r.pane && r.pane.pane === label.toLowerCase().replace(/ /g, '-') || r.title === title, `the page is ${JSON.stringify(r)}`);
      });
    } },
  { doc: 'the admin page fits a phone: a short top bar, help in it, no floating help button   (new look, at phone width)',
    re: /^the admin page fits a phone: a short top bar, help in it, no floating help button$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate(() => {
        const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
        const top = document.querySelector('.spn-top');
        return { h: top ? top.getBoundingClientRect().height : 0, help: vis(document.querySelector('.spn-top .sps-help')), fab: vis(document.querySelector('.sph-fab')),
          pick: vis(document.querySelector('.sps-modepick')), seg: vis(document.querySelector('.sps-seg')), wide: document.documentElement.scrollWidth - window.innerWidth };
      });
      assert(r.h > 0 && r.h <= 124, `the top bar is ${r.h}px tall`);
      assert(r.help && !r.fab, `help in the top bar: ${r.help}, floating help button: ${r.fab}`);
      assert(r.pick && !r.seg, `mode menu showing: ${r.pick}, mode buttons showing: ${r.seg}`);
      assert(r.wide <= 0, `the page scrolls sideways by ${r.wide}px`);
    }) },
  { doc: 'the admin picks "Jukebox" in the phone\'s mode menu',
    re: new RegExp(`^the admin picks ${q} in the phone's mode menu$`, 'i'),
    fn: async (ctx, label) => { await pageOf(ctx, 'admin').locator('.sps-modepick').selectOption({ label }); } },
  { doc: 'the songs show as cards with tappable switches   (new look, at phone width)',
    re: /^the songs show as cards with tappable switches$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate(() => {
        const tr = document.querySelector('#sequencesBody tr');
        if (!tr) return null;
        const ico = [...tr.querySelectorAll('.seq-flag-ico')].map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; });
        const name = tr.querySelector('.sps-song-top .editable').getBoundingClientRect();
        return { display: getComputedStyle(tr).display, ico, nameW: Math.round(name.width), thead: getComputedStyle(document.querySelector('#sequencesTable thead')).display, cat: tr.querySelector('td.col-category').getClientRects().length };
      });
      assert(r, 'no songs');
      assert(r.display === 'grid' && r.thead === 'none', `the list is a ${r.display} with its heading ${r.thead}`);
      assert(r.ico.length === 4 && r.ico.every(([w, h]) => w >= 60 && h >= 40), `switch sizes ${JSON.stringify(r.ico)}`);
      assert(r.nameW >= 30, `the song name is ${r.nameW}px wide`);
      assert(r.cat === 0, 'the category shows before the card is opened');
    }) },
  { doc: 'the admin opens the first song card, and its category shows',
    re: /^the admin opens the first song card, and its category shows$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('#sequencesBody tr .sps-open').first().click();
      await eventually(async () => {
        const n = await p.evaluate(() => document.querySelector('#sequencesBody tr td.col-category select').getBoundingClientRect().width);
        assert(n >= 100, `the category menu is ${n}px wide`);
      });
    } },
  { doc: 'the admin taps the first song\'s "Vote" switch, and it is saved off',
    re: /^the admin taps the first song's "Vote" switch, and it is saved off$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      const name = await p.evaluate(() => document.querySelector('#sequencesBody tr').dataset.seqName);
      await p.locator('#sequencesBody tr').first().locator('.seq-flag-vote .seq-flag-ico').click();
      await eventually(async () => {
        const d = await adminOk(ctx, 'GET', '/sequences');
        const row = (d.sequences || d).find(x => x.name === name);
        assert(row && !row.votable, `"${name}" votable is ${row && row.votable}`);
      });
    } },
  { doc: 'the admin uses the new look | the classic layout   (their layout choice)',
    re: /^the admin uses the (new look|classic layout)$/i,
    fn: async (ctx, which) => {
      const layout = /classic/i.test(which) ? 'classic' : 'studio';
      await adminOk(ctx, 'PUT', '/me/layout', { layout });
    } },
  { doc: 'the admin page is in the new look   (grouped menu, mode buttons)',
    re: /^the admin page is in the new look$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate(() => ({
        studio: document.body.classList.contains('ui-studio'),
        groups: [...document.querySelectorAll('.sps-group')].map(g => g.textContent.trim()),
        modes: [...document.querySelectorAll('.sps-seg button')].map(b => b.textContent.trim()),
      }));
      assert(r.studio, 'not in the new look');
      assert(JSON.stringify(r.groups) === JSON.stringify(['Show', 'Audience', 'Look', 'System']), 'menu groups: ' + r.groups.join(', '));
      assert(r.modes.join(',') === 'Off,Voting,Jukebox,Race,Listen only', 'mode buttons: ' + r.modes.join(','));
    }) },
  { doc: 'the admin picks "Christmas" | "Switch to classic view" in the account menu',
    re: new RegExp(`^the admin picks ${q} in the account menu$`, 'i'),
    fn: async (ctx, label) => {
      const p = pageOf(ctx, 'admin');
      if (!await p.locator('.sps-menu').count()) await p.click('.sps-acct');
      await p.locator('.sps-menu button', { hasText: label }).click();
    } },
  { doc: 'the admin page has the "christmas" theme',
    re: new RegExp(`^the admin page has the ${q} theme$`, 'i'),
    fn: async (ctx, theme) => eventually(async () => {
      assert(await pageOf(ctx, 'admin').evaluate((t) => document.body.classList.contains('theme-' + t), theme), 'the page has another theme');
      const me = await adminOk(ctx, 'GET', '/me');
      assert(me.theme === theme, 'saved theme: ' + me.theme);
    }) },
  { doc: 'the admin page is in the classic layout',
    re: /^the admin page is in the classic layout$/i,
    fn: async (ctx) => eventually(async () => {
      assert(await pageOf(ctx, 'admin').evaluate(() => !document.body.classList.contains('ui-new') && !!document.querySelector('.app-header') && document.querySelector('.app-header').getClientRects().length > 0), 'not in the classic layout');
    }) },
  { doc: 'the admin\'s saved layout is from before the two layouts   (the one that was dropped)',
    re: /^the admin's saved layout is from before the two layouts$/i,
    fn: async (ctx) => { ctx.sp.db.prepare("UPDATE users SET admin_layout = 'new'").run(); } },
  { doc: '"A" is by "Artist"   (sets the song\'s artist)',
    re: new RegExp(`^${q} is by ${q}$`, 'i'),
    fn: async (ctx, song, artist) => { ctx.sp.db.prepare('UPDATE sequences SET artist = ? WHERE name = ?').run(artist, song); } },
  { doc: 'the Sequences list shows "Alpha" with "Artist" and "file" under it   (new look\'s Song column)',
    re: new RegExp(`^the sequences list shows ${q} with ${q} and ${q} under it$`, 'i'),
    fn: async (ctx, name, artist, file) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate((name) => {
        const tr = [...document.querySelectorAll('#sequencesBody tr')].find(t => (t.querySelector('.sps-song-top .editable') || { innerText: '' }).innerText.trim() === name);
        if (!tr) return null;
        const vis = (e) => !!e && e.getClientRects().length > 0;
        return { sub: tr.querySelector('.sps-song-sub').innerText.replace(/\s+/g, ' ').trim(), artistCol: vis(tr.querySelector('td.col-artist')), head: document.querySelector('#sequencesTable thead th.col-display').innerText.trim() };
      }, name);
      assert(r, `no Song row for "${name}"`);
      assert(r.sub.includes(artist) && r.sub.includes(file), `under the name: "${r.sub}"`);
      assert(!r.artistCol, 'the Artist column still shows');
      assert(/^Song/i.test(r.head), `heading "${r.head}"`);
    }) },
  { doc: 'the admin page\'s outline is saved as "name"   (tests/out/outline-name.json: each card\'s heading, for building layouts)',
    re: new RegExp(`^the admin page's outline is saved as ${q}$`, 'i'),
    fn: async (ctx, name) => {
      await pageOf(ctx, 'admin').waitForTimeout(1500);
      const o = await pageOf(ctx, 'admin').evaluate(() => {
        const pane = document.querySelector('.tab-pane.active');
        const walk = (root) => [...root.querySelectorAll(':scope > *')].map(e => {
          const h = e.querySelector('h2, h3');
          return { tag: e.tagName.toLowerCase(), id: e.id || '', cls: (e.className && e.className.baseVal === undefined ? e.className : '').slice(0, 60), sub: e.dataset && e.dataset.subtab || '', heading: h ? h.textContent.trim().slice(0, 60) : '', heads: [...e.querySelectorAll('h2,h3')].map(x => x.textContent.trim().slice(0, 50)).slice(0, 14) };
        });
        return { pane: pane && pane.dataset.pane, children: pane ? walk(pane) : [] };
      });
      require('fs').writeFileSync(require('path').join(__dirname, '..', 'out', 'outline-' + name + '.json'), JSON.stringify(o, null, 1));
    } },
  { doc: 'the admin page has the tabs "A", "B" and "C"   (the page\'s own tabs, left to right)',
    re: new RegExp(`^the admin page has the tabs ${LIST}$`, 'i'),
    fn: async (ctx, list) => eventually(async () => {
      const got = await pageOf(ctx, 'admin').evaluate(() => {
        const pane = document.querySelector('.tab-pane.active');
        const bar = [...pane.querySelectorAll('.sub-tabs')].find(b => b.getClientRects().length);
        return bar ? [...bar.querySelectorAll('.sub-tab')].filter(t => t.getClientRects().length).map(t => t.textContent.replace(/\s+/g, ' ').trim()) : [];
      });
      const want = names(list);
      assert(JSON.stringify(got) === JSON.stringify(want), `tabs: ${got.join(', ')}`);
    }) },
  // The status for the icon on Windows and Mac installs (lib/local-status.js)
  { doc: 'the ShowPilot icon sees "Alpha" playing | nothing playing, and only programs on this computer can ask', re: new RegExp(`^the ShowPilot icon sees (?:${q}|nothing) playing, and only programs on this computer can ask$`, 'i'),
    fn: async (ctx, song) => {
      const http = require('http'), u = new URL(ctx.sp.base);
      const ask = (headers) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port: u.port, path: '/api/local-status', headers }, (r) => { let b = ''; r.on('data', d => { b += d; }).on('end', () => ok({ status: r.statusCode, body: JSON.parse(b) })); }).on('error', no));
      const host = '127.0.0.1:' + u.port;
      await eventually(async () => { const r = await ask({ host }); assert(r.status === 200 && r.body.playing === (song || '') && r.body.version === require('../../package.json').version && r.body.tunnel === 'off' && Array.isArray(r.body.addresses), JSON.stringify(r)); });
      for (const h of [{ host, 'cf-connecting-ip': '8.8.8.8' }, { host, 'x-forwarded-for': '8.8.8.8' }, { host, origin: 'https://example.com' }, { host, 'sec-fetch-site': 'cross-site' }, { host: 'lights.example.com' }]) assert((await ask(h)).status === 404, 'answered ' + JSON.stringify(h));
    } },
  // Customize menu (v0.33.291-beta.7+)
  { doc: 'the admin customizes the menu   (opens the menu editor)',
    re: /^the admin customizes the menu$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      if (await p.evaluate(() => document.body.classList.contains('spn-drawer'))) await p.click('#spnMenuBtn');
      await p.click('#spmOpen'); await p.waitForSelector('#spmPanel');
    } },
  { doc: 'the admin finishes the menu   (Done)', re: /^the admin finishes the menu$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('#spmDone'); await p.waitForSelector('#spmPanel', { state: 'detached' }); await p.waitForTimeout(900); } },
  { doc: 'the admin takes "PSAs" out of the menu | adds "Voting" to the menu   (the X | the card)',
    re: new RegExp(`^the admin (takes|adds) ${q} (?:out of|to) the menu$`, 'i'),
    fn: async (ctx, what, name) => {
      const p = pageOf(ctx, 'admin');
      if (/takes/i.test(what)) await p.locator('#spmList .spm-row', { has: p.locator(`.spm-n:text-is("${name}")`) }).locator('.spm-b').last().click();
      else await p.locator('#spmLib .spm-card', { has: p.locator(`.spm-t:text-matches("^${name}")`) }).first().click();
    } },
  { doc: 'the admin drags "Users" onto "FPP Monitor" in the menu | by touch   (a real drag; lands above it)',
    re: new RegExp(`^the admin drags ${q} onto ${q} in the menu( by touch)?$`, 'i'),
    fn: async (ctx, from, to, touch) => {
      const p = pageOf(ctx, 'admin');
      const row = (n) => p.locator('#spmList .spm-row', { has: p.locator(`.spm-n:text-is("${n}")`) });
      const src = await row(from).count() ? row(from) : p.locator('#spmLib .spm-card', { has: p.locator(`.spm-t:text-matches("^${from}")`) }).first();
      const box = async (l) => { const b = await l.boundingBox(); return b; };
      await row(to).scrollIntoViewIfNeeded(); await src.scrollIntoViewIfNeeded();
      const a = await box(src), b = await box(row(to));
      const x = a.x + 12, y = a.y + a.height / 2, ex = b.x + 30, ey = b.y + 5;
      if (touch) {
        const c = await p.context().newCDPSession(p);
        const send = (type, px, py) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
        await send('touchStart', x, y);
        for (let i = 1; i <= 8; i++) await send('touchMove', x + (ex - x) * i / 8, y + (ey - y) * i / 8);
        await send('touchEnd');
      } else {
        await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(ex, ey, { steps: 8 }); await p.mouse.up();
      }
      await p.waitForTimeout(150);
    } },
  { doc: 'the admin drags the menu group "System" above "Show" | by touch   (by its heading; beta.14)',
    re: new RegExp(`^the admin drags the menu group ${q} above ${q}( by touch)?$`, 'i'),
    fn: async (ctx, from, to, touch) => {
      const p = pageOf(ctx, 'admin');
      const head = async (n) => { const i = await p.locator('#spmList .spm-gn').evaluateAll((l, v) => l.findIndex(x => x.value === v), n); assert(i >= 0, 'no group ' + n); return p.locator('#spmList .spm-g').nth(i); };
      const src = (await head(from)).locator('.spm-gh .spm-grip'), dst = await head(to);
      await dst.scrollIntoViewIfNeeded();
      const a = await src.boundingBox(), b = await dst.boundingBox();
      const x = a.x + a.width / 2, y = a.y + a.height / 2, ex = b.x + 30, ey = b.y + 6;
      if (touch) {
        const c = await p.context().newCDPSession(p);
        const send = (type, px, py) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
        await send('touchStart', x, y);
        for (let i = 1; i <= 10; i++) await send('touchMove', x + (ex - x) * i / 10, y + (ey - y) * i / 10);
        await send('touchEnd');
      } else {
        await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(ex, ey, { steps: 10 }); await p.mouse.up();
      }
      await p.waitForTimeout(150);
    } },
  { doc: 'the admin moves "Queue" down with the keyboard in the menu   (Alt+↓ on its name)',
    re: new RegExp(`^the admin moves ${q} (up|down) with the keyboard in the menu$`, 'i'),
    fn: async (ctx, n, dir) => {
      const p = pageOf(ctx, 'admin'), b = p.locator(`#spmList .spm-n:text-is("${n}")`);
      await b.focus(); await p.keyboard.press(dir.toLowerCase() === 'up' ? 'Alt+ArrowUp' : 'Alt+ArrowDown');
      await eventually(async () => assert(await p.evaluate((t) => document.activeElement && document.activeElement.textContent.trim() === t, n), 'the focus did not stay on ' + n));
    } },
  { doc: 'the menu editor has no up or down buttons', re: /^the menu editor has no up or down buttons$/i,
    fn: async (ctx) => {
      const n = await pageOf(ctx, 'admin').locator('#spmList button[title*="Move"], #spmList button[aria-label*=" up"], #spmList button[aria-label*=" down"]').count();
      assert(n === 0, n + ' up/down buttons');
    } },
  { doc: 'the menu groups are "Show", "Audience" and "System"   (in order)', re: new RegExp(`^the menu groups are ${LIST}$`, 'i'),
    fn: async (ctx, list) => eventually(async () => {
      const got = await pageOf(ctx, 'admin').evaluate(() => [...document.querySelectorAll('.spn-nav .sps-group')].map(n => n.textContent.trim()));
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `they are: ${got.join(', ')}`);
    }) },
  { doc: 'the admin renames "Queue" to "Requests" in the menu',
    re: new RegExp(`^the admin renames ${q} to ${q} in the menu$`, 'i'),
    fn: async (ctx, from, to) => {
      const p = pageOf(ctx, 'admin');
      const group = p.locator(`#spmList .spm-gn`), n = await group.evaluateAll((l, v) => l.findIndex(i => i.value === v), from);
      if (n >= 0) { await group.nth(n).fill(to); await group.nth(n).press('Enter'); return; }
      await p.locator(`#spmList .spm-n:text-is("${from}")`).click();
      await p.locator('#spmList .spm-in').fill(to); await p.locator('#spmList .spm-in').press('Enter');
    } },
  { doc: 'the admin adds a menu link "My FPP" to "http://fpp.local"',
    re: new RegExp(`^the admin adds a menu link ${q} to ${q}$`, 'i'),
    fn: async (ctx, name, url) => { const p = pageOf(ctx, 'admin'); await p.fill('#spmLinkName', name); await p.fill('#spmLinkUrl', url); await p.click('#spmLinkAdd'); } },
  { doc: 'the menu editor says "text"', re: new RegExp(`^the menu editor says ${q}$`, 'i'),
    fn: async (ctx, t) => eventually(async () => { const got = plain(await pageOf(ctx, 'admin').locator('#spmPanel').innerText()); assert(got.includes(t), 'it says: ' + got.slice(0, 300)); }) },
  { doc: 'the admin presses "Undo" | "Standard menu" in the menu editor', re: new RegExp(`^the admin presses ${q} in the menu editor$`, 'i'),
    fn: async (ctx, t) => { await pageOf(ctx, 'admin').locator(`#spmPanel .spm-btn:text-is("${t}")`).click(); } },
  { doc: 'the menu group "Show" is "Dashboard", "Queue" and "Lyrics"   (exactly, in order)',
    re: new RegExp(`^the menu group ${q} is ${LIST}$`, 'i'),
    fn: async (ctx, group, list) => eventually(async () => {
      const got = await pageOf(ctx, 'admin').evaluate((g) => {
        const out = []; let on = false;
        const shown = (n) => [...n.children].filter(c => /spn-label|spm-name/.test(c.className) && getComputedStyle(c).display !== 'none').map(c => c.textContent.trim()).join('');
        for (const n of document.querySelector('.spn-nav').children) { if (n.classList.contains('sps-group')) on = n.textContent.trim() === g; else if (on && n.classList.contains('spn-item')) out.push(shown(n)); }
        return out;
      }, group);
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `it is: ${got.join(', ')}`);
    }) },
  { doc: 'the admin clicks "Voting" in the menu, and "Voting" is marked and open on the "settings" page',
    re: new RegExp(`^the admin clicks ${q} in the menu, and it is marked and open on the ${q} page$`, 'i'),
    fn: async (ctx, name, pane) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('.spn-nav .spn-item', { hasText: name }).first().click();
      await eventually(async () => {
        const r = await p.evaluate(() => ({ pane: document.querySelector('.tab-pane.active').dataset.pane, sub: (document.querySelector('.tab-pane.active .sub-tab.active') || {}).textContent, marked: [...document.querySelectorAll('.spn-nav [aria-current="page"]')].map(n => n.textContent.trim()) }));
        assert(r.pane === pane && r.sub === name && r.marked.join() === name, JSON.stringify(r));
      });
    } },
  { doc: 'the menu link "My FPP" goes to "http://fpp.local/" in a new tab', re: new RegExp(`^the menu link ${q} goes to ${q} in a new tab$`, 'i'),
    fn: async (ctx, name, url) => { const l = pageOf(ctx, 'admin').locator('.spn-nav a.spn-item', { hasText: name }); assert(await l.getAttribute('href') === url && await l.getAttribute('target') === '_blank', 'it goes to ' + await l.getAttribute('href')); } },
  { doc: 'the admin clicks "Purge queue" in the menu, and ShowPilot asks first', re: new RegExp(`^the admin clicks ${q} in the menu, and ShowPilot asks first$`, 'i'),
    fn: async (ctx, name) => { const p = pageOf(ctx, 'admin'); await p.locator('.spn-nav .spn-item', { hasText: name }).click(); await p.getByText('Delete all pending jukebox requests?').waitFor({ timeout: 5000 }); await p.getByRole('button', { name: 'Cancel' }).last().click(); } },
  { doc: 'the menu’s viewer control turns "On" | "Off" when clicked', re: new RegExp(`^the menu's viewer control turns ${q} when clicked$`, 'i'),
    fn: async (ctx, want) => { const p = pageOf(ctx, 'admin'); await p.locator('.spn-nav [data-menu="do:control"]').click(); await eventually(async () => { const g = await p.locator('.spn-nav .spm-state').innerText(); assert(g === want, 'it says ' + g); }); } },
  { doc: 'someone else signing in here has the standard menu   (same browser, another account)', re: /^someone else signing in here has the standard menu$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      const r = await p.evaluate(() => { SPPrefs.load({}); return { menu: SPPrefs.get('sp_menu'), left: localStorage.getItem('sp_menu') }; });
      assert(r.menu === null && r.left === null, 'the menu stayed in the browser');
    } },
  { doc: 'the saved menu is from before the "lyrics" page existed', re: new RegExp(`^the saved menu is from before the ${q} page existed$`, 'i'),
    fn: async (ctx, id) => {
      const me = await adminOk(ctx, 'GET', '/me'), m = JSON.parse((me.uiPrefs || me.data.uiPrefs).sp_menu);
      m.g.forEach(g => { g[1] = g[1].filter(x => x !== id); }); m.off = m.off.filter(x => x !== id);
      await adminOk(ctx, 'PUT', '/me/prefs', { prefs: { sp_menu: JSON.stringify(m) } });
    } },
  { doc: 'the menu editor says so when a change can\'t be saved, and saves it with the next one', re: /^the menu editor says so when a change can't be saved, and saves it with the next one$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin'), out = (n) => p.locator('#spmList .spm-row', { has: p.locator(`.spm-n:text-is("${n}")`) }).locator('.spm-b').last().click();
      await p.evaluate(() => { window._f = window.fetch; window.fetch = (u, o) => (String(u).endsWith('/me/prefs') ? Promise.resolve(new Response('{}', { status: 500 })) : window._f(u, o)); });
      await out('Stats');
      await eventually(async () => { const t = plain(await p.locator('#spmSaid').innerText()); assert(t.includes("couldn't be saved"), 'it says: ' + t); });
      await p.evaluate(() => { window.fetch = window._f; });
      await out('Visitors');
      await eventually(async () => { const me = await adminOk(ctx, 'GET', '/me'), off = JSON.parse((me.uiPrefs || me.data.uiPrefs).sp_menu || '{}').off || []; assert(off.includes('stats') && off.includes('visitors'), 'saved as out: ' + off); });
    } },
  { doc: 'the whole menu fits in a window 720 pixels high   (without scrolling)', re: /^the whole menu fits in a window (\d+) pixels high$/i,
    fn: async (ctx, h) => { const p = pageOf(ctx, 'admin'); await p.setViewportSize({ width: 1280, height: Number(h) }); await p.waitForTimeout(300); const r = await p.evaluate(() => { const n = document.querySelector('.spn-nav'); return [n.scrollHeight, n.clientHeight]; }); assert(r[0] <= r[1], 'it is ' + r.join(' in ')); } },
  { doc: 'the menu list is on the page   (editing on a phone)', re: /^the menu list is on the page$/i,
    fn: async (ctx) => eventually(async () => { assert(await pageOf(ctx, 'admin').locator('#spmHere .spm-row').count() > 10, 'it isn\'t'); }) },
  { doc: 'the saved menu is broken   (nonsense in the account)', re: /^the saved menu is broken$/i,
    fn: async (ctx) => { await adminOk(ctx, 'PUT', '/me/prefs', { prefs: { sp_menu: JSON.stringify({ g: [['Show', ['dashboard', 'nope', 'dashboard', 5, 'link:a']], 7], l: { 'link:a': ['Bad', 'javascript:alert(1)'] }, n: 4, off: 'x' }) } }); } },
  { doc: 'the menu has no "javascript" links', re: /^the menu has no script links$/i,
    fn: async (ctx) => { assert(await pageOf(ctx, 'admin').locator('.spn-nav a[href^="javascript"]').count() === 0, 'it does'); } },
  // Show display layout files (v0.33.290-beta.45+)
  { doc: 'the admin opens the old Show Display link   (Settings → Show Display, from before it had its own page)',
    re: /^the admin opens the old show display link$/i,
    fn: async (ctx) => { const page = await openAdmin(ctx, 'dashboard'); await page.goto(ctx.sp.base + '/admin/?section=settings&sub=show-display'); await page.waitForTimeout(1500); } },
  { doc: 'the Show Display page is showing   (its own page in the menu)',
    re: /^the show display page is showing$/i,
    fn: async (ctx) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate(() => { const p = document.querySelector('.tab-pane[data-pane="display"]'); const item = [...document.querySelectorAll('.spn-rail .spn-item[data-tab="display"], .tab-btn[data-tab="display"]')].find(e => e.getClientRects().length); return { on: !!(p && p.classList.contains('active')), filled: !!(p && p.querySelector('#sdRoot .card')), menu: !!item }; });
      assert(r.on && r.filled, `the page ${r.on ? 'is open but empty' : 'isn\'t open'}`);
      assert(r.menu, 'no Show Display item in the menu');
    }) },
  { doc: 'the admin opens the show display\'s Layout editor',
    re: /^the admin opens the show display's Layout editor$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.locator('.sd-tab[data-view="editor"]').click(); await p.waitForSelector('#sdCode button', { timeout: 10000 }); } },
  { doc: 'the admin opens the show display\'s Settings | Screens tab',
    re: /^the admin opens the show display's (Settings|Screens) tab$/i,
    fn: async (ctx, t) => { const p = pageOf(ctx, 'admin'); await p.locator('.sd-tab[data-view="' + t.toLowerCase() + '"]').click(); await p.waitForTimeout(400); } },
  { doc: 'the show display uses the layout "Name"   (its own layout, picked)',
    re: new RegExp(`^the show display uses the layout ${q}$`, 'i'),
    fn: async (ctx, name) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/display');
      const l = (d.settings.layouts || []).find(x => x.id === d.settings.activeLayout);
      assert(d.settings.design === 'code' && l && l.name === name, `design ${d.settings.design}, layout ${l && l.name}`);
    }) },
  { doc: 'the layout can\'t be deleted, because the main screen shows it', re: /^the layout can't be deleted, because the main screen shows it$/i,
    fn: async (ctx) => {
      const b = pageOf(ctx, 'admin').locator('#sdCode button', { hasText: /^Delete$/ });
      assert(await b.isDisabled(), 'Delete can be pressed');
      assert(/main screen/.test(await b.getAttribute('title')), 'it does not say why: ' + await b.getAttribute('title'));
    } },
  { doc: 'the admin saves the CSS to a file, and it holds ".x"   (Layout editor, CSS tab)', re: new RegExp(`^the admin saves the CSS to a file, and it holds ${q}$`, 'i'),
    fn: async (ctx, css) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('#sdCode .sd-codetab', { hasText: 'CSS' }).click();
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }), p.locator('#sdCode button', { hasText: 'Save the CSS to a file' }).click()]);
      const text = require('fs').readFileSync(await dl.path(), 'utf8');
      assert(/\.css$/.test(dl.suggestedFilename()) && text.includes(css), `${dl.suggestedFilename()}: ${text.slice(0, 200)}`);
      await p.locator('#sdCode .sd-codetab', { hasText: 'HTML' }).click();
    } },
  { doc: 'the admin types N characters of HTML into the layout, and it isn\'t saved: the editor and the server say why', re: /^the admin types (\d+) characters of HTML into the layout, and it isn't saved: the editor and the server say why$/i,
    fn: async (ctx, n) => {
      const p = pageOf(ctx, 'admin'), before = await adminOk(ctx, 'GET', '/display');
      const big = '<p>' + 'x'.repeat(Number(n) - 7) + '</p>';
      await p.evaluate((v) => { const a = document.getElementById('sdCodeArea'); a.value = v; a.dispatchEvent(new Event('input')); }, big);
      await p.waitForTimeout(1500);
      assert(/too long, not saved/.test(await p.innerText('#sdCodeFoot')), 'the editor says: ' + await p.innerText('#sdCodeFoot'));
      const after = await adminOk(ctx, 'GET', '/display');
      assert(JSON.stringify(after.settings.layouts) === JSON.stringify(before.settings.layouts), 'it was saved anyway');
      const r = await http(ctx, 'PUT', '/api/admin/display', { cookie: ctx.sp.adminCookie, body: { ...after.settings, layouts: after.settings.layouts.map((l) => ({ ...l, html: big })) } });
      assert(r.status === 400 && /HTML is [\d,]+ characters/.test(r.body.error) && /Nothing was saved/.test(r.body.error), `HTTP ${r.status}: ${JSON.stringify(r.body)}`);
    } },
  { doc: 'the show display uses the built-in panels', re: /^the show display uses the built-in panels$/i,
    fn: async (ctx) => eventually(async () => { const d = await adminOk(ctx, 'GET', '/display'); assert(d.settings.design !== 'code', 'design ' + d.settings.design); }) },
  { doc: 'the admin shows the layout on the main screen   (Layout editor: Show it on the main screen)', re: /^the admin shows the layout on the main screen$/i,
    fn: async (ctx) => { await pageOf(ctx, 'admin').locator('#sdCode button', { hasText: 'Show it on the main screen' }).click(); await pageOf(ctx, 'admin').waitForTimeout(1200); } },
  { doc: 'the show display has N layout(s)', re: /^the show display has (\d+) layouts?$/i,
    fn: async (ctx, n) => eventually(async () => { const d = await adminOk(ctx, 'GET', '/display'); assert((d.settings.layouts || []).length === Number(n), 'layouts: ' + (d.settings.layouts || []).map((l) => l.name).join(', ')); }) },
  { doc: 'the admin saves the layout to a file   (Save to file…; the file is kept for the next steps)',
    re: /^the admin saves the layout to a file$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }), p.locator('#sdCode button', { hasText: 'Save to file' }).click()]);
      const fp = await dl.path();
      ctx.layoutFile = { name: dl.suggestedFilename(), text: require('fs').readFileSync(fp, 'utf8') };
    } },
  { doc: 'the layout file is named like "Test …html" and holds "text"',
    re: new RegExp(`^the layout file is named like ${q} and holds ${q}$`, 'i'),
    fn: async (ctx, start, text) => {
      assert(ctx.layoutFile, 'no file was saved');
      assert(ctx.layoutFile.name.startsWith(start) && /\.html$/.test(ctx.layoutFile.name), `the file is named "${ctx.layoutFile.name}"`);
      assert(ctx.layoutFile.text.includes(text), `the file holds ${JSON.stringify(ctx.layoutFile.text.slice(0, 300))}`);
    } },
  { doc: 'the admin loads the layout file "name.html" holding "text"   (Load from file…; without "holding", the file saved before)',
    re: new RegExp(`^the admin loads the layout file ${q}(?: holding ${q})?$`, 'i'),
    fn: async (ctx, name, text) => {
      const p = pageOf(ctx, 'admin');
      const body = text !== undefined ? text.replace(/\\n/g, '\n') : ctx.layoutFile.text;
      await p.setInputFiles('#sdLayoutFile', { name, mimeType: /\.css$/.test(name) ? 'text/css' : 'text/html', buffer: Buffer.from(body) });
      await p.waitForTimeout(1500);
    } },
  { doc: 'the show display has a layout "Name" with the HTML "a" and the CSS "b"   (saved; each part as written, trimmed)',
    re: new RegExp(`^the show display has a layout ${q} with the HTML ${q} and the CSS ${q}$`, 'i'),
    fn: async (ctx, name, html, css) => eventually(async () => {
      const d = await adminOk(ctx, 'GET', '/display');
      const l = (d.settings.layouts || []).filter(x => x.name === name);
      assert(l.some(x => x.html.trim() === html && x.css.trim() === css), `layouts named "${name}": ${JSON.stringify(l.map(x => ({ html: x.html, css: x.css })))}`);
    }) },
  { doc: 'the admin opens the "Snapshots" page tab   (a tab on the page, by its label)',
    re: new RegExp(`^the admin opens the ${q} page tab$`, 'i'),
    browser: true,
    fn: async (ctx, label) => {
      const p = pageOf(ctx, 'admin');
      const ok = await p.evaluate((label) => { const t = [...document.querySelectorAll('.tab-pane.active .sub-tab')].find(x => x.getClientRects().length && x.textContent.trim() === label); if (!t) return false; t.click(); return true; }, label);
      assert(ok, `no "${label}" tab`);
      await p.waitForTimeout(800);
    } },
  { doc: 'the admin sees the card "Heading" and not "Other"   (visible cards on the page)',
    re: new RegExp(`^the admin sees the card ${q} and not ${q}$`, 'i'),
    fn: async (ctx, yes, no) => eventually(async () => {
      const hs = await pageOf(ctx, 'admin').evaluate(() => [...document.querySelectorAll('.tab-pane.active h2')].filter(h => h.getClientRects().length).map(h => h.textContent.trim()));
      assert(hs.some(h => h.startsWith(yes)), `cards: ${hs.join(' | ')}`);
      assert(!hs.some(h => h.startsWith(no)), `"${no}" still shows`);
    }) },
  { doc: 'the admin page doesn\'t scroll sideways',
    re: /^the admin page doesn't scroll sideways$/i,
    fn: async (ctx) => {
      const r = await pageOf(ctx, 'admin').evaluate(() => {
        const wide = [...document.querySelectorAll('.tab-pane.active *')].filter(e => e.scrollWidth > e.clientWidth + 2 && /^(auto|scroll)$/.test(getComputedStyle(e).overflowX) && e.clientWidth > 300 && !e.closest('.monaco-editor, textarea, pre, .sp-menu-list'));
        return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, boxes: wide.slice(0, 3).map(e => (e.id || e.className || e.tagName) + ' ' + e.scrollWidth + '/' + e.clientWidth) };
      });
      assert(r.page <= 1 && !r.boxes.length, `scrolls sideways: page +${r.page}px; ${r.boxes.join('; ')}`);
    } },
  { doc: 'the admin clicks the "Jukebox" mode button   (new look top bar)',
    re: new RegExp(`^the admin clicks the ${q} mode button$`, 'i'),
    browser: true,
    fn: async (ctx, label) => {
      const p = pageOf(ctx, 'admin');
      await p.click(`.sps-seg button:has-text("${label}")`);
      await p.waitForTimeout(1200);
    } },
  { doc: 'the admin logs out [in the classic layout]',
    re: /^the admin logs out( in the classic layout)?$/i,
    browser: true,
    fn: async (ctx, classic) => {
      const p = pageOf(ctx, 'admin');
      if (classic) {
        await adminOk(ctx, 'PUT', '/me/layout', { layout: 'classic' }).catch(() => {});
        await p.reload(); await p.waitForTimeout(1500);
      }
      await Promise.all([p.waitForLoadState('load').catch(() => {}), p.evaluate(() => window.logout())]);
      await p.waitForTimeout(1500);
    } },
  { doc: 'the admin sees only the login page   (no menu, no admin pages)',
    re: /^the admin sees only the login page$/i,
    fn: async (ctx) => eventually(async () => {
      const p = pageOf(ctx, 'admin');
      const r = await p.evaluate(() => {
        const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const login = document.getElementById('loginView');
        const others = Array.from(document.body.querySelectorAll('body *'))
          .filter((el) => vis(el) && !login.contains(el) && !el.contains(login) && el.innerText && el.innerText.trim())
          .map((el) => el.tagName + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '') + ': ' + el.innerText.trim().slice(0, 40));
        return { login: vis(login), others: others.slice(0, 5) };
      });
      assert(r.login, 'the login form is not showing');
      assert(r.others.length === 0, 'besides the login form the page shows: ' + r.others.join(' | '));
    }) },
  { doc: 'the admin ticks "Hide PSAs"',
    re: /^the admin ticks "hide psas"$/i,
    browser: true,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.$eval('#spnTopHidePsa', c => { if (!c.checked) c.click(); }); await p.waitForTimeout(400); } },

  // ===== Admin actions (no browser) =====
  { doc: 'the admin switches to Voting | Jukebox | Race | Listen only | Off',
    re: /^the admin switches (?:the mode )?to (voting|jukebox|race|listen only|off)$/i,
    fn: async (ctx, m) => { await adminOk(ctx, 'PUT', '/config', { viewer_control_mode: mode(m) }); } },
  { doc: 'the admin clears the queue',
    re: /^the admin clears the queue$/i,
    fn: async (ctx) => { await adminOk(ctx, 'POST', '/purge-queue'); } },
  { doc: 'the template\'s draft has a script that never finishes',
    re: /^the template's draft has a script that never finishes$/i,
    fn: async (ctx) => {
      const id = ctx.sp.db.prepare('SELECT id FROM viewer_page_templates WHERE is_active = 1').get().id;
      ctx.sp.db.prepare("UPDATE viewer_page_templates SET draft_html = ?, mode = 'code' WHERE id = ?").run('<html><body><h1>stuck</h1><script>while (true) {}</script></body></html>', id);
    } },

  // ===== Checks: votes, queue, what plays =====
  { doc: '"A" has N votes',
    re: new RegExp(`^${q} has (\\d+) votes?$`, 'i'),
    fn: async (ctx, name, n) => eventually(async () => {
      const st = await state(ctx);
      const c = ((st.voteCounts || []).find(v => v.sequence_name === name) || {}).count || 0;
      assert(c === Number(n), `"${name}" has ${c} votes, expected ${n}`);
    }) },
  { doc: 'the queue is "A" and "B" | the queue is empty',
    re: new RegExp(`^the queue is (empty|${LIST})$`, 'i'),
    fn: async (ctx, what) => eventually(async () => {
      const st = await state(ctx);
      const got = (st.queue || []).map(x => x.sequence_name);
      const want = /^empty$/i.test(what) ? [] : names(what);
      assert(JSON.stringify(got) === JSON.stringify(want), `queue is [${got.join(', ')}], expected [${want.join(', ')}]`);
    }) },
  { doc: 'Up Next is "A"   (what the viewer page shows as up next)',
    re: new RegExp(`^up next is ${q}$`, 'i'),
    fn: async (ctx, name) => eventually(async () => {
      const st = await state(ctx);
      assert(st.nextScheduled === name, `Up Next is "${st.nextScheduled}", expected "${name}"`);
    }) },
  { doc: 'the PSA count is N   (votes and requests counted toward the next PSA)',
    re: /^the psa count is (\d+)$/i,
    fn: async (ctx, n) => {
      const c = ctx.sp.db.prepare('SELECT interactions_since_last_psa AS n FROM config WHERE id = 1').get().n;
      assert(c === Number(n), `the PSA count is ${c}, expected ${n}`);
    } },
  { doc: '"A" plays next | "A" plays next as a vote | request | PSA | race winner',
    re: new RegExp(`^${q} plays next(?: as an? (vote|request|psa|race winner))?$`, 'i'),
    fn: async (ctx, name, why) => {
      const r = await ctx.player.playNext();
      ctx.last.played = r;
      assert(r.name === name, `"${r.name}" played next (${r.why}), expected "${name}"`);
      const want = why && why.toLowerCase() === 'race winner' ? 'race' : why && why.toLowerCase();
      if (why) assert(r.why === want, `"${name}" played as ${r.why}, expected ${want}`);
    } },
  { doc: 'the race winner waits for the song to end | cuts the song off   (the interrupt flag the show player was given)',
    re: /^the race winner (waits for the song to end|cuts the song off)$/i,
    fn: async (ctx, how) => {
      const rw = ctx.player.lastAnswer && ctx.player.lastAnswer.raceWinner;
      assert(rw, 'the show player was not given a race winner');
      const cuts = /cuts/i.test(how);
      assert(!!rw.interrupt === cuts, `interrupt was ${!!rw.interrupt}, expected ${cuts}`);
    } },
  { doc: 'the show player is not given a song   (it follows its own schedule)',
    re: /^the show player is not given a song$/i,
    fn: async (ctx) => { const a = await ctx.player.ask(); assert(!a.name, `ShowPilot asked for "${a.name}" (${a.why})`); } },
  { doc: 'no PSA is handed out',
    re: /^no psa is handed out$/i,
    fn: async (ctx) => { const a = await ctx.player.ask(); assert(!(a.state.psa && a.state.psa.sequence), `PSA "${a.state.psa && a.state.psa.sequence}" was handed out`); } },
  { doc: 'it is refused with "text"   (the last vote or request)',
    re: new RegExp(`^it is refused(?: with ${q})?$`, 'i'),
    fn: async (ctx, text) => {
      const a = ctx.last.answer; assert(a, 'no vote or request to check');
      assert(a.status >= 400, `it was accepted (HTTP ${a.status})`);
      if (text) assert(String(a.body && a.body.error).toLowerCase().includes(text.toLowerCase()), `refused with "${a.body && a.body.error}", expected "${text}"`);
    } },
  { doc: 'it is not turned away by a block   (the last vote or request; it may still be refused for another reason)',
    re: /^it is not turned away by a block$/i,
    fn: async (ctx) => { const a = ctx.last.answer; assert(a, 'no vote or request to check'); assert(!(a.body && a.body.blocked), `it was turned away: ${JSON.stringify(a.body)}`); } },
  { doc: 'it is accepted',
    re: /^it is accepted$/i,
    fn: async (ctx) => { const a = ctx.last.answer; assert(a && a.status < 400, `refused: HTTP ${a && a.status} ${JSON.stringify(a && a.body)}`); } },
  { doc: 'the mode is now Voting | Jukebox | … ',
    re: /^the mode is now (voting|jukebox|race|listen only|off)$/i,
    fn: async (ctx, m) => { const st = await state(ctx); assert(st.viewerControlMode === mode(m), `mode is ${st.viewerControlMode}`); } },
  { doc: 'the admin shows N listening',
    re: /^the admin shows (\d+) listening$/i,
    fn: async (ctx, n) => eventually(async () => {
      const s = await adminOk(ctx, 'GET', '/stats');
      assert(s.listenersNow === Number(n), `admin shows ${s.listenersNow} listening, expected ${n}`);
    }) },
  { doc: 'the Top Sequences list is "A" and "B" [with PSAs hidden]',
    re: new RegExp(`^the top sequences list is ${LIST}( with psas hidden)?$`, 'i'),
    fn: async (ctx, list, hidden) => {
      const s = await adminOk(ctx, 'GET', '/stats');
      const got = (hidden ? s.topSequencesNoPsa : s.topSequences).map(x => x.sequence_name);
      assert(JSON.stringify(got) === JSON.stringify(names(list)), `Top Sequences is [${got.join(', ')}]`);
    } },

  { doc: 'the visitor chart for N night(s) ago grouped by 15 minutes [with show hours "18:00" to "00:30"] shows N request(s) at "19:00"',
    re: new RegExp(`^the visitor chart for (\\d+) nights? ago grouped by (5|15|30|60) minutes(?: with show hours ${q} to ${q})? shows (\\d+) requests? at ${q}$`, 'i'),
    fn: async (ctx, n, min, a, b, want, at) => {
      const date = nightDate(ctx, n);
      const d = await audience(ctx, { from: date, to: date, bucket: groupParam(min), ...(a ? { showFrom: a, showTo: b } : {}) });
      const hits = d.series.filter(p => p.bucket.endsWith(' ' + at));
      assert(hits.length === 1, `${hits.length} chart points at ${at}: ${d.series.map(p => p.bucket).join(', ').slice(0, 300)}`);
      assert(hits[0].requests === Number(want), `${hits[0].requests} requests at ${hits[0].bucket}`);
    } },
  { doc: 'the visitor chart for N night(s) ago with show hours "18:00" to "00:30" counts N request(s)   (the Range box)',
    re: new RegExp(`^the visitor chart for (\\d+) nights? ago with show hours ${q} to ${q} counts (\\d+) requests?$`, 'i'),
    fn: async (ctx, n, a, b, want) => {
      const date = nightDate(ctx, n);
      const d = await audience(ctx, { from: date, to: date, showFrom: a, showTo: b });
      assert(d.summary.range.requests === Number(want), `the Range box counts ${d.summary.range.requests} requests`);
    } },
  { doc: 'the visitor charts count N vote(s) | request(s) today   (which of the two the Stats page shows, and how many)',
    re: /^the visitor charts count (\d+) (vote|request)s? today$/i,
    fn: async (ctx, want, kind) => {
      const d = await audience(ctx, {});
      const act = d.activityMode === 'VOTING' ? 'vote' : 'request';
      assert(act === kind.toLowerCase(), `the charts count ${act}s, not ${kind}s (mode ${d.mode})`);
      assert(d.summary.today[act + 's'] === Number(want), `${d.summary.today[act + 's']} ${act}s today`);
    } },
  { doc: 'the typical night over the last N nights grouped by 30 minutes [with show hours "18:00" to "00:30"] shows N request(s) at "19:00"',
    re: new RegExp(`^the typical night over the last (\\d+) nights grouped by (5|15|30|60) minutes(?: with show hours ${q} to ${q})? shows (\\d+) requests? at ${q}$`, 'i'),
    fn: async (ctx, n, min, a, b, want, at) => {
      const d = await audience(ctx, { from: nightDate(ctx, n), to: nightDate(ctx, 1), view: 'typical', bucket: groupParam(min), ...(a ? { showFrom: a, showTo: b } : {}) });
      const hit = d.series.find(p => p.bucket === at);
      assert(hit, `no ${at} on the typical night: ${d.series.map(p => p.bucket).join(', ')}`);
      assert(hit.requests === Number(want), `${hit.requests} requests at ${at} on the typical night`);
    } },

  // ===== Checks: what a phone sees =====
  { doc: 'phone 1 sees "text"',
    re: new RegExp(`^phone (\\w+) sees ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => {
      const t = await visibleText(pageOf(ctx, 'phone ' + phone));
      assert(t.includes(text), `phone ${phone} doesn't show "${text}"`);
    }) },
  { doc: 'phone 1 does not see "text"',
    re: new RegExp(`^phone (\\w+) does not see ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => {
      const t = await visibleText(pageOf(ctx, 'phone ' + phone));
      assert(!t.includes(text), `phone ${phone} still shows "${text}"`);
    }) },
  { doc: 'phone 1 gets the message "text"   (the pop-up after a tap)',
    re: new RegExp(`^phone (\\w+) gets the message ${q}$`, 'i'),
    fn: async (ctx, phone, text) => eventually(async () => {
      const m = await shownMessage(pageOf(ctx, 'phone ' + phone));
      assert(m.toLowerCase().includes(text.toLowerCase()), `phone ${phone} shows "${m || 'no message'}"`);
    }, { timeout: 5000 }) },
  { doc: 'on phone 1, the request for "A" has a Remove button | has no Remove button   (in the queue list)',
    re: new RegExp(`^on phone (\\w+), the request for ${q} has (a|no) remove button$`, 'i'),
    fn: async (ctx, phone, name, which) => eventually(async () => {
      const has = !!(await removeButton(pageOf(ctx, 'phone ' + phone), name));
      if (which.toLowerCase() === 'a') assert(has, `phone ${phone} has no Remove button for "${name}"`);
      else assert(!has, `phone ${phone} has a Remove button for "${name}"`);
    }) },
  { doc: 'phone 1 taps Remove on "A"   (the Remove button in the queue list)',
    re: new RegExp(`^phone (\\w+) taps remove on ${q}$`, 'i'),
    browser: true,
    fn: async (ctx, phone, name) => {
      const page = pageOf(ctx, 'phone ' + phone);
      const btn = await eventually(async () => (await removeButton(page, name)) || false);
      await btn.click();
      await page.waitForTimeout(1200);
    } },
  { doc: 'on phone 1, "A" is marked as queued [#N] | is not marked as queued',
    re: new RegExp(`^on phone (\\w+), ${q} is (not )?marked as queued(?: #(\\d+))?$`, 'i'),
    fn: async (ctx, phone, name, not, pos) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).$eval(tileSel(name), el => ({ q: el.classList.contains('showpilot-queued'), p: el.getAttribute('data-queue-position') }));
      if (not) assert(!r.q, `"${name}" is marked as queued`);
      else { assert(r.q, `"${name}" is not marked as queued`); if (pos) assert(r.p === pos, `"${name}" is queued #${r.p}, expected #${pos}`); }
    }) },
  { doc: 'on phone 1, "A" shows the badge "New" fully',
    re: new RegExp(`^on phone (\\w+), ${q} shows the badge ${q}(?: fully)?$`, 'i'),
    fn: async (ctx, phone, name, badge) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).$eval(tileSel(name), el => {
        const b = el.querySelector('.sequence-badge'); if (!b) return null;
        const t = el.getBoundingClientRect(), r = b.getBoundingClientRect();
        return { text: b.textContent, shown: getComputedStyle(b).display !== 'none' && r.width > 0, inside: r.left >= t.left - 1 && r.right <= t.right + 1 && r.top >= t.top - 1 && r.bottom <= t.bottom + 1, whole: b.scrollWidth <= b.clientWidth + 1 };
      });
      assert(r, `"${name}" has no badge`);
      assert(r.text === badge, `"${name}" shows the badge "${r.text}"`);
      assert(r.shown && r.inside && r.whole, `the badge on "${name}" is hidden or cut off: ${JSON.stringify(r)}`);
    }) },
  { doc: 'on phone 1, "A" shows the badges "New" and "Funny" side by side   (all in full, none on top of another)',
    re: new RegExp(`^on phone (\\w+), ${q} shows the badges ${LIST} side by side$`, 'i'),
    fn: async (ctx, phone, name, list) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).$eval(tileSel(name), el => {
        const t = el.getBoundingClientRect();
        const bs = [...el.querySelectorAll('.sequence-badge')];
        const rs = bs.map(b => b.getBoundingClientRect());
        return { text: bs.map(b => b.textContent), first: el.getAttribute('data-badge'),
          whole: bs.every((b, i) => rs[i].width > 0 && b.scrollWidth <= b.clientWidth + 1 && rs[i].left >= t.left - 1 && rs[i].right <= t.right + 1 && rs[i].top >= t.top - 1 && rs[i].bottom <= t.bottom + 1),
          overlap: rs.some((a, i) => rs.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)) };
      });
      if (process.env.SP_SHOT) await pageOf(ctx, 'phone ' + phone).screenshot({ path: process.env.SP_SHOT + '-phone.png' });
      const want = names(list);
      assert(JSON.stringify(r.text) === JSON.stringify(want) && r.first === want[0], `"${name}" shows ${JSON.stringify(r)}`);
      assert(r.whole && !r.overlap, `the badges on "${name}" are cut off or overlap: ${JSON.stringify(r)}`);
    }) },
  { doc: 'the badge designer is on, with "New" as a flag top right and "Funny" as a sticker on the cover with a glow   (style: pill | flag | tag | outline | sticker | no label; place: top right | top left | bottom right | bottom left | after the title | on the cover)',
    re: new RegExp(`^the badge designer is on, with (${q} as (?:a |an )?.+)$`, 'i'),
    fn: async (ctx, all) => {
      const B = require('../../public/badge-design.js');
      const PL = { 'top right': 'tr', 'top left': 'tl', 'bottom right': 'br', 'bottom left': 'bl', 'after the title': 'name', 'on the cover': 'cover' };
      const design = { on: 1, mode: 'name', names: {}, css: ctx.badgeCss || '' };
      for (const m of all.matchAll(/"([^"]+)" as (?:an? )?(pill|flag|tag|outline|sticker|no label)(?: (top right|top left|bottom right|bottom left|after the title|on the cover))?( with a glow)?/gi)) {
        const style = /no label/i.test(m[2]) ? 'none' : m[2].toLowerCase();
        design.names[m[1]] = { style, pos: m[3] ? { [style]: { place: PL[m[3].toLowerCase()] } } : {}, bg: '#d92626', fg: '#ffffff', size: 11, glow: m[4] ? 1 : 0, glowColor: '#f2b705' };
      }
      const r = await adminOk(ctx, 'PUT', '/badge-design', { design });
      assert(Object.keys(r.design.names).length === [...all.matchAll(/" as /g)].length && B.rev(r.design), 'the design was not saved: ' + JSON.stringify(r.design));
    } },
  { doc: 'the badge designer is off | the badge designer\'s own CSS is "css"',
    re: new RegExp(`^the badge designer(?: is off|'s own CSS is ${q})$`, 'i'),
    fn: async (ctx, css) => {
      const { design } = await adminOk(ctx, 'GET', '/badge-design');
      await adminOk(ctx, 'PUT', '/badge-design', { design: css === undefined ? { ...design, on: 0 } : { ...design, css } });
    } },
  { doc: 'on phone 1, "A" shows the designed badges "New" and "Funny", clear of its title and artist | on phone 1, "A" glows without a label | on phone 1, no song has a designed badge',
    re: new RegExp(`^on phone (\\w+), (?:${q} (?:shows the designed badges? ${LIST}, clear of its title and artist|(glows without a label))|(no song has a designed badge))$`, 'i'),
    fn: async (ctx, phone, name, list, glows, none) => eventually(async () => {
      const p = pageOf(ctx, 'phone ' + phone);
      if (none) { assert(await p.locator('.showpilot-designed, .showpilot-chip').count() === 0, 'designed badges are still there'); return; }
      const r = await p.$eval(tileSel(name), el => {
        const T = el.getBoundingClientRect();
        const text = [...el.querySelectorAll('.sequence-name, .sequence-artist')].flatMap(e => { const g = document.createRange(); g.selectNodeContents(e); const b = e.getBoundingClientRect(); return [...g.getClientRects()].filter(x => x.width > 1 && x.top < b.bottom - 2); });
        const chips = [...el.querySelectorAll('.showpilot-chip')];
        const layer = chips.filter(c => c.closest('.showpilot-badge-layer'));
        const covers = layer.filter(c => { const r = c.getBoundingClientRect(); return text.some(t => c.dataset.edge ? t.right > T.right - (c.dataset.edge - (t.top - T.top)) + 1 && c.className.includes('flag-tr') && t.top - T.top < c.dataset.edge : t.left < r.right - 1 && t.right > r.left + 1 && t.top < r.bottom - 3 && t.bottom > r.top + 3); });
        return { text: chips.map(c => c.textContent).sort(), covers: covers.map(c => c.textContent), bg: chips.length ? getComputedStyle(chips[0]).backgroundColor : '', shadow: getComputedStyle(el).boxShadow, old: el.querySelectorAll('.sequence-badge').length };
      });
      if (glows) { assert(!r.text.length && !r.old && /242, 183, 5/.test(r.shadow), `"${name}" shows ${JSON.stringify(r)}`); return; }
      assert(JSON.stringify(r.text) === JSON.stringify(names(list).sort()) && !r.old, `"${name}" shows ${JSON.stringify(r)}`);
      assert(!r.covers.length, `on "${name}", ${r.covers.join(', ')} covers the title or artist`);
    }) },
  { doc: 'on phone 1, the badge "Funny" is on the cover of "A" | on phone 1, the badge "Funny" has the color "rgb(1, 2, 3)"',
    re: new RegExp(`^on phone (\\w+), the badge ${q} (?:is on the cover of ${q}|has the color ${q})$`, 'i'),
    fn: async (ctx, phone, badge, name, color) => eventually(async () => {
      const p = pageOf(ctx, 'phone ' + phone);
      if (color) { const c = await p.$eval('.showpilot-chip-' + require('../../public/badge-design.js').slug(badge), e => getComputedStyle(e).backgroundColor); assert(c === color, `it is ${c}`); return; }
      const r = await p.$eval(tileSel(name), (el, b) => { const c = [...el.querySelectorAll('.showpilot-chip')].find(x => x.textContent === b).getBoundingClientRect(), i = el.querySelector('.sequence-image').getBoundingClientRect(); return { over: c.left < i.right && c.right > i.left && c.top < i.bottom && c.bottom > i.top, low: c.bottom > i.top + i.height / 2 }; }, badge);
      assert(r.over && r.low, `"${badge}" is not on the cover: ${JSON.stringify(r)}`);
    }) },
  { doc: 'the admin turns on the badge designer, puts "Funny" on the cover as a sticker, tries it as a flag and goes back to a sticker',
    re: new RegExp(`^the admin turns on the badge designer, puts ${q} on the cover as a sticker, tries it as a flag and goes back to a sticker$`, 'i'),
    fn: async (ctx, badge) => {
      const p = pageOf(ctx, 'admin');
      await p.locator('.sps-pagetabs').getByText('Categories & labels').click();
      await p.locator('#cfgBadgeDesigner').check();
      await p.locator(`#badgeDesigner [data-badge="${badge}"]`).click();
      await p.locator('#badgeDesigner [data-place="cover"]').click();
      await p.locator('#badgeDesigner [data-style="flag"]').click();
      await p.locator('#badgeDesigner [data-style="sticker"]').click();
    } },
  { doc: 'the saved design of "Funny" is a sticker on the cover',
    re: new RegExp(`^the saved design of ${q} is a sticker on the cover$`, 'i'),
    fn: async (ctx, badge) => eventually(async () => {
      const { design } = await adminOk(ctx, 'GET', '/badge-design');
      const c = design.names[badge.toLowerCase()];
      assert(design.on && c && c.style === 'sticker' && c.pos.sticker.place === 'cover', JSON.stringify(c));
    }) },
  { doc: 'the admin page has no badge designer, only a note that the badges are designed   (phone width)',
    re: /^the admin page has no badge designer, only a note that the badges are designed$/i,
    fn: async (ctx) => eventually(async () => {
      const p = pageOf(ctx, 'admin');
      const r = await p.evaluate(() => ({ built: document.querySelectorAll('#badgeDesigner *').length, sw: document.querySelector('.badge-designer-switch').getClientRects().length, note: document.getElementById('badgeDesignerNote').style.display !== 'none' }));
      assert(!r.built && !r.sw && r.note, JSON.stringify(r));
    }) },
  { doc: 'phone 1 shows the cover of "A" for Now Playing | Up Next',
    re: new RegExp(`^phone (\\w+) shows the cover of ${q} for (now playing|up next)$`, 'i'),
    fn: async (ctx, phone, name, which) => eventually(async () => {
      const sel = /now/i.test(which) ? '[data-showpilot-now-img]' : '[data-showpilot-next-img]';
      const r = await pageOf(ctx, 'phone ' + phone).$eval(sel, el => ({ src: el.getAttribute('src') || '', shown: el.style.display !== 'none' && el.offsetWidth > 0 }));
      assert(r.shown && r.src.includes('#' + encodeURIComponent(name)), `${which} cover is ${r.shown ? r.src : 'hidden'}`);
    }) },
  { doc: 'phone 1 shows no cover for Up Next | Now Playing',
    re: /^phone (\w+) shows no cover for (now playing|up next)$/i,
    fn: async (ctx, phone, which) => eventually(async () => {
      const sel = /now/i.test(which) ? '[data-showpilot-now-img]' : '[data-showpilot-next-img]';
      const shown = await pageOf(ctx, 'phone ' + phone).$eval(sel, el => el.style.display !== 'none' && el.offsetWidth > 0);
      assert(!shown, `${which} cover is still showing`);
    }) },
  { doc: 'phone 1 shows "Name" as the Now Playing | Up Next artist | shows no Now Playing | Up Next artist',
    re: new RegExp(`^phone (\\w+) shows (?:${q} as the|no) (now playing|up next) artist$`, 'i'),
    fn: async (ctx, phone, artist, which) => eventually(async () => {
      const sel = /next/i.test(which) ? '[data-showpilot-next-artist]' : '[data-showpilot-now-artist]';
      const t = await pageOf(ctx, 'phone ' + phone).$eval(sel, el => el.textContent.trim());
      assert(t === (artist || ''), `${which} artist is "${t}"`);
    }) },
  { doc: 'the phone player is sent the cover of "A" with no audio   (Listen on Phone, for a song without an audio file)',
    re: new RegExp(`^the phone player is sent the cover of ${q} with no audio$`, 'i'),
    fn: async (ctx, name) => {
      const r = await http(ctx, 'GET', '/api/now-playing-audio', { cookie: ctx.sp.viewerCookie('player') });
      const want = ctx.sp.db.prepare('SELECT image_url FROM sequences WHERE name = ?').get(name).image_url;
      assert(r.body.playing && r.body.hasAudio === false, `expected a playing song without audio, got ${JSON.stringify(r.body).slice(0, 150)}`);
      assert(r.body.imageUrl && r.body.imageUrl.startsWith(want.split('#')[0]), `the player was sent cover ${JSON.stringify(r.body.imageUrl)}`);
      assert(r.body.sequenceName === name, `the player was sent "${r.body.sequenceName}"`);
    } },
  { doc: 'phone 1 is in Listen Only   (body class + notice)',
    re: /^phone (\w+) is (not )?in listen only$/i,
    fn: async (ctx, phone, not) => eventually(async () => {
      const on = await pageOf(ctx, 'phone ' + phone).evaluate(() => document.body.classList.contains('showpilot-listen-only') && !!document.getElementById('showpilot-listen-notice'));
      assert(not ? !on : on, not ? 'phone is still in Listen Only' : 'phone is not in Listen Only');
    }) },

  { doc: 'phone 1\'s page says the mode is "listen-only"   (data-showpilot-mode on <html> and <body>)',
    re: new RegExp(`^phone (\\w+)'s page says the mode is ${q}$`, 'i'),
    fn: async (ctx, phone, want) => eventually(async () => {
      const r = await pageOf(ctx, 'phone ' + phone).evaluate(() => [document.documentElement.getAttribute('data-showpilot-mode'), document.body.getAttribute('data-showpilot-mode')]);
      assert(r[0] === want && r[1] === want, `<html> says "${r[0]}", <body> says "${r[1]}", expected "${want}"`);
    }) },
  { doc: 'the viewer page as first sent says the mode is "listen-only"   (before any script runs)',
    re: new RegExp(`^the viewer page as first sent says the mode is ${q}$`, 'i'),
    fn: async (ctx, want) => {
      const html = await (await fetch(ctx.sp.base + '/')).text();
      const h = /<html\b[^>]*>/i.exec(html), b = /<body\b[^>]*>/i.exec(html);
      const attr = (t) => t && (/data-showpilot-mode="([^"]*)"/.exec(t[0]) || [])[1];
      assert(attr(h) === want && attr(b) === want, `sent <html> says "${attr(h)}", <body> says "${attr(b)}", expected "${want}"`);
      if (want === 'listen-only') assert(/showpilot-listen-only/.test(b[0]), 'sent <body> has no showpilot-listen-only class');
    } },
  { doc: 'on phone 1, the "color" of "selector" is [not] "rgb(1, 2, 3)"',
    re: new RegExp(`^on phone (\\w+), the ${q} of ${q} is (not )?${q}$`, 'i'),
    fn: async (ctx, phone, prop, sel, not, want) => eventually(async () => {
      const v = await pageOf(ctx, 'phone ' + phone).evaluate(([sel, prop]) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).getPropertyValue(prop) : null; }, [sel, prop]);
      assert(v !== null, `nothing on the page matches "${sel}"`);
      if (not) assert(v.trim() !== want, `${prop} of ${sel} is still "${want}"`);
      else assert(v.trim() === want, `${prop} of ${sel} is "${v}", expected "${want}"`);
    }) },
  { doc: 'phone 1\'s page still responds',
    re: /^phone (\w+)'s page (?:still )?responds$/i,
    fn: async (ctx, phone) => {
      const ok = await Promise.race([pageOf(ctx, 'phone ' + phone).evaluate(() => 1).then(() => true), new Promise(r => setTimeout(() => r(false), 3000))]);
      assert(ok, `phone ${phone}'s page is frozen`);
    } },
  { doc: 'phone 1\'s page is frozen',
    re: /^phone (\w+)'s page is frozen$/i,
    fn: async (ctx, phone) => {
      const ok = await Promise.race([pageOf(ctx, 'phone ' + phone).evaluate(() => 1).then(() => true), new Promise(r => setTimeout(() => r(false), 3000))]);
      assert(!ok, `phone ${phone}'s page still responds`);
      ctx.pages.delete('phone ' + phone); // no screenshots of a frozen page
    } },
  { doc: 'the live viewer page is "Name"',
    re: new RegExp(`^the live viewer page is ${q}$`, 'i'),
    fn: async (ctx, name) => {
      const r = ctx.sp.db.prepare('SELECT name FROM viewer_page_templates WHERE is_active = 1').get();
      assert(r && r.name === name, `the live viewer page is "${r && r.name}", expected "${name}"`);
    } },
  { doc: 'it fails with "text"   (the last show player command)',
    re: new RegExp(`^it fails with ${q}$`, 'i'),
    fn: async (ctx, text) => {
      const r = ctx.last.result;
      assert(r && !r.ok, 'the command did not fail');
      assert(r.error.includes(text), `it failed with "${r.error}", expected "${text}"`);
    } },

  // ===== Checks: admin in a browser =====
  { doc: 'the admin sees "text"',
    re: new RegExp(`^the admin sees ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const t = await visibleText(pageOf(ctx, 'admin'));
      // Any case: the new look shows small headings in capitals.
      assert(t.toLowerCase().includes(text.toLowerCase()), `the admin page doesn't show "${text}"`);
    }) },
  { doc: 'the admin does not see "text"',
    re: new RegExp(`^the admin does not see ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const t = await visibleText(pageOf(ctx, 'admin'));
      assert(!t.includes(text), `the admin page shows "${text}"`);
    }) },
  { doc: 'the server log says "text"   (Settings → Debug → Server log)',
    re: new RegExp(`^the server log says ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const r = await adminOk(ctx, 'GET', '/server-log?lines=3000&filter=' + encodeURIComponent(text));
      assert(r.lines.length > 0, `the server log has no line containing "${text}"`);
    }) },
  { doc: 'the downloaded server log has "text"',
    re: new RegExp(`^the downloaded server log has ${q}$`, 'i'),
    fn: async (ctx, yes) => {
      const r = await http(ctx, 'GET', '/api/admin/server-log/download', { cookie: ctx.sp.adminCookie });
      assert(r.status === 200, `download → HTTP ${r.status}`);
      assert(String(r.body).includes(yes), `the downloaded log doesn't contain "${yes}"`);
      assert(!String(r.body).includes(ctx.sp.showToken), 'the downloaded log contains the show token');
    } },
  { doc: 'the admin does not see "text" in Top sequences',
    re: new RegExp(`^the admin does not see ${q} in top sequences$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const t = await pageOf(ctx, 'admin').$eval('#spnTop', el => el.innerText);
      assert(!t.includes(text), `Top sequences still shows "${text}"`);
    }) },
  { doc: 'the admin page still responds',
    re: /^the admin page (still )?responds$/i,
    fn: async (ctx) => {
      const ok = await Promise.race([pageOf(ctx, 'admin').evaluate(() => 1).then(() => true), new Promise(r => setTimeout(() => r(false), 3000))]);
      assert(ok, 'the admin page is frozen');
    } },
  { doc: 'the preview is paused',
    re: /^the preview is (paused|loaded)$/i,
    fn: async (ctx, what) => eventually(async () => {
      const r = await pageOf(ctx, 'admin').evaluate(() => ({ paused: getComputedStyle(document.getElementById('previewPaused')).display !== 'none', src: document.getElementById('designerPreview').getAttribute('src') || '' }));
      if (what.toLowerCase() === 'paused') assert(r.paused, 'the preview is not paused');
      else assert(!r.paused && r.src.includes('preview='), `the preview is not loaded (${JSON.stringify(r)})`);
    }) },
  { doc: 'the admin\'s preview froze earlier   (simulates a freeze on the last visit)',
    re: /^the admin's preview froze earlier$/i,
    browser: true,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      const id = ctx.sp.db.prepare('SELECT id FROM viewer_page_templates WHERE is_active = 1').get().id;
      await p.evaluate((id) => localStorage.setItem('sp_preview_loading', JSON.stringify({ id, at: Date.now() })), id);
    } },
  { doc: 'the admin clicks "Button text"',
    re: new RegExp(`^the admin clicks ${q}$`, 'i'),
    fn: async (ctx, label) => {
      const p = pageOf(ctx, 'admin');
      const ok = await p.evaluate((label) => { const b = [...document.querySelectorAll('button')].filter(x => x.offsetParent && x.textContent.trim() === label); if (!b.length) return false; b[b.length - 1].click(); return true; }, label);
      assert(ok, `no visible "${label}" button`);
      await p.waitForTimeout(800);
    } },
  { doc: 'the "Button text" button is disabled   (admin page)',
    re: new RegExp(`^the ${q} button is disabled$`, 'i'),
    fn: async (ctx, label) => {
      const d = await pageOf(ctx, 'admin').evaluate((label) => { const b = [...document.querySelectorAll('button')].filter(x => x.offsetParent && x.textContent.trim() === label); return b.length ? b[b.length - 1].disabled : null; }, label);
      assert(d === true, `"${label}" disabled = ${d}`);
    } },
  { doc: 'the admin loads the file "name.html" into the template   (Load from file…, from tests/templates)',
    re: new RegExp(`^the admin loads the file ${q} into the template$`, 'i'),
    fn: async (ctx, file) => {
      const p = pageOf(ctx, 'admin');
      await p.setInputFiles('#tplUploadFile', path.join(__dirname, '..', 'templates', file));
      await p.waitForTimeout(500);
    } },
  { doc: 'the draft contains "text"',
    re: new RegExp(`^the draft contains ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const r = ctx.sp.db.prepare('SELECT draft_html FROM viewer_page_templates WHERE is_active = 1').get();
      assert(r.draft_html && r.draft_html.includes(text), "the draft doesn't contain " + JSON.stringify(text));
    }) },
  { doc: 'the admin\'s code editor shows "text"',
    re: new RegExp(`^the admin's code editor shows ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const t = await pageOf(ctx, 'admin').evaluate(() => { const v = document.querySelector('#monacoContainer .view-lines'); return v && v.offsetHeight > 50 ? v.innerText : ''; });
      assert(t.replace(/ /g, ' ').includes(text), `the code editor shows ${JSON.stringify(t.slice(0, 120))}`);
    }) },
  { doc: 'the admin switches the editor to Code',
    re: /^the admin switches the editor to code$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('[data-designer-tab="code"]'); await p.waitForTimeout(800); } },
  { doc: 'the admin opens the "Announcements" tab   (a sub-tab, by its label)',
    re: new RegExp(`^the admin opens the ${q} tab$`, 'i'),
    fn: async (ctx, label) => {
      const p = pageOf(ctx, 'admin');
      const ok = await p.evaluate((label) => { const t = [...document.querySelectorAll('.sub-tab')].find(x => x.textContent.trim() === label); if (!t) return false; t.click(); return true; }, label);
      assert(ok, `no "${label}" tab`);
      await p.waitForTimeout(1500);
    } },
  { doc: 'the admin\'s cockpit has the tiles "cat:Kids" and "spacer1" (spacer1 2 rows tall)',
    re: new RegExp(`^the admin's cockpit has the tiles ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const layout = names(list).map(id => /^spacer\d+$/.test(id) ? { id, size: 4, rows: 2 } : { id, size: 1 });
      await adminOk(ctx, 'PUT', '/me/cockpit-layout', { layout });
    } },
  { doc: 'the admin\'s cockpit still has the tiles "nowPlaying" and "phrase:Headlights"   (the saved layout, read back)',
    re: new RegExp(`^the admin's cockpit still has the tiles ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const me = await adminOk(ctx, 'GET', '/me');
      const got = ((me && me.cockpitLayout) || []).map(t => t.id);
      const want = names(list);
      assert(JSON.stringify(got) === JSON.stringify(want), `saved layout is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    } },
  { doc: 'the admin opens the Cockpit [in edit mode]',
    re: /^the admin opens the cockpit( in edit mode)?$/i,
    browser: true,
    fn: async (ctx, edit) => {
      let page = ctx.pages.get('admin');
      if (!page) { await openAdmin(ctx, 'dashboard'); page = ctx.pages.get('admin'); }
      await page.goto(ctx.sp.base + '/admin/cockpit.html' + (edit ? '?edit=1' : ''));
      await page.waitForTimeout(1500);
    } },
  { doc: 'the admin taps the "Kids" tile on the cockpit',
    re: new RegExp(`^the admin taps the ${q} tile on the cockpit$`, 'i'),
    fn: async (ctx, label) => {
      const p = pageOf(ctx, 'admin');
      const ok = await p.evaluate((label) => { const t = [...document.querySelectorAll('.tile')].find(x => (x.querySelector('.tile-label') || {}).textContent === label); const b = t && t.querySelector('[data-act]'); if (!b) return false; b.click(); return true; }, label);
      assert(ok, `no "${label}" tile with a control`);
      await p.waitForTimeout(1200);
    } },
  { doc: 'the "Kids" tile on the cockpit says "Off"',
    re: new RegExp(`^the ${q} tile on the cockpit says ${q}$`, 'i'),
    fn: async (ctx, label, want) => eventually(async () => {
      const t = await pageOf(ctx, 'admin').evaluate((label) => { const x = [...document.querySelectorAll('.tile')].find(e => (e.querySelector('.tile-label') || {}).textContent === label); return x ? x.querySelector('.tile-body').innerText.trim() : null; }, label);
      assert(t === want, `the "${label}" tile says ${JSON.stringify(t)}`);
    }) },
  { doc: 'on the PSAs page, the admin taps Play now | Play next for "A" | for any PSA   (taps twice: the first tap asks to confirm)',
    re: new RegExp(`^on the psas page, the admin taps play (now|next) for (?:${q}|any psa)$`, 'i'),
    browser: true,
    fn: async (ctx, when, name) => {
      const p = pageOf(ctx, 'admin');
      const tap = () => p.evaluate(({ when, name }) => {
        const rows = [...document.querySelectorAll('#psaRoot .psa-row')];
        const row = rows.find(r => name === undefined ? r.classList.contains('psa-any') : (r.querySelector('.psa-name b') || {}).textContent === name);
        const b = row && [...row.querySelectorAll('button')].find(x => /play (now|next)/i.test(x.textContent) && x.textContent.toLowerCase().includes(when));
        if (!b || b.disabled) return b ? 'disabled' : 'missing';
        b.click(); return 'ok';
      }, { when: when.toLowerCase(), name });
      const first = await tap();
      assert(first === 'ok', `Play ${when} for ${name ? '"' + name + '"' : 'any PSA'} is ${first}`);
      await p.waitForTimeout(300);
      const second = await tap();
      assert(second === 'ok', `the second tap found the button ${second}`);
      await p.waitForTimeout(800);
    } },
  { doc: 'on the PSAs page, the admin marks "A" as a PSA   (Mark a sequence as a PSA → Add)',
    re: new RegExp(`^on the psas page, the admin marks ${q} as a psa$`, 'i'),
    browser: true,
    fn: async (ctx, name) => {
      const p = pageOf(ctx, 'admin');
      const id = seqId(ctx, name);
      await eventually(async () => { const n = await p.$$eval('#psaAddSel option', (o, id) => o.filter(x => x.value === String(id)).length, id); assert(n === 1, `"${name}" isn't in the list`); });
      await p.selectOption('#psaAddSel', String(id));
      await p.click('#psaAddBtn');
      await p.waitForTimeout(800);
    } },
  { doc: 'the PSAs page shows "text"   (on screen)',
    re: new RegExp(`^the psas page (shows|does not show) ${q}$`, 'i'),
    fn: async (ctx, how, text) => eventually(async () => {
      const t = await pageOf(ctx, 'admin').evaluate(() => (document.getElementById('psaRoot') || {}).innerText || '');
      assert(t.includes(text) === (how.toLowerCase() === 'shows'), `the PSAs page shows: ${t.slice(0, 500)}`);
    }) },
  { doc: '"A" is a PSA in the saved settings | is not a PSA',
    re: new RegExp(`^${q} is (a|not a) psa in the saved settings$`, 'i'),
    fn: async (ctx, name, a) => eventually(async () => {
      const r = ctx.sp.db.prepare('SELECT is_psa FROM sequences WHERE name = ?').get(name);
      assert(r && !!r.is_psa === (a.toLowerCase() === 'a'), `"${name}" is_psa = ${r && r.is_psa}`);
    }) },
  { doc: 'the admin taps Play now | Play next on the "A" tile on the cockpit   (twice: the first tap asks to confirm)',
    re: new RegExp(`^the admin taps play (now|next) on the ${q} tile on the cockpit$`, 'i'),
    fn: async (ctx, when, label) => {
      const p = pageOf(ctx, 'admin');
      const tap = (act) => p.evaluate(({ label, when, act }) => {
        const t = [...document.querySelectorAll('.tile')].find(x => (x.querySelector('.tile-label') || {}).textContent === label);
        const b = t && t.querySelector('[data-act="' + act + '"][data-w="' + when + '"]');
        if (!b || b.disabled) return b ? 'disabled' : 'missing';
        b.click(); return 'ok';
      }, { label, when: when.toLowerCase(), act });
      const first = await tap('psaarm');
      assert(first === 'ok', `Play ${when} on the "${label}" tile is ${first}`);
      await p.waitForTimeout(300);
      const second = await tap('psago');
      assert(second === 'ok', `the confirm button is ${second}`);
      await p.waitForTimeout(800);
    } },
  { doc: 'the "A" tile on the cockpit shows "text"',
    re: new RegExp(`^the ${q} tile on the cockpit shows ${q}$`, 'i'),
    fn: async (ctx, label, want) => eventually(async () => {
      const t = await pageOf(ctx, 'admin').evaluate((label) => { const x = [...document.querySelectorAll('.tile')].find(e => (e.querySelector('.tile-label') || {}).textContent === label); return x ? x.querySelector('.tile-body').innerText.trim() : null; }, label);
      assert(t !== null && t.includes(want), `the "${label}" tile shows ${JSON.stringify(t)}`);
    }) },
  { doc: 'the category "Kids" is off | on   (in the saved settings)',
    re: new RegExp(`^the category ${q} is (off|on)$`, 'i'),
    fn: async (ctx, name, onoff) => eventually(async () => {
      const cats = JSON.parse(ctx.sp.db.prepare('SELECT sequence_categories FROM config WHERE id = 1').get().sequence_categories || '[]');
      const c = cats.find(x => x.name === name);
      assert(c, `no category "${name}"`);
      const on = c.enabled !== false && Number(c.enabled) !== 0;
      assert(on === (onoff.toLowerCase() === 'on'), `the category "${name}" is ${on ? 'on' : 'off'}`);
    }) },
  { doc: 'the cockpit spacer is N rows tall and hidden | and visible',
    re: /^the cockpit spacer is (\d) rows? tall and (hidden|visible)$/i,
    fn: async (ctx, rows, vis) => {
      const r = await pageOf(ctx, 'admin').evaluate(() => {
        const sp = document.querySelector('.tile.spacer'), other = [...document.querySelectorAll('.tile')].find(t => !t.classList.contains('spacer'));
        return sp && { h: sp.getBoundingClientRect().height, row: other ? other.getBoundingClientRect().height : 0, vis: getComputedStyle(sp).visibility };
      });
      assert(r, 'no spacer on the cockpit');
      const est = Math.round((r.h + 12) / (r.row + 12));
      assert(est === Number(rows), `the spacer is about ${est} rows tall (${Math.round(r.h)}px; a tile is ${Math.round(r.row)}px)`);
      assert((r.vis === 'hidden') === (vis.toLowerCase() === 'hidden'), `the spacer is ${r.vis}`);
    } },
  { doc: 'the admin adds a Spacer on the cockpit   (edit mode, + Add)',
    re: /^the admin adds a spacer on the cockpit$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('[data-add="spacer"]'); await p.waitForTimeout(800); } },
  { doc: 'the saved cockpit has N spacers',
    re: /^the saved cockpit has (\d+) spacers?$/i,
    fn: async (ctx, n) => eventually(async () => {
      const me = await adminOk(ctx, 'GET', '/me');
      const k = (me.cockpitLayout || []).filter(t => /^spacer\d+$/.test(t.id)).length;
      assert(k === Number(n), `the saved cockpit has ${k} spacers`);
    }) },
  // ---- Cockpit Visitor Messages tile (v0.33.284-master.6) ----
  { doc: 'visitors left the messages "Love the lights" and "Play Bravo please"   (oldest first, all unread)',
    re: new RegExp(`^visitors left the messages ${LIST}$`, 'i'),
    fn: async (ctx, list) => {
      const ins = ctx.sp.db.prepare('INSERT INTO visitor_messages (name, message, is_read) VALUES (?, ?, 0)');
      names(list).forEach((m) => ins.run('Scenario visitor', m));
    } },
  { doc: 'the cockpit messages tile lists "Play Bravo please" first',
    re: new RegExp(`^the cockpit messages tile lists ${q} first$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const first = await pageOf(ctx, 'admin').evaluate(() => { const m = document.querySelector('.tile .msg .msg-text'); return m ? m.textContent : null; });
      assert(first === text, `the first message on the cockpit is ${JSON.stringify(first)}`);
    }) },
  { doc: 'the cockpit messages tile shows N new   (unread messages with the "New" pill)',
    re: /^the cockpit messages tile shows (\d+) new$/i,
    fn: async (ctx, n) => eventually(async () => {
      const k = await pageOf(ctx, 'admin').evaluate(() => document.querySelectorAll('.tile .msg.unread .msg-new').length);
      assert(k === Number(n), `the cockpit shows ${k} new messages`);
    }) },
  { doc: 'the admin marks the message "X" read on the cockpit',
    re: new RegExp(`^the admin marks the message ${q} read on the cockpit$`, 'i'),
    fn: async (ctx, text) => {
      const p = pageOf(ctx, 'admin');
      const ok = await p.evaluate((text) => { const m = [...document.querySelectorAll('.tile .msg')].find(x => x.querySelector('.msg-text').textContent === text); const b = m && m.querySelector('[data-act="msgread"]'); if (!b) return false; b.click(); return true; }, text);
      assert(ok, `no "${text}" message on the cockpit`);
      await p.waitForTimeout(1000);
    } },
  { doc: 'the admin deletes the message "X" on the cockpit   (accepts the confirm)',
    re: new RegExp(`^the admin deletes the message ${q} on the cockpit$`, 'i'),
    fn: async (ctx, text) => {
      const p = pageOf(ctx, 'admin');
      p.once('dialog', (d) => d.accept());
      const ok = await p.evaluate((text) => { const m = [...document.querySelectorAll('.tile .msg')].find(x => x.querySelector('.msg-text').textContent === text); const b = m && m.querySelector('[data-act="msgdel"]'); if (!b) return false; b.click(); return true; }, text);
      assert(ok, `no "${text}" message on the cockpit`);
      await p.waitForTimeout(1000);
    } },
  { doc: 'the message "X" is read | unread   (in the database)',
    re: new RegExp(`^the message ${q} is (read|unread)$`, 'i'),
    fn: async (ctx, text, want) => eventually(async () => {
      const r = ctx.sp.db.prepare('SELECT is_read FROM visitor_messages WHERE message = ?').get(text);
      assert(r, `no message "${text}"`);
      assert((r.is_read === 1) === (want.toLowerCase() === 'read'), `the message "${text}" is ${r.is_read ? 'read' : 'unread'}`);
    }) },
  { doc: 'there is no message "X"   (in the database)',
    re: new RegExp(`^there is no message ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => {
      const r = ctx.sp.db.prepare('SELECT id FROM visitor_messages WHERE message = ?').get(text);
      assert(!r, `the message "${text}" is still there`);
    }) },
  { doc: 'the admin goes to the Dashboard and back to the Viewer Page   (without reloading)',
    re: /^the admin goes to the dashboard and back to the viewer page$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      await p.evaluate(() => { switchMainTab('dashboard'); });
      await p.waitForTimeout(300);
      await p.evaluate(() => { switchMainTab('viewer'); });
      await p.waitForTimeout(800);
    } },
  { doc: 'the draft is gone',
    re: /^the draft is gone$/i,
    fn: async (ctx) => eventually(async () => {
      const r = ctx.sp.db.prepare('SELECT draft_html FROM viewer_page_templates WHERE is_active = 1').get();
      assert(!r.draft_html, 'the draft is still there');
    }) },

  // ===== Setup wizard and connecting a show player =====
  { doc: 'a brand-new ShowPilot   (starter password, nothing set up)',
    re: /^a brand-new ShowPilot$/i,
    fn: async (ctx) => {
      ctx.sp.db.prepare("UPDATE config SET setup_state = '', plugin_last_seen_at = NULL WHERE id = 1").run();
      ctx.sp.db.prepare('UPDATE users SET must_change_password = 1').run();
    } },
  { doc: 'ShowPilot was updated from a version without the setup wizard',
    re: /^ShowPilot was updated from a version without the setup wizard$/i,
    fn: async (ctx) => { ctx.sp.db.prepare("UPDATE config SET setup_state = '' WHERE id = 1").run(); } },
  { doc: 'the owner signs in with the starter password',
    re: /^the owner signs in with the starter password$/i, browser: true,
    fn: async (ctx) => {
      const p = await openAdmin(ctx, 'dashboard');
      await p.context().clearCookies();
      await p.goto(ctx.sp.base + '/admin/');
      await p.fill('#loginUsername', 'admin'); await p.fill('#loginPassword', 'admin'); await p.press('#loginPassword', 'Enter');
      await p.waitForSelector('#setupWizard', { timeout: 10000 });
      assert(!(await p.isVisible('#changePasswordModal')), 'the old password box is in the way');
    } },
  { doc: 'the setup wizard shows "Connect FPP"   (the step\'s heading)',
    re: new RegExp(`^the setup wizard shows ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => { const t = await pageOf(ctx, 'admin').textContent('#setupWizard h1'); assert(plain(t).startsWith(plain(text)) || /^No songs yet/.test(t) && text === 'Your songs', `it shows "${t}"`); }) },
  { doc: 'the setup wizard says "X"   (what went wrong)',
    re: new RegExp(`^the setup wizard says ${q}$`, 'i'),
    fn: async (ctx, text) => eventually(async () => { const t = await pageOf(ctx, 'admin').textContent('.spw-note'); assert(t.includes(text), `it says "${t}"`); }) },
  { doc: 'the owner picks the username "will" and the password "x"',
    re: new RegExp(`^the owner picks the username ${q} and the password ${q}$`, 'i'),
    fn: async (ctx, user, pw) => {
      const p = pageOf(ctx, 'admin');
      await p.fill('#spwUser', user); await p.fill('#spwPw', pw); await p.fill('#spwPw2', pw); await p.click('#spwNext');
      if (pw.length >= 8) await p.waitForSelector('#spwName');
    } },
  { doc: 'the starter password no longer works',
    re: /^the starter password no longer works$/i,
    fn: async (ctx) => {
      const r = await fetch(ctx.sp.base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
      assert(r.status === 401, `HTTP ${r.status}`);
      assert(!(await (await fetch(ctx.sp.base + '/api/setup/first-boot-status')).json()).firstBoot, 'it still counts as a new install');
    } },
  { doc: 'the owner names the show "X"',
    re: new RegExp(`^the owner names the show ${q}$`, 'i'),
    fn: async (ctx, name) => {
      const p = pageOf(ctx, 'admin'); await p.fill('#spwName', name); await p.click('#spwNext');
      await eventually(async () => assert(ctx.sp.db.prepare('SELECT show_name FROM config WHERE id = 1').get().show_name === name, 'not saved'));
    } },
  { doc: 'an FPP called "X" is on the network, without the plugin   (FPP 10.6; also: ", with the plugin")',
    re: new RegExp(`^an FPP called ${q} is on the network, (without|with) the plugin$`, 'i'),
    fn: async (ctx, name, how) => {
      const f = ctx.sp.playerFiles;
      f['/api/system/info'] = JSON.stringify({ HostName: name, Version: '10.6-1-gabc', majorVersion: 10, minorVersion: 6, Mode: 'player' });
      f['/api/plugin'] = JSON.stringify(how.toLowerCase() === 'with' ? ['other-plugin', 'showpilot-plugin'] : ['other-plugin']);
    } },
  { doc: 'the plugin is installed in FPP',
    re: /^the plugin is installed in FPP$/i,
    fn: async (ctx) => { ctx.sp.playerFiles['/api/plugin'] = JSON.stringify(['showpilot-plugin']); } },
  { doc: 'the setup wizard offers "X" with a button to its plugin list   (straight to ShowPilot\'s card)',
    re: new RegExp(`^the setup wizard offers ${q} with a button to its plugin list$`, 'i'),
    fn: async (ctx, name) => eventually(async () => {
      const p = pageOf(ctx, 'admin'); assert((await p.textContent('.spw-fpp')).includes(name), 'not listed');
      const a = p.locator('.spw-fpp a.spw-btn'), to = await a.getAttribute('href');
      assert(to === 'http://10.9.9.9/plugins.php#row-showpilot-plugin:~:text=ShowPilot%20Blackbox', to);
      assert(/noopener/.test(await a.getAttribute('rel')), 'the browser only highlights the plugin with rel=noopener');
    }) },
  { doc: 'the owner presses the button to FPP',
    re: /^the owner presses the button to FPP$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.context().route('http://10.9.9.9/**', (r) => r.fulfill({ contentType: 'text/html', body: 'FPP' })); await p.click('.spw-fpp a.spw-btn'); } },
  { doc: 'the setup wizard offers to open ShowPilot in FPP',
    re: /^the setup wizard offers to open ShowPilot in FPP$/i,
    fn: async (ctx) => eventually(async () => { const to = await pageOf(ctx, 'admin').getAttribute('.spw-fpp a.spw-btn', 'href'); assert(to === 'http://10.9.9.9/plugin.php?plugin=showpilot-plugin&page=showpilot_ui.html', to); }, { timeout: 15000 }) },
  { doc: 'the setup wizard asks for FPP\'s address, and "192.168.1.60" gives a button to it',
    re: new RegExp(`^the setup wizard asks for FPP's address, and ${q} gives a button to it$`, 'i'),
    fn: async (ctx, at) => {
      const p = pageOf(ctx, 'admin'); await p.waitForSelector('#spwMiss');   // a search that found nothing says so (beta.38)
      assert(/didn’t find FPP on [\d.]+\.x/.test(await p.textContent('#spwMiss')), await p.textContent('#spwMiss'));
      for (const [why, says] of [['docker', 'runs in Docker'], ['none', 'isn’t on a home network']]) {
        await p.evaluate((w) => { const real = window.fetch; window.fetch = (u, o) => (/find-fpp/.test(u) ? (window.fetch = real, Promise.resolve(new Response(JSON.stringify({ found: [], looked: [], why: w }), { headers: { 'Content-Type': 'application/json' } }))) : real(u, o)); }, why);
        await p.click('#spwFind'); await p.waitForSelector('#spwMiss:has-text("' + says + '")', { timeout: 8000 }).catch(async () => assert(false, why + ': ' + await p.textContent('.spw-find')));
      }
      await p.click('#spwFppGo'); assert(/Type FPP/.test(await p.textContent('.spw-hand .spw-note')), 'an empty address was taken');
      await p.context().route('http://' + at + '/**', (r) => r.fulfill({ contentType: 'text/html', body: 'FPP' }));
      await p.fill('#spwFppAt', 'http://' + at + '/index.php'); await p.click('#spwFppGo');
      const to = await p.getAttribute('#spwFppGo', 'href'); assert(to.startsWith('http://' + at + '/plugins.php#row-showpilot-plugin'), to);
    } },
  { doc: 'a show player called "X" asks to connect',
    re: new RegExp(`^a show player called ${q} asks to connect$`, 'i'),
    fn: async (ctx, name) => { ctx.asked = await pairCall(ctx, 'request', { name, version: '0.14.48' }); assert(/^\d{4}$/.test(ctx.asked.number), JSON.stringify(ctx.asked)); } },
  { doc: 'the setup wizard shows the show player\'s number',
    re: /^the setup wizard shows the show player's number$/i,
    fn: async (ctx) => eventually(async () => assert((await pageOf(ctx, 'admin').textContent('.spw-asking')).includes(ctx.asked.number), 'another number')) },
  { doc: 'the owner approves the show player',
    re: /^the owner approves the show player$/i,
    fn: async (ctx) => { await pageOf(ctx, 'admin').click('#spwApprove'); } },
  { doc: 'the show player receives the show token, once',
    re: /^the show player receives the show token, once$/i,
    fn: async (ctx) => {
      await eventually(async () => { const r = await pairCall(ctx, 'status', ctx.asked); assert(r.showToken === ctx.sp.showToken, JSON.stringify(r)); });
      const again = await pairCall(ctx, 'status', ctx.asked); assert(!again.showToken, 'it was handed out twice');
    } },
  { doc: 'the show player is refused',
    re: /^the show player is refused$/i,
    fn: async (ctx) => eventually(async () => { const r = await pairCall(ctx, 'status', ctx.asked); assert(r.state === 'denied' || r.state === 'gone', JSON.stringify(r)); assert(!r.showToken, 'it got the token'); }) },
  { doc: 'a pop-up asks about "X" with its number',
    re: new RegExp(`^a pop-up asks about ${q} with its number$`, 'i'),
    fn: async (ctx, name) => eventually(async () => { const t = await pageOf(ctx, 'admin').textContent('.spw-ask'); assert(t.includes(name) && t.includes(ctx.asked.number), t); }, { timeout: 12000 }) },
  { doc: 'the admin says it isn\'t theirs',
    re: /^the admin says it isn't theirs$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('.spw-ask button.secondary'); await p.waitForSelector('.spw-ask', { state: 'detached' }); } },
  { doc: 'the owner opens step 4 of the setup wizard',
    re: /^the owner opens step (\d) of the setup wizard$/i,
    fn: async (ctx, n) => { await pageOf(ctx, 'admin').click(`#spwSteps li:nth-child(${n}) button`); } },
  { doc: 'the owner finishes the setup wizard',
    re: /^the owner finishes the setup wizard$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('#spwNext'); await p.waitForSelector('#setupWizard', { state: 'detached' }); } },
  { doc: 'the owner leaves the setup wizard for later',
    re: /^the owner leaves the setup wizard for later$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('#spwLater'); await p.waitForSelector('#setupWizard', { state: 'detached' }); } },
  { doc: 'the Dashboard offers to finish the setup',
    re: /^the Dashboard offers to finish the setup$/i,
    fn: async (ctx) => { const p = pageOf(ctx, 'admin'); await p.click('#setupBanner button:not(.secondary)'); await p.waitForSelector('#setupWizard'); } },
  { doc: 'the admin is not in the setup wizard, now or after a reload',
    re: /^the admin is not in the setup wizard, now or after a reload$/i,
    fn: async (ctx) => {
      const p = pageOf(ctx, 'admin');
      assert(!(await p.isVisible('#setupWizard')), 'the wizard is open');
      await p.reload(); await p.waitForTimeout(1500);
      assert(!(await p.isVisible('#setupWizard')) && !(await p.isVisible('#setupBanner')), 'the wizard came back');
    } },

  // ===== Timing =====
  { doc: 'N seconds pass',
    re: /^(\d+) seconds? pass(?:es)?$/i,
    fn: async (_ctx, n) => { await new Promise(r => setTimeout(r, Number(n) * 1000)); } },
];

// The playlist sync with audio for every song, as a real show player sends
// it: mediaName, Normalize gains (ctx.player.gains) and the uploaded file.
async function syncWithAudio(ctx) {
  const songs = ctx.player.playlist;
  const gains = ctx.player.gains || {};
  const r = await ctx.player.call('POST', '/sync-sequences', {
    playlistName: 'Show',
    sequences: songs.map((n, i) => Object.assign({ name: n, mediaName: n + '.mp3', playlistIndex: i + 1, durationSeconds: 30 },
      gains[n] != null ? { audioGainDb: gains[n] } : {})),
  });
  for (const n of songs) {
    const bytes = Buffer.from('ID3 test audio for ' + n);
    const hash = require('crypto').createHash('sha256').update(bytes).digest('hex');
    const up = await fetch(`${ctx.sp.base}/api/plugin/audio-cache/upload?hash=${hash}&mediaName=${encodeURIComponent(n + '.mp3')}`, {
      method: 'POST', headers: { authorization: 'Bearer ' + ctx.sp.showToken, 'content-type': 'application/octet-stream' }, body: bytes,
    });
    assert(up.status < 400, `audio upload → HTTP ${up.status}`);
  }
  return r;
}

// The Show Display page has tabs (beta.22): open the one holding this element.
async function sdTab(p, sel) {
  await p.evaluate((sel) => { const e = document.querySelector(sel); const v = e && e.closest('[data-sd-view]'); if (v && v.classList.contains('sd-hide')) { const b = document.querySelector('#sdRoot .sd-tab[data-view="' + v.dataset.sdView + '"]'); if (b) b.click(); } }, sel);
  await p.waitForTimeout(200);
}

module.exports = { STEPS };
