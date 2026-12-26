// Virtual show: the page (public/virtual.html, lib/virtual-show.js).
//
// In sync by design: the lights don't run on a clock of their own. With the
// sound on, every picture is chosen from the sound card's clock (what's
// coming out of the speaker right now, output delay included), so the two
// can't drift apart. With the sound off or not loaded yet, they follow the
// show's own position.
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
  let state = null, layout = null, layoutKey = '';
  // In the admin's preview: no start screen, silent until unmuted, and the
  // scene being edited arrives by message, ahead of being saved.
  const preview = new URLSearchParams(location.search).has('preview') && window.parent !== window;
  let look = null, lookRev = '', edited = false;
  let offset = 0, bestRtt = 1e9;          // server clock minus this one
  const serverNow = () => Date.now() + offset;
  let started = preview, muted = preview;
  let track = null;                       // what's being shown now
  let picked = null;                      // a song chosen from the list
  let off = 0;                            // polls in a row that were out of step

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
  let ctx = null, out = null;
  const sounds = new Map();               // song id → promise of an AudioBuffer
  function sound(song) {
    if (!song.sound || !ctx) return Promise.resolve(null);
    if (!sounds.has(song.id)) {
      sounds.set(song.id, (async () => {
        const t = await get('/sound-ticket/' + song.id); if (!t.ok) throw new Error('ticket');
        const { url, key: k64 } = await t.json();
        const r = await fetch(q(url), { credentials: 'same-origin' }); if (!r.ok) throw new Error('sound');
        const b = new Uint8Array(await r.arrayBuffer());
        const k = Uint8Array.from(atob(k64), (c) => c.charCodeAt(0));
        for (let i = 0; i < b.length; i++) b[i] ^= k[i & 31];
        return await ctx.decodeAudioData(b.buffer);
      })().catch(() => { setTimeout(() => sounds.delete(song.id), 4000); return null; }));
      while (sounds.size > 2) sounds.delete(sounds.keys().next().value);
    }
    return sounds.get(song.id);
  }
  // The moment of the sound clock that is being heard right now.
  function heard() {
    const plain = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
    try { const s = ctx.getOutputTimestamp(); if (s && s.contextTime > 0 && s.performanceTime > 0) { const v = s.contextTime + (performance.now() - s.performanceTime) / 1000; if (Math.abs(v - plain) < 0.4) return v; } } catch (_) {}
    return plain;
  }

  function Track(song, live) {
    const lights = song.lights ? Lights(song) : null;
    let src = null, gain = null, t0 = 0, buf = null, dead = false, startPos = 0, begun = live ? null : 0;
    const livePos = () => { const l = track && track.live && state.live && state.live.id === song.id ? state.live : live; const p = l.pos + (serverNow() - l.atMs) / 1000; return song.loop && lights ? Math.max(0, p) % lights.seconds : p; };
    function hush() { if (!src) return; const s = src, g = gain; src = null; try { g.gain.setTargetAtTime(0, ctx.currentTime, 0.03); s.stop(ctx.currentTime + 0.2); } catch (_) {} }
    function playFrom(pos) {
      hush();
      if (!buf || pos >= buf.duration) return;
      src = ctx.createBufferSource(); gain = ctx.createGain(); src.buffer = buf;
      src.connect(gain); gain.connect(out);
      const lead = 0.06, level = Math.min(1.5, Math.pow(10, (song.gainDb || 0) / 20));
      t0 = ctx.currentTime + lead; startPos = Math.max(0, pos);
      gain.gain.setValueAtTime(0, t0); gain.gain.linearRampToValueAtTime(level, t0 + (startPos > 0.2 ? 0.25 : 0.01));
      src.start(t0, startPos);
    }
    const me = {
      song, live: !!live, lights,
      get sounding() { return !!src; },
      pos() {
        if (src) return startPos + heard() - t0;
        if (live) return livePos();
        return begun && begun.at ? (performance.now() - begun.at) / 1000 : 0;
      },
      async begin() {
        const wait = sound(song);
        if (lights) lights.want(live ? livePos() : 0);
        if (live) { buf = await wait; if (!dead && buf) playFrom(livePos() + 0.06); return; }
        buf = await wait;                 // a replay starts when both are here
        for (let i = 0; i < 100 && lights && !lights.ready(0) && !dead; i++) await new Promise((ok) => setTimeout(ok, 100));
        if (dead) return;
        if (buf) playFrom(0);
        begun = { at: performance.now() };
      },
      // Only a jump in the show itself (skip, resume) moves the sound.
      follow() { if (!live || !src) return; if (Math.abs(livePos() - me.pos()) > 0.8) { if (++off >= 2) { off = 0; playFrom(livePos() + 0.06); } } else off = 0; },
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
      track = null; off = 0;
      if (want) { track = Track(want, live); track.begin(); }
    } else track.follow();
    if (live && state.next) sound(state.next);     // so the next song starts on time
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
      const a = Date.now();
      const r = await get('/state', { cache: 'no-store' });
      const b = Date.now();
      const j = await r.json();
      if (!r.ok) { if (track) { track.stop(); track = null; } layoutKey = ''; message(j.off ? 'The virtual show isn’t on' : 'Not available', j.off ? '' : j.error); wait = 10000; }
      else {
        if (b - a <= bestRtt + 20) { offset = j.serverNowMs - (a + b) / 2; bestRtt = Math.min(bestRtt, b - a); } else bestRtt += 2;
        state = j;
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
    try { window.io({ transports: ['websocket', 'polling'] }).on('fppPosition', (m) => { const k = m && m.playing ? m.filename : ''; if (now !== null && k !== now) poll(); now = k; }); } catch (_) {}
  }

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
  $('go').onclick = () => {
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
  window.__virtual = () => ({ lyrics: $('lyrics').hidden || $('lyrics').classList.contains('quiet') ? null : { line: $('lyNow').textContent, next: $('lyNext').textContent, sung: sungAt, where: $('lyrics').classList.contains('bar') ? 'bar' : 'sky' }, view: scene.view, title: track && track.song.title, live: track && track.live, pos: track && track.pos(), sounding: !!(track && track.sounding), frame: last, resting: !!rest && source === rest.lights, stepMs: track && track.song.lights && track.song.lights.stepMs, count: scene && scene.count, beams: scene && scene.beams, lit: scene && track && track.song.lights && track.song.lights.turned ? track.song.lights.turned.map((i) => [...scene.colors.subarray(i * 3, i * 3 + 9)]) : null, ctx: ctx && ctx.state, walking: scene && scene.walking, me: scene && scene.walking ? scene.me : null });
  if (preview) { $('mute').querySelector('.on').style.display = 'none'; $('mute').querySelector('.off').style.display = ''; $('mute').title = 'Unmute'; $('mute').setAttribute('aria-label', 'Unmute'); $('mute').setAttribute('aria-pressed', 'true'); }
  if (!scene) message('This browser can’t show it', 'The virtual show needs WebGL 2. Try a newer browser.');
  else { poll(); requestAnimationFrame(loop); }
})();
