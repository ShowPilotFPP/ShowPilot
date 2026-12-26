// ============================================================
// Tells the maintainer about a new support report
// ============================================================
// Posts a small JSON message to a webhook (Home Assistant or anything else
// that takes one). The address is the only line of DATA_DIR/support-webhook.txt,
// which is read for every report, so changing it needs no restart. No file:
// nothing is sent. The address is a secret: never log it or commit it.
//
//   { ref, product, version, message (first 300 characters), hasEmail, unread }
//
// Never the bundle or the email address. A failed try is repeated after 1 and
// 10 minutes; the report itself is already saved either way.
//
// Test it:  node support-notify.js
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'support-webhook.txt');
const RETRY_MS = [60 * 1000, 10 * 60 * 1000];

function address() {
  try {
    const u = new URL(fs.readFileSync(FILE, 'utf8').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch (_) { return null; }
}

async function send(body) {
  const url = address();
  if (!url) return { skipped: true };
  try {
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    return r.ok ? { ok: true } : { error: `HTTP ${r.status}` };
  } catch (e) {
    return { error: (e.cause && e.cause.code) || e.name || 'failed' };   // not e.message: it can hold the address
  }
}

async function notify(body, tries = 0) {
  const r = await send(body);
  if (!r.error) return;
  const wait = RETRY_MS[tries];
  console.warn(`[support] couldn't send the notification for ${body.ref} (${r.error})${wait ? '; trying again later' : ''}`);
  if (wait) setTimeout(() => notify(body, tries + 1), wait).unref();
}

module.exports = { notify };

if (require.main === module) {
  send({ ref: 'SP-TEST', product: 'Test', version: '', message: 'This is a test. Support notifications work.', hasEmail: false, unread: 0 })
    .then((r) => {
      console.log(r.ok ? 'Sent. It should be on your phone in a few seconds.' : r.skipped ? `No webhook address found in ${FILE}` : `Not sent: ${r.error}`);
      process.exitCode = r.ok ? 0 : 1;
    });
}
