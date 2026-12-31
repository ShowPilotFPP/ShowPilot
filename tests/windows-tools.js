// Checks, on the installed Windows or Mac version, that everything the features need
// really runs: ffmpeg, cloudflared, the voices and the lyrics engine.
//   "C:\Program Files\ShowPilot\runtime\node.exe" tests\windows-tools.js "C:\Program Files\ShowPilot\versions\app"
//   sudo -u _showpilot /Library/ShowPilot/runtime/bin/node tests/windows-tools.js /Library/ShowPilot/versions/app
// Run with the installed Node (ffmpeg is found next to it). Downloads the
// real engines, about 1 GB. Used by .github/workflows/windows.yml and mac.yml.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const app = path.resolve(process.argv[2]);
process.chdir(app);
process.env.SHOWPILOT_LAUNCHER = '1';
process.env.SHOWPILOT_ROOT = path.dirname(app);
const lib = (n) => require(path.join(app, 'lib', n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAC = process.platform === 'darwin';
let failed = 0;
async function check(name, fn) {
  const t = Date.now();
  try { const r = await fn(); console.log('✓', name, r ? '· ' + r : '', `(${Math.round((Date.now() - t) / 1000)}s)`); } catch (e) { failed++; console.log('✗', name, '·', e.stack || e); }
}
const must = (ok, why) => { if (!ok) throw new Error(why); };
async function installed(status, start) {
  await start();
  for (let i = 0; i < 900; i++) { const s = status(); if (!s.running) { must(!s.error, s.error); return; } await sleep(1000); }
  throw new Error('the download did not finish');
}

(async () => {
  const wav = path.join(os.tmpdir(), 'showpilot-voice.wav');
  await check('ffmpeg from the installer', async () => {
    const t = await lib('audio-normalizer').checkTools();
    must(t.ok, JSON.stringify(t));
    must(path.isAbsolute(lib('ffmpeg-path').FFMPEG), 'not the bundled one');
    const none = Object.keys(t.encoders).filter((e) => !t.encoders[e]);
    return t.version + ', limiter ' + t.alimiter + ', speakers ' + t.speakers + (none.length ? ', CAN\'T WRITE ' + none.join(' ') : ', writes every format');
  });
  // Setup may only offer the admin page once it opens (the workflow keeps the setup logs).
  if (!MAC && process.env.RUNNER_TEMP) await check('setup waited until ShowPilot answered', async () => {
    const said = ['setup1.log', 'setup2.log'].map((f) => {
      const log = fs.readFileSync(path.join(process.env.RUNNER_TEMP, f), 'utf8').split(/\r?\n/);
      const at = (re) => log.find((l) => re.test(l)) || '';
      const started = at(/ShowPilotService\.exe start -> 0/), ready = at(/--wait \d+ -> /);
      must(/-> 0$/.test(ready.trim()), f + ': ' + (ready || 'did not wait'));
      return started.slice(11, 19) + ' started, ' + ready.slice(11, 19) + ' ready';
    });
    return said.join('; ');
  });
  // The Mac installer doesn't bring cloudflared: the page's Install button does.
  if (MAC) await check('cloudflared from the Install button', async () => { const r = await lib('cloudflared').install(); must(r.ok, r.error); return (await lib('cloudflared').getStatus()).version; });
  else await check('cloudflared from its installer', async () => {
    const s = await lib('cloudflared').getStatus();
    must(s.installed && s.supported && s.version, JSON.stringify(s));
    return s.version;
  });
  await check('cloudflared runs with a saved token (a made-up one, so it must be refused)', async () => {
    const cf = lib('cloudflared');
    const r = await cf.setToken('not-a-real-token-not-a-real-token');
    must(r.ok, r.error);
    await sleep(4000);
    const log = cf.recentLogs(100);
    await cf.uninstall();
    must(/token is not valid/i.test(log), log);
  });
  if (!MAC) await check('cloudflared downloaded by the Install button\'s code', async () => {
    const cf = lib('cloudflared');
    const exe = path.join(app, 'data', 'bin', 'cloudflared.exe');
    const src = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((d) => path.join(d, 'cloudflared')).find((d) => fs.existsSync(d));
    fs.renameSync(src, src + '-off');
    try {
      must(!(await cf.getStatus()).installed, 'still found');
      const r = await cf.install(); must(r.ok, r.error);
      const s = await cf.getStatus(); must(s.version && fs.existsSync(exe), JSON.stringify(s));
    } finally { fs.renameSync(src + '-off', src); await cf.uninstall(); }
  });
  await check('free voices: install and speak', async () => {
    const tts = lib('tts-engines');
    await installed(() => tts.kokoroStatus().install, () => tts.installKokoro('standard'));
    await tts.synthesize('kokoro', 'Merry Christmas everyone. Thank you for coming to see the lights tonight.', { voice: 'af_heart', speed: 1 }, wav);
    must(fs.statSync(wav).size > 50000, 'no sound');
  });
  await check('lyrics engine: install, and time a spoken line', async () => {
    const al = lib('auto-lyrics');
    must(!al.status().blocker, al.status().blocker);
    await installed(() => al.status().install, () => al.installEngine());
    must(al.status().installed, JSON.stringify(al.status().install));
    const { spawnSync } = require('child_process');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-lyr-'));
    const D = path.join(app, 'data', 'auto-lyrics');
    const job = path.join(dir, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ audioFile: wav, audioHash: 'windows-test', text: 'Merry Christmas everyone\nThank you for coming to see the lights tonight', engineDir: path.join(D, 'engine'), modelDir: path.join(D, 'models'), cacheDir: dir, vocalModel: path.join(D, 'models', 'Kim_Vocal_2.onnx'), whisperModel: al.whisper().model, whisperDtype: al.whisper().dtype, ffmpeg: lib('ffmpeg-path').FFMPEG, anchors: null }));
    let last = '';
    for (const step of ['vocals', 'hear', 'match']) {
      const r = spawnSync(process.execPath, [path.join(app, 'lib', 'auto-lyrics-worker.js'), job, step], { encoding: 'utf8', timeout: 600000, maxBuffer: 1e8 });
      last = r.stdout;
      must(r.status === 0 && !/"error"/.test(r.stdout), step + ': ' + r.status + ' ' + (r.stdout + r.stderr).slice(-1500));
    }
    must(/"done"/.test(last), last.slice(-800));
    return al.whisper().model;
  });
  console.log(failed ? failed + ' failed' : 'all good');
  process.exit(failed ? 1 : 0);
})();
