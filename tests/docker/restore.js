'use strict';
// EXPORT=1: print a backup of the running, seeded ShowPilot as if it came from
// another kind of server: its own port, database path, login key and token.
// Otherwise: restore the backup in BACKUP_FILE into this fresh ShowPilot.
const fs = require('fs');
const base = 'http://127.0.0.1:' + (process.env.PORT || 3100);
const json = (body, cookie) => ({ method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie || '' }, body: JSON.stringify(body) });
(async () => {
  if (process.env.EXPORT) {
    const r = await fetch(base + '/api/admin/login', json({ username: 'admin', password: 'kept-password' }));
    const b = await (await fetch(base + '/api/admin/backup/export?coverArt=1', { headers: { cookie: r.headers.get('set-cookie').split(';')[0] } })).json();
    if (!b.secrets || !b.secrets.showToken || !b.secrets.jwtSecret) throw new Error('the backup has no login key and show token');
    if (process.env.NO_CONFIG) {   // from an install without a config.js (Docker, Windows)
      b.configJs = null; b.secrets.showToken = process.env.EXPORT;
      process.stdout.write(JSON.stringify(b));
      return;
    }
    delete b.secrets;   // as made by older versions: only the config.js text
    b.configJs = `module.exports = {\n  // jwtSecret: 'sample-in-a-comment',\n  // showToken: 'sample-in-a-comment',\n  port: 4555,\n  host: '0.0.0.0',\n  dbPath: './elsewhere/other.db',\n  jwtSecret: '${'a1'.repeat(32)}',\n  showToken: '${process.env.EXPORT}',\n};\n`;
    process.stdout.write(JSON.stringify(b));
    return;
  }
  const r = await fetch(base + '/api/setup/restore-from-backup', json({ backup: JSON.parse(fs.readFileSync(process.env.BACKUP_FILE, 'utf8')) }));
  const t = await r.text();
  if (!r.ok) throw new Error(r.status + ' ' + t.slice(0, 300));
  console.log('restored:', t.slice(0, 300));
})().catch(e => { console.error('RESTORE FAILED', e.message); process.exit(1); });
