// Checks lib/player-address.js. Run: node tests/player-address.js
const assert = require('assert');
const http = require('http');
process.env.NODE_ENV = 'test';
const { addressFor, isPrivateLanIp, lastTry } = require('../lib/player-address');

for (const ip of ['10.0.0.1', '192.168.1.247', '172.16.0.1', '172.31.255.1', '169.254.1.1']) assert(isPrivateLanIp(ip), ip);
for (const ip of ['8.8.8.8', '172.32.0.1', '169.254.169.254', '127.0.0.1', '192.168.1.999', '192.168.1.1.evil.com', '::1', '', null, 5, {}]) assert(!isPrivateLanIp(ip), String(ip));

(async () => {
  let asked = 0, body = { ok: true, wsClients: 0 };
  const srv = http.createServer((q, s) => { asked++; if (!body) { s.writeHead(302, { location: 'http://127.0.0.1/' }); return s.end(); } s.end(JSON.stringify(body)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.SHOWPILOT_TEST_LAN = '192.168.1.20=' + srv.address().port;
  const ask = (source, claimed, now) => { let found = null; const got = addressFor({ source, claimed }, (ip) => { found = ip; }, now); return new Promise((r) => setTimeout(() => r([got, found]), 120)); };

  // As before, without a claimed address or when both agree: no questions asked.
  assert.deepStrictEqual(await ask('192.168.1.5'), ['192.168.1.5', null]);
  assert.deepStrictEqual(await ask('192.168.1.5', '192.168.1.5'), ['192.168.1.5', null]);
  assert.deepStrictEqual(await ask('8.8.8.8'), [null, null]);
  assert.strictEqual(asked, 0);

  // Through a tunnel: found once it answers, then remembered.
  assert.deepStrictEqual(await ask('8.8.8.8', '192.168.1.20'), [null, '192.168.1.20']);
  const n = asked;
  assert.deepStrictEqual(await ask('8.8.8.8', '192.168.1.20'), ['192.168.1.20', null]);
  assert.strictEqual(asked, n);
  // From this machine (a local proxy).
  assert.deepStrictEqual(await ask(null, '192.168.1.20'), ['192.168.1.20', null]);
  // A proxy on the network, such as Docker's own address: the real one wins.
  assert.deepStrictEqual(await ask('172.17.0.1', '192.168.1.20'), [null, '192.168.1.20']);
  // Two networks, and the show player answers where it checks in from.
  assert.deepStrictEqual(await ask('192.168.1.20', '10.0.0.7'), [null, '192.168.1.20']);
  // Neither answers: a private address it comes from, as before.
  assert.deepStrictEqual(await ask('192.168.1.6', '10.0.0.7'), [null, null]);
  assert.deepStrictEqual(await ask('192.168.1.6', '10.0.0.7'), ['192.168.1.6', null]);
  // What the admin page says about it.
  assert.deepStrictEqual(lastTry(), { address: '10.0.0.7', result: 'timeout', addresses: ['10.0.0.7'] });
  await ask('8.8.8.8', '192.168.1.20'); assert.strictEqual(lastTry().address, '192.168.1.20');
  await ask('8.8.8.8'); assert.deepStrictEqual(lastTry(), { address: '', result: 'none', addresses: [] });
  // On two networks: whichever this server can reach, in any order.
  assert.deepStrictEqual(await ask('8.8.4.4', ['192.168.20.130', '192.168.1.20']), [null, '192.168.1.20']);
  assert.deepStrictEqual(lastTry(), { address: '192.168.1.20', result: 'found', addresses: ['192.168.20.130', '192.168.1.20'] });
  assert.deepStrictEqual(await ask('8.8.4.4', ['192.168.1.20', '192.168.20.130']), [null, '192.168.1.20']);
  // It checks in from one of its own addresses, and answers there.
  assert.deepStrictEqual(await ask('192.168.1.20', ['192.168.20.130', '192.168.1.20']), [null, '192.168.1.20']);
  assert.deepStrictEqual(await ask('192.168.1.20', ['192.168.1.20']), ['192.168.1.20', null]);
  assert.deepStrictEqual(await ask('8.8.4.4', ['8.8.8.8', { a: 1 }, null]), [null, null]);
  // Never a public or odd address, whoever claims it.
  const before = asked;
  for (const bad of ['8.8.8.8', '127.0.0.1', '169.254.169.254', 'evil.com', { a: 1 }, ['10.0.0.1']]) assert.deepStrictEqual(await ask('9.9.9.9', bad), [null, null]);
  assert.strictEqual(asked, before);
  // Something else answering there isn't a show player.
  for (const b of [{ ok: true }, [], 'x', null]) { body = b; process.env.SHOWPILOT_TEST_LAN = '10.1.1.' + (++asked % 250) + '=' + srv.address().port; const ip = process.env.SHOWPILOT_TEST_LAN.split('=')[0]; assert.deepStrictEqual(await ask('8.8.8.8', ip), [null, null]); }
  console.log('ALL PASSED'); process.exit();
})().catch((e) => { console.error(e); process.exit(1); });
