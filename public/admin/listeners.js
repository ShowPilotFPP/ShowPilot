// ShowPilot Stats → Listeners (v0.33.290-beta.81).
//
// Who's listening on their phone now, the night song by song, from the page
// to sound, the songs that hold a crowd, and every night's totals. The server
// side is lib/listen-visits.js.
//
//   SPListeners.open()   the tab was shown (loads; polls every 10 s tonight)
//   SPListeners.close()  it was hidden (stops polling)
//
// Server: GET /api/admin/stats/listening?night=&against=year|week|none,
//         GET /api/admin/stats/listening/songs?span=night|month|all&night=
//
// Everything visible is built with textContent, never innerHTML with data.
// Choices are kept for the admin user (SPPrefs).
(function () {
  'use strict';
  const POLL_MS = 10000;
  let timer = null;
  let data = null;
  let songList = null;
  let night = '';          // '' = tonight
  let openPhone = null;    // visit id with its details open
  let picked = null;       // start time of the song picked in the chart
  let allNights = false;
  let failed = false;
  let built = null;        // the parts of the page, once made
  let turn = 0;            // answers from before the latest choice are dropped

  const pref = (k, d) => { try { return (window.SPPrefs && SPPrefs.get(k)) || d; } catch (_) { return d; } };
  const setPref = (k, v) => { try { if (window.SPPrefs) SPPrefs.set(k, v); } catch (_) { /* this visit only */ } };
  const against = () => pref('sp_listen_against', 'year');
  const span = () => pref('sp_listen_span', 'month');
  const order = () => pref('sp_listen_order', 'best');

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
    return e;
  }
  const count = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
  const dayText = (d, opts) => new Date(d + 'T12:00:00Z').toLocaleDateString([], Object.assign({ timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }, opts || {}));
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: data.timezone });

  async function get(path) {
    try {
      const r = await fetch('/api/admin/stats/listening' + path, { credentials: 'include', cache: 'no-store' });
      return r.ok ? await r.json() : null;
    } catch (_) { return null; }
  }
  async function load(withSongs) {
    const mine = ++turn;
    const [d, s] = await Promise.all([
      get('?night=' + night + '&against=' + against()),
      withSongs ? get('/songs?span=' + span() + '&night=' + night) : null,
    ]);
    if (mine !== turn) return;
    failed = !d;
    if (d) data = d;
    if (s) songList = s.songs;
    render();
  }
  function goNight(d) {
    night = d === data.today ? '' : d;
    picked = null; openPhone = null;
    load(true);
  }

  // ---- parts ----
  function css() {
    if (document.getElementById('spListenCss')) return;
    document.head.appendChild(h('style', { id: 'spListenCss' }, `
#listenRoot { display: flex; flex-direction: column; gap: 1rem; }
#listenRoot .card { margin: 0; overflow: visible; }
body:not(.ui-new) #listenRoot { margin-top: 1rem; }
#listenRoot label { white-space: nowrap; }
#listenNights .vctl-link { min-height: 0; height: auto; font-size: .9rem; }
#listenRoot h2 { margin: 0; font-size: 1.1rem; }
#listenRoot p { margin: 0; }
.ls-row { display: flex; flex-wrap: wrap; gap: .5rem 1rem; justify-content: space-between; align-items: center; }
.ls-row > :first-child { flex: 1 1 260px; min-width: 0; }
.ls-sub { color: var(--text-muted); font-size: .85rem; }
.ls-nav { display: flex; align-items: center; gap: .35rem; }
.ls-nav button { min-width: 40px; }
.ls-nav select { max-width: 200px; }
.ls-phone { border-top: 1px solid var(--border); }
#listenRoot .ls-phone > button { width: 100%; min-height: 44px; padding: .4rem 0; border: 0; border-radius: 0; background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: .3rem 1rem; box-shadow: none; }
#listenRoot .ls-phone > button:hover { background: var(--bg-tertiary); }
#listenRoot .ls-phone > button:focus-visible, .ls-bar:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ls-dev { flex: 0 1 240px; line-height: 1.35; } .ls-dev b, .ls-dev small { display: block; } .ls-dev b { font-weight: 600; } .ls-dev small { font-size: .85rem; color: var(--text-muted); }
.ls-split { display: flex; gap: 2px; margin-top: .3rem; } .ls-split i { height: 10px; border-radius: 4px; }
.ls-since { flex: 0 0 125px; white-space: nowrap; color: var(--text-muted); }
.ls-blocks { flex: 1 1 160px; min-width: 0; display: flex; flex-wrap: wrap; gap: 3px; }
.ls-blocks i { width: 16px; height: 13px; border-radius: 3px; background: var(--rgb-blue); opacity: .55; }
.ls-blocks i.on { background: var(--rgb-green); opacity: 1; }
.ls-n { flex: 0 0 70px; color: var(--text-muted); }
.ls-state { flex: 0 0 150px; }
.ls-visit { background: var(--bg-input); border-radius: 8px; padding: .75rem 1rem; margin-bottom: .75rem; }
.ls-chips { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .6rem; }
.ls-chips span { border: 1px solid var(--border-hover); border-radius: 6px; padding: .15rem .55rem; font-size: .85rem; }
.ls-chips span.on { border-color: var(--rgb-green); }
.ls-chips b { font-weight: 400; color: var(--text-muted); margin-right: .35rem; }
.ls-chart { position: relative; height: 230px; margin-top: 1rem; }
#listenRoot .ls-bar { position: absolute; bottom: 0; height: 230px; min-width: 0; min-height: 0; margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; cursor: pointer; display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch; gap: 2px; }
.ls-bar .top { align-self: center; font-size: .8rem; font-weight: 600; line-height: 20px; color: var(--text); white-space: nowrap; }
.ls-bar .gone { background: var(--rgb-amber); border-radius: 3px 3px 0 0; }
.ls-bar .stay { background: var(--rgb-green); }
.ls-bar .stay:nth-child(2) { border-radius: 3px 3px 0 0; }
.ls-bar:hover .stay, .ls-bar:hover .gone, .ls-bar.on .stay, .ls-bar.on .gone { filter: brightness(1.25); }
.ls-other { position: absolute; left: 0; bottom: 0; width: 100%; height: 200px; pointer-events: none; }
.ls-other path { fill: var(--text); opacity: .3; }
.ls-axis { position: relative; height: 1.3rem; margin-top: .35rem; color: var(--text-muted); font-size: .8rem; }
.ls-axis span { position: absolute; white-space: nowrap; }
.ls-key { display: flex; flex-wrap: wrap; gap: .3rem 1.2rem; margin-top: .6rem; color: var(--text-muted); font-size: .85rem; }
.ls-key i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: .45rem; vertical-align: -1px; }
.ls-pick { background: var(--bg-input); border-radius: 8px; padding: .65rem 1rem; margin-top: .9rem; display: flex; flex-wrap: wrap; gap: .2rem 1.3rem; }
.ls-tip { position: absolute; z-index: 20; width: 230px; box-sizing: border-box; pointer-events: none; background: var(--bg-elevated); color: var(--text); border: 1px solid var(--border-hover); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.35); padding: .65rem .85rem; font-size: .85rem; }
.ls-tip > b { display: block; font-size: .95rem; }
.ls-tip dl { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: .15rem .75rem; margin: .45rem 0 0; }
.ls-tip dt { color: var(--text-muted); font-weight: 400; } .ls-tip dd { margin: 0; font-weight: 600; text-align: right; }
.ls-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 1rem; }
.ls-line { margin-top: .75rem; }
.ls-line > div:first-child { display: flex; justify-content: space-between; gap: 1rem; }
.ls-meter { height: 10px; border-radius: 4px; margin-top: .3rem; background: var(--bg-input); overflow: hidden; }
.ls-meter i { display: block; height: 100%; border-radius: 4px; }
.ls-table { width: 100%; border-collapse: collapse; }
.ls-table .num { text-align: right; white-space: nowrap; }
.ls-stay { display: flex; align-items: center; gap: .6rem; } .ls-stay .ls-meter { flex: 1; margin: 0; min-width: 60px; } .ls-stay b { width: 3em; text-align: right; }
.ls-note { margin-top: .75rem !important; }
@media (max-width: 600px) { .ls-since { flex-basis: auto; } .ls-state, .ls-n { flex-basis: auto; } .ls-blocks { flex-basis: 100%; order: 5; } .ls-stay .ls-meter { display: none; } .ls-stay b { width: auto; } #listenSongs th, #listenSongs td { padding-left: .35rem; padding-right: .35rem; } }`));
  }
  function choice(id, label, value, options, pick) {
    const s = h('select', { id, onchange: (e) => pick(e.target.value) }, options.map(([v, t]) => h('option', { value: v }, t)));
    s.value = value;
    return h('label', { class: 'ls-sub', style: 'display:flex;align-items:center;gap:.5rem;margin:0;' }, label, s);
  }
  const card = (...kids) => h('div', { class: 'card' }, ...kids);
  const head = (title, sub, side) => h('div', { class: 'ls-row' }, h('div', null, h('h2', null, title), sub ? h('p', { class: 'ls-sub' }, sub) : null), side);
  function meter(share, color) { return h('div', { class: 'ls-meter' }, h('i', { style: 'width:' + Math.max(0, Math.min(100, share * 100)).toFixed(1) + '%;background:var(--rgb-' + color + ')' })); }

  function headCard() {
    const list = data.nights.map((n) => n.night);
    if (!list.includes(data.night)) list.push(data.night);
    list.sort().reverse();
    const i = list.indexOf(data.night);
    const sel = h('select', { id: 'listenNight', 'aria-label': 'Night', onchange: (e) => goNight(e.target.value) },
      list.map((d) => h('option', { value: d }, d === data.today ? 'Tonight, ' + dayText(d, { weekday: undefined }) : dayText(d, d.slice(0, 4) === data.today.slice(0, 4) ? {} : { year: 'numeric' }))));
    sel.value = data.night;
    const on = data.songs.find((s) => s.playing);
    let line;
    if (data.tonight) {
      line = (data.live.length ? count(data.live.length, 'phone') + (data.live.length === 1 ? ' is' : ' are') + ' here right now' + (on ? ', during ' + on.title : '') + '. ' : 'Nobody is listening right now. ')
        + (data.phones ? count(data.phones, 'phone') + ' heard the show tonight.' : '');
    } else line = data.phones ? count(data.phones, 'phone') + ' heard the show that night.' : data.totals ? count(data.totals.phones, 'phone') + ' listened that night, ' + data.totals.peak + ' at once at most.' : 'Nobody listened that night.';
    return card(h('div', { class: 'ls-row' }, h('div', null, h('h2', null, 'Listen on Phone'), h('p', { class: 'ls-sub' }, line)),
      h('div', { class: 'ls-nav' },
        h('button', { type: 'button', class: 'secondary', 'aria-label': 'Night before', disabled: i >= list.length - 1, onclick: () => goNight(list[i + 1]) }, '‹'),
        sel,
        h('button', { type: 'button', class: 'secondary', 'aria-label': 'Night after', disabled: i <= 0, onclick: () => goNight(list[i - 1]) }, '›'))));
  }

  const STATES = {
    together: ['With the lights', 'var(--status-success)'], 'catching-up': ['Catching up', 'var(--status-warning)'], quiet: ['Paused, or just quiet', 'var(--text-muted)'],
    loading: ['Loading the song', 'var(--text-muted)'], idle: ['Waiting for a song', 'var(--text-muted)'], blocked: ['Too far away', 'var(--status-warning)'],
  };
  const browserOf = (p) => (/ app$/.test(p.browser) ? 'the ' : '') + p.browser + (p.version ? ' ' + p.version : '');
  function visitStory(p) {
    const mins = Math.max(1, Math.round((data.now - p.since) / 60000));
    const wait = p.waitMs === null ? '' : ' and heard the show ' + (p.waitMs / 1000).toFixed(1) + ' seconds later';
    const end = { together: ' Its sound is in time with the lights.', 'catching-up': ' Its sound is a little off, and the player is easing it back.', quiet: ' It hasn’t reported its timing for a bit: paused, screen locked, or a song just started.',
      loading: ' No sound yet: the song is still loading.', idle: ' No song with sound has played since.', blocked: ' The location check turned it away.' }[p.state];
    return p.model + (p.system ? ' on ' + p.system : '') + ', using ' + browserOf(p) + '. Opened the player at ' + clock(p.since) + wait + '. Here for ' + count(mins, 'minute') + '.' + end;
  }
  function nowCard() {
    if (!data.tonight) return null;
    const body = data.live.map((p) => {
      const open = openPhone === p.id;
      const st = STATES[p.state];
      return h('div', { class: 'ls-phone' },
        h('button', { type: 'button', 'data-phone': p.id, 'aria-expanded': open ? 'true' : 'false', onclick: () => { openPhone = open ? null : p.id; render(); } },
          h('span', { class: 'ls-dev' }, h('b', null, p.model), h('small', null, [p.system, p.browser + (p.version ? ' ' + p.version : '')].filter(Boolean).join(', '))), h('span', { class: 'ls-since' }, 'since ' + clock(p.since)),
          h('span', { class: 'ls-blocks', 'aria-hidden': 'true' }, p.songs.slice(-40).map((s) => h('i', { class: s.playing ? 'on' : null, title: s.title }))),
          h('span', { class: 'ls-n' }, count(p.songs.length, 'song')), h('span', { class: 'ls-state', style: 'color:' + st[1] }, st[0])),
        open ? h('div', { class: 'ls-visit' }, h('p', null, visitStory(p)),
          p.songs.length ? h('div', { class: 'ls-chips' }, p.songs.map((s) => h('span', { class: s.playing ? 'on' : null }, h('b', null, clock(s.at)), s.title))) : null) : null);
    });
    return card(head('With you right now', body.length ? 'Each block is a song they’ve heard. Click a phone for its visit.' : null),
      body.length ? h('div', { style: 'margin-top:.75rem' }, body) : h('p', { class: 'ls-sub', style: 'margin-top:.5rem' }, 'Phones show up here when someone taps Listen on Phone.'));
  }

  const otherName = () => (against() === 'year' ? 'Same weekday last year' : 'A week earlier');
  function chartCard() {
    const pickNight = choice('listenAgainst', 'Next to', against(), [['year', 'the same weekday last year'], ['week', 'a week earlier'], ['none', 'nothing']],
      (v) => { setPref('sp_listen_against', v); load(false); });
    const o = data.other;
    let sub = data.peak ? 'Most at once: ' + data.peak + ', at ' + clock(data.peakAt) + '.' : '';
    if (o && data.songs.length) {
      const d = dayText(o.night, { year: 'numeric' });
      sub += o.peak !== null ? ' On ' + d + ' it was ' + o.peak + '.'
        : o.totals ? ' On ' + d + ' it was ' + o.totals.peak + ' (only that day’s totals were kept: ' + count(o.totals.phones, 'phone') + ').'
          : ' There’s nothing kept for ' + d + '.';
    }
    const c = card(head('The night, song by song', sub, pickNight));
    if (!data.songs.length) {
      c.appendChild(h('p', { class: 'ls-sub', style: 'margin-top:.75rem' }, data.totals ? 'Only that day’s totals were kept. Song by song starts' + (data.since ? ' on ' + dayText(data.since, { year: 'numeric' }) : ' with the next listener') + '.' : 'This fills in as songs play while phones are listening.'));
      return c;
    }
    const curve = o && o.curve.length ? o.curve : null;
    const min = (ms) => (ms - data.startMs) / 60000;
    let a = min(data.songs[0].from); let z = min(data.songs[data.songs.length - 1].to);
    if (curve) { a = Math.min(a, curve[0][0]); z = Math.max(z, curve[curve.length - 1][0] + 5); }
    a = Math.floor(a / 15) * 15; z = Math.max(a + 30, Math.ceil(z / 15) * 15);
    const most = Math.max(1, ...data.songs.map((s) => s.there + s.joined), ...(curve ? curve.map((p) => p[1]) : []));
    const pct = (m) => (m - a) / (z - a) * 100;
    const at = (m) => { if (!curve) return null; const p = curve.find((x) => m >= x[0] && m < x[0] + 5); return p ? Math.round(p[1]) : 0; };
    let sel = data.songs.find((s) => s.from === picked) || null;
    if (!sel) sel = data.songs[data.songs.length - 1];

    const chart = h('div', { class: 'ls-chart' });
    let tip = null;
    const hide = () => { if (tip) { tip.remove(); tip = null; } };
    const show = (s, all) => {
      hide();
      const mid = pct((min(s.from) + min(s.to)) / 2);
      const row = (k, v, color) => [h('dt', null, k), h('dd', { style: color ? 'color:' + color : null }, v)];
      tip = h('div', { class: 'ls-tip', role: 'tooltip', style: 'left:' + mid.toFixed(2) + '%;bottom:' + Math.round(all / most * 200 + 10) + 'px;transform:translateX(-' + mid.toFixed(0) + '%)' },
        h('b', null, s.title), h('span', { class: 'ls-sub' }, clock(s.from) + (s.playing ? ', playing now' : ' to ' + clock(s.to))),
        h('dl', null, row('There at the start', s.there), row('Joined', s.joined), row('Left', s.left, 'var(--status-warning)'),
          row('Stayed to the end', s.playing ? 'still playing' : (all - s.left) + (all ? ' (' + Math.round((all - s.left) / all * 100) + '%)' : ''), s.playing ? null : 'var(--status-success)'),
          curve ? row(otherName(), count(at((min(s.from) + min(s.to)) / 2), 'phone')) : null));
      chart.appendChild(tip);
    };
    for (const s of data.songs) {
      const all = s.there + s.joined;
      const on = s === sel;
      chart.appendChild(h('button', { type: 'button', class: 'ls-bar' + (on ? ' on' : ''), 'data-song': s.from, 'aria-label': s.title + ', ' + clock(s.from) + ', ' + count(all, 'phone') + ', ' + s.left + ' left',
        style: 'left:' + pct(min(s.from)).toFixed(3) + '%;width:max(2px, calc(' + (pct(min(s.to)) - pct(min(s.from))).toFixed(3) + '% - 2px))',
        onmouseenter: () => show(s, all), onmouseleave: hide, onfocus: () => show(s, all), onblur: hide,
        onclick: () => { picked = s.from; render(); } },
      h('span', { class: 'top' }, on ? all : ''),
      s.left ? h('span', { class: 'gone', style: 'height:' + (s.left / most * 200).toFixed(1) + 'px' }) : null,
      h('span', { class: 'stay', style: 'height:' + ((all - s.left) / most * 200).toFixed(1) + 'px' })));
    }
    if (curve) {
      // The other night as one soft shape over the bars.
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'ls-other'); svg.setAttribute('viewBox', '0 0 1000 200'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
      const pts = curve.map((p, i) => { const near = curve.slice(Math.max(0, i - 1), i + 2); return [pct(p[0] + 2.5) * 10, 200 - near.reduce((n, x) => n + x[1], 0) / near.length / most * 200]; });
      let d = 'M' + (pct(curve[0][0]) * 10).toFixed(1) + ' 200L' + pts[0].map((n) => n.toFixed(1)).join(' ');
      for (let i = 1; i < pts.length; i++) { const m = (pts[i - 1][0] + pts[i][0]) / 2; d += 'C' + [m, pts[i - 1][1], m, pts[i][1], pts[i][0], pts[i][1]].map((n) => n.toFixed(1)).join(' '); }
      d += 'L' + (pct(curve[curve.length - 1][0] + 5) * 10).toFixed(1) + ' 200Z';
      const path = document.createElementNS(NS, 'path'); path.setAttribute('d', d);
      svg.appendChild(path); chart.appendChild(svg);
    }
    c.appendChild(chart);
    // Whole hours, or half hours for a short night; fewer when it's narrow.
    const axis = h('div', { class: 'ls-axis', 'aria-hidden': 'true' });
    const width = (built && built.clientWidth) || 800;
    const step = [30, 60, 120, 180, 240, 360].find((s) => (z - a) / s <= Math.max(2, Math.min(9, width / 85))) || 720;
    for (let m = Math.ceil(a / step) * step; m <= z; m += step) { const p = pct(m); axis.appendChild(h('span', { style: 'left:' + p.toFixed(2) + '%;transform:translateX(-' + p.toFixed(0) + '%)' }, clock(data.startMs + m * 60000))); }
    c.appendChild(axis);
    const key = (color, text, extra) => h('span', null, h('i', { style: 'background:' + color + (extra || '') }), text);
    c.appendChild(h('div', { class: 'ls-key' }, key('var(--rgb-green)', 'Stayed to the end'), key('var(--rgb-amber)', 'Left during the song'), curve ? key('var(--text)', otherName(), ';opacity:.4') : null));
    c.appendChild(h('div', { class: 'ls-pick', id: 'listenPick' }, h('strong', null, sel.title), h('span', { class: 'ls-sub' }, clock(sel.from)),
      h('span', null, count(sel.there, 'phone') + ' when it started'), h('span', null, sel.joined + ' joined'), h('span', { style: 'color:var(--status-warning)' }, sel.left + ' left')));
    c.appendChild(h('p', { class: 'ls-sub ls-note' }, 'Each bar is one song, as wide as the song is long. Point at one for its details, or tap it on a phone.'));
    return c;
  }

  function soundCards() {
    const f = data.funnel;
    if (!f.tapped && !f.app && data.totals) return null;
    const line = (label, n, color) => h('div', { class: 'ls-line' }, h('div', null, h('span', null, label), h('strong', null, n.toLocaleString())), meter(f.opened ? n / f.opened : 0, color));
    const notes = [];
    if (f.missed) {
      let t = count(f.missed, 'phone') + ' tapped Listen and never got sound.';
      if (f.missedInApp) t += ' ' + (f.missedInApp === f.missed ? (f.missed === 1 ? 'It was' : 'All were') : f.missedInApp + (f.missedInApp === 1 ? ' was' : ' were')) + ' inside Facebook, Instagram or another app.';
      if (f.missedLocation) t += ' ' + count(f.missedLocation, 'phone') + (f.missedLocation === 1 ? ' was' : ' were') + ' turned away by the location check.';
      notes.push(t);
    }
    if (f.app) notes.push(count(f.app, 'more phone') + ' listened in the ShowPilot app, which doesn’t open your page.');
    const page = card(head('From your page to sound'), line('Opened your page', f.opened, 'blue'), line('Tapped Listen on Phone', f.tapped, 'blue'), line('Heard the show', f.heard, 'green'),
      notes.map((t) => h('p', { class: 'ls-sub ls-note' }, t)));
    const total = data.waits.reduce((x, y) => x + y, 0);
    const top = Math.max(1, ...data.waits);
    const names = ['Under 2 seconds', '2 to 5 seconds', '5 to 15 seconds', 'Over 15 seconds'];
    const wait = card(head('How long they waited for sound'), total ? names.map((t, i) => h('div', { class: 'ls-line' }, h('div', null, h('span', null, t), h('strong', null, data.waits[i])), meter(data.waits[i] / top, i < 2 ? 'green' : 'amber'))) : h('p', { class: 'ls-sub', style: 'margin-top:.5rem' }, 'Nothing measured yet.'),
      h('p', { class: 'ls-sub ls-note' }, 'From the player opening to the first sound. Opening it between songs isn’t measured.'));
    return h('div', { class: 'ls-two' }, page, wait);
  }

  function deviceCards() {
    if (!data.models.length && !data.browsers.length) return null;
    // The most common ones; the rest together.
    const some = (list, max) => {
      if (list.length <= max) return list;
      const rest = list.slice(max - 1);
      return list.slice(0, max - 1).concat({ name: count(rest.length, 'other'), heard: rest.reduce((n, r) => n + r.heard, 0), missed: rest.reduce((n, r) => n + r.missed, 0) });
    };
    const models = some(data.models, 12);
    const browsers = some(data.browsers, 12);
    const mTop = Math.max(1, ...models.map((r) => r.heard));
    const bTop = Math.max(1, ...browsers.map((r) => r.heard + r.missed));
    const bar = (n, top, color) => (n ? h('i', { style: 'width:' + (n / top * 98).toFixed(1) + '%;background:var(--rgb-' + color + ')' }) : null);
    const phones = card(head('What phones they have', 'Phones that heard the show, by make and model.'),
      models.map((r) => h('div', { class: 'ls-line' }, h('div', null, h('span', null, r.name), h('strong', null, r.heard)), h('div', { class: 'ls-split' }, bar(r.heard, mTop, 'blue')))),
      models.some((r) => r.name === 'iPhone') ? h('p', { class: 'ls-sub ls-note' }, 'Apple doesn’t tell websites which iPhone it is, so most just say iPhone.') : null);
    const inWhat = card(head('What they opened your page in', 'Green heard the show. Amber tapped Listen and never got sound.'),
      browsers.map((r) => h('div', { class: 'ls-line' }, h('div', null, h('span', null, r.name), h('span', null, r.missed ? h('span', { style: 'color:var(--status-warning);margin-right:.75rem' }, r.missed + ' without sound') : null, h('strong', null, r.heard))),
        h('div', { class: 'ls-split' }, bar(r.heard, bTop, 'green'), bar(r.missed, bTop, 'amber')))),
      browsers.some((r) => r.missed) ? h('p', { class: 'ls-sub ls-note' }, 'A browser with a lot of amber is worth trying on your own phone.') : null);
    return h('div', { class: 'ls-two', id: 'listenDevices' }, phones, inWhat);
  }

  function songsCard() {
    const rows = (songList || []).slice().sort((x, y) => (order() === 'best' ? y.stayed - x.stayed : x.stayed - y.stayed) || y.heard - x.heard);
    const side = h('div', { style: 'display:flex;flex-wrap:wrap;gap:.5rem 1rem' },
      choice('listenSpan', 'From', span(), [['night', 'this night'], ['month', 'the last 30 nights'], ['all', 'every night']], (v) => { setPref('sp_listen_span', v); load(true); }),
      choice('listenOrder', 'Show', order(), [['best', 'best first'], ['worst', 'most walkouts first']], (v) => { setPref('sp_listen_order', v); render(); }));
    return card(head('Songs that hold a crowd', 'Of the phones that were there for a song, how many stayed to the end.', side),
      rows.length ? h('div', { style: 'overflow-x:auto;margin-top:.75rem' }, h('table', { class: 'seq-table ls-table', id: 'listenSongs' },
        h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, 'Song'), h('th', { style: 'text-align:left;width:38%' }, 'Stayed'), h('th', { class: 'num' }, 'Heard by'), h('th', { class: 'num' }, 'Left'), h('th', { class: 'num' }, 'Plays'))),
        h('tbody', null, rows.map((r) => h('tr', null, h('td', null, r.title), h('td', null, h('div', { class: 'ls-stay' }, meter(r.stayed / 100, r.stayed < 70 ? 'amber' : 'green'), h('b', null, Math.floor(r.stayed) + '%'))),
          h('td', { class: 'num' }, r.heard), h('td', { class: 'num' }, r.left), h('td', { class: 'num' }, r.plays))))))
        : h('p', { class: 'ls-sub', style: 'margin-top:.75rem' }, 'No songs with listeners yet.'),
      h('p', { class: 'ls-sub ls-note' }, 'A phone whose screen locks can look like it left, so read these as close, not exact. Songs few phones heard swing a lot.'));
  }

  function nightsCard() {
    const list = data.nights.filter((n) => n.phones || n.peak);
    if (!list.length) return null;
    const shown = allNights ? list : list.slice(0, 14);
    return card(head('Every night', 'Click a night to see it above.', list.length > 14 ? h('button', { type: 'button', class: 'secondary', onclick: () => { allNights = !allNights; render(); } }, allNights ? 'Show fewer' : 'Show all ' + list.length) : null),
      h('table', { class: 'seq-table ls-table', id: 'listenNights', style: 'max-width:520px;margin-top:.75rem' },
        h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, 'Night'), h('th', { class: 'num' }, 'Phones'), h('th', { class: 'num', title: 'Most phones listening at the same time' }, 'Most at once'))),
        h('tbody', null, shown.map((n) => h('tr', null, h('td', null, h('button', { type: 'button', class: 'vctl-link', onclick: () => { goNight(n.night); root().scrollIntoView({ block: 'start' }); } }, dayText(n.night, { year: 'numeric' }))),
          h('td', { class: 'num' }, n.phones), h('td', { class: 'num' }, n.peak))))),
      h('p', { class: 'ls-sub ls-note' }, 'Kept for good, so you can compare seasons. Only the phone’s make and model, its browser and when it listened are stored, nothing about who it was. Phones signed in to this admin aren’t counted.'));
  }

  const root = () => document.getElementById('listenRoot');
  function render() {
    const r = root();
    if (!r) return;
    css();
    built = r;
    if (!data) { r.replaceChildren(card(h('p', { class: 'ls-sub' }, failed ? 'Couldn’t load the listeners. Trying again in a moment.' : 'Loading…'))); return; }
    // Polling redraws the page: leave an open list or a tooltip alone, and keep the focus.
    const f = document.activeElement;
    const keep = f && r.contains(f) ? (f.id ? '#' + f.id : f.dataset.phone ? '[data-phone="' + f.dataset.phone + '"]' : f.dataset.song ? '[data-song="' + f.dataset.song + '"]' : null) : null;
    r.replaceChildren(...[headCard(), nowCard(), chartCard(), soundCards(), deviceCards(), songsCard(), nightsCard()].filter(Boolean));
    if (keep) { const e = r.querySelector(keep); if (e) e.focus({ preventScroll: true }); }
  }
  const busy = () => { const r = root(); return !!r && (r.querySelector('.ls-tip') || (document.activeElement && document.activeElement.tagName === 'SELECT' && r.contains(document.activeElement))); };

  function open() {
    if (timer) return;
    render();
    load(true);
    let n = 0;
    timer = setInterval(() => {
      if (document.hidden || busy() || (data && !data.tonight)) return;
      load(++n % 6 === 0);
    }, POLL_MS);
  }
  function close() { if (timer) { clearInterval(timer); timer = null; } }

  window.SPListeners = { open, close };
})();
