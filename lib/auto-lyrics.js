'use strict';
// ============================================================
// Automatic lyric timing (v0.33.290-beta.25+, experimental)
// ============================================================
// Paste a song's lyrics; ShowPilot listens to the song and times every
// word. The heavy work is lib/auto-lyrics-worker.js in its own process.
//
// It's an add-on: nothing is downloaded until the owner asks. Then
//   data/auto-lyrics/engine   npm packages (transformers.js, onnxruntime-node, fft.js)
//   data/auto-lyrics/models   the vocal model (from the UVR model repo on GitHub)
//                             and Whisper (from Hugging Face, on the first job)
//   data/auto-lyrics/cache    per song (audio hash): vocals at 16 kHz and the
//                             heard words, so new words for a song line up fast
//
// Needs ffmpeg and a glibc Linux/macOS/Windows build of onnxruntime-node:
// Alpine (ShowPilot's Docker image before it moved to Debian) can't run it,
// so it says so instead.
// One job at a time; the result is shown for review and saved as the song's
// "Auto-timed" lyric track (lib/lyrics.js addTrack).
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const DATA = path.join(__dirname, '..', 'data', 'auto-lyrics');
const ENGINE = path.join(DATA, 'engine');
const MODELS = path.join(DATA, 'models');
const CACHE = path.join(DATA, 'cache');
const NPM_CACHE = path.join(DATA, 'tmp', 'npm-cache');
const TMP = path.join(DATA, 'tmp');
// The versions tested together (onnxruntime-node pinned to the one
// transformers.js uses, so only one copy loads).
const PACKAGES = { '@huggingface/transformers': '4.3.2', 'onnxruntime-node': '1.30.0', 'fft.js': '4.0.4' };
const VOCAL_MODEL = { file: 'Kim_Vocal_2.onnx', url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/Kim_Vocal_2.onnx', bytes: 66759214 };
// Whisper by the server's memory (measured, one step at a time on a 2½-min
// song): vocal separation peaks ~1.5 GB, listening ~2.2 GB with small.en and
// ~1.0 GB with base.en. small.en is clearly better (79% vs 59% of words
// within 0.3 s of hand-made timing), so it's used when there's room.
const MODELS_BY_MEMORY = [
  { minMb: 2900, model: 'onnx-community/whisper-small.en_timestamped', dtype: 'q8', label: 'accurate' },
  { minMb: 1900, model: 'onnx-community/whisper-base.en_timestamped', dtype: 'q8', label: 'light' },
];
const os = require('os');
function totalMb() { return Math.round(os.totalmem() / 1048576); }
// The owner's choice (beta.52): 'accurate' (small.en, when there's memory
// for it) or 'fast' (base.en: listening takes under half the time).
const CHOICE_FILE = path.join(DATA, 'choice.json');
function speedChoice() { try { return JSON.parse(fs.readFileSync(CHOICE_FILE, 'utf8')).speed === 'fast' ? 'fast' : 'accurate'; } catch (_) { return 'accurate'; } }
function setSpeed(v) {
  if (job && !job.finishedAt) return { error: 'Wait for the song being timed to finish first.' };
  if (install.running) return { error: 'The engine is still downloading.' };
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(CHOICE_FILE, JSON.stringify({ speed: v === 'fast' ? 'fast' : 'accurate' }));
  return status();
}
function whisper() {
  const fits = MODELS_BY_MEMORY.find(m => totalMb() >= m.minMb) || MODELS_BY_MEMORY[0];
  return speedChoice() === 'fast' ? MODELS_BY_MEMORY[MODELS_BY_MEMORY.length - 1] : fits;
}
// The CPUs ShowPilot may use (a container's limit counts), as the worker
// works it out for its threads.
function cpuCount() {
  let n = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  try {
    const [q, per] = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/);
    if (q !== 'max' && Number(per) > 0) n = Math.min(n, Math.max(1, Math.floor(Number(q) / Number(per))));
  } catch (_) {}
  return Math.max(1, n);
}
const WHISPER = MODELS_BY_MEMORY[0];
const SIZE_NOTE = 'about 650 MB';
// Memory one step needs at most (measured on a 2½-minute song), and so what
// a server must have to try. Below it, it says so instead of letting the
// system stop ShowPilot.
const NEED_MB_TEXT = '2 GB';

let install = { running: false, stage: '', progress: null, error: '' };
let job = null;        // { id, sequence, stage, progress, error, result, startedAt, proc }
// The last job is kept on disk (beta.29), so a result that's waiting to be
// checked and saved, and the pasted lyrics, survive a restart or an update.
const JOB_FILE = path.join(DATA, 'last-job.json');
function keepJob() {
  if (!job) { try { fs.unlinkSync(JOB_FILE); } catch (_) {} return; }
  try {
    fs.mkdirSync(DATA, { recursive: true });
    const { proc, ...plain } = job;
    fs.writeFileSync(JOB_FILE + '.part', JSON.stringify(plain));
    fs.renameSync(JOB_FILE + '.part', JOB_FILE);
  } catch (_) { /* best effort */ }
}
try {
  const saved = JSON.parse(fs.readFileSync(JOB_FILE, 'utf8'));
  if (saved && saved.id) {
    job = saved;
    // It was still running when ShowPilot stopped: say so. Starting again is
    // quick for whatever steps had finished (they're cached).
    if (!job.finishedAt) { job.finishedAt = Date.now(); job.error = 'ShowPilot restarted while this was running. Press Time these lyrics to carry on; the parts already done are kept.'; }
  }
} catch (_) { job = null; }

function ffmpegPath() {
  const { FFMPEG } = require('./ffmpeg-path');
  const r = spawnSync(FFMPEG, ['-version'], { timeout: 5000, windowsHide: true });
  return r.status === 0 ? FFMPEG : null;
}
// The speech engine's Windows files are built with Visual C++ and don't bring
// its runtime along. The newest file it asks for tells a current one from an
// old one. The installer sets it up; other systems don't need it.
function vcRuntime() {
  if (process.platform !== 'win32') return true;
  const dir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  return ['vcruntime140_1.dll', 'msvcp140_atomic_wait.dll'].every((f) => fs.existsSync(path.join(dir, f)));
}
// Test servers (NODE_ENV=test) with data/auto-lyrics/test-engine.json act as
// if the engine were installed; their jobs use a seeded cache, so the worker
// skips separation and Whisper and the rest (matching, saving) runs for real.
function testEngine() { return process.env.NODE_ENV === 'test' && fs.existsSync(path.join(DATA, 'test-engine.json')); }
// How to give it more memory. In Docker the number we see is what Docker's own
// Linux machine has, which on Docker Desktop is a setting, not the PC's memory.
function memoryHint() {
  if (require('./process-supervisor').detectSupervisor() === 'docker') return 'On Docker Desktop, this is a limit in Docker, not your computer’s memory: open Settings → Resources and set Memory to 4 GB. If there’s no slider there (Windows with WSL), put memory=4GB under [wsl2] in the .wslconfig file in your user folder, quit Docker Desktop, run wsl --shutdown and start it again. Then reload this page.';
  return 'For a Proxmox container, raise its Memory to 2 GB or more (3 GB or more for the more accurate listening) and reload this page.';
}
// Why it can't run here, or '' when it can.
function blocker() {
  if (testEngine()) return '';
  if (process.platform === 'linux') {
    const rep = process.report && process.report.getReport ? process.report.getReport() : null;
    if (rep && rep.header && !rep.header.glibcVersionRuntime) return 'This ShowPilot runs on Alpine Linux, and the speech engine needs a regular Linux. If you use ShowPilot’s Docker image, pull the newest one. Otherwise it works on a Raspberry Pi OS, Debian, Ubuntu or similar install.';
  }
  if (!['x64', 'arm64'].includes(process.arch)) return 'The speech engine needs a 64-bit system (this one is ' + process.arch + ').';
  if (totalMb() < MODELS_BY_MEMORY[MODELS_BY_MEMORY.length - 1].minMb) return 'This needs a server with at least 2 GB of memory (this one has ' + (Math.round(totalMb() / 102.4) / 10) + ' GB): separating the vocals alone takes about 1.5 GB. ' + memoryHint();
  if (!ffmpegPath()) return 'ShowPilot needs ffmpeg for this. ' + require('./ffmpeg-path').installHint();
  if (!vcRuntime()) return 'The speech engine needs Microsoft’s Visual C++ runtime, which this PC doesn’t have. ' + (require('./ffmpeg-path').fromInstaller() ? require('./ffmpeg-path').INSTALLER_HINT : 'Install “Visual C++ Redistributable (x64)” from Microsoft and reload this page.');
  return '';
}
function installed() {
  if (testEngine()) return true;
  try {
    for (const p of Object.keys(PACKAGES)) if (!fs.existsSync(path.join(ENGINE, 'node_modules', p, 'package.json'))) return false;
    const m = path.join(MODELS, VOCAL_MODEL.file);
    return fs.existsSync(m) && fs.statSync(m).size === VOCAL_MODEL.bytes && whisperReady(whisper().model);
  } catch (_) { return false; }
}
function diskUse() {
  let total = 0;
  const walk = (d) => { let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; } for (const e of list) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { try { total += fs.statSync(f).size; } catch (_) {} } } };
  walk(DATA);
  return total;
}
function publicJob(j) {
  if (!j) return null;
  return { id: j.id, sequence: j.sequence, text: j.text, source: j.source || null, batch: !!j.batch, saved: j.saved || null, stage: j.stage, progress: j.progress, error: j.error, result: j.result, startedAt: j.startedAt, finishedAt: j.finishedAt || null, timing: j.timing || null, stageAt: j.stageAt || null, model: j.model || null };
}
function status() {
  const w = whisper();
  const inst = installed();
  return { blocker: blocker(), installed: inst, install: { ...install }, sizeNote: SIZE_NOTE, space: inst ? spaceProblem(SPACE.job) : spaceProblem(spaceNeeded()), spaceNeeded: inst ? null : spaceNeeded(), freeBytes: freeBytes(), diskBytes: diskUse(), job: publicJob(job), memoryMb: totalMb(), listening: w.label, speed: speedChoice(), canAccurate: totalMb() >= MODELS_BY_MEMORY[0].minMb, cpus: cpuCount() };
}

// The speech model's files, fetched while the engine downloads (beta.33) so
// a song never has to download anything while it's being timed. They go
// where the speech engine looks for them: <models>/<model>/<file>.
const WHISPER_FILES = ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'];
function whisperFile(model, f) { return path.join(MODELS, model, ...f.split('/')); }
function whisperReady(model) { return WHISPER_FILES.every(f => { try { return fs.statSync(whisperFile(model, f)).size > 0; } catch (_) { return false; } }); }

// A plain-English reason a download didn't work, naming the site, instead of
// Node's bare "fetch failed".
function netError(e, url) {
  let host = ''; try { host = new URL(url).hostname; } catch (_) {}
  const code = (e && (e.code || (e.cause && e.cause.code))) || '';
  const site = host || 'the download site';
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return `This server couldn’t look up ${site}. Check its internet connection and DNS (an ad blocker such as Pi-hole can block it), then try again.`;
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ERR_PROXY/.test(code)) return `This server couldn’t connect to ${site}. Check its internet connection or firewall, then try again.`;
  if (/CERT|SSL|TLS/i.test(code + ' ' + (e && e.message))) return `This server couldn’t make a secure connection to ${site} (a certificate problem: is something on your network inspecting web traffic?).`;
  if (/HTTP 4\d\d/.test(e && e.message)) return `${site} refused the download (${e.message.replace(/^.*\(|\)$/g, '')}). Try again later.`;
  return `The download from ${site} kept stopping (${(e && (e.code || e.message)) || 'no reason given'}). Check this server's internet connection and try again; it carries on where it left off.`;
}

// One file, carrying on from a partial copy, giving up on a connection that
// goes quiet for a minute.
function downloadOnce(url, dest, onBytes, redirects) {
  return new Promise((resolve, reject) => {
    const part = dest + '.part';
    let have = 0; try { have = fs.statSync(part).size; } catch (_) {}
    const headers = { 'User-Agent': 'ShowPilot' };
    if (have) headers.Range = 'bytes=' + have + '-';
    const req = https.get(url, { headers }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && (redirects || 0) < 6) {
        res.resume();
        return resolve(downloadOnce(new URL(res.headers.location, url).href, dest, onBytes, (redirects || 0) + 1));
      }
      if (res.statusCode === 416) { res.resume(); fs.renameSync(part, dest); return resolve(); }
      if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); const e = new Error('Download failed (HTTP ' + res.statusCode + ')'); e.http = res.statusCode; return reject(e); }
      if (res.statusCode === 200) have = 0;
      const total = (Number(res.headers['content-length']) || 0) + have;
      let got = have;
      if (onBytes) onBytes(got, total);
      const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
      res.on('data', (c) => { got += c.length; if (onBytes) onBytes(got, total); });
      res.pipe(out);
      out.on('finish', () => { out.close(() => { if (total && got < total) return reject(Object.assign(new Error('cut off'), { code: 'ECONNRESET' })); fs.renameSync(part, dest); resolve(); }); });
      out.on('error', reject);
      res.on('error', reject);
      res.on('aborted', () => reject(Object.assign(new Error('cut off'), { code: 'ECONNRESET' })));
    });
    req.setTimeout(60000, () => req.destroy(Object.assign(new Error('no data for a minute'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
  });
}
async function download(url, dest, onBytes) {
  let last;
  for (let attempt = 0; attempt < 5; attempt++) {
    try { return await downloadOnce(url, dest, onBytes); }
    catch (e) {
      last = e;
      if (e.http && e.http >= 400 && e.http < 500 && e.http !== 429) break;
      await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw new Error(netError(last, url));
}
async function downloadWhisper(model, onProgress) {
  const base = 'https://huggingface.co/' + model + '/resolve/main/';
  const sizes = {}, done = {};
  for (const f of WHISPER_FILES) {
    const dest = whisperFile(model, f);
    try { if (fs.statSync(dest).size > 0) continue; } catch (_) {}
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await download(base + f, dest, (got, total) => {
      done[f] = got; sizes[f] = total;
      // The two .onnx files are nearly all of it, so progress follows them.
      const big = WHISPER_FILES.filter(x => x.endsWith('.onnx'));
      const t = big.reduce((a, x) => a + (sizes[x] || 0), 0), g = big.reduce((a, x) => a + (done[x] || 0), 0);
      if (onProgress && t) onProgress(Math.min(1, g / t));
    });
  }
}

// Disk space (beta.34). What each missing piece takes while it's installed,
// measured on Linux x86-64: the engine packages ~480 MB plus npm's download
// copies (kept in our own folder and deleted afterwards), the vocal model
// 67 MB, the speech model 245 MB (small.en) or 80 MB (base.en); and room
// to spare. A song being timed needs a little for its separated vocals.
const MB = 1048576;
const SPACE = { packages: 750 * MB, vocal: 70 * MB, 'onnx-community/whisper-small.en_timestamped': 250 * MB, 'onnx-community/whisper-base.en_timestamped': 85 * MB, spare: 100 * MB, job: 150 * MB };
function freeBytes() {
  if (testEngine()) { try { const t = JSON.parse(fs.readFileSync(path.join(DATA, 'test-engine.json'), 'utf8')); if (t.freeBytes != null) return t.freeBytes; } catch (_) {} }
  let d = DATA;
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  try { const f = fs.statfsSync(d); return f.bavail * f.bsize; } catch (_) { return null; }
}
function packagesReady() { return Object.keys(PACKAGES).every(p => fs.existsSync(path.join(ENGINE, 'node_modules', p, 'package.json'))); }
function partBytes(dir) {
  let n = 0;
  const walk = (d) => { let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; } for (const e of l) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith('.part')) { try { n += fs.statSync(f).size; } catch (_) {} } } };
  walk(dir); return n;
}
// Bytes still to be written for the install; partial downloads count as done.
function spaceNeeded() {
  let n = SPACE.spare;
  if (!packagesReady()) n += SPACE.packages;
  const m = path.join(MODELS, VOCAL_MODEL.file);
  let vocalOk = false; try { vocalOk = fs.statSync(m).size === VOCAL_MODEL.bytes; } catch (_) {}
  if (!vocalOk) n += SPACE.vocal;
  const w = whisper().model;
  if (!whisperReady(w)) n += SPACE[w] || SPACE['onnx-community/whisper-small.en_timestamped'];
  return Math.max(SPACE.spare, n - partBytes(MODELS));
}
function mb(n) { return n >= 1024 * MB ? (n / 1024 / MB).toFixed(1) + ' GB' : Math.round(n / MB) + ' MB'; }
function spaceProblem(need) {
  const free = freeBytes();
  if (free == null || free >= need) return '';
  return `Not enough disk space: this needs about ${mb(need)} free and the disk ShowPilot keeps its data on has ${mb(free)}. Free some space (or give the server a bigger disk) and try again.`;
}

async function installEngine() {
  if (install.running) return status();
  const why = blocker();
  if (why) return Object.assign(status(), { error: why });
  const full = spaceProblem(spaceNeeded());
  if (full) return Object.assign(status(), { error: full });
  install = { running: true, stage: 'packages', progress: null, error: '' };
  (async () => {
    try {
      fs.mkdirSync(ENGINE, { recursive: true });
      fs.mkdirSync(MODELS, { recursive: true });
      fs.writeFileSync(path.join(ENGINE, 'package.json'), JSON.stringify({ name: 'showpilot-auto-lyrics-engine', private: true, dependencies: PACKAGES }, null, 2));
      await new Promise((resolve, reject) => {
        const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const own = require('./windows-update').ownNpm();   // Windows install: the npm that came with ShowPilot
        const p = spawn(own ? own.file : npm, [...(own ? own.args : []), 'install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error', '--cache', NPM_CACHE], { cwd: ENGINE, env: own ? own.env : process.env, windowsHide: true });
        let err = '';
        p.stderr.on('data', (d) => { err += d; if (err.length > 4000) err = err.slice(-4000); });
        p.on('error', (e) => reject(new Error('Couldn’t run npm: ' + e.message)));
        p.on('close', (code) => code === 0 ? resolve() : reject(new Error('npm install failed: ' + err.trim().split('\n').slice(-3).join(' ').slice(0, 300))));
      });
      fs.rmSync(NPM_CACHE, { recursive: true, force: true });
      install.stage = 'vocal model'; install.progress = 0;
      const m = path.join(MODELS, VOCAL_MODEL.file);
      if (!fs.existsSync(m) || fs.statSync(m).size !== VOCAL_MODEL.bytes) await download(VOCAL_MODEL.url, m, (g, t) => { if (t) install.progress = g / t; });
      if (fs.statSync(m).size !== VOCAL_MODEL.bytes) throw new Error('The vocal model didn’t download completely. Try again.');
      install.stage = 'speech model'; install.progress = 0;
      await downloadWhisper(whisper().model, (p) => { install.progress = p; });
      install = { running: false, stage: 'done', progress: 1, error: '' };
    } catch (e) {
      fs.rmSync(NPM_CACHE, { recursive: true, force: true });
      const msg = /ENOSPC|no space left/i.test(String(e.message || e) + ' ' + (e.code || '')) ? 'The disk filled up during the download. Free some space and press Download the engine again; it carries on where it left off.' : String(e.message || e);
      install = { running: false, stage: '', progress: null, error: msg };
    }
  })();
  return status();
}

function removeEngine() {
  if (job && !job.finishedAt) return { error: 'Wait for the song being timed to finish first.' };
  if (batch && batch.running) return { error: 'Stop the batch first.' };
  if (install.running) return { error: 'The engine is still downloading.' };
  fs.rmSync(DATA, { recursive: true, force: true });
  batch = null;
  install = { running: false, stage: '', progress: null, error: '' };
  job = null;
  return status();
}

// The song's audio as a file: ShowPilot's own copy, else from the show player.
async function audioFor(sequence) {
  const { db, getConfig } = require('./db');
  const seq = db.prepare('SELECT name, media_name FROM sequences WHERE name = ? COLLATE NOCASE LIMIT 1').get(String(sequence));
  if (!seq) throw new Error('No such song.');
  let f = null;
  try { f = require('./audio-cache').getCachedFileForSequence(seq.name); } catch (_) { f = null; }
  if (f && f.path && fs.existsSync(f.path)) return { file: f.path, hash: f.hash || hashFile(f.path) };
  const cfg = getConfig();
  if (!seq.media_name || !cfg.plugin_fpp_host) throw new Error('ShowPilot doesn’t have this song’s audio. It gets it when the show player shares audio for Listen on Phone.');
  fs.mkdirSync(TMP, { recursive: true });
  const dest = path.join(TMP, 'song-' + Date.now() + path.extname(seq.media_name || '.mp3'));
  await new Promise((resolve, reject) => {
    const req = require('http').get({ hostname: cfg.plugin_fpp_host, port: cfg.audio_daemon_port || 8090, path: '/audio/' + encodeURIComponent(seq.media_name) }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('The show player didn’t send this song’s audio.')); }
      const out = fs.createWriteStream(dest); res.pipe(out); out.on('finish', resolve); out.on('error', reject);
    });
    req.on('error', () => reject(new Error('Couldn’t reach the show player for the audio.')));
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('The show player took too long to send the audio.')); });
  });
  return { file: dest, hash: hashFile(dest), temp: true };
}
// Tidying (beta.65). The cache holds each song's separated vocals (about
// 11 MB a song) and what Whisper heard, only so a re-try with changed words
// is quick. Once the lyrics are saved they go; at start-up everything goes
// but the song whose result is waiting to be checked, with any leftovers in
// tmp (downloaded song audio, job files), when over an hour old. Also every
// 6 hours, for a server that stays up all season.
function dropCache(hash) {
  if (!hash) return;
  try { for (const f of fs.readdirSync(CACHE)) if (f.startsWith(hash + '.')) fs.rmSync(path.join(CACHE, f), { force: true }); } catch (_) {}
}
function sweep() {
  if (job && !job.finishedAt) return;   // one is being timed right now
  const keep = job && !job.saved && job.audioHash ? job.audioHash + '.' : null;
  // Only what's over an hour old, so nothing that just started is touched.
  const old = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs > 3_600_000; } catch (_) { return false; } };
  try { for (const f of fs.readdirSync(CACHE)) if ((!keep || !f.startsWith(keep)) && old(path.join(CACHE, f))) fs.rmSync(path.join(CACHE, f), { force: true }); } catch (_) {}
  try { for (const f of fs.readdirSync(TMP)) if (/^(song|job)-/.test(f) && old(path.join(TMP, f))) fs.rmSync(path.join(TMP, f), { force: true }); } catch (_) {}
}
function hashFile(f) { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); }

// When a job ends (for the batch to wait on).
const finished = new WeakMap();
// anchors: each pasted line's start time from the lyrics database (beta.41),
// only when the text is exactly what was found (one per non-empty line).
function cleanAnchors(text, anchors) {
  if (!Array.isArray(anchors)) return null;
  const n = String(text || '').split(/\r?\n/).filter(l => l.trim()).length;
  if (anchors.length !== n || !anchors.every(a => a === null || (Number.isFinite(a) && a >= 0 && a < 3.6e6))) return null;
  return anchors.map(a => a === null ? null : Math.round(a));
}
async function start(sequence, text, opts) {
  opts = opts || {};
  const why = blocker();
  if (why) return { error: why };
  if (!installed()) return { error: 'Download the engine first.' };
  const full = spaceProblem(SPACE.job);
  if (full) return { error: full };
  if (job && !job.finishedAt) return { error: 'Another song is being timed. Wait for it, or stop it.' };
  const words = String(text || '').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));
  if (!words.length) return { error: 'Paste the lyrics first.' };
  if (words.length > 3000) return { error: 'That’s too many words for one song.' };
  const id = crypto.randomBytes(6).toString('hex');
  const anchors = cleanAnchors(text, opts.anchors);
  job = { id, sequence: String(sequence), stage: 'audio', progress: null, error: '', result: null, startedAt: Date.now(), stageAt: Date.now(), text: String(text), source: opts.source || null, batch: !!opts.batch, model: whisper().label };
  const mine = job;
  let done; finished.set(mine, new Promise(r => { done = r; }));
  keepJob();
  (async () => {
    let audio = null;
    try {
      audio = await audioFor(sequence);
      mine.audioHash = audio.hash;
      if (job !== mine) return;
      fs.mkdirSync(TMP, { recursive: true });
      const jobFile = path.join(TMP, 'job-' + id + '.json');
      fs.writeFileSync(jobFile, JSON.stringify({
        audioFile: audio.file, audioHash: audio.hash, text: String(text), engineDir: ENGINE, modelDir: MODELS, cacheDir: CACHE,
        vocalModel: path.join(MODELS, VOCAL_MODEL.file), whisperModel: whisper().model, whisperDtype: whisper().dtype, ffmpeg: ffmpegPath() || 'ffmpeg', anchors,
      }));
      // One process per step (vocals, hear, match): each hands all its memory
      // back when it ends, so a small server only ever holds one at a time.
      const runStep = (step) => new Promise((resolve) => {
        const proc = spawn(process.execPath, [path.join(__dirname, 'auto-lyrics-worker.js'), jobFile, step], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        mine.proc = proc;
        let buf = '', errText = '', gotError = '';
        proc.stdout.on('data', (d) => {
          buf += d;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            let m; try { m = JSON.parse(line); } catch (_) { continue; }
            if (m.stage) {
              // How long each stage took (beta.52), to show and to tell slow parts apart.
              if (m.stage !== mine.stage) { const now = Date.now(); mine.timing = mine.timing || {}; if (mine.stage && mine.stageAt) mine.timing[mine.stage] = (mine.timing[mine.stage] || 0) + (now - mine.stageAt); mine.stageAt = now; }
              mine.stage = m.stage; mine.progress = m.progress;
            }
            if (m.maxRssMb) mine.memMb = Math.max(mine.memMb || 0, m.maxRssMb);
            if (m.done) { const now = Date.now(); mine.timing = mine.timing || {}; if (mine.stage && mine.stageAt) mine.timing[mine.stage] = (mine.timing[mine.stage] || 0) + (now - mine.stageAt); mine.stageAt = null; mine.result = m.result; mine.stage = 'done'; mine.progress = 1; }
            if (m.error) gotError = m.error;
          }
        });
        proc.stderr.on('data', (d) => { errText += d; if (errText.length > 4000) errText = errText.slice(-4000); });
        proc.on('close', (code, signal) => {
          mine.proc = null;
          if (code === 0) return resolve(true);
          if (mine.cancelled) mine.error = 'Stopped.';
          else if (gotError && /fetch failed|Could not locate file|Unable to (get|load) model/i.test(gotError)) mine.error = 'The speech model isn’t fully downloaded on this server. Press Download the engine to finish it (it carries on where it left off), then try again.';
          else if (gotError) mine.error = gotError;
          else if (signal === 'SIGKILL') mine.error = 'The server ran out of memory while ' + (step === 'vocals' ? 'separating the vocals' : 'listening for the words') + '. This needs about ' + NEED_MB_TEXT + ' of memory free; give ShowPilot’s server more (for a Proxmox container, raise its Memory) and try again.';
          else mine.error = 'The timing stopped unexpectedly' + (errText ? ': ' + errText.trim().split('\n').pop().slice(0, 200) : '.');
          resolve(false);
        });
      });
      for (const step of ['vocals', 'hear', 'match']) {
        if (mine.cancelled || job !== mine) break;
        if (!(await runStep(step))) break;
      }
      mine.finishedAt = Date.now();
      if (job === mine) keepJob();
      try { fs.unlinkSync(jobFile); } catch (_) {}
      if (audio && audio.temp) { try { fs.unlinkSync(audio.file); } catch (_) {} }
    } catch (e) {
      mine.error = String(e.message || e); mine.finishedAt = Date.now();
      if (job === mine) keepJob();
      if (audio && audio.temp) { try { fs.unlinkSync(audio.file); } catch (_) {} }
    }
    done();
  })();
  return { ok: true, job: publicJob(job) };
}
function cancel() {
  if (!job || job.finishedAt) return { ok: true };
  job.cancelled = true;
  if (job.proc) job.proc.kill();
  else { job.error = 'Stopped.'; job.finishedAt = Date.now(); }
  return { ok: true };
}
// Save the finished job (with the owner's edits to line times, if any) as
// the song's "Auto-timed" track, and show only that track.
function save(id, edits) {
  if (!job || job.id !== id || !job.result) return { error: 'There’s nothing to save. Line the lyrics up again.' };
  const lines = JSON.parse(JSON.stringify(job.result.lines)).filter(l => l.w && l.w.length);
  const drop = new Set();
  if (Array.isArray(edits)) {
    // edits: [{ i, shift, drop }]: move a whole line by shift ms, or leave it out.
    for (const e of edits) {
      const l = lines[Number(e.i)]; const d = Math.round(Number(e.shift) || 0);
      if (l && e.drop) drop.add(l);
      if (!l || !d) continue;
      l.w = l.w.map(([s, e2, w]) => [Math.max(0, s + d), Math.max(0, e2 + d), w]);
      l.s = l.w[0][0]; l.e = l.w[l.w.length - 1][1];
    }
  }
  // Lines the recording doesn't seem to sing (beta.62) are left out unless
  // the owner put them back.
  const back = new Set(Array.isArray(edits) ? edits.filter(e => e && e.drop === false).map(e => Number(e.i)) : []);
  lines.forEach((l, i) => { if (l.cut && !back.has(i)) drop.add(l); });
  const kept = lines.filter(l => !drop.has(l)).sort((a, b) => a.w[0][0] - b.w[0][0]);
  if (!kept.length) return { error: 'Every line is left out.' };
  // A line moved onto the end of the one before it: that one now ends where
  // this one starts (its words squeezed to fit), so lines never overlap.
  for (let i = 1; i < kept.length; i++) {
    const prev = kept[i - 1], start = kept[i].w[0][0];
    const pEnd = prev.w[prev.w.length - 1][1], pStart = prev.w[0][0];
    if (pEnd <= start) continue;
    const room = Math.max(100, start - 50 - pStart), span = Math.max(1, pEnd - pStart), k = room / span;
    prev.w = prev.w.map(([s0, e0, w]) => [Math.round(pStart + (s0 - pStart) * k), Math.round(pStart + (e0 - pStart) * k), w]);
  }
  const words = kept.flatMap(l => l.w).sort((a, b) => a[0] - b[0]);
  const phrases = kept.map(l => [l.w[0][0], l.w[l.w.length - 1][1], l.text]);
  const r = require('./lyrics').addTrack(job.sequence, 'Auto-timed', phrases, words);
  if (r.error) return r;
  job.saved = Date.now();
  keepJob();
  dropCache(job.audioHash);
  return { ok: true, sequence: job.sequence, lines: r.lines };
}

// Find the words online for one song (the Find the words button).
async function findWords(sequence) {
  const { db } = require('./db');
  const seq = db.prepare('SELECT name, display_name, artist, duration_seconds FROM sequences WHERE name = ? COLLATE NOCASE LIMIT 1').get(String(sequence));
  if (!seq) return { error: 'No such song.' };
  try { return await lookUp(seq); } catch (e) { return { error: String(e.message || e) }; }
}
function lookUp(seq) {
  // Tests: a made-up lyrics database in test-engine.json ("lyricsDb": { name: { text, anchors } }).
  if (testEngine()) {
    let t = {}; try { t = JSON.parse(fs.readFileSync(path.join(DATA, 'test-engine.json'), 'utf8')); } catch (_) {}
    const hit = t.lyricsDb && t.lyricsDb[seq.name];
    return Promise.resolve(hit ? { found: true, text: hit.text, anchors: hit.anchors || null, source: { track: seq.display_name || seq.name, artist: seq.artist || '', timed: !!hit.anchors } } : { found: false, tried: [seq.display_name || seq.name] });
  }
  return require('./lyrics-find').find(seq);
}

// ---- Batch (beta.41): find the words and time them, one song after another ----
// Each song: look its words up (lyrics-find.js), time them like a paste, and
// save the result as its Auto-timed track. Songs that weren't found, were
// instrumental or failed are listed with why. Kept on disk, and carried on
// after a restart.
const BATCH_FILE = path.join(DATA, 'batch.json');
let batch = null;      // { items: [{ sequence, title, state, note, lines, heard, words, unheard }], running, startedAt, finishedAt, cancelled }
function keepBatch() {
  try {
    if (!batch) { fs.unlinkSync(BATCH_FILE); return; }
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(BATCH_FILE + '.part', JSON.stringify(batch)); fs.renameSync(BATCH_FILE + '.part', BATCH_FILE);
  } catch (_) { /* best effort */ }
}
try { batch = JSON.parse(fs.readFileSync(BATCH_FILE, 'utf8')); } catch (_) { batch = null; }
function batchStatus() { return { batch, installed: installed(), job: publicJob(job) }; }
function startBatch(sequences) {
  const why = blocker();
  if (why) return { error: why };
  if (!installed()) return { error: 'Download the engine first: open Auto-time on any song.' };
  if (batch && batch.running) return { error: 'A batch is already running.' };
  if (job && !job.finishedAt) return { error: 'A song is being timed. Wait for it, or stop it.' };
  const { db } = require('./db');
  const lyrics = require('./lyrics');
  let rows = db.prepare('SELECT name, display_name FROM sequences WHERE COALESCE(is_psa, 0) = 0 ORDER BY LOWER(COALESCE(NULLIF(display_name, \'\'), name))').all();
  if (Array.isArray(sequences) && sequences.length) { const want = new Set(sequences.map(String)); rows = rows.filter(r => want.has(r.name)); }
  else rows = rows.filter(r => !lyrics.hasLyrics(r.name));
  if (!rows.length) return { error: 'Every song already has lyrics.' };
  batch = { items: rows.slice(0, 300).map(r => ({ sequence: r.name, title: r.display_name || r.name, state: 'waiting', note: '' })), running: true, startedAt: Date.now(), finishedAt: null, cancelled: false };
  keepBatch();
  runBatch();
  return batchStatus();
}
async function runBatch() {
  const mine = batch;
  const { db } = require('./db');
  for (const it of mine.items) {
    if (batch !== mine || mine.cancelled) break;
    if (it.state !== 'waiting') continue;
    it.state = 'finding'; it.note = ''; keepBatch();
    const seq = db.prepare('SELECT name, display_name, artist, duration_seconds FROM sequences WHERE name = ?').get(it.sequence);
    if (!seq) { it.state = 'failed'; it.note = 'The song isn’t in the show any more.'; continue; }
    let found;
    for (let tries = 0; ; tries++) {
      try { found = await lookUp(seq); break; }
      catch (e) {
        if (e.busy && tries < 3) { await new Promise(r => setTimeout(r, (e.retryAfter || 10) * 1000)); continue; }
        found = { error: String(e.message || e) }; break;
      }
    }
    if (mine.cancelled) { it.state = 'waiting'; break; }
    if (found.error) { it.state = 'failed'; it.note = found.error; keepBatch(); continue; }
    if (!found.found) { it.state = found.instrumental ? 'instrumental' : 'notfound'; it.note = found.instrumental ? 'No words: it’s an instrumental.' : 'Not in the lyrics database (looked for ' + (found.tried || []).join(', ') + '). Paste the words with Auto-time.'; keepBatch(); continue; }
    it.state = 'timing'; it.note = 'From ' + [found.source.artist, found.source.track].filter(Boolean).join(' – ') + (found.source.timed ? ', with line times' : ''); keepBatch();
    const r = await start(seq.name, found.text, { anchors: found.anchors, source: found.source, batch: true });
    if (r.error) { it.state = 'failed'; it.note = r.error; keepBatch(); if (/Another song/.test(r.error)) break; continue; }
    const j = job;
    await finished.get(j);
    if (mine.cancelled) { it.state = 'waiting'; it.note = ''; break; }
    if (j.error || !j.result) { it.state = 'failed'; it.note = j.error || 'The timing didn’t finish.'; keepBatch(); continue; }
    const sv = save(j.id, []);
    if (sv.error) { it.state = 'failed'; it.note = sv.error; keepBatch(); continue; }
    const res = j.result;
    it.state = 'saved'; it.lines = sv.lines; it.heard = res.matched; it.words = res.total;
    it.unheard = res.lines.filter(l => l.heard < Math.max(1, l.words / 2)).length;
    keepBatch();
  }
  if (batch === mine) { mine.running = false; mine.finishedAt = Date.now(); keepBatch(); }
}
function cancelBatch() {
  if (!batch || !batch.running) return batchStatus();
  batch.cancelled = true;
  if (job && !job.finishedAt && job.batch) cancel();
  batch.running = false; batch.finishedAt = Date.now();
  for (const it of batch.items) if (it.state === 'finding' || it.state === 'timing') { it.state = 'waiting'; it.note = ''; }
  keepBatch();
  return batchStatus();
}
function clearBatch() {
  if (batch && batch.running) return { error: 'Stop the batch first.' };
  batch = null; keepBatch();
  return batchStatus();
}
// A batch that was running when ShowPilot stopped carries on a little after it starts.
if (batch && batch.running) {
  for (const it of batch.items) if (it.state === 'finding' || it.state === 'timing') { it.state = 'waiting'; it.note = ''; }
  const t = setTimeout(() => { if (batch && batch.running && !batch.cancelled) runBatch(); }, 20000);
  if (t.unref) t.unref();
}

setTimeout(sweep, 5000).unref();
setInterval(sweep, 6 * 3_600_000).unref();
module.exports = { sweep, setSpeed, status, installEngine, removeEngine, start, cancel, save, findWords, batchStatus, startBatch, cancelBatch, clearBatch, WHISPER, whisper, PACKAGES };
