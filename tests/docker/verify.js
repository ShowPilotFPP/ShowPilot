'use strict';
// Runs in /app of the running image after the move: the owner can sign in with
// their own password and the songs are there.
const base = 'http://127.0.0.1:' + (process.env.PORT || 3100);
(async () => {
  const r = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'kept-password', rememberMe: true }) });
  if (!r.ok) throw new Error('sign-in failed: ' + r.status);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const get = async u => { const x = await fetch(base + u, { headers: { cookie } }); if (!x.ok) throw new Error(u + ': ' + x.status); return x; };
  const s = await (await get('/api/admin/sequences')).json();
  const n = JSON.stringify(s).match(/"name":"Song \d+"/g) || [];
  if (n.length !== 25) throw new Error('expected 25 songs, got ' + n.length);
  if (!(await (await get('/api/admin/config')).text()).includes('Docker Move Test')) throw new Error('show name is gone');
  await get('/'); await get('/admin/');
  if (process.env.EXPECT_TOKEN) {
    const t = await fetch(base + '/api/plugin/health', { headers: { authorization: 'Bearer ' + process.env.EXPECT_TOKEN } });
    if (!t.ok) throw new Error('the restored show token is refused: ' + t.status);
    console.log('restored show token: ok');
  }
  console.log('sign-in, 25 songs, show name, viewer page and admin page: ok');
})().catch(e => { console.error('VERIFY FAILED', e.message); process.exit(1); });
