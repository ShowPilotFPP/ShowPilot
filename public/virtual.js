// Virtual show: the page (public/virtual.html, lib/virtual-show.js).
//
// In sync by design: the lights don't run on a clock of their own. With the
// sound on, every picture is chosen from the sound card's clock (what's
// coming out of the speaker right now, output delay included), so the two
// can't drift apart. With the sound off or not loaded yet, they follow the
// show's own position. The sound itself is held to the show player's position
// by the same rules as the viewer page's player, so the two sound together.
//
// The sound is fetched scrambled, unscrambled in memory and played with Web
// Audio: there's no media player on the page, so no download button.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const key = new URLSearchParams(location.search).get('key') || '';
  const q = (u) => u + (key ? (u.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(key) : '');
  const get = (u, o) => fetch(q('/api/virtual' + u), Object.assign({ credentials: 'same-origin' }, o || {}));

  const scene = window.VirtualScene($('c'));
  if (scene) { scene.photoUrl = (rev) => q('/api/virtual/photo?rev=' + rev); scene.backUrl = (rev) => q('/api/virtual/backdrop?rev=' + rev); scene.modelUrl = (rev) => q('/api/virtual/model?rev=' + rev); }
  let state = null, stateAt = 0, layout = null, layoutKey = '';
  // In the admin's preview: no start screen, silent until unmuted, and the
  // scene being edited arrives by message, ahead of being saved.
  const preview = new URLSearchParams(location.search).has('preview') && window.parent !== window;
  let look = null, lookRev = '', edited = false;
  // ---- the server's clock ----
  // Like the viewer page's player: many small round trips, and the quickest
  // ones decide. performance.now() can't jump the way Date.now() can.
  let offset = Date.now() - performance.now(), trips = [], gap = null;   // offset: server clock minus performance.now()
  const serverNow = () => performance.now() + offset;
  function trip(rtt, off) {
    if (!(rtt >= 0 && rtt < 5000) || !Number.isFinite(off)) return;
    const now = performance.now(), g = Date.now() - now;
    if (gap !== null && Math.abs(g - gap) > 50) trips = [];              // the device slept
    gap = g;
    trips.push({ rtt, off, at: now }); trips = trips.filter((t) => now - t.at < 60000);
    const best = [...trips].sort((a, b) => a.rtt - b.rtt).slice(0, Math.max(5, Math.ceil(trips.length / 5))).map((t) => t.off).sort((a, b) => a - b);
    offset = (best[(best.length - 1) >> 1] + best[best.length >> 1]) / 2;
  }

  // ---- where the show player is in its song ----
  // Its own messages, about two a second. A late one only ever says too
  // little, so the one that is furthest along is right. Except the first ones
  // of a song (startGuess), which come before there is any sound: those count
  // only until a real one is in (lib/audio-position-relay.js).
  let reads = [];
  function heardFrom(m) {
    if (!m || !m.playing || !m.filename || !m.serverTimestamp || !(m.positionSec >= 0)) return;
    const file = m.filename.toLowerCase();
    if (reads.length && reads[0].file !== file) reads = [];
    reads.push({ file, pos: m.positionSec, at: m.serverTimestamp, guess: !!m.startGuess }); if (reads.length > 20) reads.shift();
  }
  function playerAt(file) {
    const now = serverNow(), of = (x) => x.pos + Math.max(0, now - x.at) / 1000;
    if (!file || !reads.length || reads[0].file !== file.toLowerCase()) return null;
    const newest = reads[reads.length - 1];
    let ok = reads.filter((x) => now - x.at < 5000 && now - x.at > -1000);
    if (!ok.length) return null;
    if (Math.max(...ok.map(of)) - of(newest) > 1.5) ok = reads = [newest];   // it went back
    if (ok.some((x) => !x.guess)) ok = ok.filter((x) => !x.guess);
    return { pos: Math.max(...ok.map(of)), n: ok.length, age: now - newest.at };
  }
  let started = preview, muted = preview;
  let track = null;                       // what's being shown now
  let picked = null;                      // a song chosen from the list

  function message(t, p) { $('msgT').textContent = t; $('msgP').textContent = p || ''; $('msg').hidden = false; $('bar').hidden = true; $('start').hidden = true; $('list').hidden = true; }

  // ---- light data ----
  function Lights(song) {
    const L = song.lights, got = new Map(), busy = new Set(), bytes = L.nodes * 3;
    let dead = false;
    async function load(n) {
      if (n < 0 || n >= L.pieces || got.has(n) || busy.has(n) || dead) return;
      busy.add(n);
      try {
        const r = await get(`/lights/${song.id}/${L.rev}/${n}`);
        if (!r.ok) throw new Error(r.status);
        const b = new Uint8Array(await r.arrayBuffer());
        for (let i = bytes; i < b.length; i++) b[i] ^= b[i - bytes];   // changes → whole pictures
        got.set(n, b);
      } catch (_) { await new Promise((ok) => setTimeout(ok, 700)); }
      busy.delete(n);
    }
    return {
      seconds: L.frames * L.stepMs / 1000,
      want(pos) { const n = Math.floor(Math.max(0, pos) * 1000 / L.stepMs / L.perPiece); for (let i = 0; i < 4; i++) load(n + i); for (const k of got.keys()) if (k < n - 1 || k > n + 5) got.delete(k); return n; },
      ready(pos) { return got.has(this.want(pos)); },
      frame(pos) {
        const f = Math.floor(pos * 1000 / L.stepMs + 0.001);
        if (f < 0 || f >= L.frames) return null;
        this.want(pos);
        const n = Math.floor(f / L.perPiece), b = got.get(n), at = (f - n * L.perPiece) * bytes;
        return b && b.length >= at + bytes ? { f, rgb: b.subarray(at, at + bytes) } : undefined;
      },
      stop() { dead = true; got.clear(); },
    };
  }

  // ---- sound ----
  let ctx = null, out = null, tapAt = 0, firstSound = 0;
  const sounds = new Map();               // song id → promise of an AudioBuffer
  const pieces = window.SongPieces;
  const small = () => (state && state.small ? pieces.opus(ctx).catch(() => null) : Promise.resolve(null));
  // A song's short-lived address and key. The live song's comes with the state.
  async function ticket(song) {
    const l = state && state.live;
    if (l && l.id === song.id && l.ticket && performance.now() - stateAt < 60000) return l.ticket;
    const t = await get('/sound-ticket/' + song.id); if (!t.ok) throw new Error('ticket');
    return t.json();
  }
  // Downloads and unscrambles a song, or `len` seconds of it from `from` on.
  async function fetchSound(song, from, len, more) {
    const [{ url, key: k64 }, w] = await Promise.all([ticket(song), small()]);
    const p = (w ? '&fmt=' + w.fmt : '') + (len ? '&from=' + from + '&for=' + len : '') + (more || '');
    const r = await fetch(q(url + (p ? '?' + p.slice(1) : '')), { credentials: 'same-origin' }); if (!r.ok) throw new Error('sound');
    const b = new Uint8Array(await r.arrayBuffer()), k = Uint8Array.from(atob(k64), (c) => c.charCodeAt(0));
    for (let i = 0; i < b.length; i++) b[i] ^= k[i & 31];
    const h = (n) => { const v = parseFloat(r.headers.get('X-Audio-' + n + '-Sec')); return v >= 0 ? v : null; };
    return { raw: b.buffer, start: h('Start') || 0, end: h('End'), total: h('Total'), skip: h('Skip') || 0 };
  }
  function sound(song) {
    if (!song.sound || !ctx) return Promise.resolve(null);
    if (!sounds.has(song.id)) {
      sounds.set(song.id, fetchSound(song).then((p) => pieces.decode(ctx, p.raw, p.skip)).catch(() => { setTimeout(() => sounds.delete(song.id), 4000); return null; }));
      while (sounds.size > 2) sounds.delete(sounds.keys().next().value);
    }
    return sounds.get(song.id);
  }
  // Quick start (Settings, Audio; the same switch as Listen on Phone): play from
  // the first few seconds of the song and put the rest in its place meanwhile.
  // The server cuts the pieces so that they lie exactly on each other.
  const firstPiece = () => (pieces.noticesAdded ? 6 : 25);   // a browser that has to start again to notice more gets more at once
  const askPiece = (song, pos, more) => { const from = Math.floor(Math.max(0, pos)); return { id: song.id, from, at: performance.now(), p: fetchSound(song, from, firstPiece(), more) }; };
  let pieceAhead = null;                  // asked for as the finger went down
  // pos: where the song will be. → { buffer, rest } (rest(me) gets what's
  // missing), or { buffer } when the whole song came at once.
  async function quickSound(song, pos) {
    const had = pieceAhead; pieceAhead = null;
    const t0 = performance.now(), early = had && had.id === song.id && t0 - had.at < 3000 && had.from <= pos && had.from > pos - 5;
    const asked = early ? had.p.catch(() => askPiece(song, pos).p) : askPiece(song, pos).p;
    // Nothing after 2.5 s: a request can get stuck. Ask once more, and take
    // whichever comes first.
    const p = await new Promise((ok, no) => {
      let left = 1; const lost = (e) => { if (--left === 0) no(e); };
      const t = setTimeout(() => { left++; askPiece(song, pos, '&again=1').p.then(ok, lost); }, 2500);
      asked.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); lost(e); });
    });
    const took = Math.max(0.05, (performance.now() - (early ? had.at : t0)) / 1000);
    const first = await pieces.decode(ctx, p.raw, p.skip);
    if (!p.total || (p.end === null && p.start === 0)) return { buffer: first };
    const whole = ctx.createBuffer(first.numberOfChannels, Math.max(1, Math.round(p.total * first.sampleRate)), first.sampleRate);
    pieces.lay(whole, first, p.start, p.start);
    const rest = async (me) => {
      let have = p.end, all = p.start === 0, cap = 20, wait = 1000, speed = ((p.end === null ? p.total : p.end) - p.start) / took;
      while (have !== null && me.on) {
        try {
          const at = me.at(), from = at > have ? at : have - 1;   // fallen behind: go on from where the show is
          if (at > have) all = false;
          const s0 = performance.now(), n = await fetchSound(song, from.toFixed(3), Math.min(cap, Math.max(6, Math.round(speed * Math.max(1, have - at) / 2))));
          speed = ((n.end === null ? p.total : n.end) - n.start) / Math.max(0.05, (performance.now() - s0) / 1000);
          const d = await pieces.decode(ctx, n.raw, n.skip);
          if (!me.on) return;
          pieces.lay(whole, d, n.start, at > have ? n.start : n.start + 0.3);
          have = n.end; cap = cap < 80 ? 80 : 3600; wait = 1000;
          if (!await pieces.playsWhatIsAdded()) me.renew();
        } catch (_) { await new Promise((ok) => setTimeout(ok, wait)); wait = Math.min(8000, wait * 2); }
      }
      if (me.on && all) { sounds.set(song.id, Promise.resolve(whole)); while (sounds.size > 2) sounds.delete(sounds.keys().next().value); }
    };
    return { buffer: whole, rest };
  }
  // How long after the sound clock the speaker plays it. Browsers often report
  // too little, so it's measured where that's reliable (not on iPhones), with
  // the same rules as the viewer page's player (rf-compat.js).
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  let ks = [], kOf = null;
  setInterval(() => {
    if (IOS || !ctx || ctx.state !== 'running' || !ctx.getOutputTimestamp || ctx.currentTime < 0.8) return;
    if (kOf !== ctx) { ks = []; kOf = ctx; }
    let t; try { t = ctx.getOutputTimestamp(); } catch (_) { return; }
    if (!t || !(t.contextTime > 0) || !(t.performanceTime > 0)) return;
    const k = t.contextTime - t.performanceTime / 1000, d = ctx.currentTime - performance.now() / 1000 - k;
    if (d >= -0.01 && d <= 1) { ks.push(k); if (ks.length > 25) ks.shift(); }
  }, 100);
  function speakerDelay() {
    if (kOf === ctx && ks.length >= 8) {
      const a = [...ks].sort((x, y) => x - y), d = ctx.currentTime - performance.now() / 1000 - a[a.length >> 1];
      if (a[Math.floor(a.length * 0.75)] - a[Math.floor(a.length * 0.25)] <= 0.03 && d >= 0 && d <= 0.8) return d;
    }
    const l = ctx.outputLatency || ctx.baseLatency || 0;
    return l < 0.8 ? l : 0;
  }
  // Bluetooth and cars add more, which only the listener can hear: what they
  // set under Audio timing on the viewer page, on this device.
  function ownDelay() {
    if (!state || state.ownTiming === false) return 0;
    try { return Math.max(-2000, Math.min(3000, Number(localStorage.getItem('sp_listener_offset_ms')) || 0)) / 1000; } catch (_) { return 0; }
  }
  // The moment of the sound clock that is being heard right now.
  const heard = () => ctx.currentTime - speakerDelay() - ownDelay();

  function Track(song, live) {
    const lights = song.lights ? Lights(song) : null;
    const LEAD = 0.12;
    let src = null, gain = null, t0 = 0, rate = 1, buf = null, dead = false, startPos = 0, begun = live ? null : 0;
    let filling = false;                  // the song is still coming in
    let since = 0, jumped = 0, late = 0, checks = 0, far = 0;
    const statePos = () => { const l = track && track.live && state.live && state.live.id === song.id ? state.live : live; const p = l.pos + (serverNow() - l.atMs) / 1000; return song.loop && lights ? Math.max(0, p) % lights.seconds : p; };
    const livePos = () => { const p = song.loop ? null : playerAt(live.file); return p ? p.pos : statePos(); };
    // The show's audio offset holds back everyone's sound, here too.
    const want = () => livePos() - (state.soundDelayMs || 0) / 1000;
    function hush(at) { if (!src) return; const s = src, g = gain; src = null; try { g.gain.setTargetAtTime(0, at || ctx.currentTime, 0.03); s.stop((at || ctx.currentTime) + 0.2); } catch (_) {} }
    // pos: what the first sample is, LEAD from now. Below 0 it waits.
    function playFrom(pos, fade) {
      const at = ctx.currentTime + LEAD;
      hush(src ? at : 0);
      if (!buf || pos >= buf.duration) return;
      src = ctx.createBufferSource(); gain = ctx.createGain(); src.buffer = buf;
      src.connect(gain); gain.connect(out);
      const level = Math.min(1.5, Math.pow(10, (song.gainDb || 0) / 20));
      t0 = at + Math.max(0, -pos); startPos = Math.max(0, pos); rate = 1; late = 0; checks = 0; far = 0;
      gain.gain.setValueAtTime(0, t0); gain.gain.linearRampToValueAtTime(level, t0 + (startPos > 0.2 ? fade || 0.25 : 0.01));
      src.start(t0, startPos);
      if (!firstSound) firstSound = performance.now() + (t0 - ctx.currentTime) * 1000;
    }
    // Starts so that what is heard is where the show is.
    const join = (fade) => playFrom(want() + LEAD + speakerDelay() + ownDelay(), fade);
    function speed(r) {
      const now = ctx.currentTime;
      if (Math.abs(r - rate) < 0.00005) return;
      startPos += (now - t0) * rate; t0 = now; rate = r;
      src.playbackRate.setValueAtTime(r, now);
    }
    const me = {
      song, live: !!live, lights,
      get sounding() { return !!src; },
      pos() {
        if (src) return startPos + (heard() - t0) * rate;
        if (live) return livePos();
        return begun && begun.at ? (performance.now() - begun.at) / 1000 : 0;
      },
      get on() { return !dead; },
      get filling() { return filling; },
      at: () => Math.max(0, want()),
      // The same sound, to the sample, from a fresh copy: for a browser that
      // doesn't notice what was added to the song since it started.
      renew() {
        if (!src || dead) return;
        const at = Math.max(ctx.currentTime, t0) + LEAD, pos = startPos + (at - t0) * rate, r = rate, old = src, g = gain;
        const s = ctx.createBufferSource(), v = ctx.createGain(), level = Math.min(1.5, Math.pow(10, (song.gainDb || 0) / 20));
        s.buffer = buf; s.playbackRate.value = r; s.connect(v); v.connect(out);
        g.gain.cancelScheduledValues(at); g.gain.setValueAtTime(level, at); g.gain.linearRampToValueAtTime(0, at + 0.02); old.stop(at + 0.03);
        v.gain.setValueAtTime(0, at); v.gain.linearRampToValueAtTime(level, at + 0.02); s.start(at, pos);
        src = s; gain = v; t0 = at; startPos = pos;
      },
      async begin() {
        // Live with quick start: from the first piece. Not when the song is
        // here already (it was next), or if that fails.
        if (live && !song.loop && state.quick && song.sound && ctx && !sounds.has(song.id)) {
          if (lights) lights.want(livePos());
          filling = true;
          const got = await quickSound(song, me.at()).catch(() => null);
          if (dead) return;
          if (got) { buf = got.buffer; since = ctx.currentTime; join(); if (got.rest) await got.rest(me); filling = false; return; }
          filling = false;
        }
        const wait = sound(song);
        if (lights) lights.want(live ? livePos() : 0);
        if (live) { buf = await wait; if (!dead && buf) { since = ctx.currentTime; join(); } return; }
        buf = await wait;                 // a replay starts when both are here
        for (let i = 0; i < 100 && lights && !lights.ready(0) && !dead; i++) await new Promise((ok) => setTimeout(ok, 100));
        if (dead) return;
        if (buf) playFrom(0);
        begun = { at: performance.now() };
      },
      // Twice a second: is the sound where the show is? Small differences are
      // made up by playing a hair faster or slower (at most 0.5%, not
      // audible), bigger ones by a short crossfade.
      follow() {
        if (!live || !src || ctx.state !== 'running' || ctx.currentTime < t0 + 0.5) return;
        const p = song.loop ? null : playerAt(live.file), d = me.pos() - want();
        far = Math.abs(d) > 0.8 ? far + 1 : 0;
        if (far >= 2) { jumped = ctx.currentTime; return join(); }       // a skip or a resume
        if (!p || p.n < 3 || p.age > 1500) { speed(1); return; }         // nothing exact to go by
        late = checks++ ? late * 0.4 + d * 0.6 : d;
        const ago = ctx.currentTime - jumped;
        if (checks >= 3 && Math.abs(late) > (ctx.currentTime - since < 12 ? 0.03 : 0.15) && ago > (ctx.currentTime - since < 12 ? 2 : 10)) { jumped = ctx.currentTime; join(0.06); }
        else speed(Math.abs(late) < 0.002 ? 1 : 1 - Math.max(-0.005, Math.min(0.005, late * 0.1)));
      },
      get sync() { return src && live ? { lateMs: Math.round((me.pos() - want()) * 1000), speakerMs: Math.round(speakerDelay() * 1000), rate, exact: !!playerAt(live.file) } : null; },
      get over() { const len = (buf && buf.duration) || (lights && lights.seconds) || song.seconds || 0; return !live && !!(begun && begun.at) && me.pos() > len + 0.6; },
      length() { return song.seconds || (buf && buf.duration) || (lights && lights.seconds) || 0; },
      stop() { dead = true; hush(); if (lights) lights.stop(); },
    };
    return me;
  }

  // While nothing plays: the owner's sequence, lights only, on repeat. It runs on
  // the server's clock, so everyone sees the same moment.
  let rest = null;
  function resting() {
    const r = state.rest, k = r && r.lights ? r.id + '/' + r.lights.rev + (r.lights.beams ? '/beams' : '') : '';
    if ((rest ? rest.key : '') === k) return;
    if (rest) rest.lights.stop();
    rest = k ? { key: k, lights: Lights(r), beams: !!r.lights.beams, turned: r.lights.turned } : null;
    if (rest) rest.lights.want(serverNow() / 1000 % rest.lights.seconds);
  }

  function choose() {
    if (!started || !state) return;
    const live = picked ? null : state.live;
    const want = picked || live;
    const same = track && want && track.song.id === want.id && track.live === !picked && (track.song.lights && track.song.lights.rev) === (want.lights && want.lights.rev);
    if (!same) {
      if (track) track.stop();
      track = null;
      if (want) { track = Track(want, live); track.begin(); }
    }
    if (live && state.next && !track.filling) sound(state.next);     // so the next song starts on time, but never before the one that's playing is here
    paint();
  }

  // ---- lyrics: off until someone presses Aa, remembered on their device ----
  let singing = false;
  try { singing = localStorage.getItem('sp-virtual-lyrics') === '1'; } catch (_) {}
  let lyr = { key: '', lines: null }, lineAt = -2, sungAt = -1;
  // The song's newest entry, so lyrics that were just changed come in too.
  const lyricsOf = (s) => { const n = s && state && (track && track.live ? state.live : state.songs.find((x) => x.id === s.id)); return n && n.id === s.id ? n.lyrics : s && s.lyrics; };
  function lyricsUi() {
    const s = track && track.song, v = lyricsOf(s), on = !!v && singing;
    $('words').hidden = !v; $('words').setAttribute('aria-pressed', String(singing));
    $('words').title = singing ? 'Hide the lyrics' : 'Show the lyrics'; $('words').setAttribute('aria-label', $('words').title);
    $('lyrics').hidden = !on;
    const k = on ? s.id + '/' + v : '';
    if (k === lyr.key) return;
    const mine = lyr = { key: k, lines: null }; lineAt = -2; $('lyrics').classList.add('quiet');
    if (k) get('/lyrics/' + s.id).then((r) => (r.ok ? r.json() : Promise.reject(new Error('lyrics')))).then((d) => { mine.lines = d.lines; }).catch(() => { setTimeout(() => { if (lyr === mine) lyr = { key: '', lines: null }; }, 4000); });
  }
  // The line being sung, big, with the next one under it. A line stays a moment
  // after it ends, the next shows up a little early, and long breaks are empty.
  function sing(ms) {
    const L = lyr.lines; if (!L || !L.length) return;
    let i = -1; while (i + 1 < L.length && L[i + 1].s <= ms) i++;
    const cur = i >= 0 && ms <= L[i].e + 1200 ? i : i + 1 < L.length && L[i + 1].s - ms < 4000 ? i + 1 : -1;
    if (cur !== lineAt) {
      lineAt = cur; sungAt = -1;
      $('lyrics').classList.toggle('quiet', cur < 0);
      if (cur >= 0) {
        const box = $('lyNow'), nx = L[cur + 1]; box.textContent = '';
        L[cur].w.forEach((w, j) => { if (j) box.append(' '); const e = document.createElement('span'); e.textContent = w[2]; box.append(e); });
        $('lyNext').textContent = nx && nx.s - L[cur].e < 8000 ? nx.w.map((w) => w[2]).join(' ') : '';
      }
    }
    if (cur < 0) return;
    let n = 0; for (const w of L[cur].w) if (w[0] <= ms) n++;
    if (n !== sungAt) { sungAt = n; [...$('lyNow').children].forEach((e, j) => e.classList.toggle('sung', j < n)); }
  }
  $('words').onclick = () => { singing = !singing; try { localStorage.setItem('sp-virtual-lyrics', singing ? '1' : '0'); } catch (_) {} lyricsUi(); $('words').blur(); };

  // ---- words on the page ----
  let shown = '';
  function paint() {
    const s = track && track.song;
    const text = [s && s.id, track && track.live, state && state.songs.length, !!(s && s.lights), muted, started, !!(state && state.dark)].join();
    $('bar').hidden = !started; lyricsUi();
    if (text === shown) return;
    shown = text;
    $('title').textContent = s ? s.title : state && state.dark ? 'The lights are off for the night' : 'The show isn’t playing right now';
    $('sub').textContent = s ? [track.live ? 'Live' : 'Replay', s.artist, s.loop && !s.sound ? 'after the show, without music' : '', s.lights ? '' : 'the lights for this song aren’t here yet'].filter(Boolean).join(' · ') : (state && state.songs.length ? 'Pick a song from the list' : 'Come back when the show is on');
    $('cover').hidden = !(s && s.cover); if (s && s.cover) $('cover').src = s.cover;
    $('line').hidden = !s;
    $('songs').hidden = !(state && state.songs.length);
    const box = $('list'); box.textContent = '';
    const row = (t, sub, f) => { const b = document.createElement('button'); b.textContent = t; if (sub) { const m = document.createElement('small'); m.textContent = sub; b.appendChild(m); } b.onclick = () => { box.hidden = true; f(); }; box.appendChild(b); };
    if (state && state.live) row('Watch live', state.live.title, () => { picked = null; choose(); });
    for (const x of (state ? state.songs : [])) row(x.title, x.artist, () => { if (track) track.stop(); track = null; picked = x; choose(); });
  }

  function place() { $('lyrics').classList.toggle('sky', look.lyrics !== 'bar'); $('lyrics').classList.toggle('bar', look.lyrics === 'bar'); scene.setLayout(layout, look); scene.home(look.view, preview); layoutKey = layout.rev; last = -1; if (preview) window.parent.postMessage({ virtualSizes: scene.sizes }, location.origin); $('walk').hidden = !scene.canWalk; if (!scene.walking) { $('stick').hidden = true; $('walk').setAttribute('aria-pressed', 'false'); } }
  if (preview) window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent || !e.data) return;
    if (e.data.virtualPick) return pick(e.data.virtualPick);
    if (e.data.virtualView) return window.parent.postMessage({ virtualView: scene.walking ? 'walking' : scene.view }, location.origin);
    if (!e.data.virtualScene) return;
    look = e.data.virtualScene; edited = true;
    if (layout) place();
  });

  // The owner clicks where a prop goes (admin preview only). Dragging still
  // turns the view; a click is a press that hardly moved.
  let stopPick = null;
  // corners: a roof line, clicked along its whole length and ended with Done;
  // it follows along as the points come in.
  function pick({ name, one, corners }) {
    if (stopPick) stopPick();
    let got = []; const box = $('pick'), c = $('c'); let down = null;
    const send = (points, over) => window.parent.postMessage({ virtualPicked: { name, points, over } }, location.origin);
    const ask = () => {
      $('pickT').textContent = !corners ? one : got.length === 0 ? `Click the left end of ${name}` : got.length === 1 ? 'Now the next corner, or the right end' : `${got.length} points. Click the next corner, or press Done`;
      $('pickD').hidden = got.length < 2; $('pickB').hidden = !got.length; box.hidden = false;
    };
    const press = (e) => { down = [e.clientX, e.clientY]; };
    const up = (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) { down = null; return; }
      down = null; const p = scene.spotAt(e.clientX, e.clientY, corners); if (!p) return;
      got.push(p);
      if (!corners) { stopPick(); send(got, true); } else { if (got.length > 1) send(got, false); if (got.length >= 40) { stopPick(); send(got, true); } else ask(); }
    };
    stopPick = () => { box.hidden = true; c.removeEventListener('pointerdown', press); c.removeEventListener('pointerup', up); c.style.cursor = ''; stopPick = null; };
    c.addEventListener('pointerdown', press); c.addEventListener('pointerup', up); c.style.cursor = 'crosshair'; scene.hold();
    $('pickX').onclick = () => { stopPick(); send(null, true); };
    $('pickD').onclick = () => { stopPick(); send(got, true); };
    $('pickB').onclick = () => { got = got.slice(0, -1); send(got.length > 1 ? got : null, false); ask(); };
    ask();
  }

  // ---- the show's state ----
  let pollTimer = null, polling = false, again = false;
  async function poll() {
    if (polling) { again = true; return; }
    polling = true; clearTimeout(pollTimer);
    let wait = 2000;
    try {
      const a = performance.now();
      const r = await get('/state', { cache: 'no-store' });
      const b = performance.now();
      const j = await r.json();
      if (!r.ok) { if (track) { track.stop(); track = null; } layoutKey = ''; message(j.off ? 'The virtual show isn’t on' : 'Not available', j.off ? '' : j.error); wait = 10000; }
      else {
        trip(b - a, j.serverNowMs - (a + b) / 2);
        state = j; stateAt = performance.now();
        if (j.small) pieces.opus(ctx).catch(() => {});       // worked out before the tap
        document.title = (j.showName ? j.showName + ' – ' : '') + 'Virtual show';
        if (!j.layoutRev) message('Almost there', 'The show’s layout hasn’t been added yet.');
        else {
          if (!edited && lookRev !== j.sceneRev) { const l = await get('/scene', { cache: 'no-store' }); if (!l.ok) throw new Error('scene'); const d = await l.json(); if (!edited) { look = d.scene; lookRev = d.rev; layoutKey = ''; } }
          if (!layout || layout.rev !== j.layoutRev) { const l = await get('/layout'); if (!l.ok) throw new Error('layout'); layout = await l.json(); layoutKey = ''; }
          if (!layoutKey) place();
          resting();
          $('msg').hidden = true;
          if (!started) { $('hello').textContent = j.showName || 'Virtual show'; $('intro').textContent = j.live ? `Playing now: ${j.live.title}. Watch it live${j.live.sound ? ', in time with the music' : ''}.` : j.songs.length ? 'Pick a song and watch it with the lights in time.' : `${j.dark ? 'The lights are off for the night.' : 'The show isn’t playing right now.'} You can still look around.`; $('go').textContent = j.live || j.songs.length ? 'Watch the show' : 'Look around'; $('start').hidden = false; }
          choose();
        }
      }
    } catch (_) { wait = 3000; }
    polling = false;
    pollTimer = setTimeout(poll, again ? 50 : wait); again = false;
  }

  // The show player says so the moment a song starts or stops; ask right away
  // instead of at the next poll.
  if (window.io) {
    let now = null;
    try {
      const io = window.io({ transports: ['websocket', 'polling'] });
      io.on('fppPosition', (m) => { heardFrom(m); const k = m && m.playing ? m.filename : ''; if (now !== null && k !== now) poll(); now = k; });
      io.on('fppSyncPoint', heardFrom);
      const ask = () => { if (io.connected) io.emit('timesync', { t1: performance.now() }); };
      io.on('timesync', (m) => { if (!m || typeof m.t1 !== 'number') return; const t4 = performance.now(); trip(t4 - m.t1, ((m.t2 - m.t1) + (m.t3 - t4)) / 2); });
      io.on('connect', () => { for (let i = 0; i < 20; i++) setTimeout(ask, i * 40); });
      setInterval(ask, 1000);
    } catch (_) {}
  }

  setInterval(() => { if (track) track.follow(); }, 500);

  // ---- drawing ----
  let last = -1, source = null, idle = null, idleAt = 0;
  // Between songs: a soft warm shimmer, so the props are visible.
  function shimmer(now) {
    if (now - idleAt < 60) return;
    idleAt = now;
    if (!idle || idle.length !== scene.count * 3) idle = new Uint8Array(scene.count * 3);
    for (let i = 0; i < scene.count; i++) { const v = 0.30 + 0.22 * Math.sin(now / 900 + i * 2.399); idle[i * 3] = 255 * v; idle[i * 3 + 1] = 176 * v; idle[i * 3 + 2] = 84 * v; }
    scene.setColors(idle); last = -1;
  }
  function loop(now) {
    requestAnimationFrame(loop);
    if (!layoutKey) return;
    if (track && track.over) { track.stop(); track = null; picked = null; shown = ''; choose(); }
    const from = track && track.lights ? track.lights : rest ? rest.lights : null;
    if (from !== source) { source = from; last = -1; }
    if (track && track.lights) {
      const p = track.pos(), f = track.lights.frame(Math.max(0, p));
      if (f && f.f !== last) { scene.setColors(f.rgb, !!track.song.lights.beams, track.song.lights.turned); last = f.f; }
      else if (f === null && last !== -2) { scene.setColors(new Uint8Array(scene.count * 3)); last = -2; }
    } else if (rest) {
      const f = rest.lights.frame(serverNow() / 1000 % rest.lights.seconds);
      if (f && f.f !== last) { scene.setColors(f.rgb, rest.beams, rest.turned); last = f.f; }
    } else if (state && state.dark && !preview) { if (last !== -2) { scene.setColors(new Uint8Array(scene.count * 3)); last = -2; } }
    else shimmer(now);
    if (track && lyr.lines) sing(track.pos() * 1000);
    if (track) { const n = track.length(); $('line').firstElementChild.style.width = (n ? Math.max(0, Math.min(100, track.pos() / n * 100)) : 0) + '%'; }
    scene.draw(now);
  }

  // Made inside the tap, or iPhones keep it silent.
  function openSound() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !ctx) { ctx = new AC(); out = ctx.createGain(); out.connect(ctx.destination); ctx.resume(); }
  }
  // The finger is on the button: ask for the music now. A tap takes about a
  // tenth of a second, and that's a good part of the wait.
  function early() {
    const l = state && state.live;
    if (started || !l || !l.sound || !state.quick || l.loop || (pieceAhead && performance.now() - pieceAhead.at < 1000)) return;
    const p = playerAt(l.file), pos = (p ? p.pos : l.pos + (serverNow() - l.atMs) / 1000) - (state.soundDelayMs || 0) / 1000;
    pieceAhead = askPiece(l, pos - 1); pieceAhead.p.catch(() => {});
  }
  $('go').addEventListener('pointerdown', early);
  pieces.playsWhatIsAdded();
  $('go').onclick = () => {
    tapAt = performance.now(); early();
    openSound();
    started = true; $('start').hidden = true; shown = ''; full(); wake();
    if (state && !state.live && state.songs.length) $('list').hidden = false;
    choose(); paint();
  };
  $('mute').onclick = () => {
    muted = !muted;
    if (!ctx) { openSound(); if (track) { track.stop(); track = null; choose(); } }   // the preview starts silent
    if (out) out.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
    $('mute').setAttribute('aria-pressed', String(muted)); $('mute').title = muted ? 'Unmute' : 'Mute'; $('mute').setAttribute('aria-label', $('mute').title);
    $('mute').querySelector('.on').style.display = muted ? 'none' : ''; $('mute').querySelector('.off').style.display = muted ? '' : 'none';
  };
  $('songs').onclick = () => { $('list').hidden = !$('list').hidden; };
  $('center').onclick = () => { walking(false); scene.reset(); };
  // ---- walking: arrow keys (or W A S D), the round pad on a touch screen ----
  const touch = matchMedia('(pointer: coarse)').matches;
  let hintTimer = null;
  function walking(on) {
    if (on && !scene.canWalk) return;
    const is = scene.walk(on);
    $('walk').setAttribute('aria-pressed', String(is)); $('stick').hidden = !(is && touch); $('hint').hidden = true; clearTimeout(hintTimer); held.clear();
    if (is) { $('hint').textContent = touch ? 'Move with the round pad. Drag the picture to look around.' : 'Arrow keys to walk and turn. Drag to look around. Shift to go faster.'; $('hint').hidden = false; hintTimer = setTimeout(() => { $('hint').hidden = true; }, 6000); }
  }
  const held = new Set(), KEYS = { ArrowUp: 'f', KeyW: 'f', ArrowDown: 'b', KeyS: 'b', ArrowLeft: 'l', ArrowRight: 'r', KeyA: 'sl', KeyD: 'sr' };
  const steps = () => scene.go({ fwd: held.has('f') - held.has('b'), side: held.has('sr') - held.has('sl'), turn: held.has('r') - held.has('l') });
  addEventListener('keydown', (e) => {
    if (!started || !layoutKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && scene.walking) return walking(false);
    if (scene.walking) scene.go({ fast: e.shiftKey });
    const k = KEYS[e.code]; if (!k || !scene.canWalk) return;
    e.preventDefault(); if (!scene.walking) walking(true);
    held.add(k); steps();
  });
  addEventListener('keyup', (e) => { if (scene) scene.go({ fast: e.shiftKey }); const k = KEYS[e.code]; if (k && held.delete(k)) steps(); });
  addEventListener('blur', () => { held.clear(); if (scene) steps(); });
  $('walk').onclick = () => { walking(!scene.walking); $('walk').blur(); };
  {
    const s = $('stick'), dot = s.firstElementChild; let id = null;
    const put = (e) => { const r = s.getBoundingClientRect(), R = r.width / 2; let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } dot.style.transform = `translate(${x * 36}px, ${y * 36}px)`; const d = (v) => (Math.abs(v) < 0.14 ? 0 : v); scene.go({ fwd: -d(y), side: d(x), fast: false }); };
    const off = (e) => { if (e.pointerId !== id) return; id = null; dot.style.transform = ''; scene.go({ fwd: 0, side: 0 }); };
    s.addEventListener('pointerdown', (e) => { if (id !== null) return; id = e.pointerId; s.setPointerCapture(id); put(e); });
    s.addEventListener('pointermove', (e) => { if (e.pointerId === id) put(e); });
    s.addEventListener('pointerup', off); s.addEventListener('pointercancel', off);
  }

  // ---- a phone held sideways ----
  // Full screen, so the browser's own bars don't take half the picture. A page
  // may only ask for that during a touch or while the phone is being turned;
  // when turning isn't enough, the next touch does it. Leaving full screen by
  // hand is respected until the phone is turned again. Browsers without it
  // still get the slim bar that hides itself.
  const phone = touch && !preview && Math.min(screen.width, screen.height) < 600;
  const flat = matchMedia('(orientation: landscape)');
  const sideways = () => { const o = screen.orientation && screen.orientation.type; return o ? o.startsWith('landscape') : flat.matches; };
  let ours = false, left = false, awayTimer = null;
  function full() {
    const el = document.documentElement;
    if (!phone || left || !el.requestFullscreen || document.fullscreenElement || !sideways()) return;
    try { Promise.resolve(el.requestFullscreen({ navigationUI: 'hide' })).then(() => { ours = true; }, () => {}); } catch (_) {}
  }
  function turned() {
    left = false; wake(); $('turn').hidden = !phone || sideways();
    if (sideways()) full(); else if (ours && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', turned); else flat.addEventListener('change', turned);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) { if (ours && sideways()) left = true; ours = false; } });
  // The bar goes away after a few seconds; a tap brings it back.
  function wake() {
    $('bar').classList.remove('away'); clearTimeout(awayTimer);
    if (phone) awayTimer = setTimeout(() => { if (!$('list').hidden) return wake(); $('bar').classList.add('away'); }, 4000);
  }
  let downAt = null;
  addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; if ($('bar').contains(e.target)) wake(); }, true);
  addEventListener('pointerup', (e) => { full(); if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 10) wake(); }, true);
  if (phone) $('turn').hidden = sideways();
  $('c').addEventListener('pointerdown', () => { $('list').hidden = true; });
  $('c').addEventListener('webglcontextlost', (e) => e.preventDefault());
  $('c').addEventListener('webglcontextrestored', () => location.reload());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume(); });

  // For the tests: what is shown and what is heard, right now.
  window.__virtual = () => ({ lyrics: $('lyrics').hidden || $('lyrics').classList.contains('quiet') ? null : { line: $('lyNow').textContent, next: $('lyNext').textContent, sung: sungAt, where: $('lyrics').classList.contains('bar') ? 'bar' : 'sky' }, view: scene.view, title: track && track.song.title, live: track && track.live, pos: track && track.pos(), sounding: !!(track && track.sounding), sync: track && track.sync, filling: !!(track && track.filling), startMs: firstSound && tapAt ? Math.round(firstSound - tapAt) : null, frame: last, resting: !!rest && source === rest.lights, stepMs: track && track.song.lights && track.song.lights.stepMs, count: scene && scene.count, beams: scene && scene.beams, lit: scene && track && track.song.lights && track.song.lights.turned ? track.song.lights.turned.map((i) => [...scene.colors.subarray(i * 3, i * 3 + 9)]) : null, ctx: ctx && ctx.state, walking: scene && scene.walking, me: scene && scene.walking ? scene.me : null, litShare: scene && scene.count && scene.colors ? (() => { let n = 0; const c = scene.colors; for (let i = 0; i < scene.count; i++) if (c[i * 3] + c[i * 3 + 1] + c[i * 3 + 2] > 300) n++; return n / scene.count; })() : 0 });
  if (preview) { $('mute').querySelector('.on').style.display = 'none'; $('mute').querySelector('.off').style.display = ''; $('mute').title = 'Unmute'; $('mute').setAttribute('aria-label', 'Unmute'); $('mute').setAttribute('aria-pressed', 'true'); }
  if (!scene) message('This browser can’t show it', 'The virtual show needs WebGL 2. Try a newer browser.');
  else { poll(); requestAnimationFrame(loop); }
})();
