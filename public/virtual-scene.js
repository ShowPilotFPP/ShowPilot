// Virtual show: the 3D scene (plain WebGL2, no library).
//
//   const scene = VirtualScene(canvas)
//   scene.setLayout({size, models:[{name, px, xyz:[x,y,z,…], head}]}, sceneSettings)
//   scene.setColors(Uint8Array of r,g,b per pixel, beams)   one picture of the show
//     head: this prop is a moving head { length, width, y, turn }. With beams,
//     its first pixel is the color of its beam and the next two are its pan and
//     tilt (lib/virtual-show-worker.js, headReader); without, they mean nothing.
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
// The house is a plain one sized to the roof lights, the owner's photo, or the
// owner's own 3D model (the VSH1 file of public/admin/virtual-model.js). What
// hangs on the house is moved back onto the model's surface, so the lights
// sit on the real roofline.
(function () {
  'use strict';
  const W = 100;
  const bounds = (xyz) => { const b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 }; for (let i = 0; i < xyz.length; i += 3) { b.x0 = Math.min(b.x0, xyz[i]); b.x1 = Math.max(b.x1, xyz[i]); b.y0 = Math.min(b.y0, xyz[i + 1]); b.y1 = Math.max(b.y1, xyz[i + 1]); b.z0 = Math.min(b.z0, xyz[i + 2]); b.z1 = Math.max(b.z1, xyz[i + 2]); } return b; };
  // The middle of a tree's tip, [x, z]. xLights' trees lean toward the viewer,
  // so it isn't above the middle of the tree.
  function tip(q) {
    const a = q.m.xyz, low = q.b.y1 - (q.b.y1 - q.b.y0) * 0.03, t = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
    for (let i = 0; i < a.length; i += 3) if (a[i + 1] >= low) { t.x0 = Math.min(t.x0, a[i]); t.x1 = Math.max(t.x1, a[i]); t.z0 = Math.min(t.z0, a[i + 2]); t.z1 = Math.max(t.z1, a[i + 2]); }
    return [(t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2];
  }
  // One pixel in the layout's units: moved onto the tree's tip, if it's a star,
  // and made its real size (q.f), growing from the middle of the bottom.
  function spot(q, j, alone) {
    const a = q.m.xyz, o = alone ? q : q.on || q, f = (q.on || q).f || 1, b = o.b, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const x = a[j * 3] + (alone ? 0 : q.tx || 0), y = a[j * 3 + 1], z = a[j * 3 + 2] + (alone ? 0 : q.tz || 0);
    return f === 1 ? [x, y, z] : [cx + (x - cx) * f, b.y0 + (y - b.y0) * f, cz + (z - cz) * f];
  }
  // A flat layout is a picture, not a plan: a tree can be twice its size next
  // to a cane. The owner gives real heights per kind of prop ("Tree 1", "Tree 2"
  // → "Tree", a star on top counts with its tree). foot = a foot in the scene.
  const kind = (name) => name.replace(/[\s_-]*\d+$/, '') || name;
  function realSizes(st, want, foot) {
    const out = new Map();
    for (const q of st.ms) {
      if (!q.ground || q.off || q.n < 2) continue;
      const y1 = st.ms.reduce((t, o) => (o.on === q && !o.off ? Math.max(t, o.b.y1) : t), q.b.y1), feet = (y1 - q.b.y0) * st.k / foot, name = kind(q.m.name);
      if (feet < 0.05) continue;
      if (want && Object.prototype.hasOwnProperty.call(want, name)) q.f = Math.max(0.02, Math.min(50, want[name] / feet));
      const e = out.get(name) || { name, count: 0, feet: 0 }; e.count++; e.feet = Math.max(e.feet, feet); out.set(name, e);
    }
    return [...out.values()].map((e) => ({ ...e, feet: Math.round(e.feet * 10) / 10 }));
  }
  // How long a foot is: from the height of the roof's edge. When the model's own
  // units make sense for a house (feet, meters, inches, cm, mm), those are used.
  function footOf(eave, perUnit) {
    const u = eave / perUnit, ft = [1, 3.28084, 1 / 12, 0.0328084, 0.00328084].map((v) => u * v).find((v) => v >= 7 && v < 22.9);
    return eave / (ft || 9.5);
  }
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
    const out = { ms, k, midX, isPhoto, is3d, front: 0, house: null, dy: 0, dz: 0 };   // dy, dz: layout → scene for things that aren't props
    if (isPhoto) return out;
    if (is3d) { for (const q of ms) { q.dy = -all.y0; q.dz = -(all.z0 + all.z1) / 2; } out.front = (all.z1 - all.z0) / 2 * k; out.dy = -all.y0; out.dz = -(all.z0 + all.z1) / 2; return out; }
    const ground = on.filter((q) => q.b.y0 < all.y0 + high * 0.25);
    const back = ground.reduce((a, q) => Math.max(a, q.b.y0), all.y0);
    for (const q of ground) { q.ground = true; q.dy = -q.b.y0; q.dz = (back - q.b.y0) * 3.5 + (q.b.z1 - q.b.z0) / 2 + wide * 0.03; }
    const onHouse = [];
    for (const q of on) {
      if (q.ground) continue;
      const cx = (q.b.x0 + q.b.x1) / 2;       // a star on a tree moves with its tree
      const g = q.m.px >= 20 && q.n <= 12 ? null : ground.filter((t) => cx > t.b.x0 && cx < t.b.x1 && Math.abs(q.b.y0 - t.b.y1) < high * 0.12).sort((a, b) => Math.abs(q.b.y0 - a.b.y1) - Math.abs(q.b.y0 - b.b.y1))[0];
      if (g) {
        // Onto the tip: sideways only when it's nearly there already.
        const [tx, tz] = tip(g), dx = tx - cx;
        q.tx = Math.abs(dx) < (g.b.x1 - g.b.x0) * 0.15 ? dx : 0; q.tz = tz - (q.b.z0 + q.b.z1) / 2;
        q.dy = g.dy; q.dz = g.dz; q.on = g;
      } else { q.dy = -back; q.house = true; onHouse.push(q); }
    }
    out.dy = -back;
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
    `in vec2 v; out vec4 o; uniform mat4 uInv; uniform float uT; uniform float uMoon; uniform sampler2D uTex; uniform vec3 uPic;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.98, 78.23))) * 43758.54); }
void main() { vec4 a = uInv * vec4(v, 1., 1.); vec4 b = uInv * vec4(v, -1., 1.); vec3 d = normalize(a.xyz / a.w - b.xyz / b.w); float up = max(d.y, 0.);
vec3 c = mix(vec3(.105, .15, .275), vec3(.014, .024, .065), smoothstep(0., .42, up));
vec2 g = vec2(atan(d.x, -d.z), d.y) * 90.; vec2 id = floor(g); vec2 f = fract(g) - .5; float r = h(id);
if (r > .97 && up > .02) { vec2 off = vec2(h(id + 3.), h(id + 7.)) * .6 - .3; c += vec3(.8, .87, 1.) * smoothstep(.13, .0, length(f - off)) * (.35 + .5 * h(id + 9.)) * (.8 + .2 * sin(uT * 1.7 + r * 900.)); }
if (uMoon > .5) { vec3 m = normalize(vec3(-.52, .20, -1.)); float q = distance(d, m); c = mix(c, vec3(.93, .94, .88) * (.9 + .08 * sin(d.x * 190. + 1.) * sin(d.y * 230.)), smoothstep(.026, .0235, q)); c += vec3(.30, .36, .48) * exp(-q * 9.) * .42; }
// The owner's picture stands on the horizon, a sixth of the way around, and
// goes on mirrored to the sides. uPic: how wide, how high (radians), brightness.
if (uPic.x > 0.) { float a = asin(clamp(d.y, -1., 1.)) / uPic.y; vec2 at = vec2(atan(d.x, -d.z) / uPic.x + .5, 1. - clamp(a, .002, .998)); c = mix(textureLod(uTex, at, 0.).rgb * uPic.z, c, smoothstep(.82, 1., a)); }
o = vec4(c, 1.); }`);
  // The ground, plain house and treeline. aMat: 0 ground, 1 siding, 6 roof,
  // 8 plain, 9 lit window, 13 photo, 14 dark shape far away
  const solid = program(`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aN; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aC; layout(location=4) in float aMat;
uniform mat4 uM; out vec3 p; out vec3 n; out vec2 uv; out vec3 col; flat out int mat; void main() { p = aPos; n = aN; uv = aUv; col = aC; mat = int(aMat + .5); gl_Position = uM * vec4(aPos, 1.); }`,
    `in vec3 p; in vec3 n; in vec2 uv; in vec3 col; flat in int mat; out vec4 o; uniform vec2 uPlace; uniform sampler2D uTex; uniform vec3 uEye;${LIT}
float line(float x, float w) { float f = abs(fract(x) - .5); return smoothstep(.5 - w, .5, f); }
void main() { vec3 N = normalize(n); float snow = max(uPlace.x, 0.);
if (mat == 13) { vec3 t = texture(uTex, uv).rgb; o = vec4(t * (vec3(.62, .74, 1.) * uPlace.y + lit(p, N) * .55), 1.); return; }
if (mat == 9) { float g = .62 + .38 * noise(vec2(p.x * 2.6, p.y * .12)); o = vec4(vec3(.98, .66, .30) * g * .62 * (.8 + .35 * uv.y) + lit(p, N) * .06, 1.); return; }
if (mat == 14) { o = vec4(col, 1.); return; }
vec3 b = col; float cover = 0.;
if (mat == 0) { float q = noise(p.xz * .35) * .6 + noise(p.xz * 1.7) * .4; b = mix(uPlace.x < 0. ? vec3(.20, .21, .235) : vec3(.085, .135, .07), vec3(.82, .88, .97), snow) * (.82 + .3 * q); }
else if (mat == 1) b *= 1. - .34 * line(uv.y / 1.7, .09);
else if (mat == 6) { float r = floor(uv.y / 1.5); b *= (.8 + .35 * hash(vec2(floor(uv.x / 1.6 + mod(r, 2.) * .5), r))) * (1. - .3 * line(uv.y / 1.5, .08)); cover = snow; }
else cover = snow * .8;
if (cover > 0.) { float w = cover * smoothstep(.25, .62, N.y + .22 * (noise(p.xz * .8) - .5)); b = mix(b, vec3(.80, .86, .95) * (.9 + .15 * noise(p.xz)), w); }
vec3 amb = (mix(vec3(.085, .105, .165), vec3(.125, .160, .255), N.y * .5 + .5) + vec3(.075, .088, .125) * max(dot(N, normalize(vec3(-.45, .55, .75))), 0.));
vec3 L = lit(p, N); vec3 c = b * (amb + L * 1.1);
if (mat == 0) c = mix(c, vec3(.105, .15, .275), smoothstep(110., 340., length(p.xz - uEye.xz)));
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
  // The owner's model: its own pictures and colours, dimmed to a night.
  const model = program(`layout(location=0) in vec3 aPos; layout(location=1) in vec3 aN; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aC;
uniform mat4 uM; uniform mat4 uAt; uniform mat3 uTurn; out vec3 p; out vec3 n; out vec2 uv; out vec3 col; void main() { vec4 w = uAt * vec4(aPos, 1.); p = w.xyz; n = uTurn * aN; uv = aUv; col = aC; gl_Position = uM * w; }`,
    `in vec3 p; in vec3 n; in vec2 uv; in vec3 col; out vec4 o; uniform sampler2D uTex; uniform float uPic; uniform float uLight; uniform vec3 uEye;${LIT}
void main() { vec3 b = col; if (uPic > .5) { vec4 t = texture(uTex, uv); if (t.a < .5) discard; b *= t.rgb; }
vec3 N = normalize(n + vec3(0., 1e-5, 0.)); if (dot(N, uEye - p) < 0.) N = -N;
vec3 amb = uLight * (mix(vec3(.10, .125, .19), vec3(.15, .19, .29), N.y * .5 + .5) + vec3(.08, .09, .125) * max(dot(N, normalize(vec3(-.45, .55, .75))), 0.));
o = vec4(b * (amb + lit(p, N) * 1.25), 1.); }`);

  // A moving head's beam: light in the air, gone at its far end.
  const beam = program(`layout(location=0) in vec4 aPos; layout(location=1) in vec3 aCol; uniform mat4 uM; out float far; out vec3 c; void main() { far = aPos.w; c = aCol; gl_Position = uM * vec4(aPos.xyz, 1.); }`,
    `in float far; in vec3 c; out vec4 o; uniform float uGlow; void main() { float a = 1. - far; o = vec4(c * uGlow * a * a, 1.); }`);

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
  let grow = null;   // props drawn lighter (beta.18): sent colors → every light; see blowUp()
  const lPos = new Float32Array(LIGHTS * 4), lCol = new Float32Array(LIGHTS * 3);
  const bPos = gl.createBuffer(), bCol = gl.createBuffer(), bSize = gl.createBuffer(), bQuads = gl.createBuffer(), bBeams = gl.createBuffer();
  let heads = [], rays = 0;              // the moving heads, and how many corners their beams have now
  const vBeams = gl.createVertexArray(), vDots = gl.createVertexArray(), vQuads = gl.createVertexArray(), vNone = gl.createVertexArray();
  gl.bindVertexArray(vDots);
  gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bCol); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bSize); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(vBeams);
  gl.bindBuffer(gl.ARRAY_BUFFER, bBeams);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16);
  gl.bindVertexArray(vQuads);
  gl.bindBuffer(gl.ARRAY_BUFFER, bQuads);
  [[3, 0], [3, 12], [2, 24], [3, 32], [1, 44]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 48, at); });
  gl.bindVertexArray(null);
  const tex = gl.createTexture();
  let photo = null;   // { rev, w, h }
  const texBack = gl.createTexture();
  let back = null;    // the owner's background picture, the same

  // Usual distance between neighbouring pixels, for the size of the dots.
  function spacing(xyz) {
    const n = xyz.length / 3; if (n < 2) return 0;
    const d = []; const every = Math.max(1, Math.floor(n / 40));
    for (let i = 0; i < n; i += every) { let best = 1e18; for (let j = 0; j < n; j++) { if (j === i) continue; const q = (xyz[i * 3] - xyz[j * 3]) ** 2 + (xyz[i * 3 + 1] - xyz[j * 3 + 1]) ** 2 + (xyz[i * 3 + 2] - xyz[j * 3 + 2]) ** 2; if (q > 0 && q < best) best = q; } if (best < 1e18) d.push(Math.sqrt(best)); }
    d.sort((a, b) => a - b); return d.length ? d[d.length >> 1] : 0;
  }

  // ---- the ground, house and yard, as one mesh ----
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
      cone(x, z, r, h, col, mat) { for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2, b = (i + 1) / 6 * Math.PI * 2; me.tri([x + Math.sin(a) * r, 0, z + Math.cos(a) * r], [x + Math.sin(b) * r, 0, z + Math.cos(b) * r], [x, h, z], col, mat); } },
    };
    return me;
  }
  function buildHouse(m, H) {
    const wall = [0.46, 0.49, 0.54], trim = [0.88, 0.88, 0.89], roof = [0.24, 0.25, 0.29], o = 1.6, x0 = H.x, x1 = H.x + H.w, h = H.h, z = -0.9, deep = Math.max(16, Math.min(46, H.w * 0.6));
    const z0 = z - deep, rise = deep / 2 * 0.42, e = h - 0.42 * o, cz = (z + z0) / 2, l = Math.hypot(deep / 2 + o, rise), w = H.w + 2 * o, uv = [[0, 0], [w, 0], [w, l], [0, l]];
    m.box(x0, x1, 0, h, z0, z, wall, 1);
    m.quad([x0 - o, e, z + o], [x1 + o, e, z + o], [x1 + o, h + rise, cz], [x0 - o, h + rise, cz], roof, 6, uv);
    m.quad([x1 + o, e, z0 - o], [x0 - o, e, z0 - o], [x0 - o, h + rise, cz], [x1 + o, h + rise, cz], roof, 6, uv);
    m.tri([x0, h, z0], [x0, h, z], [x0, h + rise, cz], wall, 1); m.tri([x1, h, z], [x1, h, z0], [x1, h + rise, cz], wall, 1);
    m.box(x0 - o, x1 + o, e - 0.9, e + 0.05, z + o - 0.3, z + o, trim, 8);
    const face = (a, b, c, d, dz, col, mat) => m.quad([a, c, z + dz], [b, c, z + dz], [b, d, z + dz], [a, d, z + dz], col, mat, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const ww = Math.min(H.w * 0.14, h * 0.36) / 2, y0 = h * 0.38, y1 = h * 0.74, f = 0.6;
    for (const q of [0.12, 0.32, 0.68, 0.88]) {
      const x = x0 + H.w * q; m.box(x - ww - f, x + ww + f, y0 - f, y1 + f, z, z + 0.25, trim, 8); face(x - ww, x + ww, y0, y1, 0.3, trim, 9);
      m.box(x - 0.15, x + 0.15, y0, y1, z + 0.3, z + 0.42, trim, 8); m.box(x - ww, x + ww, (y0 + y1) / 2 - 0.15, (y0 + y1) / 2 + 0.15, z + 0.3, z + 0.42, trim, 8);
    }
    const x = x0 + H.w / 2, d = Math.min(H.w * 0.1, h * 0.3) / 2, t = h * 0.7;
    m.box(x - d - f, x + d + f, 0, t + f, z, z + 0.25, trim, 8); face(x - d, x + d, 0, t, 0.32, [0.34, 0.08, 0.07], 8); face(x - d * 0.56, x + d * 0.56, t * 0.6, t * 0.88, 0.4, trim, 9);
    return h + rise;
  }
  // Far away: only shapes.
  function treeline(m) {
    const h = (n) => { const v = Math.sin(n * 91.7) * 43758.5; return v - Math.floor(v); };
    for (let i = 0; i < 46; i++) { const t = 20 + h(i + 90) * 26; m.cone(-260 + i * 11.6 + h(i) * 8, -110 - h(i + 50) * 45, t * 0.22, t, [0.062, 0.092, 0.135], 14); }
    // And around the other sides, for people walking: beyond where the camera goes.
    for (let i = 0; i < 74; i++) { const a = -0.35 + i / 73 * (Math.PI + 0.7), far = 270 + 130 * Math.max(0, Math.sin(a)) + h(i + 200) * 40, t = 44 + h(i + 300) * 40; m.cone(Math.cos(a) * far, Math.sin(a) * far, t * 0.22, t, [0.062, 0.092, 0.135], 14); }
  }

  // ---- the owner's 3D model ----
  let own = null;   // { rev, head, at (vertices), idx, vao, pics, ready }
  let modelUrl = (rev) => '/api/virtual/model?rev=' + rev;
  async function loadModel(rev, layout) {
    if (own && own.rev === rev) return;
    if (own && own.vao) { gl.deleteVertexArray(own.vao); own.bufs.forEach((b) => gl.deleteBuffer(b)); own.pics.forEach((t) => t && gl.deleteTexture(t)); }
    const me = own = { rev, ready: false };
    try {
      const r = await fetch(modelUrl(rev), { credentials: 'same-origin' }); if (!r.ok) throw new Error(r.status);
      const buf = await r.arrayBuffer(), dv = new DataView(buf);
      if (dv.getUint32(0) !== 0x56534831) throw new Error('format');
      const hl = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))), v0 = 8 + hl, i0 = v0 + head.verts * 24, p0 = i0 + head.idx * 4;
      const ims = await Promise.all(head.pics.map(([off, len, type]) => new Promise((ok) => { const u = URL.createObjectURL(new Blob([new Uint8Array(buf, p0 + off, len)], { type })), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); ok(null); }; im.src = u; })));
      if (own !== me || gl.isContextLost()) return;
      Object.assign(me, { head, at: new Uint16Array(buf, v0, head.verts * 12), idx: new Uint32Array(buf, i0, head.idx) });
      const vb = gl.createBuffer(), ib = gl.createBuffer(); me.bufs = [vb, ib]; me.vao = gl.createVertexArray();
      gl.bindVertexArray(me.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(buf, v0, head.verts * 24), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, me.idx, gl.STATIC_DRAW);
      [[3, gl.UNSIGNED_SHORT, true, 0], [3, gl.BYTE, true, 8], [2, gl.FLOAT, false, 12], [3, gl.UNSIGNED_BYTE, true, 20]].forEach(([n, t, norm, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, norm, 24, at); });
      gl.bindVertexArray(null);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      me.pics = ims.map((im) => { if (!im) return null; const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4); return t; });
      me.ready = true; setLayout(layout, set);
    } catch (e) { console.warn('[virtual show] house model:', e); setTimeout(() => { if (own === me) { own = null; if (set && set.scene === 'model') loadModel(set.model.rev, layout); } }, 5000); }
  }
  // The model often brings its yard along. Looked at from above: the ground is
  // low, the house is the biggest tall thing on it (trees are smaller).
  function houseIn(A) {
    const n = own.head.verts, P = own.at, q = 1 / 65535, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), b = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9], I = own.idx, N = 160;
    for (let i = 0; i < n; i++) { const u = P[i * 12] * q - 0.5, v = P[i * 12 + 1] * q - 0.5, w = P[i * 12 + 2] * q - 0.5, x = X[i] = A[0] * u + A[3] * v + A[6] * w, y = Y[i] = A[1] * u + A[4] * v + A[7] * w, z = Z[i] = A[2] * u + A[5] * v + A[8] * w; if (x < b[0]) b[0] = x; if (x > b[1]) b[1] = x; if (y < b[2]) b[2] = y; if (y > b[3]) b[3] = y; if (z < b[4]) b[4] = z; if (z > b[5]) b[5] = z; }
    const cell = Math.max(b[1] - b[0], b[5] - b[4], 1e-6) / (N - 1), top = new Float32Array(N * N).fill(-1e9), whole = { x0: b[0], x1: b[1], y0: b[2], y1: b[3], z0: b[4], z1: b[5] };
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], c = I[t + 1], d = I[t + 2], ax = (X[a] - b[0]) / cell, az = (Z[a] - b[4]) / cell, cx = (X[c] - b[0]) / cell, cz = (Z[c] - b[4]) / cell, dx = (X[d] - b[0]) / cell, dz = (Z[d] - b[4]) / cell, D = (cz - dz) * (ax - dx) + (dx - cx) * (az - dz);
      const x0 = Math.floor(Math.min(ax, cx, dx)), x1 = Math.min(N - 1, Math.floor(Math.max(ax, cx, dx))), z0 = Math.floor(Math.min(az, cz, dz)), z1 = Math.min(N - 1, Math.floor(Math.max(az, cz, dz)));
      for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) { let y; if (Math.abs(D) < 1e-5) y = Math.max(Y[a], Y[c], Y[d]); else { const u = ((cz - dz) * (i + 0.5 - dx) + (dx - cx) * (j + 0.5 - dz)) / D, v = ((dz - az) * (i + 0.5 - dx) + (ax - dx) * (j + 0.5 - dz)) / D; if (u < -0.02 || v < -0.02 || u + v > 1.02) continue; y = u * Y[a] + v * Y[c] + (1 - u - v) * Y[d]; } if (y > top[j * N + i]) top[j * N + i] = y; }
    }
    const lim = b[2] + (b[3] - b[2]) * 0.22, seen = new Uint8Array(N * N); let best = null;
    for (let s = 0; s < N * N; s++) {
      if (seen[s] || top[s] < lim) continue;
      const st = [s], g = { n: 0, x0: N, x1: 0, z0: N, z1: 0, y1: -1e9 }; seen[s] = 1;
      while (st.length) { const c = st.pop(), x = c % N, z = (c / N) | 0; g.n++; g.x0 = Math.min(g.x0, x); g.x1 = Math.max(g.x1, x); g.z0 = Math.min(g.z0, z); g.z1 = Math.max(g.z1, z); g.y1 = Math.max(g.y1, top[c]); for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const i = x + dx, j = z + dz, k = j * N + i; if (i >= 0 && j >= 0 && i < N && j < N && !seen[k] && top[k] >= lim) { seen[k] = 1; st.push(k); } } }
      if (!best || g.n > best.n) best = g;
    }
    if (!best || best.n < 12) return whole;
    let x0 = b[0] + best.x0 * cell, x1 = b[0] + (best.x1 + 1) * cell, z0 = b[4] + best.z0 * cell, z1 = b[4] + (best.z1 + 1) * cell;
    // The grid is coarse: the exact edges are the outermost corners in there.
    const e = [1e9, -1e9, 1e9, -1e9]; for (let i = 0; i < n; i++) if (Y[i] >= lim && X[i] >= x0 - cell && X[i] <= x1 + cell && Z[i] >= z0 - cell && Z[i] <= z1 + cell) { e[0] = Math.min(e[0], X[i]); e[1] = Math.max(e[1], X[i]); e[2] = Math.min(e[2], Z[i]); e[3] = Math.max(e[3], Z[i]); }
    if (e[1] - e[0] > (x1 - x0) * 0.8 && e[3] - e[2] > (z1 - z0) * 0.8) { x0 = e[0]; x1 = e[1]; z0 = e[2]; z1 = e[3]; }
    let y0 = 1e9; for (let i = 0; i < n; i++) if (X[i] >= x0 && X[i] <= x1 && Z[i] >= z0 && Z[i] <= z1 && Y[i] < y0) y0 = Y[i];
    return { x0, x1, z0, z1, y0: y0 > 1e8 ? b[2] : y0, y1: best.y1 };
  }
  // Where the model goes. As a rule: the house in it as wide as the roof
  // lights, on the ground, its front just behind the props; the owner's
  // sliders on top. A model from xLights ('layout') is already in place.
  function placeModel(st, m) {
    const { min, size } = own.head, a = m.turn * Math.PI / 180, C = Math.cos(a), S = Math.sin(a);
    const U = m.up ? [[1, 0, 0], [0, 0, 1], [0, -1, 0]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]], T = [[C, 0, S], [0, 1, 0], [-S, 0, C]];   // up first (z-up files), then the turn
    const R = T.map((r) => [0, 1, 2].map((j) => r[0] * U[0][j] + r[1] * U[1][j] + r[2] * U[2][j]));
    const half = R.map((r) => r.reduce((q, v, j) => q + Math.abs(v) * size[j] / 2, 0));
    // The owner's stretch, wide, high and deep (beta.18), on top of the size.
    const sx = m.sw || 1, sy = m.sh || 1, sz = m.sd || 1, sv = [sx, sy, sz];
    let k, at, top;                    // at: where the middle of the file's box goes
    if (m.space === 'layout') { const c = min.map((v, i) => v + size[i] / 2); k = st.k * m.size; at = [(c[0] - st.midX) * st.k + m.x, (c[1] + st.dy) * st.k + m.y, (c[2] + st.dz) * st.k + m.z]; top = at[1] + half[1] * k * sy; }
    else {
      const A = []; for (let j = 0; j < 3; j++) for (let r = 0; r < 3; r++) A[j * 3 + r] = R[r][j] * size[j];
      const h = houseIn(A), H = st.house || { x: -51.5, w: 103 };
      k = (H.w - 3) / Math.max(1e-6, h.x1 - h.x0) * m.size;
      at = [H.x + H.w / 2 - (h.x0 + h.x1) / 2 * k * sx + m.x, -h.y0 * k * sy + m.y, (st.is3d ? -st.front - 2 : -0.9) - h.z1 * k * sz + m.z];
      top = (h.y1 - h.y0) * k * sy + m.y;
    }
    // From the file's 0..1 positions straight to the scene.
    const M = new Float32Array(16); M[15] = 1;
    for (let r = 0; r < 3; r++) { for (let j = 0; j < 3; j++) M[j * 4 + r] = R[r][j] * size[j] * k * sv[r]; M[12 + r] = at[r] - (R[r][0] * size[0] + R[r][1] * size[1] + R[r][2] * size[2]) / 2 * k * sv[r]; }
    return { M, per: k, turn: new Float32Array([R[0][0], R[1][0], R[2][0], R[0][1], R[1][1], R[2][1], R[0][2], R[1][2], R[2][2]]), top };
  }
  // Props the owner put somewhere by clicking on the model (settings.model.pins,
  // in the file's 0..1 positions, so they stay put when the model is moved).
  // Two or more points: the prop's left end, any corners, its right end. One:
  // its middle at the bottom.
  function pinned(q, st, M, alone) {
    const pts = (set.model.pins || {})[q.m.name]; if (!pts || !pts.length) return null;
    const S = pts.map(([x, y, z]) => [0, 1, 2].map((r) => M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r])), b = q.b, xyz = q.m.xyz, out = [];
    if (S.length === 1) { const [x, y, z] = S[0], one = q.n === 1, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, y0 = one ? (b.y0 + b.y1) / 2 : b.y0; for (let i = 0; i < q.n; i++) { const p = spot(q, i, alone); out.push([x + (p[0] - cx) * st.k, y + (p[1] - y0) * st.k, z + (p[2] - cz) * st.k + (q.ground ? 0 : 0.45)]); } return out; }
    const { ts, ds, w } = straight(q);
    return along(S, ts, (i, len) => ds[i] * len / w);
  }
  // The model seen from the street: how far forward its surface is, on a grid.
  const CELL = 0.3, GX = 400, GY = 300;
  function surface(M) {
    const g = new Float32Array(GX * GY).fill(-1e9), P = own.at, n = own.head.verts, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), q = 1 / 65535;
    for (let i = 0; i < n; i++) { const a = P[i * 12] * q, b = P[i * 12 + 1] * q, c = P[i * 12 + 2] * q; X[i] = (M[0] * a + M[4] * b + M[8] * c + M[12]) / CELL + GX / 2; Y[i] = (M[1] * a + M[5] * b + M[9] * c + M[13]) / CELL; Z[i] = M[2] * a + M[6] * b + M[10] * c + M[14]; }
    const I = own.idx;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2], x0 = Math.max(0, Math.floor(Math.min(X[a], X[b], X[c]))), x1 = Math.min(GX - 1, Math.floor(Math.max(X[a], X[b], X[c]))), y0 = Math.max(0, Math.floor(Math.min(Y[a], Y[b], Y[c]))), y1 = Math.min(GY - 1, Math.floor(Math.max(Y[a], Y[b], Y[c])));
      if (x1 < x0 || y1 < y0) continue;
      const D = (Y[b] - Y[c]) * (X[a] - X[c]) + (X[c] - X[b]) * (Y[a] - Y[c]);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        let z;
        if (Math.abs(D) < 1e-6 || (x0 === x1 && y0 === y1)) z = Math.max(Z[a], Z[b], Z[c]);
        else { const u = ((Y[b] - Y[c]) * (x + 0.5 - X[c]) + (X[c] - X[b]) * (y + 0.5 - Y[c])) / D, v = ((Y[c] - Y[a]) * (x + 0.5 - X[c]) + (X[a] - X[c]) * (y + 0.5 - Y[c])) / D, w = 1 - u - v; if (u < -0.02 || v < -0.02 || w < -0.02) continue; z = u * Z[a] + v * Z[b] + w * Z[c]; }
        if (z > g[y * GX + x]) g[y * GX + x] = z;
      }
    }
    const at = (x, y) => { const cx = Math.floor(x / CELL + GX / 2), cy = Math.floor(y / CELL); for (const r of [1, 4, 9]) { let z = -1e9; for (let j = Math.max(0, cy - r); j <= Math.min(GY - 1, cy + r); j++) for (let i = Math.max(0, cx - r); i <= Math.min(GX - 1, cx + r); i++) z = Math.max(z, g[j * GX + i]); if (z > -1e8) return z; } return null; };
    // How high the front edge of the roof is: per column, the highest spot
    // about as far forward as anything on the upper part of the house.
    at.eave = (x0, x1, top) => {
      const ys = [], lo = Math.max(1, Math.floor(top * 0.3 / CELL)), hi = Math.min(GY - 1, Math.floor(top / CELL));
      for (let x = Math.max(0, Math.floor(x0 / CELL + GX / 2)); x <= Math.min(GX - 1, x1 / CELL + GX / 2); x += 2) {
        let z = -1e9, y = 0; for (let j = lo; j <= hi; j++) z = Math.max(z, g[j * GX + x]);
        if (z < -1e8) continue; for (let j = hi; j >= lo; j--) if (g[j * GX + x] > z - 0.8) { y = j; break; } ys.push(y * CELL);
      }
      ys.sort((a, b) => a - b); return ys.length > 10 ? ys[ys.length >> 1] : null;
    };
    // The roof's front edge from left to right as a line with corners: along the
    // eave, out around a porch or garage and back. null when it's too uneven
    // to tell (a rough scan).
    at.edge = (x0, x1, top) => {
      const lo = Math.max(1, Math.floor(top * 0.3 / CELL)), hi = Math.min(GY - 1, Math.floor(top / CELL)), raw = [];
      for (let x = Math.max(0, Math.floor(x0 / CELL + GX / 2)); x <= Math.min(GX - 1, Math.floor(x1 / CELL + GX / 2)); x++) {
        let z = -1e9, y = 0; for (let j = lo; j <= hi; j++) z = Math.max(z, g[j * GX + x]);
        if (z < -1e8) continue; for (let j = hi; j >= lo; j--) if (g[j * GX + x] > z - 0.35) { y = j + 0.5; break; } raw.push([(x + 0.5 - GX / 2) * CELL, y * CELL, z]);
      }
      if (raw.length < 20) return null;
      const mid = (a, k) => { const b = a.map((p) => p[k]).sort((m, n) => m - n); return b[b.length >> 1]; };
      const col = raw.map((p, i) => { const w = raw.slice(Math.max(0, i - 3), i + 4); return [p[0], mid(w, 1), mid(w, 2)]; });
      let parts = [[col[0]]]; for (let i = 1; i < col.length; i++) { if (Math.abs(col[i][2] - col[i - 1][2]) > 1.2) parts.push([]); parts[parts.length - 1].push(col[i]); }
      parts = parts.filter((p) => p.length * CELL > 2.5); if (!parts.length || parts.length > 9) return null;
      const line = [];
      parts.forEach((p, i) => {
        const n = Math.min(5, p.length), A = p.slice(0, n), B = p.slice(-n), ys = p.map((c) => c[1]).sort((m, k) => m - k);
        // A gable's peak isn't an eave: such a part stays at its lower ends.
        const even = ys[ys.length - 1] - ys[0] < 1.5, y = even ? ys[ys.length >> 1] : ys[Math.floor(ys.length * 0.08)], za = mid(A, 2), zb = mid(B, 2), out = 0.3;
        const l = i && zPrev < za ? -out : 0, r = i + 1 < parts.length && parts[i + 1][0][2] < zb ? out : 0; line.push([p[0][0] + l, y, za], [p[p.length - 1][0] + r, y, zb]); zPrev = zb;
      });
      return line;
    };
    let zPrev = 0;
    return at;
  }
  // Pixels spread evenly along a line with corners, like a strip of lights
  // bent around them. off: how far each is from its prop's own straight line.
  function along(line, ts, off) {
    const len = [0]; for (let i = 1; i < line.length; i++) len.push(len[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1], line[i][2] - line[i - 1][2]));
    const all = len[len.length - 1];
    return ts.map((t, k) => { const s = Math.max(0, Math.min(1, t)) * all; let i = 1; while (i < line.length - 1 && len[i] < s) i++; const f = (s - len[i - 1]) / Math.max(1e-6, len[i] - len[i - 1]), a = line[i - 1], b = line[i]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + off(k, all), a[2] + (b[2] - a[2]) * f + 0.45]; });
  }
  // Where each pixel is along its own prop (0 left … 1 right), and how far off
  // the straight line between the prop's two ends.
  function straight(q) {
    const xyz = q.m.xyz, b = q.b, w = Math.max(1e-6, b.x1 - b.x0); let l = 0, r = 0;
    for (let i = 0; i < q.n; i++) { if (xyz[i * 3] < xyz[l * 3]) l = i; if (xyz[i * 3] > xyz[r * 3]) r = i; }
    const ts = [], ds = []; for (let i = 0; i < q.n; i++) { const t = (xyz[i * 3] - b.x0) / w; ts.push(t); ds.push(xyz[i * 3 + 1] - xyz[l * 3 + 1] - (xyz[r * 3 + 1] - xyz[l * 3 + 1]) * t); }
    return { ts, ds, w };
  }
  // One prop's pixels onto the surface; a stray bump or hole is evened out.
  function cling(q, st, at, lift) {
    const raw = []; for (let j = 0; j < q.n; j++) raw.push(at((q.m.xyz[j * 3] - st.midX) * st.k, (q.m.xyz[j * 3 + 1] + q.dy) * st.k * lift));
    const mid = (a) => { const b = a.filter((v) => v !== null).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; }, all = mid(raw);
    return raw.map((v, j) => { const m = mid(raw.slice(Math.max(0, j - 4), j + 5)); return (m === null ? (all === null ? 0 : all) : m) + 0.45; });
  }

  const PREVIEW = 1200;   // xLights sizes pixels in screen dots; its preview is about this wide
  let sizes = [];
  function setLayout(layout, s) {
    set = s;
    const st = stand(layout, s), { ms, k, midX, isPhoto } = st;
    const isModel = s.scene === 'model' && !!(s.model && s.model.rev);
    const placed = isModel && own && own.rev === s.model.rev && own.ready ? placeModel(st, s.model) : null;
    const house = s.scene === 'yard' && s.house !== false && st.house;
    const front = placed ? surface(placed.M) : null, near = front && !st.is3d && s.model.snap !== false ? front : null;
    // A flat layout isn't drawn to scale, so its roof line is rarely as high as
    // the model's: bring what's on the house up or down to fit.
    let lift = 1, eave = 0;
    if (front && !st.is3d && st.house) { const e = s.model.space === 'layout' ? null : front.eave(st.house.x + st.house.w * 0.15, st.house.x + st.house.w * 0.85, placed.top); eave = e || 0; lift = Math.max(0.15, Math.min(3, (e ? e / st.house.h : 1) * (s.model.lights || 1))); }
    const edge = front && st.house ? eave || front.eave(st.house.x + st.house.w * 0.15, st.house.x + st.house.w * 0.85, placed.top) : 0;
    sizes = realSizes(st, s.heights, edge ? footOf(edge, placed.per) : st.house ? st.house.h / 9.5 : W / 45);
    count = ms.reduce((a, q) => a + q.n, 0);
    grow = blowUp(ms);
    const pos = new Float32Array(count * 3), size = new Float32Array(count);
    clusterOf = new Uint16Array(count); weightOf = new Float32Array(count); colors = new Uint8Array(count * 3);
    let clusters = [];
    let i = 0, top = 0;
    heads = []; rays = 0;
    for (const q of ms) {
      const lamp = i, head = q.m.head;
      const gap = s.sizes === 'auto' ? spacing(q.m.xyz) * k : 0;
      const big = q.m.px * W / PREVIEW * (s.pixel || 1);
      const flood = q.m.px >= 20 && q.n <= 12;
      const dot = s.sizes === 'auto' ? (flood ? 1.1 : Math.max(0.16, Math.min(0.62, gap ? gap * 0.62 : 0.4)) * (s.pixel || 1)) : Math.max(0.06, Math.min(40, big));
      const parts = q.off ? 0 : Math.max(1, Math.min(8, Math.round((q.b.x1 - q.b.x0) * k / 14)));
      const first = clusters.length;
      const pin = placed && !q.off ? pinned(q, st, placed.M, true) : null;
      // A roof line follows the roof's front edge, porch and all.
      const roof = !pin && near && q.house && !q.off && q.n > 5 && (q.b.x1 - q.b.x0) * k > 35 && q.b.y1 - q.b.y0 < (q.b.x1 - q.b.x0) * 0.12 ? near.edge((q.b.x0 - midX) * k - 1, (q.b.x1 - midX) * k + 1, placed.top) : null;
      const bent = roof && (() => { const { ts, ds, w } = straight(q), up = (s.model.lights || 1); return along(roof.map((p) => [p[0], p[1] * up, p[2]]), ts, (n, len) => ds[n] * len / w); })();
      const on = !pin && !bent && near && q.house && !q.off ? cling(q, st, near, lift) : null;
      // A star follows its tree there.
      const tree = !pin && placed && q.on ? pinned({ ...q, m: { name: q.on.m.name, xyz: q.m.xyz }, b: q.on.b, ground: true }, st, placed.M) : null, to = pin || bent || tree;
      for (let j = 0; j < parts; j++) clusters.push({ x: 0, y: 0, z: 0, n: 0, w: 0 });
      for (let j = 0; j < q.n; j++, i++) {
        const p = to ? null : spot(q, j), x = to ? to[j][0] : (p[0] - midX) * k, y = to ? to[j][1] : (p[1] + q.dy) * k * (q.house ? lift : 1), z = to ? to[j][2] : (p[2] + q.dz) * k + (on ? on[j] : 0) + (q.house && flood ? 0.6 : 0);
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        size[i] = q.off || (head && j) ? 0 : head ? Math.max(0.5, dot) : dot;
        if (q.off) { clusterOf[i] = 65535; continue; }
        top = Math.max(top, y);
        const c = first + Math.min(parts - 1, Math.floor((q.m.xyz[j * 3] - q.b.x0) / Math.max(1e-6, q.b.x1 - q.b.x0) * parts));
        clusterOf[i] = c; weightOf[i] = head ? (j ? 0 : 12) : flood ? 160 : 1;
        const C = clusters[c]; C.x += x; C.y += y; C.z += z; C.n++; C.w += weightOf[i]; if (flood) C.flood = Math.max(C.flood || 0, big);
      }
      if (head && !q.off && q.n >= 3) heads.push(Head(head, lamp, [pos[lamp * 3], pos[lamp * 3 + 1], pos[lamp * 3 + 2]], k));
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
      const y = placed ? -0.25 : 0;     // the model may bring its own ground
      m.quad([-450, y, 450], [450, y, 450], [450, y, -450], [-450, y, -450], [1, 1, 1], 0);
      if (house) { top = Math.max(top, buildHouse(m, st.house)); ty = top * 0.37; }
      if (placed) { top = Math.max(top, Math.min(placed.top, Math.max(60, top * 1.6))); ty = top * 0.37; }
      if (s.back === 'woods') treeline(m);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, bQuads); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
    geo = { verts: m.v.length / 12, placed, top, ty, front: st.front, isPhoto, is3d: st.is3d, st, house: !!house, eave };
    land = null; if (isPhoto && me.on) walk(false);
    if (isPhoto) loadPhoto(s.photo.rev, layout);
    else if (s.back === 'picture' && s.backdrop.rev) loadBack(s.backdrop.rev);
    if (isModel) loadModel(s.model.rev, layout);
  }

  let backUrl = (rev) => '/api/virtual/backdrop?rev=' + rev;
  function loadBack(rev) {
    if (back && back.rev === rev) return;
    const me = back = { rev, w: 0, h: 0 }, im = new Image();
    im.onload = () => {
      if (back !== me || gl.isContextLost()) return;
      const big = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)), s = Math.min(1, big / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * s)); c.height = Math.max(1, Math.round(im.naturalHeight * s));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      gl.bindTexture(gl.TEXTURE_2D, texBack); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      me.w = c.width; me.h = c.height;
    };
    im.onerror = () => { setTimeout(() => { if (back === me) { back = null; if (set && set.back === 'picture' && set.backdrop.rev === rev) loadBack(rev); } }, 20000); };
    im.src = backUrl(rev);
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

  // Where a moving head's beam starts, how it's turned as a whole (xLights: z,
  // then y, then x) and how far it reaches.
  function Head(h, lamp, p, k) {
    const [x, y, z] = h.turn.map((v) => v * Math.PI / 180), cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
    const T = [[cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx], [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx], [-sy, cy * sx, cy * cx]], into = (v) => T.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
    const up = into([0, h.y * k, 0]);
    return { lamp, into, at: p.map((v, i) => v + up[i]), length: Math.max(8, Math.min(160, h.length * k)), spread: Math.tan(Math.max(1.5, Math.min(100, h.width)) * Math.PI / 360) };
  }
  // The beams of this picture: three cones in each other, so the edge is soft.
  const SIDES = 14, CONES = [1.15, 0.75, 0.4];
  let beamData = new Float32Array(0);
  function aim() {
    if (beamData.length < heads.length * SIDES * CONES.length * 21) beamData = new Float32Array(heads.length * SIDES * CONES.length * 21);
    let n = 0;
    for (const h of heads) {
      const o = h.lamp * 3, r = colors[o] / 255, g = colors[o + 1] / 255, b = colors[o + 2] / 255; if (r + g + b < 0.02) continue;
      const p = (colors[o + 3] * 256 + colors[o + 4]) / 65535 * Math.PI * 2, t = (colors[o + 6] * 256 + colors[o + 7]) / 65535 * Math.PI * 2;
      const d = h.into([Math.cos(t) * Math.cos(p), -Math.sin(t), -Math.cos(t) * Math.sin(p)]), a = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const cross = (m, q) => [m[1] * q[2] - m[2] * q[1], m[2] * q[0] - m[0] * q[2], m[0] * q[1] - m[1] * q[0]], u0 = cross(d, a), l = Math.hypot(...u0), u = u0.map((v) => v / l), v = cross(d, u);
      for (const w of CONES) {
        const R = h.length * h.spread * w, ring = (s) => { const c = Math.cos(s / SIDES * Math.PI * 2) * R, e = Math.sin(s / SIDES * Math.PI * 2) * R; return [0, 1, 2].map((i) => h.at[i] + d[i] * h.length + u[i] * c + v[i] * e); };
        for (let s = 0; s < SIDES; s++) for (const [q, far] of [[h.at, 0], [ring(s), 1], [ring(s + 1), 1]]) { beamData.set([q[0], q[1], q[2], far, r * 0.3, g * 0.3, b * 0.3], n * 7); n++; }
      }
    }
    rays = n; if (n) { gl.bindBuffer(gl.ARRAY_BUFFER, bBeams); gl.bufferData(gl.ARRAY_BUFFER, beamData.subarray(0, n * 7), gl.DYNAMIC_DRAW); }
  }
  const sum = new Float32Array(LIGHTS * 3);
  // beams: true, or false for a song added before the moving heads were known.
  // turned: the first pixels of the props this song has as moving heads. Theirs
  // are no lights, so they stay dark when that isn't a head (any more).
  // Props drawn lighter send one color per block of b×b lights. Every light is
  // still drawn: on a grid each takes the blend of the four nearest blocks
  // (only blocks that have lights count), otherwise its block's color. The
  // song's colors are in the order sent; from: sent light → light here.
  function blowUp(ms) {
    if (!ms.some((q) => q.m.thin)) return null;
    let sent = 0;
    for (const q of ms) sent += q.m.thin ? q.m.thin.cells : q.n;
    const src = new Int32Array(count * 4).fill(-1), w = new Float32Array(count * 4), from = new Int32Array(sent);
    let i = 0, d = 0;
    for (const q of ms) {
      const t = q.m.thin;
      if (!t) { for (let j = 0; j < q.n; j++, i++, d++) { src[i * 4] = d; w[i * 4] = 1; from[d] = i; } continue; }
      const has = new Uint8Array(t.cells);
      const cellOf = (j) => (t.grid ? Math.min(t.gh - 1, Math.floor(t.at[j * 2 + 1] / t.b)) * t.gw + Math.min(t.gw - 1, Math.floor(t.at[j * 2] / t.b)) : Math.floor(j / (t.b * t.b)));
      for (let j = 0; j < q.n; j++) has[cellOf(j)] = 1;
      for (let j = 0; j < t.cells; j++) from[d + j] = i;
      for (let j = 0; j < q.n; j++, i++) {
        if (!t.grid) { src[i * 4] = d + cellOf(j); w[i * 4] = 1; continue; }
        const u = Math.max(0, Math.min(t.gw - 1, (t.at[j * 2] + 0.5) / t.b - 0.5)), v = Math.max(0, Math.min(t.gh - 1, (t.at[j * 2 + 1] + 0.5) / t.b - 0.5));
        const u0 = Math.floor(u), v0 = Math.floor(v), u1 = Math.min(t.gw - 1, u0 + 1), v1 = Math.min(t.gh - 1, v0 + 1), fu = u - u0, fv = v - v0;
        const c4 = [v0 * t.gw + u0, v0 * t.gw + u1, v1 * t.gw + u0, v1 * t.gw + u1], w4 = [(1 - fu) * (1 - fv), fu * (1 - fv), (1 - fu) * fv, fu * fv];
        let sum = 0; for (let k = 0; k < 4; k++) if (!has[c4[k]]) w4[k] = 0; else sum += w4[k];
        if (!sum) { src[i * 4] = d + cellOf(j); w[i * 4] = 1; continue; }
        for (let k = 0; k < 4; k++) { src[i * 4 + k] = w4[k] ? d + c4[k] : -1; w[i * 4 + k] = w4[k] / sum; }
      }
      d += t.cells;
    }
    return { sent, src, w, from };
  }
  function setColors(src, beams, turned) {
    if (!count) return;
    if (grow && src.length === grow.sent * 3) {
      const S = grow.src, Wt = grow.w;
      for (let i = 0, q = 0, o = 0; i < count; i++, q += 4, o += 3) {
        if (S[q + 1] < 0 && S[q + 2] < 0 && S[q + 3] < 0) { const a = S[q] * 3; colors[o] = src[a]; colors[o + 1] = src[a + 1]; colors[o + 2] = src[a + 2]; continue; }
        let r = 0, g = 0, b = 0;
        for (let k = 0; k < 4; k++) { const c = S[q + k]; if (c < 0) continue; const ww = Wt[q + k], a = c * 3; r += src[a] * ww; g += src[a + 1] * ww; b += src[a + 2] * ww; }
        colors[o] = r; colors[o + 1] = g; colors[o + 2] = b;
      }
      if (turned) turned = turned.map((t) => grow.from[t]);
    } else colors.set(src.length > colors.length ? src.subarray(0, colors.length) : src);
    if (beams === false) for (const h of heads) colors.fill(0, h.lamp * 3, h.lamp * 3 + 3);
    if (turned) for (const i of turned) if (!beams || !heads.some((h) => h.lamp === i)) colors.fill(0, i * 3, i * 3 + 9);
    if (beams) aim(); else rays = 0;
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
  let start = { yaw: 0, pitch: 0, zoom: 1 }, opened = false;    // where it starts, and what reset goes back to
  // ---- walking: at eye height, inside the property, not through the house ----
  // place = { x0, x1, z0, z1 (the property lines), eye, floor(x, z), solid(x, z) }
  const me = { on: false, x: 0, z: 0, y: 0, yaw: 0, pitch: 0, at: 0, fwd: 0, side: 0, turn: 0, fast: false };
  let land = null;                       // made when walking starts or the scene changes
  const CUT = 1;                         // size of a square on the ground map
  function survey() {
    const st = geo.st, H = st.house || { x: -50, w: 100, h: 28 }, placed = geo.placed && own && own.ready ? geo.placed : null;
    const p = { x0: H.x - 28, x1: H.x + H.w + 28, z0: -75, z1: geo.front + 60, eye: H.h * 0.42 };
    if (!placed) {
      const b = geo.house ? { x0: H.x, x1: H.x + H.w, z0: -0.9 - Math.max(16, Math.min(46, H.w * 0.6)), z1: -0.9 } : null;
      p.floor = () => 0; p.solid = (x, z) => !!b && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1; return p;
    }
    // The model: everything it covers is the property, if it brought a yard.
    const M = placed.M, P = own.at, I = own.idx, q = 1 / 65535, n = own.head.verts, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), b = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
    for (let i = 0; i < n; i++) { const u = P[i * 12] * q, v = P[i * 12 + 1] * q, w = P[i * 12 + 2] * q; const x = X[i] = M[0] * u + M[4] * v + M[8] * w + M[12]; Y[i] = M[1] * u + M[5] * v + M[9] * w + M[13]; const z = Z[i] = M[2] * u + M[6] * v + M[10] * w + M[14]; if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (z < b.z0) b.z0 = z; if (z > b.z1) b.z1 = z; }
    const yard = b.x1 - b.x0 > H.w * 1.2 && b.z1 > 12;
    if (yard) { p.x0 = Math.max(-300, b.x0 + 1); p.x1 = Math.min(300, b.x1 - 1); p.z0 = Math.max(-300, Math.min(b.z0 + 1, -60)); p.z1 = Math.min(300, b.z1 - 1); }
    else { p.x0 = Math.min(p.x0, b.x0 - 20); p.x1 = Math.max(p.x1, b.x1 + 20); p.z0 = Math.min(p.z0, b.z0 - 20); }
    p.eye = Math.max(4, Math.min(26, (geo.eave || placed.top * 0.66) * 0.58));       // an eave is about ten feet up
    const w = Math.ceil((p.x1 - p.x0) / CUT) + 1, d = Math.ceil((p.z1 - p.z0) / CUT) + 1, ground = new Float32Array(w * d).fill(1e9), wall = new Uint8Array(w * d), step = p.eye * 0.32, head = p.eye * 1.12;
    // Points spread over every surface: first the lowest flat one in each
    // square (the ground), then whatever stands between knee and head.
    const each = (f) => { for (let t = 0; t < I.length; t += 3) {
      const i = I[t], j = I[t + 1], k = I[t + 2], ux = X[j] - X[i], uy = Y[j] - Y[i], uz = Z[j] - Z[i], vx = X[k] - X[i], vy = Y[k] - Y[i], vz = Z[k] - Z[i], cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx, l = Math.hypot(cx, cy, cz); if (l < 1e-9) continue;
      const m = Math.min(500, Math.max(1, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz)) / (CUT * 0.7)))), flat = Math.abs(cy) / l > 0.6;
      for (let a = 0; a <= m; a++) for (let c = 0; c <= m - a; c++) { const x = X[i] + (ux * a + vx * c) / m, z = Z[i] + (uz * a + vz * c) / m, gx = Math.floor((x - p.x0) / CUT), gz = Math.floor((z - p.z0) / CUT); if (gx >= 0 && gz >= 0 && gx < w && gz < d) f(gz * w + gx, Y[i] + (uy * a + vy * c) / m, flat); }
    } };
    each((c, y, flat) => { if (flat && y < ground[c]) ground[c] = y; });
    for (let c = 0; c < ground.length; c++) if (ground[c] > p.eye) ground[c] = 0;
    // Porch steps and curbs are stood on; anything taller is in the way.
    const floor = Float32Array.from(ground); each((c, y, flat) => { if (flat && y - ground[c] < p.eye * 0.46 && y > floor[c]) floor[c] = y; });
    each((c, y) => { const h = y - floor[c]; if (h > step && h < head) wall[c] = 1; });
    const cell = (x, z) => { const gx = Math.floor((x - p.x0) / CUT), gz = Math.floor((z - p.z0) / CUT); return gx < 0 || gz < 0 || gx >= w || gz >= d ? -1 : gz * w + gx; };
    p.floor = (x, z) => { const c = cell(x, z); return c < 0 ? 0 : floor[c]; };
    p.solid = (x, z) => { const c = cell(x, z); return c >= 0 && wall[c] === 1; };
    return p;
  }
  const blocked = (x, z) => { const r = 1.7; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; if (land.solid(x + Math.cos(a) * r, z + Math.sin(a) * r)) return true; } return land.solid(x, z); };
  function walk(on) {
    if (on === me.on || (on && (!geo || geo.isPhoto))) return me.on;
    me.on = on; me.fwd = me.side = me.turn = 0;
    if (on) {
      land = survey(); me.yaw = 0; me.pitch = 0.02; me.at = 0;
      me.x = (land.x0 + land.x1) / 2; const H = geo.st.house; if (H) me.x = Math.max(land.x0, Math.min(land.x1, H.x + H.w / 2));
      me.z = Math.min(land.z1 - 2, geo.front + 42);
      for (let i = 0; i < 60 && blocked(me.x, me.z); i++) { me.z += 1; if (me.z > land.z1) { me.z = land.z1 - 2; me.x += 4; } }
      me.y = land.floor(me.x, me.z) + land.eye;
    } else reset();
    return me.on;
  }
  // fwd, side, turn: -1..1, kept until changed.
  function go(o) { Object.assign(me, o); }
  function stride(now) {
    const dt = me.at ? Math.max(0, Math.min(0.1, (now - me.at) / 1000)) : 0; me.at = now; if (!land) land = survey();
    me.yaw -= me.turn * 1.5 * dt;
    const v = land.eye * (me.fast ? 2.2 : 1.05) * dt, l = Math.max(1, Math.hypot(me.fwd, me.side)), s = Math.sin(me.yaw), c = Math.cos(me.yaw);
    const dx = (-s * me.fwd + c * me.side) / l * v, dz = (-c * me.fwd - s * me.side) / l * v, stuck = blocked(me.x, me.z);
    const x = Math.max(land.x0, Math.min(land.x1, me.x + dx)), z = Math.max(land.z0, Math.min(land.z1, me.z + dz));
    if (stuck || !blocked(x, me.z)) me.x = x; if (stuck || !blocked(me.x, z)) me.z = z;   // slides along a wall
    me.y += (land.floor(me.x, me.z) + land.eye - me.y) * Math.min(1, dt * 9);
  }

  function reset() { if (me.on) { me.on = false; me.fwd = me.side = me.turn = 0; } Object.assign(cam, start); cam.held = false; cam.t0 = performance.now(); limit(); }
  // The owner's starting view, or null for straight on. Someone who is looking
  // around isn't pulled away by a change, unless force (the admin preview).
  function home(v, force) {
    const n = v || { yaw: 0, pitch: 0, zoom: 1 }, changed = ['yaw', 'pitch', 'zoom'].some((k) => n[k] !== start[k]);
    start = { yaw: n.yaw, pitch: n.pitch, zoom: n.zoom };
    if (changed && force) reset(); else if (!cam.held && !me.on) { Object.assign(cam, start); limit(); }
    if (!opened) { opened = true; eased.yaw = cam.yaw; eased.pitch = cam.pitch; eased.zoom = cam.zoom; }
  }
  const fingers = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', (e) => { fingers.set(e.pointerId, [e.clientX, e.clientY]); try { canvas.setPointerCapture(e.pointerId); } catch (_) {} pinch = 0; });
  canvas.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId); if (!was) return;
    if (me.on) { fingers.set(e.pointerId, [e.clientX, e.clientY]); me.yaw += (e.clientX - was[0]) * 0.0042; me.pitch = Math.max(-1.1, Math.min(1.1, me.pitch + (e.clientY - was[1]) * 0.0036)); return; }
    if (!cam.held) { cam.held = true; cam.yaw = eased.yaw; cam.pitch = eased.pitch; }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { const [a, b] = [...fingers.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) cam.zoom *= pinch / d; pinch = d; }
    else { cam.yaw -= (e.clientX - was[0]) * 0.0032; cam.pitch += (e.clientY - was[1]) * 0.0022; }
    limit();
  });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => { fingers.delete(e.pointerId); pinch = 0; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (me.on) return; cam.zoom *= Math.exp(e.deltaY * 0.0011); limit(); }, { passive: false });
  canvas.addEventListener('dblclick', reset);
  function limit() { const m = geo && geo.isPhoto ? 0.3 : geo && geo.is3d ? 3.14 : 1.05; cam.yaw = Math.max(-m, Math.min(m, cam.yaw)); cam.pitch = Math.max(-0.07, Math.min(0.75, cam.pitch)); cam.zoom = Math.max(0.28, Math.min(1.6, cam.zoom)); }

  let lastM = null;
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
    if (!cam.held) { yaw = cam.yaw + Math.sin(t / 11) * (geo.isPhoto ? 0.03 : 0.13); x = asp < 1 ? Math.max(-22, Math.min(22, Math.sin(t / 9) * 17 - cam.yaw * 40)) : 0; } else x = asp < 1 ? Math.max(-22, Math.min(22, -cam.yaw * 40)) : 0;
    const e = 0.10; eased.yaw += (yaw - eased.yaw) * e; eased.pitch += (pitch - eased.pitch) * e; eased.zoom += (cam.zoom - eased.zoom) * e; eased.x += (x - eased.x) * e;
    let dist = Math.max(show / 2 / Math.tan(fov / 2) / asp, geo.top * 0.62 / Math.tan(fov / 2));
    dist = (dist + (asp < 1 ? 0 : geo.front * 0.35)) * eased.zoom;
    const p0 = (geo.isPhoto ? 0 : 0.075) + eased.pitch;
    let T = [eased.x, geo.ty, geo.isPhoto ? 0 : geo.front * 0.3];
    let eye = [T[0] + Math.sin(eased.yaw) * Math.cos(p0) * dist, Math.max(1.5, T[1] + Math.sin(p0) * dist), T[2] + Math.cos(eased.yaw) * Math.cos(p0) * dist];
    if (me.on) { stride(now); eye = [me.x, me.y, me.z]; T = [me.x - Math.sin(me.yaw) * Math.cos(me.pitch), me.y + Math.sin(me.pitch), me.z - Math.cos(me.yaw) * Math.cos(me.pitch)]; }
    const lens = me.on ? (asp < 1 ? 1.25 : 0.95) : fov;
    const M = mul(persp(lens, asp, me.on ? 0.4 : 1, 1600), look(eye, T));
    lastM = M;

    gl.viewport(0, 0, w, h);
    gl.clearColor(0.02, 0.03, 0.07, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    const px = h / 2 / Math.tan(lens / 2), T1 = still ? 0 : (now / 1000) % 1000;
    gl.useProgram(sky.p); gl.uniformMatrix4fv(sky.u.uInv, false, invert(M)); gl.uniform1f(sky.u.uT, T1);
    const pic = !geo.isPhoto && set.back === 'picture' && back && back.w && back.rev === set.backdrop.rev ? back : null;
    gl.uniform1f(sky.u.uMoon, set.back === 'woods' && !geo.isPhoto ? 1 : 0); gl.uniform3f(sky.u.uPic, pic ? Math.PI / 3 : 0, pic ? Math.PI / 3 * pic.h / pic.w : 1, pic ? set.backdrop.dim : 0);
    gl.bindTexture(gl.TEXTURE_2D, texBack);
    gl.bindVertexArray(vNone); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    if (geo.verts && !(geo.isPhoto && !(photo && photo.w))) {
      gl.useProgram(solid.p); gl.bindVertexArray(vQuads);
      gl.uniformMatrix4fv(solid.u.uM, false, M); gl.uniform4fv(solid.u.uL, lPos); gl.uniform3fv(solid.u.uC, lCol); gl.uniform3fv(solid.u.uEye, eye);
      gl.uniform2f(solid.u.uPlace, set.ground === 'snow' ? 1 : set.ground === 'grass' ? 0 : -1, set.photo ? set.photo.dim : 1);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.drawArrays(gl.TRIANGLES, 0, geo.verts);
    }
    if (geo.placed && own && own.ready) {
      gl.useProgram(model.p); gl.bindVertexArray(own.vao);
      gl.uniformMatrix4fv(model.u.uM, false, M); gl.uniformMatrix4fv(model.u.uAt, false, geo.placed.M); gl.uniformMatrix3fv(model.u.uTurn, false, geo.placed.turn);
      gl.uniform4fv(model.u.uL, lPos); gl.uniform3fv(model.u.uC, lCol); gl.uniform3fv(model.u.uEye, eye); gl.uniform1f(model.u.uLight, set.model.light);
      for (const [first, n, pic] of own.head.groups) { const t = own.pics[pic]; gl.uniform1f(model.u.uPic, t ? 1 : 0); if (t) gl.bindTexture(gl.TEXTURE_2D, t); gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, first * 4); }
    }
    gl.useProgram(dots.p); gl.bindVertexArray(vDots);
    gl.uniformMatrix4fv(dots.u.uM, false, M); gl.uniform1f(dots.u.uPx, px); gl.uniform1f(dots.u.uGlow, set.glow); gl.uniform1f(dots.u.uMin, 1.4 * dpr);
    gl.uniform1f(dots.u.uHalo, 0); gl.drawArrays(gl.POINTS, 0, count);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    gl.uniform1f(dots.u.uHalo, 1); gl.drawArrays(gl.POINTS, 0, count);
    if (rays) { gl.useProgram(beam.p); gl.bindVertexArray(vBeams); gl.uniformMatrix4fv(beam.u.uM, false, M); gl.uniform1f(beam.u.uGlow, set.glow); gl.drawArrays(gl.TRIANGLES, 0, rays); }
    gl.depthMask(true); gl.bindVertexArray(null);
  }
  // What's under a point of the page: a spot on the model (or on the ground
  // beside it), in the file's 0..1 positions. For the owner's clicks.
  // edge: roof edges are thin, so take what's nearest within a few pixels.
  function spotAt(px, py, edge) {
    if (!geo || !geo.placed || !own || !own.ready || !lastM) return null;
    let best = ray(px, py);
    if (edge) for (const r of [4, 8]) for (let i = 0; i < 8; i++) { const q = ray(px + Math.cos(i * Math.PI / 4) * r, py + Math.sin(i * Math.PI / 4) * r); if (q && q.hit && (!best || !best.hit || q.near < best.near * 0.985)) best = q; }
    return best && best.p;
  }
  function ray(px, py) {
    const r = canvas.getBoundingClientRect(), nx = (px - r.left) / r.width * 2 - 1, ny = 1 - (py - r.top) / r.height * 2, V = invert(lastM), un = (z) => { const v = [0, 1, 2, 3].map((i) => V[i] * nx + V[4 + i] * ny + V[8 + i] * z + V[12 + i]); return [v[0] / v[3], v[1] / v[3], v[2] / v[3]]; };
    const W4 = invert(geo.placed.M), into = (p) => [0, 1, 2].map((i) => W4[i] * p[0] + W4[4 + i] * p[1] + W4[8 + i] * p[2] + W4[12 + i]);
    const a = un(-1), b = un(1), O = into(a), E = into(b), d = E.map((v, i) => v - O[i]), P = own.at, I = own.idx, q = 1 / 65535; let best = 2;
    for (let t = 0; t < I.length; t += 3) {
      const i = I[t] * 12, j = I[t + 1] * 12, l = I[t + 2] * 12, x = P[i] * q, y = P[i + 1] * q, z = P[i + 2] * q, ux = P[j] * q - x, uy = P[j + 1] * q - y, uz = P[j + 2] * q - z, vx = P[l] * q - x, vy = P[l + 1] * q - y, vz = P[l + 2] * q - z;
      const hx = d[1] * vz - d[2] * vy, hy = d[2] * vx - d[0] * vz, hz = d[0] * vy - d[1] * vx, det = ux * hx + uy * hy + uz * hz; if (Math.abs(det) < 1e-14) continue;
      const f = 1 / det, sx = O[0] - x, sy = O[1] - y, sz = O[2] - z, u = f * (sx * hx + sy * hy + sz * hz); if (u < 0 || u > 1) continue;
      const cx = sy * uz - sz * uy, cy = sz * ux - sx * uz, cz = sx * uy - sy * ux, v = f * (d[0] * cx + d[1] * cy + d[2] * cz); if (v < 0 || u + v > 1) continue;
      const w = f * (vx * cx + vy * cy + vz * cz); if (w > 0 && w < best) best = w;
    }
    if (best > 1) { const t = a[1] / (a[1] - b[1]); if (!(t > 0 && t < 1)) return null; const g = a.map((v, i) => v + (b[i] - v) * t); if (Math.abs(g[0]) > 150 || Math.abs(g[2]) > 150) return null; return { p: into(g), hit: false, near: 1e9 }; }
    return { p: O.map((v, i) => v + d[i] * best), hit: true, near: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * best };
  }
  return { setLayout, setColors, get sizes() { return sizes; }, draw, reset, home, get view() { const v = cam.held ? cam : eased; return { yaw: v.yaw, pitch: v.pitch, zoom: v.zoom }; }, spotAt, hold() { cam.held = true; }, walk, go, get walking() { return me.on; }, get canWalk() { return !!geo && !geo.isPhoto; }, get me() { return { x: me.x, y: me.y, z: me.z, yaw: me.yaw, land }; }, get count() { return count; }, get beams() { return rays / (SIDES * CONES.length * 3); }, get colors() { return colors; }, set photoUrl(f) { photoUrl = f; }, set backUrl(f) { backUrl = f; }, set modelUrl(f) { modelUrl = f; } };
};
})();
