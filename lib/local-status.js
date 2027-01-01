// ============================================================
// ShowPilot — status for the ShowPilot icon (v0.33.291-beta.8+)
// ============================================================
// The Windows and Mac installs have an icon next to the clock / in the menu
// bar (windows/manager, mac/manager) that starts, stops and restarts
// ShowPilot. It asks here how things are going, without signing in, so this
// answers only programs on the same computer: not a web page (browsers send
// Origin or Sec-Fetch-Site), and not a visitor who comes in through a tunnel
// or proxy running here (those add their own headers and a public Host).
// ============================================================
'use strict';
const { version } = require('../package.json');
const FORWARDED = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'via', 'origin', 'referer', 'sec-fetch-site'];

function fromHere(req) {
  const ip = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  return (ip === '127.0.0.1' || ip === '::1') && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host || '') && !FORWARDED.some((h) => req.headers[h]);
}

function handler(req, res) {
  if (!fromHere(req)) return res.status(404).json({ error: 'Not found' });
  const { db, getConfig, getNowPlaying } = require('./db');
  const cfg = getConfig();
  const seen = Date.parse(cfg.plugin_last_seen_at || '');
  const np = getNowPlaying();
  // This is what makes the icon ask before it stops ShowPilot, so when in
  // doubt a song is playing. Not when the show player has been gone a while.
  const gone = Number.isFinite(seen) && Date.now() - seen > 10 * 60 * 1000;
  const name = (!gone && np && np.sequence_name) || '';
  const song = name && db.prepare('SELECT display_name FROM sequences WHERE name = ?').get(name);
  res.set('Cache-Control', 'no-store').json({
    app: 'showpilot', version,
    playing: name ? (song && song.display_name) || name : '',
    tunnel: require('./cloudflared').tunnelState(),      // 'off' | 'connecting' | 'connected'
    addresses: require('./setup').homeUrls(),
  });
}

module.exports = { handler, fromHere };
