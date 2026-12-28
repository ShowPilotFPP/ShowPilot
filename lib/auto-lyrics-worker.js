'use strict';
// ============================================================
// Automatic lyric timing: the worker (v0.33.290-beta.25+)
// ============================================================
// Run by lib/auto-lyrics.js as its own process, so the heavy work never
// slows the server. Reads a job (JSON file named on the command line),
// prints progress and the result as JSON lines on stdout.
//
//   1. The song's audio → vocals only, with an MDX-Net vocal model
//      (onnxruntime-node; the STFT the model expects is done here).
//   2. The vocals, split at quiet gaps, → Whisper (transformers.js) hears
//      the words with timestamps.
//   3. The pasted lyrics are matched to the heard words (heard words that
//      aren't in the lyrics, like backing "ooh"s, are cheap to skip).
//   4. How late Whisper is on this song is measured where lines start after
//      a quiet moment, and taken off every word.
//
// The vocals (16 kHz mono) and the heard words are kept in the cache, by
// audio hash, so lining up new words for the same song skips 1 and 2.
// Tested against hand-made xLights timing: typical error ~0.15 s per word,
// ~80% of words within 0.3 s.
// ============================================================
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createRequire } = require('module');
const { pathToFileURL } = require('url');

// If memory runs short, the system should stop this, never ShowPilot itself
// (Linux picks the process with the highest score; raising our own is allowed).
try { fs.writeFileSync('/proc/self/oom_score_adj', '1000'); } catch (_) { /* not Linux, or not allowed */ }

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
// One step per process (beta.27): vocals | hear | match. A process's memory
// is all handed back when it ends, so separation and Whisper never add up.
const STEP = process.argv[3] || 'all';
// The engine's memory pools hold on to memory for speed; on a small server
// that's what runs out, so they're off.
// Threads (beta.51): as many as the CPUs this process may really use. In a
// container os.cpus() counts the whole host, so a 1- or 2-CPU limit with 4
// threads made every step fight itself; the cgroup's CPU limit counts too.
function cpuBudget() {
  const os = require('os');
  let n = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  try {
    const [q, per] = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/);
    if (q !== 'max' && Number(per) > 0) n = Math.min(n, Math.max(1, Math.floor(Number(q) / Number(per))));
  } catch (_) {
    try {
      const q = Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_quota_us', 'utf8')), per = Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8'));
      if (q > 0 && per > 0) n = Math.min(n, Math.max(1, Math.floor(q / per)));
    } catch (_) { /* no limit to read */ }
  }
  return Math.max(1, Math.min(4, n));
}
const THREADS = Number(process.env.SP_ORT_THREADS) > 0 ? Number(process.env.SP_ORT_THREADS) : cpuBudget();
const LEAN = { enableCpuMemArena: false, enableMemPattern: false, executionMode: 'sequential', intraOpNumThreads: THREADS, interOpNumThreads: 1 };
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const stage = (name, progress) => say({ stage: name, progress: progress == null ? null : Math.round(progress * 1000) / 1000 });
const ereq = createRequire(path.join(job.engineDir, 'package.json'));

// ---------- 1. Vocals ----------
const SR = 44100, N_FFT = 7680, HOP = 1024, DIM_F = 3072, DIM_T = 256, COMP = 1.009;
const CHUNK = HOP * (DIM_T - 1), TRIM = N_FFT / 2, GEN = CHUNK - 2 * TRIM;

function bluestein(n, FFT) {
  let m = 1; while (m < 2 * n - 1) m <<= 1;
  const f = new FFT(m);
  const wr = new Float64Array(n), wi = new Float64Array(n);
  for (let k = 0; k < n; k++) { const a = Math.PI * ((k * k) % (2 * n)) / n; wr[k] = Math.cos(a); wi[k] = -Math.sin(a); }
  const b = f.createComplexArray();
  b[0] = wr[0]; b[1] = -wi[0];
  for (let k = 1; k < n; k++) { b[2 * k] = wr[k]; b[2 * k + 1] = -wi[k]; b[2 * (m - k)] = wr[k]; b[2 * (m - k) + 1] = -wi[k]; }
  const B = f.createComplexArray(); f.transform(B, b);
  const a = f.createComplexArray(), A = f.createComplexArray(), c = f.createComplexArray();
  return function dft(xr, xi, or, oi, inverse) {
    const s = inverse ? -1 : 1;
    a.fill(0);
    for (let k = 0; k < n; k++) { const cr = wr[k], ci = s * wi[k]; a[2 * k] = xr[k] * cr - xi[k] * ci; a[2 * k + 1] = xr[k] * ci + xi[k] * cr; }
    f.transform(A, a);
    for (let k = 0; k < m; k++) { const br = B[2 * k], bi = s * B[2 * k + 1], ar = A[2 * k], ai = A[2 * k + 1]; A[2 * k] = ar * br - ai * bi; A[2 * k + 1] = ar * bi + ai * br; }
    f.inverseTransform(c, A);
    for (let k = 0; k < n; k++) { const cr = wr[k], ci = s * wi[k], yr = c[2 * k], yi = c[2 * k + 1]; or[k] = yr * cr - yi * ci; oi[k] = yr * ci + yi * cr; }
  };
}

function decode(file, rate, channels) {
  const r = spawnSync(job.ffmpeg || 'ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', String(channels), '-ar', String(rate), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('Couldn’t read the song’s audio (' + String(r.stderr || '').trim().slice(0, 200) + ')');
  return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length));
}

async function separate(audioFile) {
  const FFT = ereq('fft.js');
  const ort = ereq('onnxruntime-node');
  const dft = bluestein(N_FFT, FFT);
  const WIN = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N_FFT);
  const xr = new Float64Array(N_FFT), xi = new Float64Array(N_FFT), or = new Float64Array(N_FFT), oi = new Float64Array(N_FFT);
  function stft(sig, outRe, outIm) {
    const L = sig.length, P = N_FFT / 2;
    const at = (j) => { if (j < 0) j = -j; if (j >= L) j = 2 * (L - 1) - j; return sig[j]; };
    for (let t = 0; t < DIM_T; t++) {
      const start = t * HOP - P;
      for (let n = 0; n < N_FFT; n++) { xr[n] = at(start + n) * WIN[n]; xi[n] = 0; }
      dft(xr, xi, or, oi, false);
      for (let k = 0; k < DIM_F; k++) { outRe[k * DIM_T + t] = or[k]; outIm[k * DIM_T + t] = oi[k]; }
    }
  }
  function istft(re, im, out) {
    const P = N_FFT / 2, total = CHUNK + N_FFT;
    const acc = new Float64Array(total), env = new Float64Array(total);
    for (let t = 0; t < DIM_T; t++) {
      xr.fill(0); xi.fill(0);
      for (let k = 0; k < DIM_F; k++) { xr[k] = re[k * DIM_T + t]; xi[k] = im[k * DIM_T + t]; }
      for (let k = 1; k < N_FFT / 2; k++) { xr[N_FFT - k] = xr[k]; xi[N_FFT - k] = -xi[k]; }
      xi[0] = 0; xi[N_FFT / 2] = 0;
      dft(xr, xi, or, oi, true);
      const base = t * HOP;
      for (let n = 0; n < N_FFT; n++) { acc[base + n] += (or[n] / N_FFT) * WIN[n]; env[base + n] += WIN[n] * WIN[n]; }
    }
    for (let i = 0; i < CHUNK; i++) { const e = env[i + P]; out[i] = e > 1e-11 ? acc[i + P] / e : 0; }
  }
  let inter = decode(audioFile, SR, 2);
  const n = inter.length / 2;
  if (n < SR * 3) throw new Error('The song’s audio is too short.');
  const pad = GEN - (n % GEN);
  const PL = new Float32Array(TRIM + n + pad + TRIM), PR = new Float32Array(TRIM + n + pad + TRIM);
  for (let i = 0; i < n; i++) { PL[TRIM + i] = inter[2 * i]; PR[TRIM + i] = inter[2 * i + 1]; }
  inter = null;
  const sess = await ort.InferenceSession.create(job.vocalModel, LEAN);
  const mono = new Float32Array(n);
  const size = DIM_F * DIM_T;
  const re = new Float64Array(size), im = new Float64Array(size), tmp = new Float64Array(CHUNK);
  const chunks = Math.ceil((n + pad) / GEN);
  let ci = 0;
  const input = new Float32Array(4 * size);
  for (let i = 0; i < n + pad; i += GEN, ci++) {
    [PL, PR].forEach((ch, c) => {
      stft(ch.subarray(i, i + CHUNK), re, im);
      for (let j = 0; j < size; j++) { input[(c * 2) * size + j] = re[j]; input[(c * 2 + 1) * size + j] = im[j]; }
    });
    const res = await sess.run({ input: new ort.Tensor('float32', input, [1, 4, DIM_F, DIM_T]) });
    const o = res.output.data;
    for (let c = 0; c < 2; c++) {
      for (let j = 0; j < size; j++) { re[j] = o[(c * 2) * size + j]; im[j] = o[(c * 2 + 1) * size + j]; }
      istft(re, im, tmp);
      for (let j = 0; j < GEN && i + j < n; j++) mono[i + j] += tmp[TRIM + j] * COMP * 0.5;
    }
    stage('vocals', (ci + 1) / chunks);
  }
  try { await sess.release(); } catch (_) { /* older engines */ }
  // Down to 16 kHz for Whisper, by ffmpeg (a proper filter).
  const r = spawnSync(job.ffmpeg || 'ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', 'pipe:0', '-f', 'f32le', '-ar', '16000', '-ac', '1', 'pipe:1'],
    { input: Buffer.from(mono.buffer), maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('Couldn’t resample the vocals.');
  return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length));
}

// ---------- 2. Hear ----------
function envelope(audio) {
  const hop = 160, out = new Float32Array(Math.floor(audio.length / hop));
  for (let i = 0; i < out.length; i++) { let s = 0; for (let j = 0; j < hop; j++) { const v = audio[i * hop + j]; s += v * v; } out[i] = Math.sqrt(s / hop); }
  return out;
}
function pieces(audio) {
  const env = envelope(audio);
  const sorted = Array.from(env).filter(v => v > 0).sort((a, b) => a - b);
  const loud = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
  const thr = Math.max(0.006, loud * 0.08);
  const runs = [];
  let start = -1, quiet = 0;
  for (let i = 0; i < env.length; i++) {
    if (env[i] > thr) { if (start < 0) start = i; quiet = 0; }
    else if (start >= 0 && ++quiet >= 50) { runs.push([start, i - quiet + 1]); start = -1; quiet = 0; }
  }
  if (start >= 0) runs.push([start, env.length]);
  const out = [];
  for (const [a, b] of runs) {
    if (b - a < 15) continue;
    const last = out[out.length - 1];
    if (last && b - last[0] <= 2000 && a - last[1] < 150) last[1] = b;
    else out.push([a, b]);
  }
  return out.map(([a, b]) => [Math.max(0, a * 10 - 300), Math.min(audio.length / 16, b * 10 + 300)]);
}
let asrPipe = null;
async function asr() {
  if (asrPipe) return asrPipe;
  const tr = await import(pathToFileURL(ereq.resolve('@huggingface/transformers')).href);
  tr.env.cacheDir = job.modelDir;
  tr.env.allowLocalModels = true;
  // The speech model was downloaded with the engine (beta.33): use only
  // those files, never a download in the middle of a song.
  tr.env.localModelPath = job.modelDir.replace(/[\\/]*$/, '/');
  tr.env.allowRemoteModels = false;
  stage('model', null);
  asrPipe = await tr.pipeline('automatic-speech-recognition', job.whisperModel, {
    dtype: job.whisperDtype || 'q8',
    session_options: LEAN,
    progress_callback: (p) => { if (p && p.status === 'progress' && p.total) stage('model', p.loaded / p.total); },
  });
  return asrPipe;
}
// The words in one stretch of the vocals [a, b] ms. Words Whisper times
// outside the stretch are made up (it sometimes adds a "Thank you." after
// the end), so they're dropped.
async function transcribe(audio, a, b) {
  const p = await asr();
  const out = await p(audio.subarray(Math.floor(a * 16), Math.floor(b * 16)), { return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 });
  const words = [];
  for (const c of out.chunks || []) {
    if (!c.timestamp || !String(c.text || '').trim()) continue;
    const s0 = a + Math.round(c.timestamp[0] * 1000);
    const e0 = a + Math.round((c.timestamp[1] == null ? c.timestamp[0] + 0.3 : c.timestamp[1]) * 1000);
    if (s0 < a - 200 || s0 > b + 200) continue;
    words.push([s0, Math.max(s0 + 40, Math.min(e0, b + 400)), String(c.text).trim()]);
  }
  return words;
}
async function hear(audio) {
  const parts = pieces(audio);
  const words = [];
  for (let k = 0; k < parts.length; k++) {
    words.push(...await transcribe(audio, parts[k][0], parts[k][1]));
    stage('hear', (k + 1) / parts.length);
  }
  return tidyHeard(words);
}
// Second listen (beta.30): stretches where the vocals clearly have singing
// but Whisper heard nothing (a whispered or heavily processed bridge, say),
// each listened to again on its own. In one song a 30-second bridge came out
// empty in the first pass and fully heard this way.
function silentStretches(heard, audio) {
  const env = envelope(audio);
  const sorted = Array.from(env).filter(v => v > 0).sort((a, b) => a - b);
  const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
  const thr = Math.max(0.006, p90 * 0.08);
  const sung = (a, b) => { let n = 0; for (let i = Math.floor(a / 10); i < Math.min(env.length, Math.floor(b / 10)); i++) if (env[i] > thr) n++; return n * 10; };
  const hw = heard.slice().sort((x, y) => x[0] - y[0]);
  const edges = [0].concat(hw.flatMap(w => [w[0], w[1]]), [env.length * 10]);
  const out = [];
  for (let i = 0; i + 1 < edges.length; i += 2) {
    let a = edges[i], b = edges[i + 1];
    if (b - a < 2500 || sung(a, b) < 1500) continue;
    // trim to where the singing is, with a little air
    while (a < b && (env[Math.floor(a / 10)] || 0) <= thr) a += 10;
    while (b > a && (env[Math.floor(b / 10) - 1] || 0) <= thr) b -= 10;
    a = Math.max(0, a - 300); b = Math.min(env.length * 10, b + 300);
    for (let s0 = a; s0 < b; s0 += 30000) out.push([s0, Math.min(b, s0 + 30000)]);
  }
  return out;
}
async function hearAgain(audio, heard) {
  const spans = silentStretches(heard, audio);
  const words = [];
  for (let k = 0; k < spans.length; k++) {
    words.push(...await transcribe(audio, spans[k][0], spans[k][1]));
    stage('again', (k + 1) / spans.length);
  }
  return words;
}
// Heard words in time order, once each. Whisper doesn't always give them in
// order, and pieces overlap a little, so the same word can come twice
// (beta.28: a matched word out of order pushed a line past the next one).
function tidyHeard(words) {
  const out = [];
  for (const w of words.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = out[out.length - 1];
    if (last && norm(last[2]) === norm(w[2]) && Math.abs(last[0] - w[0]) < 150) continue;
    out.push(w);
  }
  return out;
}

// ---------- 3. Match ----------
function norm(w) { return String(w).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9']/g, '').replace(/'/g, ''); }
function sim(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const n = a.length, m = b.length, d = new Array(m + 1);
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= m; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return 1 - d[m] / Math.max(n, m);
}
const SKIP_HEARD = 0.35, MISS_PASTED = 0.9, MATCH_MIN = 0.5;
function match(heard, neu) {
  const n = heard.length, m = neu.length;
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const B = Array.from({ length: n + 1 }, () => new Int8Array(m + 1));
  for (let i = 1; i <= n; i++) { D[i][0] = D[i - 1][0] + SKIP_HEARD; B[i][0] = 1; }
  for (let j = 1; j <= m; j++) { D[0][j] = D[0][j - 1] + MISS_PASTED; B[0][j] = 2; }
  for (let i = 1; i <= n; i++) {
    const hw = heard[i - 1][2];
    for (let j = 1; j <= m; j++) {
      let best = D[i - 1][j] + SKIP_HEARD, op = 1;
      const g = D[i][j - 1] + MISS_PASTED; if (g < best) { best = g; op = 2; }
      const q = sim(hw, neu[j - 1]);
      if (q >= MATCH_MIN) { const mm = D[i - 1][j - 1] + (1 - q); if (mm < best) { best = mm; op = 3; } }
      D[i][j] = best; B[i][j] = op;
    }
  }
  const t = new Array(m).fill(null);
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const op = B[i][j];
    if (op === 3) { t[j - 1] = [heard[i - 1][0], heard[i - 1][1]]; i--; j--; }
    else if (op === 1) i--;
    else j--;
  }
  return t;
}

// ---------- 4. How late Whisper is on this song ----------
function lateness(heard, env) {
  const sorted = Array.from(env).filter(v => v > 0).sort((a, b) => a - b);
  const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
  const thr = Math.max(0.006, p90 * 0.15);
  const d = [];
  const byTime = heard.slice().sort((x, y) => x[0] - y[0]);
  for (let w = 0; w < byTime.length; w++) {
    const h = byTime[w];
    if (w > 0 && h[0] - byTime[w - 1][1] < 350) continue;
    const hi = Math.round(h[0] / 10);
    let on = null;
    for (let i = hi + 20; i >= hi - 110; i--) {
      if (i < 30) break;
      if (env[i] > thr && env[i - 1] <= thr) {
        let quiet = true;
        for (let k = 2; k <= 30; k++) if (env[i - k] > thr * 0.6) { quiet = false; break; }
        if (quiet) { on = i; break; }
      }
    }
    if (on !== null) d.push((hi - on) * 10);
  }
  if (d.length < 3) return 0;
  d.sort((x, y) => x - y);
  return Math.max(0, Math.min(1500, d[Math.floor(d.length / 2)]));
}

// Held notes: the voice counts as still going above 10% of its loud level
// (the 90th percentile), and a word ends after 250 ms quieter than that.
// Measured against hand-made xLights timing: held words went from 72% to
// 85-93% of their length; start times unchanged.
const HOLD_LEVEL = 0.1, QUIET_MS = 250;
function lineUp(heard, text, env, anchors) {
  heard = tidyHeard(heard);   // also for words heard by an older version and cached
  const neu = [], lineOf = [], lineText = [];
  String(text).split(/\r?\n/).forEach((ln) => {
    const t = ln.trim();
    if (!t) return;
    const li = lineText.length;
    lineText.push(t);
    for (const w of t.split(/\s+/)) if (w && /[\p{L}\p{N}]/u.test(w) && neu.length < 3000) { neu.push(w); lineOf.push(li); }
  });
  if (!neu.length) throw new Error('Paste the lyrics first.');
  const t = match(heard, neu);
  const heardOk = t.map(Boolean);
  // Words that weren't heard. Next to a heard word in the same line they go
  // right beside it (~0.3 s each); whole lines that weren't heard are spread
  // across the gap between the heard words either side.
  const STEP = 300;
  for (let k = 0; k < t.length; k++) {
    if (t[k]) continue;
    let r = k; while (r < t.length && !t[r]) r++;
    const prevEnd = k > 0 ? t[k - 1][1] : null, nextStart = r < t.length ? t[r][0] : null;
    for (let x = k; x < r; x++) {
      const sameAsNext = nextStart !== null && lineOf[x] === lineOf[r];
      const sameAsPrev = prevEnd !== null && lineOf[x] === lineOf[k - 1];
      if (sameAsPrev && !sameAsNext) { const s0 = prevEnd + (x - k) * STEP; t[x] = [s0, s0 + STEP]; continue; }
      if (sameAsNext && !sameAsPrev) {
        // the words of this line before the heard one, packed just before it
        let first = x; while (first > k && lineOf[first - 1] === lineOf[x]) first--;
        const s0 = nextStart - (r - x) * STEP; t[x] = [Math.max(prevEnd === null ? 0 : prevEnd, s0), Math.max(prevEnd === null ? 0 : prevEnd, s0) + STEP]; continue;
      }
      t[x] = null;
    }
    // what's left: whole lines nobody heard (or a line between two heard words of its own) → spread evenly
    const left = []; for (let x = k; x < r; x++) if (!t[x]) left.push(x);
    if (left.length) {
      const before = left[0] > 0 && t[left[0] - 1] ? t[left[0] - 1][1] : null;
      const afterIdx = left[left.length - 1] + 1, after = afterIdx < t.length && t[afterIdx] ? t[afterIdx][0] : null;
      const a = before !== null ? before : (after !== null ? Math.max(0, after - 400 * left.length) : 0);
      const b = after !== null ? after : a + 400 * left.length;
      const step = Math.max(150, (b - a) / left.length);
      left.forEach((x, q) => { t[x] = [Math.round(a + q * step), Math.round(a + q * step + Math.min(step, 600))]; });
    }
    k = r - 1;
  }
  const late = lateness(heard, env);
  const words = neu.map((w, i) => [Math.max(0, t[i][0] - late), Math.max(0, t[i][1] - late), w]);
  // A line whose first words weren't heard but later ones were ("Thunder"
  // missed, "crashes" heard): it starts where the voice comes in after the
  // line before, and the unheard words are spread from there to the first
  // heard one (beta.31), instead of being packed just before it.
  {
    const sorted = Array.from(env).filter(v => v > 0).sort((x, y) => x - y);
    const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
    const thr = Math.max(0.006, p90 * 0.15);
    const at = (ms) => env[Math.max(0, Math.min(env.length - 1, Math.round(ms / 10)))] || 0;
    for (let li = 1; li < lineText.length; li++) {
      const idx = []; lineOf.forEach((l, i) => { if (l === li) idx.push(i); });
      const firstHeard = idx.findIndex(i => heardOk[i]);
      if (firstHeard <= 0) continue;
      const prevIdx = []; lineOf.forEach((l, i) => { if (l === li - 1) prevIdx.push(i); });
      if (!prevIdx.length) continue;
      // Whisper often stretches a line's last word over the pause after it,
      // so look from just after that word starts.
      const to = words[idx[firstHeard]][0], from = Math.max(words[prevIdx[prevIdx.length - 1]][0] + 150, to - 4000);
      if (to - from < 400) continue;
      // first rise after a quiet moment (100 ms below 60% of the threshold)
      let onset = null;
      for (let ms = from; ms <= to - 150; ms += 10) {
        if (at(ms) > thr && at(ms - 10) <= thr) {
          let quiet = true;
          for (let k = 20; k <= 110; k += 10) if (at(ms - k) > thr * 0.6) { quiet = false; break; }
          if (quiet) { onset = ms; break; }
        }
      }
      if (onset === null) continue;
      const lead = idx.slice(0, firstHeard), step = (to - onset) / lead.length;
      lead.forEach((i, q) => { words[i][0] = Math.round(onset + q * step); words[i][1] = Math.round(onset + (q + 1) * step - 20); });
    }
  }
  // Line start times from the lyrics database (beta.41), when the words came
  // from there: a line the engine didn't hear goes where the database says,
  // moved by how far its times are from what was heard (another edit or
  // master of the song can start earlier or later). Only when the heard
  // lines agree with the database to within 0.6 s or so.
  if (Array.isArray(anchors) && anchors.length === lineText.length) {
    const idxOf = (li) => { const a = []; lineOf.forEach((l, i) => { if (l === li) a.push(i); }); return a; };
    const per = lineText.map((_, li) => { const idx = idxOf(li); return { idx, heard: idx.filter(i => heardOk[i]).length }; });
    const diffs = [];
    per.forEach((p, li) => { if (Number.isFinite(anchors[li]) && p.idx.length && p.heard >= Math.max(2, p.idx.length * 0.6)) diffs.push(words[p.idx[0]][0] - anchors[li]); });
    const med = (a) => { const x = a.slice().sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };
    if (diffs.length >= 3) {
      const off = med(diffs), spread = med(diffs.map(d => Math.abs(d - off)));
      if (spread <= 600) {
        per.forEach((p, li) => {
          if (!p.idx.length || p.heard >= Math.max(1, p.idx.length / 2) || !Number.isFinite(anchors[li])) return;
          const target = Math.round(anchors[li] + off);
          const prev = li > 0 && per[li - 1].idx.length ? words[per[li - 1].idx[0]][0] : -Infinity;
          const next = li + 1 < per.length && per[li + 1].idx.length ? words[per[li + 1].idx[0]][0] : Infinity;
          if (!(target > prev + 200 && target < next - 300)) return;
          const a = words[p.idx[0]][0], b = words[p.idx[p.idx.length - 1]][1];
          const span = Math.max(150 * p.idx.length, b - a), room = Math.min(span, (Number.isFinite(next) ? next - 100 : target + span) - target);
          const k = room / Math.max(1, b - a || span);
          p.idx.forEach((i, q) => {
            const s0 = b > a ? target + (words[i][0] - a) * k : target + q * room / p.idx.length;
            const e0 = b > a ? target + (words[i][1] - a) * k : s0 + room / p.idx.length - 20;
            words[i][0] = Math.round(s0); words[i][1] = Math.round(Math.max(s0 + 40, e0));
          });
        });
      }
    }
  }
  for (let i = 1; i < words.length; i++) if (words[i][0] < words[i - 1][0]) { const d = words[i][1] - words[i][0]; words[i][0] = words[i - 1][0] + 40; words[i][1] = words[i][0] + Math.max(40, d); }
  for (let i = 0; i + 1 < words.length; i++) if (words[i][1] > words[i + 1][0]) words[i][1] = Math.max(words[i][0] + 40, words[i + 1][0]);
  // Held notes (beta.40): Whisper ends a word when its sound is recognised,
  // not when the singer lets go, so "shirts" held for 1.6 s got 40 ms. A
  // word now lasts while the voice carries on after it, up to the next word
  // (or, for a line's last word, the next line, at most 3 s more).
  {
    const sorted = Array.from(env).filter(v => v > 0).sort((x, y) => x - y);
    const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
    const thr = Math.max(0.006, p90 * HOLD_LEVEL);
    const at = (ms) => env[Math.max(0, Math.min(env.length - 1, Math.round(ms / 10)))] || 0;
    for (let i = 0; i < words.length; i++) {
      const next = words[i + 1];
      const sameLine = next && lineOf[i + 1] === lineOf[i];
      const limit = next ? (sameLine ? next[0] - 30 : Math.min(next[0] - 100, words[i][1] + 3000)) : words[i][1] + 3000;
      let e = words[i][1];
      // a short dip (a breath, a consonant) doesn't end it: quiet for 250 ms does
      let quietFor = 0, ms = e;
      while (ms + 10 <= limit) { ms += 10; if (at(ms) > thr) { e = ms; quietFor = 0; } else if ((quietFor += 10) >= QUIET_MS) break; }
      if (e > words[i][1]) words[i][1] = e;
    }
  }
  // Lines: the pasted lines, with how many of their words were heard.
  const lines = lineText.map((txt, li) => {
    const idx = []; lineOf.forEach((l, i) => { if (l === li) idx.push(i); });
    const ws = idx.map(i => words[i]);
    const heardN = idx.filter(i => heardOk[i]).length;
    return { s: ws[0][0], e: ws[ws.length - 1][1], text: txt, w: ws, heard: heardN, words: idx.length };
  });
  return { words, lines, late, matched: heardOk.filter(Boolean).length, total: neu.length };
}

// Lines this recording doesn't sing (beta.62). A shorter edit of a song cuts
// a verse or a bridge, but the pasted words still have it: those lines are
// barely heard and get squeezed into a moment between heard lines (under
// 0.18 s a word). Two or more such lines in a row are taken out and the rest
// lined up again (they can pull a repeated chorus to the wrong copy), up to
// three times. They come back marked cut, at the spot they'd be, for the
// owner to put back if the song does sing them.
const CUT_MS_PER_WORD = 180;
function lineUpAll(heard, text, env, anchors) {
  const all = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const keep = all.map(() => true);
  let r = null;
  for (let pass = 0; pass < 3; pass++) {
    const idx = []; keep.forEach((k, i) => { if (k) idx.push(i); });
    const an = Array.isArray(anchors) && anchors.length === all.length ? idx.map(i => anchors[i]) : null;
    r = lineUp(heard, idx.map(i => all[i]).join('\n'), env, an);
    r.lines.forEach((l, k) => { l.at = idx[k]; });
    const unsure = (l) => l.heard < Math.max(1, l.words / 2);
    const squeezed = r.lines.map((l, k) => {
      if (!unsure(l)) return false;
      const next = k + 1 < r.lines.length ? r.lines[k + 1].s : null;
      return next !== null && (next - l.s) / Math.max(1, l.words) < CUT_MS_PER_WORD;
    });
    // In the pasted order, with the lines already taken out counting as
    // squeezed too, so a straggler next to a cut block goes with it.
    const sq = keep.map(k => !k);
    r.lines.forEach((l, k) => { if (squeezed[k]) sq[l.at] = true; });
    let cut = 0;
    for (let k = 0; k < sq.length;) {
      if (!sq[k]) { k++; continue; }
      let e = k; while (e < sq.length && sq[e]) e++;
      if (e - k >= 2) for (let x = k; x < e; x++) if (keep[x]) { keep[x] = false; cut++; }
      k = e;
    }
    if (!cut || keep.filter(Boolean).length < 2) break;
  }
  // Put the cut lines back in order, marked, as a moment at the spot they'd be.
  const lines = [];
  let k = 0;
  all.forEach((txt, i) => {
    if (keep[i]) { const l = r.lines[k++]; delete l.at; lines.push(l); return; }
    const prev = lines.length ? lines[lines.length - 1].e : 0;
    const ws = txt.split(/\s+/).filter(w => w && /[\p{L}\p{N}]/u.test(w)).map((w, q) => [prev + q * 10, prev + q * 10 + 10, w]);
    if (ws.length) lines.push({ s: ws[0][0], e: ws[ws.length - 1][1], text: txt, w: ws, heard: 0, words: ws.length, cut: true });
  });
  const total = lines.reduce((n, l) => n + l.words, 0);
  return Object.assign({}, r, { lines, total, words: lines.filter(l => !l.cut).flatMap(l => l.w) });
}

// ---------- Run ----------
(async () => {
  try {
    fs.mkdirSync(job.cacheDir, { recursive: true });
    const vocalsFile = path.join(job.cacheDir, job.audioHash + '.vocals16k.f32');
    const heardFile = path.join(job.cacheDir, job.audioHash + '.' + String(job.whisperModel).replace(/\W/g, '_') + '.' + (job.whisperDtype || 'q8') + '.heard.json');
    const againFile = heardFile.replace(/\.heard\.json$/, '.again.json');
    const readVocals = () => { const b = fs.readFileSync(vocalsFile); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
    const mem = () => say({ maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024) });
    if (STEP === 'vocals' || STEP === 'all') {
      if (fs.existsSync(vocalsFile)) stage('vocals', 1);
      else {
        stage('vocals', 0);
        const v = await separate(job.audioFile);
        fs.writeFileSync(vocalsFile + '.part', Buffer.from(v.buffer));
        fs.renameSync(vocalsFile + '.part', vocalsFile);
      }
      if (STEP === 'vocals') { mem(); say({ stepDone: 'vocals' }); process.exit(0); }
    }
    if (STEP === 'hear' || STEP === 'all') {
      const vocals = readVocals();
      let heard;
      if (fs.existsSync(heardFile)) { heard = JSON.parse(fs.readFileSync(heardFile, 'utf8')); stage('hear', 1); }
      else {
        stage('hear', 0);
        heard = await hear(vocals);
        fs.writeFileSync(heardFile, JSON.stringify(heard));
      }
      if (!fs.existsSync(againFile)) {
        stage('again', 0);
        fs.writeFileSync(againFile, JSON.stringify(await hearAgain(vocals, heard)));
      }
      if (STEP === 'hear') { mem(); say({ stepDone: 'hear' }); process.exit(0); }
    }
    stage('match', null);
    const again = fs.existsSync(againFile) ? JSON.parse(fs.readFileSync(againFile, 'utf8')) : [];
    const r = lineUpAll(JSON.parse(fs.readFileSync(heardFile, 'utf8')).concat(again), job.text, envelope(readVocals()), job.anchors || null);
    mem();
    say({ done: true, result: r });
    process.exit(0);
  } catch (e) {
    say({ error: String((e && e.message) || e).slice(0, 400) });
    process.exit(1);
  }
})();
