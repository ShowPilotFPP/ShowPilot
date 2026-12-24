// Virtual show: the 3D scene (plain WebGL2, no library).
//
//   VirtualPlace.stand(layout, scene)   where every prop goes, and the size of
//                                       the automatic house (no drawing)
//   VirtualPlace.auto(stood)            the automatic house and yard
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
// light the ground, the house and the yard.
//
// Everything is in scene units: the layout is 100 wide, x 0 is its middle,
// y 0 the ground, z grows toward the viewer.
//
// The place (settings.place, made in the admin; null = automatic):
//   { z, walls:{material,color}, trim, roof:{material,color,snow}, inside,
//     blocks:[{id,x,w,h,z,roof,pitch}]     house sections, x = left edge, h = eave
//     items:[{id,kind,x,y,w,h,color}]      window door garage porch chimney; x = middle
//     yard:[{id,kind,x,z,w,s,color}]       pine tree bush fence snowman mailbox driveway path
//     sky:{moon,stars,snowfall,light}, back }
(function () {
  'use strict';
  const W = 100;
  const bounds = (xyz) => { const b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 }; for (let i = 0; i < xyz.length; i += 3) { b.x0 = Math.min(b.x0, xyz[i]); b.x1 = Math.max(b.x1, xyz[i]); b.y0 = Math.min(b.y0, xyz[i + 1]); b.y1 = Math.max(b.y1, xyz[i + 1]); b.z0 = Math.min(b.z0, xyz[i + 2]); b.z1 = Math.max(b.z1, xyz[i + 2]); } return b; };
  // The front of the house at x: how far forward its frontmost section is.
  const frontAt = (place, x) => { let z = null; for (const b of (place ? place.blocks : [])) if (x >= b.x - 0.01 && x <= b.x + b.w + 0.01) z = Math.max(z === null ? -1e9 : z, b.z); return z === null ? 0 : z + (place.z || 0); };

  function stand(layout, s) {
    const hidden = new Set(s.hidden || []);
    const ms = layout.models.map((m) => ({ m, n: m.xyz.length / 3, off: hidden.has(m.name), b: bounds(m.xyz), dy: 0, dz: 0 }));
    const on = ms.some((q) => !q.off) ? ms.filter((q) => !q.off) : ms;
    const all = on.reduce((a, q) => ({ x0: Math.min(a.x0, q.b.x0), x1: Math.max(a.x1, q.b.x1), y0: Math.min(a.y0, q.b.y0), y1: Math.max(a.y1, q.b.y1), z0: Math.min(a.z0, (q.b.z0 + q.b.z1) / 2), z1: Math.max(a.z1, (q.b.z0 + q.b.z1) / 2) }), { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 });
    const wide = Math.max(1, all.x1 - all.x0, (all.y1 - all.y0) * 1.2), high = Math.max(1, all.y1 - all.y0);
    const isPhoto = s.scene === 'photo';
    const is3d = !isPhoto && all.z1 - all.z0 > wide * 0.08;
    const k = W / (isPhoto ? layout.size[0] : wide);
    const midX = isPhoto ? layout.size[0] / 2 : (all.x0 + all.x1) / 2;
    const out = { ms, k, midX, isPhoto, is3d, front: 0, house: null };
    if (isPhoto) return out;
    if (is3d) { for (const q of ms) { q.dy = -all.y0; q.dz = -(all.z0 + all.z1) / 2; } out.front = (all.z1 - all.z0) / 2 * k; return out; }
    const ground = on.filter((q) => q.b.y0 < all.y0 + high * 0.25);
    const back = ground.reduce((a, q) => Math.max(a, q.b.y0), all.y0);
    for (const q of ground) { q.ground = true; q.dy = -q.b.y0; q.dz = (back - q.b.y0) * 3.5 + (q.b.z1 - q.b.z0) / 2 + wide * 0.03; }
    const onHouse = [];
    for (const q of on) {
      if (q.ground) continue;
      const cx = (q.b.x0 + q.b.x1) / 2;       // a star on a tree moves with its tree
      const g = ground.filter((t) => cx > t.b.x0 && cx < t.b.x1 && Math.abs(q.b.y0 - t.b.y1) < high * 0.12).sort((a, b) => Math.abs(q.b.y0 - a.b.y1) - Math.abs(q.b.y0 - b.b.y1))[0];
      if (g) { q.dy = g.dy; q.dz = g.dz; q.on = g; } else { q.dy = -back; q.house = true; onHouse.push(q); }
    }
    out.front = Math.max(0, ...ground.map((q) => q.dz)) * k;
    if (onHouse.length) {
      const eave = onHouse.filter((q) => q.b.x1 - q.b.x0 > wide * 0.35).sort((a, b) => b.b.y1 - a.b.y1)[0];
      let h = (eave ? eave.b.y0 : Math.max(...onHouse.map((q) => q.b.y1))) - back;
      let x0 = Math.min(...onHouse.map((q) => q.b.x0)), x1 = Math.max(...onHouse.map((q) => q.b.x1));
      if (x1 - x0 < wide * 0.4) { const c = (x0 + x1) / 2; x0 = c - wide * 0.3; x1 = c + wide * 0.3; }
      h = Math.max(wide * 0.12, Math.min(wide * 0.6, h));
      out.house = { x: (x0 - midX) * k - 1.5, w: (x1 - x0) * k + 3, h: h * k };
    }
    return out;
  }
  function auto(st) {
    const r = (v) => Math.round(v * 10) / 10;
    const H = (st && st.house) || { x: -40, w: 80, h: 26 };
    const at = (f) => r(H.x + H.w * f), ww = Math.min(H.w * 0.14, H.h * 0.36), wh = H.h * 0.36;
    return {
      z: st && st.is3d ? r(-st.front - 6) : 0,
      walls: { material: 'siding', color: '#8b929e' }, trim: '#e8e8ea', roof: { material: 'shingles', color: '#4a4d57', snow: true }, inside: true,
      blocks: [{ id: 'main', x: r(H.x), w: r(H.w), h: r(H.h), z: 0, roof: 'side', pitch: 0.42 }],
      items: [0.12, 0.32, 0.68, 0.88].map((f, i) => ({ id: 'w' + (i + 1), kind: 'window', x: at(f), y: r(H.h * 0.38), w: r(ww), h: r(wh), color: '' })).concat([{ id: 'd1', kind: 'door', x: at(0.5), y: 0, w: r(Math.min(H.w * 0.1, H.h * 0.3)), h: r(H.h * 0.7), color: '#7a1f1c' }]),
      yard: [], sky: { moon: true, stars: true, snowfall: false, light: 1 }, back: 'pines',
    };
  }
  window.VirtualPlace = { stand, auto, frontAt };

window.VirtualScene = function (canvas) {
  'use strict';
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const LIGHTS = 28;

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
    gl.linkProgram(p);
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[a] = gl.getUniformLocation(p, a); }
    return { p, u };
  }
  const sky = program(`out vec2 v; void main() { v = vec2((gl_VertexID & 1) * 4 - 1, (gl_VertexID >> 1) * 4 - 1); gl_Position = vec4(v, .9999, 1.); }`,
    `in vec2 v; out vec4 o; uniform mat4 uInv; uniform float uT; uniform vec3 uSky;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.98, 78.23))) * 43758.54); }
void main() { vec4 a = uInv * vec4(v, 1., 1.); vec4 b = uInv * vec4(v, -1., 1.); vec3 d = normalize(a.xyz / a.w - b.xyz / b.w); float up = max(d.y, 0.);
vec3 c = mix(vec3(.105, .15, .275), vec3(.014, .024, .065), smoothstep(0., .42, up)) * uSky.z;
vec2 g = vec2(atan(d.x, -d.z), d.y) * 90.; vec2 id = floor(g); vec2 f = fract(g) - .5; float r = h(id);
if (uSky.y > .5 && r > .97 && up > .02) { vec2 off = vec2(h(id + 3.), h(id + 7.)) * .6 - .3; c += vec3(.8, .87, 1.) * smoothstep(.13, .0, length(f - off)) * (.35 + .5 * h(id + 9.)) * (.8 + .2 * sin(uT * 1.7 + r * 900.)); }
if (uSky.x > .5) { vec3 m = normalize(vec3(-.52, .20, -1.)); float q = distance(d, m); c = mix(c, vec3(.93, .94, .88) * (.9 + .08 * sin(d.x * 190. + 1.) * sin(d.y * 230.)), smoothstep(.026, .0235, q)); c += vec3(.30, .36, .48) * exp(-q * 9.) * .42; }
o = vec4(c, 1.); }`);
  // One mesh for the ground, house and yard. aMat: 0 ground, 1 siding, 2 brick,
  // 3 stucco, 4 stone, 5 logs, 6 shingles, 7 metal roof, 8 plain, 9 lit window,
  // 10 leaves, 11 concrete, 12 garage door, 13 photo, 14 dark shape far away
  const solid = program(`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aN; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aC; layout(location=4) in float aMat;
uniform mat4 uM; out vec3 p; out vec3 n; out vec2 uv; out vec3 col; flat out int mat; void main() { p = aPos; n = aN; uv = aUv; col = aC; mat = int(aMat + .5); gl_Position = uM * vec4(aPos, 1.); }`,
    `in vec3 p; in vec3 n; in vec2 uv; in vec3 col; flat in int mat; out vec4 o; uniform vec4 uPlace; uniform sampler2D uTex; uniform vec3 uEye;${LIT}
float line(float x, float w) { float f = abs(fract(x) - .5); return smoothstep(.5 - w, .5, f); }
void main() { vec3 N = normalize(n); float snow = uPlace.x, light = uPlace.y;
if (mat == 13) { vec3 t = texture(uTex, uv).rgb; o = vec4(t * (vec3(.62, .74, 1.) * uPlace.w + lit(p, N) * .55), 1.); return; }
if (mat == 9) { float g = .62 + .38 * noise(vec2(p.x * 2.6, p.y * .12)); o = vec4(mix(col * .10 * light, vec3(.98, .66, .30) * g * .62, col.r > .5 ? 1. : 0.) * (.8 + .35 * uv.y) + lit(p, N) * .06, 1.); return; }
if (mat == 14) { o = vec4(col * light, 1.); return; }
vec3 b = col; float cover = 0.;
if (mat == 0) { float q = noise(p.xz * .35) * .6 + noise(p.xz * 1.7) * .4; b = mix(vec3(.085, .135, .07), vec3(.82, .88, .97), snow) * (.82 + .3 * q); }
else if (mat == 1) b *= 1. - .34 * line(uv.y / 1.7, .09);
else if (mat == 2) { float r = floor(uv.y / .95); float x = uv.x / 2.3 + mod(r, 2.) * .5; float m = max(line(uv.y / .95, .09), line(x, .045)); b = mix(b * (.78 + .4 * hash(vec2(floor(x + .5), r))), vec3(.55), m * .55); }
else if (mat == 3) b *= .88 + .2 * noise(uv * 3.);
else if (mat == 4) { vec2 q = uv / vec2(3.1, 1.9); q.x += .5 * mod(floor(q.y), 2.) + .22 * noise(uv * .5); float m = max(line(q.x, .06), line(q.y, .09)); b = mix(b * (.6 + .65 * hash(floor(q + .5))), vec3(.24), m); }
else if (mat == 5) b *= .52 + .55 * sin(fract(uv.y / 2.3) * 3.1416) ;
else if (mat == 6) { float r = floor(uv.y / 1.5); b *= (.8 + .35 * hash(vec2(floor(uv.x / 1.6 + mod(r, 2.) * .5), r))) * (1. - .3 * line(uv.y / 1.5, .08)); cover = uPlace.z; }
else if (mat == 7) { b *= 1. - .42 * line(uv.x / 3.4, .05) + .22 * line(uv.x / 3.4 + .06, .04); cover = uPlace.z; }
else if (mat == 10) { b *= .65 + .6 * noise(uv * 2.4 + p.xy); cover = snow * .9; }
else if (mat == 11) { b *= .85 + .25 * noise(p.xz * 1.2); }
else if (mat == 12) b *= 1. - .4 * max(line(uv.y * 4., .035), .7 * line(uv.x * 4., .012));
else cover = snow * .8;
if (cover > 0.) { float w = cover * smoothstep(.25, .62, N.y + .22 * (noise(p.xz * .8) - .5)); b = mix(b, vec3(.80, .86, .95) * (.9 + .15 * noise(p.xz)), w); }
vec3 amb = light * (mix(vec3(.085, .105, .165), vec3(.125, .160, .255), N.y * .5 + .5) + vec3(.075, .088, .125) * max(dot(N, normalize(vec3(-.45, .55, .75))), 0.));
vec3 L = lit(p, N); vec3 c = b * (amb + L * 1.1);
if (mat == 0 || mat == 11) c = mix(c, vec3(.105, .15, .275) * light, smoothstep(110., 340., length(p.xz - uEye.xz)));
o = vec4(c, 1.); }`);
  // Big lights (floods) are a soft disc of light as wide as xLights draws them,
  // with a small lamp in the middle; ordinary pixels a dot with a halo.
  const dots = program(`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol; layout(location=2) in float aSize; uniform mat4 uM; uniform float uPx; uniform float uHalo; uniform float uGlow; uniform float uMin; out vec3 c; flat out float big;
void main() { gl_Position = uM * vec4(aPos, 1.); c = aCol; float lum = max(c.r, max(c.g, c.b)); big = aSize > 1.5 ? 1. : 0.; float w = gl_Position.w; float d;
if (uHalo > .5) { d = big > .5 ? min(aSize * 1.7 * uPx / w, 1000.) : min(max(aSize * uPx / w, uMin) * 6.5, 240.); c *= uGlow; if (lum < .02) gl_Position = vec4(2., 2., 2., 1.); }
else d = max((big > .5 ? min(aSize * .22, 1.1) : aSize) * uPx / w, uMin);
if (aSize <= 0.) gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = d; }`,
    `in vec3 c; flat in float big; out vec4 o; uniform float uHalo; void main() { vec2 q = gl_PointCoord * 2. - 1.; float r = dot(q, q); if (r > 1.) discard;
if (uHalo > .5) { float a = 1. - sqrt(r); o = vec4(big > .5 ? c * smoothstep(0., .5, a) * (.42 + .4 * a) : c * (a * a * a * .55), 1.); }
else { float l = max(c.r, max(c.g, c.b)); vec3 on = mix(c, vec3(1.), .45 * l * (1. - r)); o = vec4(max(on, vec3(.045, .05, .06)), 1.); } }`);
  const flakes = program(`uniform mat4 uM; uniform float uT; uniform float uPx; out float a; float h(float n) { return fract(sin(n * 91.345) * 47453.5453); }
void main() { float i = float(gl_VertexID); float s = .6 + h(i + 5.) * .8; vec3 p = vec3((h(i) - .5) * 190., 95. - mod(h(i + 1.) * 95. + uT * 6. * s, 95.), h(i + 2.) * 110. - 15.); p.x += sin(uT * .6 * s + i) * 2.2; gl_Position = uM * vec4(p, 1.); gl_PointSize = clamp(.42 * s * uPx / gl_Position.w, 1.5, 14.); a = .25 + .4 * h(i + 7.); }`,
    `in float a; out vec4 o; void main() { vec2 q = gl_PointCoord * 2. - 1.; o = vec4(vec3(.8, .87, 1.) * a * max(0., 1. - dot(q, q)), 1.); }`);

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
  gl.bindBuffer(gl.ARRAY_BUFFER, bQuads);
  [[3, 0], [3, 12], [2, 24], [3, 32], [1, 44]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 48, at); });
  gl.bindVertexArray(null);
  const tex = gl.createTexture();
  let photo = null;   // { rev, w, h }

  // Usual distance between neighbouring pixels, for the size of the dots.
  function spacing(xyz) {
    const n = xyz.length / 3; if (n < 2) return 0;
    const d = []; const every = Math.max(1, Math.floor(n / 40));
    for (let i = 0; i < n; i += every) { let best = 1e18; for (let j = 0; j < n; j++) { if (j === i) continue; const q = (xyz[i * 3] - xyz[j * 3]) ** 2 + (xyz[i * 3 + 1] - xyz[j * 3 + 1]) ** 2 + (xyz[i * 3 + 2] - xyz[j * 3 + 2]) ** 2; if (q > 0 && q < best) best = q; } if (best < 1e18) d.push(Math.sqrt(best)); }
    d.sort((a, b) => a - b); return d.length ? d[d.length >> 1] : 0;
  }

  // ---- the ground, house and yard, as one mesh ----
  const MAT = { siding: 1, brick: 2, stucco: 3, stone: 4, logs: 5, shingles: 6, metal: 7 };
  const rgb = (hex, d) => { const m = /^#([0-9a-f]{6})$/i.exec(hex || '') || /^#([0-9a-f]{6})$/i.exec(d || '#808080'); const n = parseInt(m[1], 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((v) => v * v * 0.55 + v * 0.45); };
  function Mesh() {
    const v = [];
    const tri = (a, b, c, n, col, mat, ua, ub, uc) => { for (const [p, u] of [[a, ua], [b, ub], [c, uc]]) v.push(p[0], p[1], p[2], n[0], n[1], n[2], u[0], u[1], col[0], col[1], col[2], mat); };
    const cross = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const me = {
      v,
      // a, b along the bottom, then c, d along the top; seen from outside a is on the left
      quad(a, b, c, d, col, mat, uv) { const n = cross(a, b, c), w = dist(a, b), h = dist(a, d); const U = uv || [[a[0] + a[2], a[1]], [a[0] + a[2] + w, a[1]], [a[0] + a[2] + w, a[1] + h], [a[0] + a[2], a[1] + h]]; tri(a, b, c, n, col, mat, U[0], U[1], U[2]); tri(a, c, d, n, col, mat, U[0], U[2], U[3]); },
      tri(a, b, c, col, mat) { const n = cross(a, b, c); tri(a, b, c, n, col, mat, [a[0] + a[2], a[1]], [b[0] + b[2], b[1]], [c[0] + c[2], c[1]]); },
      box(x0, x1, y0, y1, z0, z1, col, mat) {
        me.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col, mat);
        me.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col, mat);
        me.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col, mat);
        me.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col, mat);
      },
      // Round things: rings of [radius, height], smooth sideways.
      lathe(cx, cz, rings, col, mat, seg = 12, sx = 1) {
        for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < seg; i++) {
          const P = (q, j) => { const a = j / seg * Math.PI * 2; return [cx + Math.sin(a) * rings[q][0] * sx, rings[q][1], cz + Math.cos(a) * rings[q][0]]; };
          const dr = rings[r][0] - rings[r + 1][0], dy = rings[r + 1][1] - rings[r][1], l = Math.hypot(dr, dy) || 1;
          const N = (j) => { const a = j / seg * Math.PI * 2; return [Math.sin(a) * dy / l, dr / l, Math.cos(a) * dy / l]; };
          const a = P(r, i), b = P(r, i + 1), c = P(r + 1, i + 1), d = P(r + 1, i), na = N(i), nb = N(i + 1);
          for (const [p, n] of [[a, na], [b, nb], [c, nb], [a, na], [c, nb], [d, na]]) v.push(...p, ...n, p[0] + p[2], p[1], ...col, mat);
        }
      },
      ball(cx, cy, cz, r, col, mat, sy = 1, sx = 1) { const n = 7, rings = []; for (let i = 0; i <= n; i++) { const a = Math.PI * i / n; rings.push([Math.sin(a) * r, cy - Math.cos(a) * r * sy]); } me.lathe(cx, cz, rings, col, mat, 14, sx); },
    };
    return me;
  }
  function buildHouse(m, place) {
    const wall = rgb(place.walls.color), wm = MAT[place.walls.material] || 1, trim = rgb(place.trim), roof = rgb(place.roof.color), rm = MAT[place.roof.material] || 6;
    let top = 0;
    const Z = (place.z || 0) - 0.9;
    for (const b of place.blocks) {
      const x0 = b.x, x1 = b.x + b.w, h = b.h, z1 = Z + b.z, deep = Math.max(16, Math.min(46, b.w * 0.6)), z0 = z1 - deep - b.z, o = 1.6, t = 0.9;
      m.box(x0, x1, 0, h, z0, z1, wall, wm);
      const span = b.roof === 'front' ? b.w / 2 : (z1 - z0) / 2, rise = b.roof === 'flat' ? 0 : span * b.pitch, cz = (z0 + z1) / 2, cx = (x0 + x1) / 2, sl = b.pitch * o, e = h - sl;
      const R = (a, bb, c, d) => { const w = Math.hypot(a[0] - bb[0], a[2] - bb[2]), l = Math.hypot(a[0] - d[0], a[1] - d[1], a[2] - d[2]); m.quad(a, bb, c, d, roof, rm, [[0, 0], [w, 0], [w, l], [0, l]]); };
      if (b.roof === 'flat') { m.box(x0 - 0.5, x1 + 0.5, h, h + 1.6, z0 - 0.5, z1 + 0.5, trim, 8); top = Math.max(top, h + 1.6); }
      else if (b.roof === 'front') {
        m.tri([x0, h, z1], [x1, h, z1], [cx, h + rise, z1], wall, wm);
        R([x0 - o, e, z0], [x0 - o, e, z1 + o], [cx, h + rise, z1 + o], [cx, h + rise, z0]);
        R([x1 + o, e, z1 + o], [x1 + o, e, z0], [cx, h + rise, z0], [cx, h + rise, z1 + o]);
        for (const [a, c] of [[[x0 - o, e, z1 + o], [cx, h + rise, z1 + o]], [[cx, h + rise, z1 + o], [x1 + o, e, z1 + o]]]) m.quad([a[0], a[1] - t, a[2] + 0.05], [c[0], c[1] - t, c[2] + 0.05], [c[0], c[1] + 0.1, c[2] + 0.05], [a[0], a[1] + 0.1, a[2] + 0.05], trim, 8);
      } else {
        const hip = b.roof === 'hip' ? Math.min(b.w * 0.42, (z1 - z0) / 2) : -o;
        R([x0 - o, e, z1 + o], [x1 + o, e, z1 + o], [x1 - hip, h + rise, cz], [x0 + hip, h + rise, cz]);
        R([x1 + o, e, z0 - o], [x0 - o, e, z0 - o], [x0 + hip, h + rise, cz], [x1 - hip, h + rise, cz]);
        if (b.roof === 'hip') { const s = (a, c, d) => m.tri(a, c, d, roof, rm); s([x0 - o, e, z0 - o], [x0 - o, e, z1 + o], [x0 + hip, h + rise, cz]); s([x1 + o, e, z1 + o], [x1 + o, e, z0 - o], [x1 - hip, h + rise, cz]); }
        else { m.tri([x0, h, z0], [x0, h, z1], [x0, h + rise, cz], wall, wm); m.tri([x1, h, z1], [x1, h, z0], [x1, h + rise, cz], wall, wm); }
        m.box(x0 - o, x1 + o, e - t, e + 0.05, z1 + o - 0.3, z1 + o, trim, 8);
      }
      top = Math.max(top, h + rise);
    }
    for (const q of place.items) {
      const x0 = q.x - q.w / 2, x1 = q.x + q.w / 2, y0 = q.y, y1 = q.y + q.h, z = P.frontAt(place, q.x) - 0.9, f = Math.max(0.35, Math.min(q.w, q.h) * 0.06);
      const face = (a, b, c, d, dz, col, mat) => m.quad([a, c, z + dz], [b, c, z + dz], [b, d, z + dz], [a, d, z + dz], col, mat, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      const glass = place.inside ? [1, 1, 1] : [0.25, 0.3, 0.4];
      if (q.kind === 'window') {
        m.box(x0 - f, x1 + f, y0 - f, y1 + f, z, z + 0.25, trim, 8); face(x0, x1, y0, y1, 0.3, glass, 9);
        if (q.color) for (const s of [-1, 1]) { const w = q.w * 0.24, a = s < 0 ? x0 - f - w : x1 + f; m.box(a, a + w, y0 - f, y1 + f, z, z + 0.3, rgb(q.color), 1); }
        const g = Math.max(0.16, f * 0.4); m.box(q.x - g / 2, q.x + g / 2, y0, y1, z + 0.3, z + 0.42, trim, 8); m.box(x0, x1, (y0 + y1) / 2 - g / 2, (y0 + y1) / 2 + g / 2, z + 0.3, z + 0.42, trim, 8);
      } else if (q.kind === 'door') {
        m.box(x0 - f, x1 + f, y0, y1 + f, z, z + 0.25, trim, 8); face(x0, x1, y0, y1, 0.32, rgb(q.color, '#7a1f1c'), 8); face(x0 + q.w * 0.22, x1 - q.w * 0.22, y0 + q.h * 0.6, y0 + q.h * 0.88, 0.4, glass, 9);
      } else if (q.kind === 'garage') { m.box(x0 - f, x1 + f, y0, y1 + f, z, z + 0.25, trim, 8); face(x0, x1, y0, y1, 0.32, rgb(q.color, '#dcdde0'), 12); }
      else if (q.kind === 'porch') {
        const d = 9, n = Math.max(2, Math.min(7, Math.round(q.w / 13) + 1));
        m.box(x0, x1, 0, 0.9, z, z + d, [0.35, 0.35, 0.36], 11);
        for (let i = 0; i < n; i++) { const x = x0 + 0.7 + (q.w - 1.4) * i / (n - 1); m.box(x - 0.45, x + 0.45, 0.9, q.h, z + d - 1.3, z + d - 0.4, trim, 8); }
        m.box(x0 - 0.6, x1 + 0.6, q.h, q.h + 0.9, z + d - 0.7, z + d + 0.3, trim, 8);
        const l = Math.hypot(d + 0.3, 3); m.quad([x0 - 1, q.h + 0.9, z + d + 0.4], [x1 + 1, q.h + 0.9, z + d + 0.4], [x1 + 1, q.h + 3.9, z], [x0 - 1, q.h + 3.9, z], roof, rm, [[0, 0], [q.w, 0], [q.w, l], [0, l]]);
      } else if (q.kind === 'chimney') { const zc = z - 13; m.box(x0, x1, q.y, y1, zc - q.w / 2, zc + q.w / 2, rgb(q.color, '#7d4a3c'), 2); top = Math.max(top, y1); }
    }
    return top;
  }
  function buildYard(m, place, s) {
    for (const q of place.yard) {
      const g = q.s || 1, x = q.x, z = q.z;
      if (q.kind === 'pine') { m.lathe(x, z, [[0.8 * g, 0], [0.7 * g, 4 * g]], [0.16, 0.10, 0.06], 8, 8); for (let i = 0; i < 4; i++) { const y = (2.6 + i * 4.3) * g, r = (6.4 - i * 1.4) * g; m.lathe(x, z, [[r, y], [r * 0.32, y + 5 * g], [0, y + (i === 3 ? 7.5 : 5.4) * g]], rgb(q.color, '#2c4a35'), 10, 11); } }
      else if (q.kind === 'tree') { m.lathe(x, z, [[1.1 * g, 0], [0.8 * g, 11 * g]], [0.17, 0.11, 0.07], 8, 8); const c = rgb(q.color, '#35502f'); m.ball(x, 17 * g, z, 6.6 * g, c, 10, 0.95); m.ball(x - 4 * g, 14 * g, z + g, 4.6 * g, c, 10); m.ball(x + 4.2 * g, 14.6 * g, z - g, 4.8 * g, c, 10); }
      else if (q.kind === 'bush') m.ball(x, 1.5 * g, z, 2.7 * g, rgb(q.color, '#2f4b33'), 10, 0.85, 1.25);
      else if (q.kind === 'snowman') { const w = [0.85, 0.89, 0.95], k = [0.03, 0.03, 0.035]; m.ball(x, 2 * g, z, 2.2 * g, w, 8); m.ball(x, 4.9 * g, z, 1.6 * g, w, 8); m.ball(x, 7.2 * g, z, 1.1 * g, w, 8); m.lathe(x, z, [[1.5 * g, 8 * g], [1.5 * g, 8.2 * g], [0.9 * g, 8.2 * g], [0.9 * g, 9.7 * g], [0, 9.7 * g]], k, 3, 12); for (const a of [-0.4, 0.4]) m.ball(x + a * g, 7.5 * g, z + 1.0 * g, 0.16 * g, k, 3); for (const y of [4.4, 5.4]) m.ball(x, y * g, z + 1.55 * g, 0.18 * g, k, 3); m.box(x - 0.14 * g, x + 0.14 * g, 7.05 * g, 7.3 * g, z + g, z + 2 * g, [0.9, 0.35, 0.05], 3); }
      else if (q.kind === 'mailbox') { m.box(x - 0.25 * g, x + 0.25 * g, 0, 3.6 * g, z - 0.25 * g, z + 0.25 * g, [0.25, 0.17, 0.1], 8); m.box(x - 0.7 * g, x + 0.7 * g, 3.6 * g, 5 * g, z - 1.3 * g, z + 1.3 * g, rgb(q.color, '#30343c'), 8); }
      else if (q.kind === 'fence') { const c = rgb(q.color, '#e6e6e8'), n = Math.max(2, Math.min(90, Math.round(q.w / 1.7))); const a = x - q.w / 2; for (const y of [1.5, 3.4]) m.box(a, a + q.w, y * g, (y + 0.45) * g, z - 0.2, z, c, 8); for (let i = 0; i < n; i++) { const p = a + (q.w - 0.8) * i / (n - 1); m.box(p, p + 0.8, 0, 4.7 * g, z, z + 0.25, c, 8); } }
      else if (q.kind === 'driveway' || q.kind === 'path') { const a = x - q.w / 2, b = x + q.w / 2, far = 150, n = P.frontAt(place, x) - 1; m.quad([a, 0.06, far], [b, 0.06, far], [b, 0.06, n], [a, 0.06, n], rgb(q.color, q.kind === 'path' ? '#8d8a86' : '#6b6d72'), 11); }
    }
    // Far away: only shapes.
    const h = (n) => { const v = Math.sin(n * 91.7) * 43758.5; return v - Math.floor(v); };
    if (place.back === 'pines') for (let i = 0; i < 46; i++) { const x = -260 + i * 11.6 + h(i) * 8, z = -110 - h(i + 50) * 45, t = 20 + h(i + 90) * 26, d = [0.062, 0.092, 0.135]; m.lathe(x, z, [[t * 0.24, 0], [t * 0.13, t * 0.5], [0, t]], d, 14, 6); }
    else if (place.back === 'hills') for (let l = 0; l < 2; l++) { const z = -170 + l * 40, c = l ? [0.050, 0.075, 0.120] : [0.070, 0.102, 0.165]; const y = (x) => (l ? 11 : 24) + Math.sin(x * 0.021 + l * 2) * (l ? 6 : 10) + Math.sin(x * 0.047 + l) * 4; for (let x = -420; x < 420; x += 14) m.quad([x, 0, z], [x + 14, 0, z], [x + 14, y(x + 14), z], [x, y(x), z], c, 14); }
    else if (place.back === 'houses') for (const [x, w, k] of [[-118, 52, 0], [118, 50, 1], [-196, 58, 2], [196, 60, 3]]) { const z = -26 - k * 8, y = 24, c = [0.15, 0.16, 0.18], a = x - w / 2, b = x + w / 2; m.box(a, b, 0, y, z - 34, z, c, 1); m.quad([a - 2, y - 0.5, z + 2], [b + 2, y - 0.5, z + 2], [b + 2, y + 13, z - 17], [a - 2, y + 13, z - 17], [0.12, 0.12, 0.14], 6); m.quad([a - 2, 0, z - 34], [a - 2, 0, z - 34], [a, y + 13, z - 17], [a, y, z], c, 1); for (const f of [0.25, 0.72]) m.quad([a + w * f - 3, 9, z + 0.2], [a + w * f + 3, 9, z + 0.2], [a + w * f + 3, 17, z + 0.2], [a + w * f - 3, 17, z + 0.2], h(k + f) > 0.35 ? [1, 1, 1] : [0.2, 0.25, 0.3], 9, [[0, 0], [1, 0], [1, 0.6], [0, 0.6]]); }
  }

  const P = window.VirtualPlace;
  const PREVIEW = 1200;   // xLights sizes pixels in screen dots; its preview is about this wide
  function setLayout(layout, s) {
    set = s;
    const st = P.stand(layout, s), { ms, k, midX, isPhoto } = st;
    const place = s.place || P.auto(st);
    const house = !isPhoto && s.house !== false && (s.place ? place.blocks.length > 0 : !!st.house);
    const fz = (x) => (house ? P.frontAt(place, x) : 0);
    count = ms.reduce((a, q) => a + q.n, 0);
    const pos = new Float32Array(count * 3), size = new Float32Array(count);
    clusterOf = new Uint16Array(count); weightOf = new Float32Array(count); colors = new Uint8Array(count * 3);
    let clusters = [];
    let i = 0, top = 0;
    for (const q of ms) {
      const gap = s.sizes === 'auto' ? spacing(q.m.xyz) * k : 0;
      const big = q.m.px * W / PREVIEW * (s.pixel || 1);
      const flood = q.m.px >= 20 && q.n <= 12;
      const dot = s.sizes === 'auto' ? (flood ? 1.1 : Math.max(0.16, Math.min(0.62, gap ? gap * 0.62 : 0.4)) * (s.pixel || 1)) : Math.max(0.06, Math.min(40, big));
      const parts = q.off ? 0 : Math.max(1, Math.min(8, Math.round((q.b.x1 - q.b.x0) * k / 14)));
      const first = clusters.length;
      // In front of the section it stands before; a star follows its tree.
      const g = q.on || q, ahead = g.ground ? Math.max(0, fz(((g.b.x0 + g.b.x1) / 2 - midX) * k)) : 0;
      for (let j = 0; j < parts; j++) clusters.push({ x: 0, y: 0, z: 0, n: 0, w: 0 });
      for (let j = 0; j < q.n; j++, i++) {
        const x = (q.m.xyz[j * 3] - midX) * k, y = (q.m.xyz[j * 3 + 1] + q.dy) * k, z = (q.m.xyz[j * 3 + 2] + q.dz) * k + (q.house ? fz(x) + (flood ? 0.6 : 0) : ahead);
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        size[i] = q.off ? 0 : dot;
        if (q.off) { clusterOf[i] = 65535; continue; }
        top = Math.max(top, y);
        const c = first + Math.min(parts - 1, Math.floor((q.m.xyz[j * 3] - q.b.x0) / Math.max(1e-6, q.b.x1 - q.b.x0) * parts));
        clusterOf[i] = c; weightOf[i] = flood ? 160 : 1;
        const C = clusters[c]; C.x += x; C.y += y; C.z += z; C.n++; C.w += weightOf[i]; if (flood) C.flood = Math.max(C.flood || 0, big);
      }
    }
    clusters.forEach((c, id) => { c.ids = [id]; if (c.n) { c.x /= c.n; c.y /= c.n; c.z /= c.n; } });
    clusters = clusters.filter((c) => c.n);
    while (clusters.length > LIGHTS) {   // join the two nearest until they fit
      let best = [1e18, 0, 1];
      for (let a = 0; a < clusters.length; a++) for (let b = a + 1; b < clusters.length; b++) { const A = clusters[a], B = clusters[b]; const d = ((A.x - B.x) ** 2 + (A.y - B.y) ** 2 + (A.z - B.z) ** 2) * (A.n + B.n) ** 0.5 * (A.flood || B.flood ? 30 : 1); if (d < best[0]) best = [d, a, b]; }
      const A = clusters[best[1]], B = clusters[best[2]], t = A.n + B.n;
      for (const a of ['x', 'y', 'z']) A[a] = (A[a] * A.n + B[a] * B.n) / t;
      A.n = t; A.w += B.w; A.flood = Math.max(A.flood || 0, B.flood || 0); A.ids.push(...B.ids); clusters.splice(best[2], 1);
    }
    const map = new Uint16Array(65536).fill(65535);
    clusters.forEach((c, j) => { for (const id of c.ids) map[id] = j; });
    for (let j = 0; j < count; j++) clusterOf[j] = map[clusterOf[j]];
    nClusters = clusters.length;
    lPos.fill(0);
    clusters.forEach((c, j) => lPos.set([c.x, c.y, c.z + (c.flood ? 6 : 1.2), c.flood ? Math.max(14, Math.min(45, 14 + c.flood * 1.6)) : 8.5], j * 4));

    gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bSize); gl.bufferData(gl.ARRAY_BUFFER, size, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bCol); gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);

    const m = Mesh();
    let ty = top * 0.46;
    if (isPhoto) {
      const w = W * s.photo.scale, h = photo && photo.w ? w * photo.h / photo.w : layout.size[1] * k * s.photo.scale;
      const x0 = -w / 2 + s.photo.x * W, y0 = layout.size[1] * k / 2 - h / 2 + s.photo.y * W;
      m.quad([x0, y0, -0.6], [x0 + w, y0, -0.6], [x0 + w, y0 + h, -0.6], [x0, y0 + h, -0.6], [1, 1, 1], 13, [[0, 1], [1, 1], [1, 0], [0, 0]]);
      ty = layout.size[1] * k / 2; top = layout.size[1] * k;
    } else {
      m.quad([-450, 0, 450], [450, 0, 450], [450, 0, -450], [-450, 0, -450], [1, 1, 1], 0);
      if (house) { top = Math.max(top, buildHouse(m, place)); ty = top * 0.37; }
      buildYard(m, place, s);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, bQuads); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
    geo = { verts: m.v.length / 12, place: isPhoto ? { ...P.auto(st), ...{ sky: place.sky } } : place, top, ty, front: st.front, isPhoto, is3d: st.is3d };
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
    const pl = geo.place, px = h / 2 / Math.tan(fov / 2), T1 = still ? 0 : (now / 1000) % 1000;
    gl.useProgram(sky.p); gl.uniformMatrix4fv(sky.u.uInv, false, invert(M)); gl.uniform1f(sky.u.uT, T1); gl.uniform3f(sky.u.uSky, pl.sky.moon ? 1 : 0, pl.sky.stars ? 1 : 0, pl.sky.light);
    gl.bindVertexArray(vNone); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    if (geo.verts && !(geo.isPhoto && !(photo && photo.w))) {
      gl.useProgram(solid.p); gl.bindVertexArray(vQuads);
      gl.uniformMatrix4fv(solid.u.uM, false, M); gl.uniform4fv(solid.u.uL, lPos); gl.uniform3fv(solid.u.uC, lCol); gl.uniform3fv(solid.u.uEye, eye);
      gl.uniform4f(solid.u.uPlace, set.ground === 'snow' ? 1 : 0, pl.sky.light, pl.roof.snow ? 1 : 0, set.photo ? set.photo.dim : 1);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.drawArrays(gl.TRIANGLES, 0, geo.verts);
    }
    gl.useProgram(dots.p); gl.bindVertexArray(vDots);
    gl.uniformMatrix4fv(dots.u.uM, false, M); gl.uniform1f(dots.u.uPx, px); gl.uniform1f(dots.u.uGlow, set.glow); gl.uniform1f(dots.u.uMin, 1.4 * dpr);
    gl.uniform1f(dots.u.uHalo, 0); gl.drawArrays(gl.POINTS, 0, count);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    gl.uniform1f(dots.u.uHalo, 1); gl.drawArrays(gl.POINTS, 0, count);
    if (pl.sky.snowfall && !still) { gl.useProgram(flakes.p); gl.bindVertexArray(vNone); gl.uniformMatrix4fv(flakes.u.uM, false, M); gl.uniform1f(flakes.u.uT, T1); gl.uniform1f(flakes.u.uPx, px); gl.drawArrays(gl.POINTS, 0, 700); }
    gl.depthMask(true); gl.bindVertexArray(null);
  }
  return { setLayout, setColors, draw, reset, get count() { return count; }, get colors() { return colors; }, set photoUrl(f) { photoUrl = f; } };
};
})();
