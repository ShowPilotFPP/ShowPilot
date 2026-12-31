// A fake show player's files for the virtual show: the pixel map xLights
// uploads, .fseq sequences, and a WAV that beeps exactly when the lights flash.
'use strict';
const http = require('http');
const zlib = require('zlib');

// A flat front-yard layout: candy canes in front, trees with stars, a roof
// line, wall floods, a green-first prop, a moving head (one white dot per
// channel, as xLights writes it), and a matrix far too big to draw.
function buildMap({ garage = false } = {}) {
  const out = ['# Preview Size', '5258,2616'];
  let ch = 0;
  const models = [];
  const model = (name, pts, colors = 'RGB', px = 2) => {
    out.push(`# Model: '${name}', ${pts.length} nodes`);
    models.push({ name, start: ch, nodes: pts.length, colors });
    for (const [x, y, z] of pts) { out.push([x, y, z || 0].map(Math.round).join(',') + `,${ch},3,${colors},${px}`); ch += 3; }
  };
  const star = (cx, y0, r) => Array.from({ length: 20 }, (_, i) => { const a = Math.PI / 2 + i / 20 * Math.PI * 2, q = i % 4 === 0 ? r : i % 2 ? r * 0.72 : r * 0.45; return [cx + Math.cos(a) * q, y0 + r + Math.sin(a) * q]; });
  const tree = (cx, y0, h, r, strings, n) => { const p = []; for (let s = 0; s < strings; s++) for (let i = 0; i < n; i++) { const a = s / strings * Math.PI * 2, t = i / (n - 1); p.push([cx + Math.cos(a) * r * (1 - t * 0.93), y0 + h * t, Math.sin(a) * r * (1 - t * 0.93)]); } return p; };
  const cane = (x) => Array.from({ length: 99 }, (_, i) => { if (i < 70) return [x, 25 + i * 3.05]; const a = Math.PI * (1 - (i - 70) / 28); return [x + 64 + Math.cos(a) * 64, 238 + Math.sin(a) * 62]; });
  model('Roof Line', Array.from({ length: 500 }, (_, i) => [10 + i * 10.5, 2604]), 'RGB', 5);
  [2659, 3009, 3359, 3709, 4059].forEach((x, i) => model(`Candy Cane ${i + 1}`, cane(x)));
  [[1508, 374], [1968, 385], [2998, 385], [4252, 407], [4830, 385]].forEach(([x, y], i) => { model(`Star ${i + 1}`, star(x, y + 480, 80)); model(`Tree ${i + 1}`, tree(x, y, 470, 122, 11, 15), i === 0 ? 'GRB' : 'RGB'); });
  model('Med Star', star(2458, 1160, 112)); model('Med Tree', tree(2453, 361, 774, 201, 15, 19));
  model('LG Star', star(3589, 1436, 112)); model('LG Tree', tree(3597, 342, 1076, 278, 19, 25));
  out.push("# Model: 'Head 1', 8 nodes"); models.push({ name: 'Head 1', start: ch, nodes: 8, colors: 'W' });
  for (let i = 0; i < 8; i++) out.push(`2600,1900,0,${ch++},1,White,2`);
  [551, 1486, 3655, 5041].forEach((x, i) => model(`Flood ${i + 1}`, [[x, 1362]], 'RGB', 100));
  // A matrix too big to send in full, drawn lighter (beta.18): 160×160 on a grid.
  if (garage) model('Garage Matrix', Array.from({ length: 25600 }, (_, i) => [3200 + (i % 160) * 4, 600 + Math.floor(i / 160) * 4]));
  const channels = ch;
  model('Big Matrix', Array.from({ length: 61000 }, (_, i) => [731 + i % 200, 1982 + Math.floor(i / 200)]));
  return { text: out.join('\n') + '\n', models, channels };
}

// comp: 0 none, 1 zstd, 2 zlib. paint(row, frame, ms) fills one frame.
function buildFseq({ channels, frames, stepMs, comp, sparseAt = 0, paint }) {
  const raw = Buffer.alloc(frames * channels);
  for (let f = 0; f < frames; f++) paint(raw.subarray(f * channels, (f + 1) * channels), f, f * stepMs);
  const per = 60, blocks = [];
  if (comp) for (let f = 0; f < frames; f += per) { const b = raw.subarray(f * channels, Math.min(frames, f + per) * channels); blocks.push({ f, z: comp === 1 ? zlib.zstdCompressSync(b) : zlib.deflateSync(b) }); }
  const ranges = sparseAt === null ? 0 : 1;
  const head = Buffer.alloc(32 + (blocks.length + (comp ? 1 : 0)) * 8 + ranges * 6);
  head.write('PSEQ', 0, 'latin1'); head.writeUInt16LE(head.length, 4); head[7] = 2; head[6] = 2; head.writeUInt16LE(head.length, 8);
  head.writeUInt32LE(channels, 10); head.writeUInt32LE(frames, 14); head[18] = stepMs;
  const nb = comp ? blocks.length + 1 : 0;       // xLights leaves empty blocks at the end
  head[20] = comp | ((nb >> 8) << 4); head[21] = nb & 255; head[22] = ranges;
  blocks.forEach((b, i) => { head.writeUInt32LE(b.f, 32 + i * 8); head.writeUInt32LE(b.z.length, 36 + i * 8); });
  if (ranges) { head.writeUIntLE(sparseAt, 32 + nb * 8, 3); head.writeUIntLE(channels, 35 + nb * 8, 3); }
  return Buffer.concat([head, ...(comp ? blocks.map((b) => b.z) : [raw])]);
}

// One FPP's share of a sequence: only the channels in ranges ([start, length]).
// The byte in a channel depends on the channel and the frame, so a mix-up shows.
// Past 255 ranges: sr = the way FSEQ 2.3 lists them, else the older way.
function buildShare({ ranges, frames, stepMs, sr }) {
  const channels = ranges.reduce((a, r) => a + r[1], 0), raw = Buffer.alloc(frames * channels);
  for (let f = 0, o = 0; f < frames; f++) for (const [start, len] of ranges) for (let c = start; c < start + len; c++) raw[o++] = (c * 37 + (f >> 3) * 11) & 255;
  const z = zlib.deflateSync(raw), list = Buffer.alloc(ranges.length * 6);
  ranges.forEach(([start, len], i) => { list.writeUIntLE(start, i * 6, 3); list.writeUIntLE(len, i * 6 + 3, 3); });
  const inHead = sr ? list.subarray(0, 255 * 6) : list, end = 32 + 8 + inHead.length, size = end + (sr ? 20 : 0);
  const head = Buffer.alloc(size);
  head.write('PSEQ', 0, 'latin1'); head.writeUInt16LE(size, 4); head[6] = sr ? 3 : 2; head[7] = 2; head.writeUInt16LE(end, 8);
  head.writeUInt32LE(channels, 10); head.writeUInt32LE(frames, 14); head[18] = stepMs; head[20] = 2; head[21] = 1; head[22] = sr ? 255 : ranges.length & 255;
  head.writeUInt32LE(z.length, 36); inHead.copy(head, 40);
  if (sr) { head.writeUInt16LE(18, end); head.write('EDSR', end + 2, 'latin1'); head.writeBigUInt64LE(BigInt(size + z.length), end + 6); head.writeUInt32LE(list.length, end + 14); }
  return Buffer.concat([head, z, ...(sr ? [list] : [])]);
}

// Beeps for 100 ms at every whole second.
function buildWav(seconds) {
  const rate = 22050, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(i % rate < rate / 10 ? Math.round(Math.sin(i * 0.25) * 12000) : 0, 44 + i * 2);
  return b;
}
// The lights that go with it: everything white for 100 ms at every second.
const flash = (row, f, ms) => { if (ms % 1000 < 100) row.fill(255); };

// The owner's xLights layout, as far as the moving head goes: pan on channels
// 1+2, tilt on 3, dimmer 4, red, green and blue on 5 to 7.
const RGBEFFECTS = `<?xml version="1.0"?><xrgb><models><model name="Roof Line" DisplayAs="Single Line"/>
<model name="Head 1" DisplayAs="DmxMovingHeadAdv" MhDimmerChannel="4" DmxColorType="0" DmxRedChannel="5" DmxGreenChannel="6" DmxBlueChannel="7" DmxBeamLength="20" DmxBeamWidth="6" ScaleX="1" ScaleY="1" ScaleZ="1">
<PanMotor ChannelCoarse="1" ChannelFine="2" RangeOfMotion="540" OrientZero="0" Reverse="0" SlewLimit="0"/><TiltMotor ChannelCoarse="3" ChannelFine="0" RangeOfMotion="180" OrientZero="0" Reverse="0" SlewLimit="0"/>
<HeadMesh ObjFile="Head.obj" Width="20" Height="30" Depth="20"/></model></models></xrgb>`;

function startPlayer(files) {   // { '/api/…': Buffer | string }
  const asked = [];
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    asked.push(p);
    const b = files[p];
    if (b === undefined) { res.statusCode = 404; return res.end('{}'); }
    res.setHeader('Content-Length', Buffer.byteLength(b)); res.end(b);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + server.address().port, asked, files, close: () => server.close() })));
}
module.exports = { RGBEFFECTS, buildMap, buildFseq, buildShare, buildWav, flash, startPlayer };
