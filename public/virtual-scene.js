// Virtual show: the 3D scene (plain WebGL2, no library).
//
//   const scene = VirtualScene(canvas)
//   scene.setLayout({size, models:[{name, px, xyz:[x,y,z,…]}]}, sceneSettings)
//   scene.setColors(Uint8Array of r,g,b per pixel)   one picture of the show
//   scene.draw(nowMs)
//
// Pixels are glowing points at the exact spots xLights reports. A flat (2D)
// layout is stood up first: xLights draws nearer props lower on the picture,
// so a prop's height above the bottom becomes distance back into the yard,
// and what hangs above the ground goes on the house front. A 3D layout is
// used as it is. Colours are averaged into at most 28 light sources that
// light the ground and the house.
window.VirtualScene = function (canvas) {
  'use strict';
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const LIGHTS = 28;
  const W = 100;                       // the layout is scaled to 100 wide

  const V = '#version 300 es\nprecision highp float;\n';
  const LIT = `
uniform vec4 uL[${LIGHTS}]; uniform vec3 uC[${LIGHTS}];
vec3 lit(vec3 p, vec3 n) { vec3 s = vec3(0.); for (int i = 0; i < ${LIGHTS}; i++) { vec3 d = uL[i].xyz - p; float r = uL[i].w; float q = dot(d, d); float f = r * r / (r * r + q); s += uC[i] * f * f * (.35 + .65 * max(dot(n, d) / sqrt(q + .01), 0.)); } return s; }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;
  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const o = gl.createShader(t); gl.shaderSource(o, V + s); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(o));
      gl.attachShader(p, o);
    }
    gl.bindAttribLocation(p, 0, 'aPos'); gl.bindAttribLocation(p, 1, 'aCol'); gl.bindAttribLocation(p, 2, 'aSize');
    gl.linkProgram(p);
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[a] = gl.getUniformLocation(p, a); }
    return { p, u };
  }
  const sky = program(`out vec2 v; void main() { v = vec2((gl_VertexID & 1) * 4 - 1, (gl_VertexID >> 1) * 4 - 1); gl_Position = vec4(v, .9999, 1.); }`,
    `in vec2 v; out vec4 o; uniform mat4 uInv; uniform float uT;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.98, 78.23))) * 43758.54); }
void main() { vec4 a = uInv * vec4(v, 1., 1.); vec4 b = uInv * vec4(v, -1., 1.); vec3 d = normalize(a.xyz / a.w - b.xyz / b.w); float up = max(d.y, 0.);
vec3 c = mix(vec3(.075, .11, .21), vec3(.012, .02, .055), smoothstep(0., .5, up));
vec2 g = vec2(atan(d.x, -d.z), d.y) * 90.; vec2 id = floor(g); vec2 f = fract(g) - .5; float r = h(id);
if (r > .975 && up > .02) { vec2 off = vec2(h(id + 3.), h(id + 7.)) * .6 - .3; c += vec3(.8, .87, 1.) * smoothstep(.13, .0, length(f - off)) * (.35 + .5 * h(id + 9.)) * (.8 + .2 * sin(uT * 1.7 + r * 900.)); }
o = vec4(c, 1.); }`);
  // Kind: 0 ground, 1 house front, 2 roof, 3 photo
  const solid = program(`layout(location=0) in vec3 aPos; uniform mat4 uM; out vec3 p; void main() { p = aPos; gl_Position = uM * vec4(aPos, 1.); }`,
    `in vec3 p; out vec4 o; uniform int uKind; uniform vec3 uN; uniform vec4 uBox; uniform float uSnow; uniform float uDim; uniform sampler2D uTex; uniform vec3 uEye;${LIT}
float box(vec2 q, vec2 b) { vec2 d = abs(q) - b; return max(d.x, d.y); }
void main() { vec3 L = lit(p, uN); vec3 base, c;
if (uKind == 0) { float n = noise(p.xz * .35) * .6 + noise(p.xz * 1.7) * .4;
  base = mix(vec3(.05, .085, .05), vec3(.80, .86, .96), uSnow) * (.82 + .3 * n);
  c = base * (vec3(.105, .145, .250) + L * 1.15); float d = length(p.xz - uEye.xz); c = mix(c, vec3(.075, .11, .21) , smoothstep(90., 330., d)); }
else if (uKind == 1) { vec2 q = vec2((p.x - uBox.x) / uBox.z, p.y / uBox.w);  /* 0..1 across, 0..1 up */
  float fp = p.y * 1.1; float seam = smoothstep(.0, .12, abs(fract(fp) - .5) * 2. - .0) ; base = vec3(.50, .51, .55) * (.82 + .18 * seam);
  c = base * (vec3(.105, .130, .205) + L);
  float asp = uBox.z / uBox.w; vec3 warm = vec3(.95, .62, .28);
  for (int i = 0; i < 4; i++) { float cx = i == 0 ? .12 : i == 1 ? .32 : i == 2 ? .68 : .88; vec2 w = vec2((q.x - cx) * asp, q.y - .55); float b = box(w, vec2(.17, .19));
    if (b < 0.) { float m = min(abs(w.x), abs(w.y + .02)); c = mix(vec3(.55) * (vec3(.12, .14, .20) + L), warm * (.34 + .10 * noise(vec2(q.x * 60., float(i)))) * (.75 + .35 * (.5 - w.y)), step(.007, m)) + L * .05; } else if (b < .02) c = vec3(.78) * (vec3(.12, .14, .21) + L); }
  vec2 dq = vec2((q.x - .5) * asp, q.y - .36); float db = box(dq, vec2(.125, .36)); if (db < 0.) { c = vec3(.34, .07, .06) * (vec3(.22) + L); if (box(dq - vec2(0., .2), vec2(.07, .09)) < 0.) c = warm * .32; } else if (db < .02) c = vec3(.78) * (vec3(.12, .14, .21) + L); }
else if (uKind == 2) { float n = noise(p.xz * 1.3); base = mix(vec3(.10, .10, .12), vec3(.72, .78, .88), uSnow * .85) * (.85 + .25 * n); c = base * (vec3(.120, .160, .265) + L * .8); }
else { vec2 q = vec2((p.x - uBox.x) / uBox.z, 1. - (p.y - uDim) / uBox.w); vec3 t = texture(uTex, q).rgb; c = t * (vec3(.62, .74, 1.) * uSnow + L * .55); }
o = vec4(c, 1.); }`);
  const dots = program(`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol; layout(location=2) in float aSize; uniform mat4 uM; uniform float uPx; uniform float uHalo; uniform float uGlow; out vec3 c; out float s;
void main() { gl_Position = uM * vec4(aPos, 1.); float d = aSize * uPx / gl_Position.w; c = aCol; float lum = max(c.r, max(c.g, c.b));
if (uHalo > .5) { d = min(max(d, 1.6) * 6.5, 220.); if (lum < .02 || aSize <= 0.) { gl_Position = vec4(2., 2., 2., 1.); } c *= uGlow; } else { d = max(d, 1.7); if (aSize <= 0.) gl_Position = vec4(2., 2., 2., 1.); }
gl_PointSize = d; s = d; }`,
    `in vec3 c; in float s; out vec4 o; uniform float uHalo; void main() { vec2 q = gl_PointCoord * 2. - 1.; float r = dot(q, q); if (r > 1.) discard;
if (uHalo > .5) { float a = 1. - sqrt(r); o = vec4(c * (a * a * a * .55), 1.); }
else { float l = max(c.r, max(c.g, c.b)); vec3 on = mix(c, vec3(1.), .45 * l * (1. - r)); o = vec4(max(on, vec3(.045, .05, .06)), 1.); } }`);

  // ---- matrices ----
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const persp = (f, asp, n, fr) => { const t = 1 / Math.tan(f / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (fr + n) / (n - fr), -1, 0, 0, 2 * fr * n / (n - fr), 0]); };
  const look = (e, t) => {
    let z = [e[0] - t[0], e[1] - t[1], e[2] - t[2]]; let l = Math.hypot(...z); z = z.map((v) => v / l);
    let x = [z[2], 0, -z[0]]; l = Math.hypot(...x); x = x.map((v) => v / l);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const d = (a) => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1]);
  };
  function invert(m) {
    const a = Array.from(m), o = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (let c = 0; c < 4; c++) {
      let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(a[c * 4 + r]) > Math.abs(a[c * 4 + p])) p = r;
      for (let k = 0; k < 4; k++) { [a[k * 4 + c], a[k * 4 + p]] = [a[k * 4 + p], a[k * 4 + c]]; [o[k * 4 + c], o[k * 4 + p]] = [o[k * 4 + p], o[k * 4 + c]]; }
      const v = a[c * 4 + c] || 1e-9; for (let k = 0; k < 4; k++) { a[k * 4 + c] /= v; o[k * 4 + c] /= v; }
      for (let r = 0; r < 4; r++) if (r !== c) { const f = a[c * 4 + r]; for (let k = 0; k < 4; k++) { a[k * 4 + r] -= f * a[k * 4 + c]; o[k * 4 + r] -= f * o[k * 4 + c]; } }
    }
    return new Float32Array(o);
  }

  // ---- state ----
  let count = 0, set = null, geo = null;
  let clusterOf = null, weightOf = null, colors = null, nClusters = 0;
  const lPos = new Float32Array(LIGHTS * 4), lCol = new Float32Array(LIGHTS * 3);
  const bPos = gl.createBuffer(), bCol = gl.createBuffer(), bSize = gl.createBuffer(), bQuads = gl.createBuffer();
  const vDots = gl.createVertexArray(), vQuads = gl.createVertexArray(), vNone = gl.createVertexArray();
  gl.bindVertexArray(vDots);
  gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bCol); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bSize); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(vQuads);
  gl.bindBuffer(gl.ARRAY_BUFFER, bQuads); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  const tex = gl.createTexture();
  let photo = null;   // { rev, w, h }

  const bounds = (xyz) => { const b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 }; for (let i = 0; i < xyz.length; i += 3) { b.x0 = Math.min(b.x0, xyz[i]); b.x1 = Math.max(b.x1, xyz[i]); b.y0 = Math.min(b.y0, xyz[i + 1]); b.y1 = Math.max(b.y1, xyz[i + 1]); b.z0 = Math.min(b.z0, xyz[i + 2]); b.z1 = Math.max(b.z1, xyz[i + 2]); } return b; };
  // Usual distance between neighbouring pixels, for the size of the dots.
  function spacing(xyz) {
    const n = xyz.length / 3; if (n < 2) return 0;
    const d = []; const every = Math.max(1, Math.floor(n / 40));
    for (let i = 0; i < n; i += every) { let best = 1e18; for (let j = 0; j < n; j++) { if (j === i) continue; const q = (xyz[i * 3] - xyz[j * 3]) ** 2 + (xyz[i * 3 + 1] - xyz[j * 3 + 1]) ** 2 + (xyz[i * 3 + 2] - xyz[j * 3 + 2]) ** 2; if (q > 0 && q < best) best = q; } if (best < 1e18) d.push(Math.sqrt(best)); }
    d.sort((a, b) => a - b); return d.length ? d[d.length >> 1] : 0;
  }

  function setLayout(layout, s) {
    set = s;
    const hidden = new Set(s.hidden || []);
    const ms = layout.models.map((m) => ({ m, n: m.xyz.length / 3, off: !!hidden.has(m.name), b: bounds(m.xyz), dx: 0, dy: 0, dz: 0 }));
    const on = ms.filter((q) => !q.off);
    const all = (on.length ? on : ms).reduce((a, q) => ({ x0: Math.min(a.x0, q.b.x0), x1: Math.max(a.x1, q.b.x1), y0: Math.min(a.y0, q.b.y0), y1: Math.max(a.y1, q.b.y1), z0: Math.min(a.z0, (q.b.z0 + q.b.z1) / 2), z1: Math.max(a.z1, (q.b.z0 + q.b.z1) / 2) }), { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 });
    const wide = Math.max(1, all.x1 - all.x0, (all.y1 - all.y0) * 1.2), high = Math.max(1, all.y1 - all.y0);
    const isPhoto = s.scene === 'photo';
    const is3d = !isPhoto && all.z1 - all.z0 > wide * 0.08;
    const k = W / (isPhoto ? layout.size[0] : wide);
    const midX = isPhoto ? layout.size[0] / 2 : (all.x0 + all.x1) / 2;
    let wall = 0, wallX0 = 0, wallX1 = 0, front = 0;
    if (!isPhoto && !is3d) {
      const ground = on.filter((q) => q.b.y0 < all.y0 + high * 0.25);
      const back = ground.reduce((a, q) => Math.max(a, q.b.y0), all.y0);
      for (const q of ground) { q.ground = true; q.dy = -q.b.y0; q.dz = (back - q.b.y0) * 3.5 + (q.b.z1 - q.b.z0) / 2 + wide * 0.03; }
      const up = on.filter((q) => !q.ground);
      for (const q of up) {
        // A star on a tree moves with its tree.
        const cx = (q.b.x0 + q.b.x1) / 2;
        const g = ground.filter((t) => cx > t.b.x0 && cx < t.b.x1 && Math.abs(q.b.y0 - t.b.y1) < high * 0.12).sort((a, b) => Math.abs(q.b.y0 - a.b.y1) - Math.abs(q.b.y0 - b.b.y1))[0];
        if (g) { q.dy = g.dy; q.dz = g.dz; } else { q.dy = -back; q.house = true; }
      }
      const onHouse = up.filter((q) => q.house);
      if (onHouse.length && s.house !== false) {
        const eave = onHouse.filter((q) => q.b.x1 - q.b.x0 > wide * 0.35).sort((a, b) => b.b.y1 - a.b.y1)[0];
        wall = (eave ? eave.b.y0 : Math.max(...onHouse.map((q) => q.b.y1))) - back;
        wallX0 = Math.min(...onHouse.map((q) => q.b.x0)); wallX1 = Math.max(...onHouse.map((q) => q.b.x1));
        if (wallX1 - wallX0 < wide * 0.4) { const c = (wallX0 + wallX1) / 2; wallX0 = c - wide * 0.3; wallX1 = c + wide * 0.3; }
        wall = Math.max(wide * 0.12, Math.min(wide * 0.6, wall));
      }
      front = Math.max(0, ...ground.map((q) => q.dz));
    } else if (is3d) { for (const q of ms) { q.dy = -all.y0; q.dz = -(all.z0 + all.z1) / 2; } front = (all.z1 - all.z0) / 2; }

    count = ms.reduce((a, q) => a + q.n, 0);
    const pos = new Float32Array(count * 3), size = new Float32Array(count);
    clusterOf = new Uint16Array(count); weightOf = new Float32Array(count); colors = new Uint8Array(count * 3);
    let clusters = [];
    let i = 0, top = 0;
    for (const q of ms) {
      const gap = spacing(q.m.xyz) * k;
      const flood = q.m.px >= 20 && q.n <= 8;
      const dot = flood ? 1.1 : Math.max(0.16, Math.min(0.62, gap ? gap * 0.62 : 0.4));
      const parts = q.off ? 0 : Math.max(1, Math.min(8, Math.round((q.b.x1 - q.b.x0) * k / 14)));
      const first = clusters.length;
      for (let j = 0; j < parts; j++) clusters.push({ x: 0, y: 0, z: 0, n: 0, w: 0, r: 0 });
      for (let j = 0; j < q.n; j++, i++) {
        const x = (q.m.xyz[j * 3] - midX) * k, y = (q.m.xyz[j * 3 + 1] + q.dy) * k, z = (q.m.xyz[j * 3 + 2] + q.dz) * k;
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        size[i] = q.off ? 0 : dot;
        if (q.off) { clusterOf[i] = 65535; continue; }
        top = Math.max(top, y);
        const c = first + Math.min(parts - 1, Math.floor((q.m.xyz[j * 3] - q.b.x0) / Math.max(1e-6, q.b.x1 - q.b.x0) * parts));
        clusterOf[i] = c; weightOf[i] = flood ? 160 : 1;
        const C = clusters[c]; C.x += x; C.y += y; C.z += z; C.n++; C.w += weightOf[i]; if (flood) C.flood = true;
      }
    }
    clusters.forEach((c, id) => { c.ids = [id]; if (c.n) { c.x /= c.n; c.y /= c.n; c.z /= c.n; } });
    clusters = clusters.filter((c) => c.n);
    while (clusters.length > LIGHTS) {   // join the two nearest until they fit
      let best = [1e18, 0, 1];
      for (let a = 0; a < clusters.length; a++) for (let b = a + 1; b < clusters.length; b++) { const A = clusters[a], B = clusters[b]; const d = ((A.x - B.x) ** 2 + (A.y - B.y) ** 2 + (A.z - B.z) ** 2) * (A.n + B.n) ** 0.5; if (d < best[0]) best = [d, a, b]; }
      const A = clusters[best[1]], B = clusters[best[2]], t = A.n + B.n;
      for (const a of ['x', 'y', 'z']) A[a] = (A[a] * A.n + B[a] * B.n) / t;
      A.n = t; A.w += B.w; A.flood = A.flood || B.flood; A.ids.push(...B.ids); clusters.splice(best[2], 1);
    }
    const map = new Uint16Array(65536).fill(65535);
    clusters.forEach((c, j) => { for (const id of c.ids) map[id] = j; });
    for (let j = 0; j < count; j++) clusterOf[j] = map[clusterOf[j]];
    nClusters = clusters.length;
    lPos.fill(0);
    clusters.forEach((c, j) => lPos.set([c.x, c.y, c.z + (c.flood ? 5 : 1.2), c.flood ? 21 : 8.5], j * 4));

    gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bSize); gl.bufferData(gl.ARRAY_BUFFER, size, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bCol); gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);

    // Surfaces
    const quads = [], parts = [];
    const quad = (a, b, c, d, kind, n, box) => { parts.push({ first: quads.length / 3, kind, n, box }); quads.push(...a, ...b, ...c, ...a, ...c, ...d); };
    let ty = top * 0.46;
    if (isPhoto) {
      const h = photo && photo.w ? W * s.photo.scale * photo.h / photo.w : layout.size[1] * k * s.photo.scale, w = W * s.photo.scale;
      const x0 = -w / 2 + s.photo.x * W, y0 = layout.size[1] * k / 2 - h / 2 + s.photo.y * W;
      quad([x0, y0, -0.6], [x0 + w, y0, -0.6], [x0 + w, y0 + h, -0.6], [x0, y0 + h, -0.6], 3, [0, 0, 1], [x0, y0, w, h]);
      ty = layout.size[1] * k / 2; top = layout.size[1] * k;
    } else {
      quad([-400, 0, -400], [400, 0, -400], [400, 0, 400], [-400, 0, 400], 0, [0, 1, 0], [0, 0, 1, 1]);
      if (wall) {
        const pad = 1.5, x0 = (wallX0 - midX) * k - pad, x1 = (wallX1 - midX) * k + pad, h = wall * k, z = -0.9, over = 1.6;
        quad([x0, 0, z], [x1, 0, z], [x1, h, z], [x0, h, z], 1, [0, 0, 1], [x0, 0, x1 - x0, h]);
        const rise = Math.max(8, h * 0.42), deep = 26;
        for (const [x, n] of [[x0, -1], [x1, 1]]) quad([x, 0, z], [x, 0, z - deep * 2], [x, h, z - deep * 2], [x, h, z], 2, [n, 0, 0], [0, 0, 1, 1]);
        const l = Math.hypot(rise, deep);
        quad([x0 - over, h - 0.5, z + 0.35], [x1 + over, h - 0.5, z + 0.35], [x1 + over, h + rise, z - deep], [x0 - over, h + rise, z - deep], 2, [0, deep / l, rise / l], [0, 0, 1, 1]);
        top = Math.max(top, h + rise); ty = (h + rise) * 0.35;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, bQuads); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(quads), gl.STATIC_DRAW);
    geo = { parts, top, ty, front: front * k, isPhoto, is3d };
    if (isPhoto) loadPhoto(s.photo.rev, layout);
  }

  let photoUrl = (rev) => '/api/virtual/photo?rev=' + rev;
  function loadPhoto(rev, layout) {
    if (photo && photo.rev === rev) return;
    photo = { rev, w: 0, h: 0 };
    const im = new Image();
    im.onload = () => {
      if (!photo || photo.rev !== rev) return;
      const f = Math.min(1, 2048 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * f); c.height = Math.round(im.naturalHeight * f);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      photo = { rev, w: im.naturalWidth, h: im.naturalHeight };
      setLayout(layout, set);
    };
    im.src = photoUrl(rev);
  }

  const sum = new Float32Array(LIGHTS * 3);
  function setColors(src) {
    if (!count) return;
    colors.set(src.length > colors.length ? src.subarray(0, colors.length) : src);
    gl.bindBuffer(gl.ARRAY_BUFFER, bCol); gl.bufferSubData(gl.ARRAY_BUFFER, 0, colors);
    sum.fill(0);
    for (let i = 0; i < count; i++) { const c = clusterOf[i]; if (c === 65535) continue; const w = weightOf[i]; sum[c * 3] += colors[i * 3] * w; sum[c * 3 + 1] += colors[i * 3 + 1] * w; sum[c * 3 + 2] += colors[i * 3 + 2] * w; }
    lCol.fill(0);
    for (let j = 0; j < nClusters * 3; j++) lCol[j] = (1 - Math.exp(-sum[j] / 255 / 55)) * 1.15 * set.glow;
  }

  // ---- camera: drifts gently until someone takes hold of it ----
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cam = { yaw: 0, pitch: 0, zoom: 1, held: false, t0: 0 };
  const eased = { yaw: 0, pitch: 0, zoom: 1, x: 0 };
  function reset() { cam.yaw = 0; cam.pitch = 0; cam.zoom = 1; cam.held = false; cam.t0 = performance.now(); }
  const fingers = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', (e) => { fingers.set(e.pointerId, [e.clientX, e.clientY]); try { canvas.setPointerCapture(e.pointerId); } catch (_) {} pinch = 0; });
  canvas.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId); if (!was) return;
    if (!cam.held) { cam.held = true; cam.yaw = eased.yaw; cam.pitch = eased.pitch; }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { const [a, b] = [...fingers.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) cam.zoom *= pinch / d; pinch = d; }
    else { cam.yaw -= (e.clientX - was[0]) * 0.0032; cam.pitch += (e.clientY - was[1]) * 0.0022; }
    limit();
  });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => { fingers.delete(e.pointerId); pinch = 0; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.zoom *= Math.exp(e.deltaY * 0.0011); limit(); }, { passive: false });
  canvas.addEventListener('dblclick', reset);
  function limit() { const m = geo && geo.isPhoto ? 0.3 : geo && geo.is3d ? 3.14 : 1.05; cam.yaw = Math.max(-m, Math.min(m, cam.yaw)); cam.pitch = Math.max(-0.07, Math.min(0.75, cam.pitch)); cam.zoom = Math.max(0.28, Math.min(1.6, cam.zoom)); }

  function draw(now) {
    if (!geo || gl.isContextLost()) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const asp = w / h, fov = 0.62;
    // A tall phone sees part of the yard at a time and drifts across it.
    const show = asp < 1 ? 64 : 108;
    const t = still ? 0 : (now - cam.t0) / 1000;
    let yaw = cam.yaw, pitch = cam.pitch, x = 0;
    if (!cam.held) { yaw = Math.sin(t / 11) * (geo.isPhoto ? 0.03 : 0.13); pitch = 0; x = asp < 1 ? Math.sin(t / 9) * 17 : 0; } else x = asp < 1 ? Math.max(-22, Math.min(22, -cam.yaw * 40)) : 0;
    const e = 0.10; eased.yaw += (yaw - eased.yaw) * e; eased.pitch += (pitch - eased.pitch) * e; eased.zoom += (cam.zoom - eased.zoom) * e; eased.x += (x - eased.x) * e;
    let dist = Math.max(show / 2 / Math.tan(fov / 2) / asp, geo.top * 0.62 / Math.tan(fov / 2));
    dist = (dist + (asp < 1 ? 0 : geo.front * 0.35)) * eased.zoom;
    const p0 = (geo.isPhoto ? 0 : 0.075) + eased.pitch;
    const T = [eased.x, geo.ty, geo.isPhoto ? 0 : geo.front * 0.3];
    const eye = [T[0] + Math.sin(eased.yaw) * Math.cos(p0) * dist, Math.max(1.5, T[1] + Math.sin(p0) * dist), T[2] + Math.cos(eased.yaw) * Math.cos(p0) * dist];
    const M = mul(persp(fov, asp, 1, 1600), look(eye, T));

    gl.viewport(0, 0, w, h);
    gl.clearColor(0.02, 0.03, 0.07, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(sky.p); gl.uniformMatrix4fv(sky.u.uInv, false, invert(M)); gl.uniform1f(sky.u.uT, still ? 0 : (now / 1000) % 1000);
    gl.bindVertexArray(vNone); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    gl.useProgram(solid.p); gl.bindVertexArray(vQuads);
    gl.uniformMatrix4fv(solid.u.uM, false, M); gl.uniform4fv(solid.u.uL, lPos); gl.uniform3fv(solid.u.uC, lCol); gl.uniform3fv(solid.u.uEye, eye);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const q of geo.parts) {
      if (q.kind === 3 && !(photo && photo.w)) continue;
      gl.uniform1i(solid.u.uKind, q.kind); gl.uniform3fv(solid.u.uN, q.n);
      gl.uniform1f(solid.u.uSnow, q.kind === 3 ? set.photo.dim : set.ground === 'snow' ? 1 : 0);
      gl.uniform4f(solid.u.uBox, q.box[0], 0, q.box[2], q.box[3]); gl.uniform1f(solid.u.uDim, q.box[1]);
      gl.drawArrays(gl.TRIANGLES, q.first, 6);
    }
    gl.useProgram(dots.p); gl.bindVertexArray(vDots);
    gl.uniformMatrix4fv(dots.u.uM, false, M); gl.uniform1f(dots.u.uPx, h / 2 / Math.tan(fov / 2)); gl.uniform1f(dots.u.uGlow, set.glow);
    gl.uniform1f(dots.u.uHalo, 0); gl.drawArrays(gl.POINTS, 0, count);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    gl.uniform1f(dots.u.uHalo, 1); gl.drawArrays(gl.POINTS, 0, count);
    gl.depthMask(true); gl.bindVertexArray(null);
  }
  return { setLayout, setColors, draw, reset, get count() { return count; }, get colors() { return colors; }, set photoUrl(f) { photoUrl = f; } };
};
