#!/usr/bin/env node
// Connecting a show player (lib/pairing.js), against a throwaway ShowPilot.
//   node tests/pairing.js
'use strict';
const assert = require('assert');
const { startShowPilot } = require('./lib/harness');
(async () => {
  const sp = await startShowPilot();
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(sp.base + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const admin = (m, p, b) => call(m, '/api/admin/pairing' + p, b, { cookie: 'showpilot_session=' + sp.adminToken });
  const ok = (name) => console.log('ok  ', name);
  try {
    let r = await call('GET', '/api/pair/hello');
    assert.equal(r.status, 200); assert.equal(r.body.product, 'showpilot'); assert(!JSON.stringify(r.body).includes(sp.showToken));
    ok('says hello on the local network');
    for (const h of [{ 'cf-connecting-ip': '192.168.1.5' }, { 'x-forwarded-for': '10.0.0.1' }]) for (const [m, p] of [['GET', 'hello'], ['POST', 'request'], ['POST', 'status']]) assert.equal((await call(m, '/api/pair/' + p, m === 'POST' ? {} : undefined, h)).status, 403);
    ok('refuses to be found or asked through a tunnel or proxy');
    assert.equal((await call('GET', '/api/admin/pairing')).status, 401); assert.equal((await call('POST', '/api/admin/pairing/code')).status, 401);
    ok('admin side needs a sign-in');

    let q = (await call('POST', '/api/pair/request', { name: 'FPP main', version: '0.14.48' })).body;
    assert.match(q.number, /^\d{4}$/);
    assert.deepEqual((await call('POST', '/api/pair/status', q)).body, { state: 'waiting' });
    let s = (await admin('GET', '')).body;
    assert.equal(s.requests.length, 1); assert.equal(s.requests[0].number, q.number); assert(!JSON.stringify(s).includes(q.secret));
    ok('asking shows up for the admin with the same number');
    assert.equal((await admin('POST', `/requests/${q.id}/approve`)).status, 200);
    assert.deepEqual((await call('POST', '/api/pair/status', { id: q.id, secret: 'guess' })).body, { state: 'gone' });
    assert.deepEqual((await call('POST', '/api/pair/status', q)).body, { state: 'approved', showToken: sp.showToken });
    assert.deepEqual((await call('POST', '/api/pair/status', q)).body, { state: 'gone' });
    ok('approved: the asker gets the token once, nobody else does');
    q = (await call('POST', '/api/pair/request', { name: 'Stranger' })).body;
    await admin('POST', `/requests/${q.id}/deny`);
    assert.deepEqual((await call('POST', '/api/pair/status', q)).body, { state: 'denied' });
    assert.equal((await admin('POST', `/requests/${q.id}/approve`)).status, 404);
    ok('denied: no token');

    assert.equal((await call('POST', '/api/pair/code', { code: 'AAAA-AAAA' })).body.code, 'no_code');
    let c = (await admin('POST', '/code')).body.code.value;
    assert.match(c, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    r = await call('POST', '/api/pair/code', { code: ' ' + c.toLowerCase().replace('-', ' '), name: 'FPP' }, { 'x-forwarded-for': '203.0.113.9' });
    assert.equal(r.body.showToken, sp.showToken);
    assert.equal((await call('POST', '/api/pair/code', { code: c })).body.code, 'no_code');
    assert.equal((await admin('GET', '')).body.code.usedBy, 'FPP');
    ok('a code works once, however it is typed, from anywhere');
    c = (await admin('POST', '/code')).body.code.value;
    for (let i = 0; i < 5; i++) r = await call('POST', '/api/pair/code', { code: '22222222' });
    assert.equal(r.body.code, 'cancelled'); assert.equal((await call('POST', '/api/pair/code', { code: c })).body.code, 'no_code');
    ok('five wrong tries cancel the code');
    for (let i = 0; i < 12; i++) r = await call('POST', '/api/pair/request', { name: 'n' + i });
    assert.equal(r.status, 429);
    ok('floods are stopped');
    console.log('ALL PASSED');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { await (sp.stop || sp.close).call(sp); }
})();
