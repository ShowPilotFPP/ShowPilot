'use strict';
// Runs inside the OLD image, in /app (node - < seed.js): fills a fresh
// ShowPilot the way an owner would, so check.sh can prove it all survives.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createRequire } = require('module');
const need = createRequire(path.join(process.cwd(), 'server.js'));
const base = 'http://127.0.0.1:' + (process.env.PORT || 3100);
let cookie = '';
async function api(method, url, body, type) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(base + url, { method, headers: { cookie, 'content-type': type || 'application/json' }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${text.slice(0, 200)}`);
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  return text ? JSON.parse(text) : null;
}
(async () => {
  await api('POST', '/api/admin/login', { username: 'admin', password: 'admin', rememberMe: true });
  await api('POST', '/api/admin/change-password', { currentPassword: 'admin', newPassword: 'kept-password' });
  await api('PUT', '/api/admin/config', { show_name: 'Docker Move Test ❄ Show' });
  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), crypto.randomBytes(200)]);
  let covers = 0;
  for (let i = 1; i <= 25; i++) {
    const { id } = await api('POST', '/api/admin/sequences', { name: 'Song ' + i, display_name: 'Song № ' + i, artist: 'Artist ' + i, category: i % 2 ? 'Classics' : 'Kids', duration_seconds: 100 + i });
    // The old image can be from before cover uploads (a fork's :latest): no covers then.
    if (i <= 3) await api('POST', `/api/admin/sequences/${id}/cover-upload`, png, 'image/png').then(() => covers++, e => { if (!/cover-upload: 404 /.test(e.message)) throw e; });
  }
  const audio = need('./lib/audio-cache');
  for (let i = 1; i <= 3; i++) {
    const buf = crypto.randomBytes(300000);
    audio.storeUploadedFile(buf, crypto.createHash('sha256').update(buf).digest('hex'), `Song ${i}.mp3`, 'audio/mpeg');
  }
  if (process.env.SEED_VOICE) {
    const tts = need('./lib/tts-engines');
    await tts.installKokoro('standard');
    while (tts.kokoroStatus().install.running) await new Promise(r => setTimeout(r, 1000));
    if (!tts.kokoroStatus().ready) throw new Error('voice install: ' + tts.kokoroStatus().install.error);
    const out = path.join(process.cwd(), 'data', 'seed-voice.wav');
    console.log('old image voice engine:', (await tts.synthesize('kokoro', 'Welcome to the show.', {}, out)).engine);
    fs.rmSync(out, { force: true });
  }
  console.log(`seeded: 25 songs, ${covers || 'no'} covers${covers ? '' : ' (this version can\'t upload them)'}, 3 audio files, a changed password and show name`);
  process.exit(0);
})().catch(e => { console.error('SEED FAILED', e); process.exit(1); });
