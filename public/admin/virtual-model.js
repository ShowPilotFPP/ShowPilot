// Turns a 3D model of a house into the one small file the virtual show draws.
//
//   SPVirtualModel.look(files) → { files, models }   opens ZIPs; the 3D models inside, likeliest house first
//   SPVirtualModel.convert([{ files: [{name, blob}], main?, matrix? }], progress) → { blob, tris, missing }
//   SPVirtualModel.ACCEPT   file endings for a file picker
//
// Runs in the owner's browser, so the server never has to understand 3D
// files. Reads GLB/glTF (also Draco and meshopt), OBJ + MTL + pictures, FBX,
// DAE, USDZ, PLY and STL, on their own or in a ZIP; the readers are loaded
// only when this is used (public/vendor/house). Everything is joined into one
// mesh, cut down to MAX_TRIS triangles, and its pictures are made smaller, so
// phones can draw it.
//
// The file ("VSH1"): magic, header length, JSON header padded to 4 bytes, then
//   vertices, 24 bytes each: position 3×uint16 (0..1 of min/size) + 2 spare,
//     normal 3×int8 + 1 spare, uv 2×float32 (v down), colour 4×uint8
//   indices uint32, pictures (JPEG, or PNG/WebP when see-through)
// Header: { verts, idx, min, size, groups: [[first, count, picture|-1]], pics: [[offset, length, type]] }
(function () {
  'use strict';
  const MAX_TRIS = 220000;
  const MAIN = ['glb', 'gltf', 'usdz', 'fbx', 'dae', 'obj', 'ply', 'stl'];
  const ACCEPT = MAIN.concat(['zip', 'mtl', 'bin', 'jpg', 'jpeg', 'png', 'webp', 'tga', 'bmp']).map((e) => '.' + e).join(',');
  const ext = (n) => (/\.([a-z0-9]+)$/i.exec(n) || ['', ''])[1].toLowerCase();
  const base = (n) => { let s = String(n).split(/[?#]/)[0].replace(/\\/g, '/').split('/').pop(); try { s = decodeURIComponent(s); } catch (_) {} return s.toLowerCase(); };
  let lib = null;
  const load = async () => (lib = lib || await import('/vendor/house/loaders.min.js'));

  async function unpack(files) {
    const out = [];
    for (const f of files) {
      if (ext(f.name) !== 'zip') { out.push(f); continue; }
      let z; try { z = lib.unzipSync(new Uint8Array(await f.blob.arrayBuffer())); } catch (_) { throw new Error('That ZIP couldn’t be opened.'); }
      for (const [name, bytes] of Object.entries(z)) if (bytes.length && !/(^|\/)(__MACOSX|\.)/.test(name)) out.push({ name, blob: new Blob([bytes]) });
    }
    return out;
  }

  const dir = (n) => String(n).replace(/\\/g, '/').split('/').slice(0, -1).join('/').toLowerCase();
  // A ZIP often holds more than the house: its name counts most, then a file
  // type that keeps its pictures, then size.
  const score = (f) => { const n = f.name.toLowerCase(), b = base(n); return (/house|home|front|haus|casa/.test(b) ? 100 : /house|home|haus/.test(n) ? 40 : 0) - (/back ?drop|sky|tree|star|cane|arch|prop|ground|yard|terrain/.test(b) ? 60 : 0) + (MAIN.length - MAIN.indexOf(ext(n))) + Math.min(9, Math.log10(f.blob.size + 1)); };
  async function look(files) {
    await load(); const all = await unpack(files);
    return { files: all, models: all.filter((f) => MAIN.includes(ext(f.name))).sort((a, b) => score(b) - score(a)).map((f) => f.name) };
  }

  async function read(files, missing, urls, want0) {
    const main = files.find((f) => f.name === want0) || files.filter((f) => MAIN.includes(ext(f.name))).sort((a, b) => score(b) - score(a))[0];
    if (!main) throw new Error('There’s no 3D model in there. Use a GLB, glTF, OBJ, FBX, DAE, USDZ, PLY or STL file, or a ZIP with one in it.');
    // Pictures by name; of two with the same name, the one next to the model.
    const map = new Map(), here = dir(main.name);
    for (const f of [...files].sort((a, b) => (dir(a.name) === here) - (dir(b.name) === here))) { const u = URL.createObjectURL(f.blob); urls.push(u); map.set(base(f.name), u); }
    const man = new lib.LoadingManager();
    let total = 0, done = 0;
    man.setURLModifier((u) => { if (/^(data|blob):/.test(u) || u.startsWith('/vendor/')) return u; const hit = map.get(base(u)); if (hit) return hit; missing.add(base(u)); return 'data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=='; });
    const s0 = man.itemStart, e0 = man.itemEnd;
    man.itemStart = (u) => { total++; s0(u); }; man.itemEnd = (u) => { done++; e0(u); };
    const text = () => main.blob.text(), buf = () => main.blob.arrayBuffer();
    let o;
    switch (ext(main.name)) {
      case 'glb': case 'gltf': {
        const g = new lib.GLTFLoader(man), d = new lib.DRACOLoader(man); d.setDecoderPath('/vendor/house/'); g.setDRACOLoader(d); g.setMeshoptDecoder(lib.MeshoptDecoder);
        try { o = (await g.parseAsync(await buf(), '')).scene; } finally { d.dispose(); }
        break;
      }
      case 'obj': {
        const t = await text(), l = new lib.OBJLoader(man), want = (/^mtllib\s+(.+)$/m.exec(t) || [])[1];
        const near = [...files].sort((a, b) => (dir(b.name) === here) - (dir(a.name) === here)), m = near.find((f) => want && base(f.name) === base(want.trim())) || (want ? null : near.find((f) => ext(f.name) === 'mtl'));
        if (m) { const c = new lib.MTLLoader(man).parse(await m.blob.text(), ''); c.preload(); l.setMaterials(c); } else if (want) missing.add(base(want.trim()));
        o = l.parse(t); break;
      }
      case 'fbx': o = new lib.FBXLoader(man).parse(await buf(), ''); break;
      case 'dae': o = new lib.ColladaLoader(man).parse(await text(), '').scene; break;
      case 'usdz': o = new lib.USDLoader(man).parse(await buf()); break;
      default: { const geo = ext(main.name) === 'ply' ? new lib.PLYLoader(man).parse(await buf()) : new lib.STLLoader(man).parse(await buf()); o = new lib.Mesh(geo, new lib.MeshStandardMaterial({ color: '#b9bcc4', vertexColors: !!geo.attributes.color })); }
    }
    // Pictures arrive on their own time.
    for (let i = 0, calm = 0; i < 600 && calm < 3; i++) { await new Promise((ok) => setTimeout(ok, 100)); calm = done >= total ? calm + 1 : 0; }
    return o;
  }

  function picture(map) {
    const im = map && map.image; if (!im) return null;
    const w = im.naturalWidth || im.videoWidth || im.width, h = im.naturalHeight || im.height; if (!w || !h) return null;
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    try {
      if (im.data) { if (im.data.length !== w * h * 4) return null; x.putImageData(new ImageData(new Uint8ClampedArray(im.data), w, h), 0, 0); } else x.drawImage(im, 0, 0);
    } catch (_) { return null; }
    return c;
  }
  async function shrink(c, max) {
    const f = Math.min(1, max / Math.max(c.width, c.height)), d = document.createElement('canvas');
    d.width = Math.max(1, Math.round(c.width * f)); d.height = Math.max(1, Math.round(c.height * f));
    const x = d.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, d.width, d.height);
    const p = x.getImageData(0, 0, d.width, d.height).data; let clear = 0;
    for (let i = 3; i < p.length; i += 4 * 7) if (p[i] < 128) clear++;
    const type = clear > p.length / 28 * 0.002 ? 'image/webp' : 'image/jpeg';
    return new Promise((ok, no) => d.toBlob((b) => (b ? ok(b) : no(new Error('A picture in the model couldn’t be read.'))), type, 0.84));
  }

  // One bucket per material: positions, normals, uvs, colours, triangles.
  function collect(objects) {
    const { Vector2, Vector3, Matrix3, SRGBColorSpace } = lib, buckets = new Map();
    const p = new Vector3(), n = new Vector3(), t = new Vector2(), nm = new Matrix3();
    for (const { object, matrix } of objects) {
      if (matrix) { const g = new lib.Group(); g.add(object); g.matrixAutoUpdate = false; g.matrix.copy(matrix); g.updateMatrixWorld(true); } else object.updateMatrixWorld(true);
      object.traverseVisible((o) => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        let geo = o.geometry;
        if (!geo.attributes.normal) { geo = geo.clone(); geo.computeVertexNormals(); }
        const A = geo.attributes, idx = geo.index, total = idx ? idx.count : A.position.count;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const parts = Array.isArray(o.material) && geo.groups.length ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
        nm.getNormalMatrix(o.matrixWorld); const flip = o.matrixWorld.determinant() < 0;
        for (const part of parts) {
          const m = mats[part.materialIndex] || mats[0] || {}; if (m.visible === false || (m.transparent && m.opacity < 0.06)) continue;
          const key = m.uuid || 'none'; let b = buckets.get(key);
          if (!b) { const c = m.color ? m.color.getRGB({}, SRGBColorSpace) : { r: 0.75, g: 0.75, b: 0.75 }; if (m.map && m.map.updateMatrix) m.map.updateMatrix(); buckets.set(key, b = { map: m.map || null, tint: [c.r, c.g, c.b], pos: [], nor: [], uv: [], col: [], tri: [] }); }
          const uvs = b.map ? (A[b.map.channel ? 'uv' + b.map.channel : 'uv'] || A.uv) : null, cols = A.color && (m.vertexColors || !b.map) ? A.color : null, seen = new Map();
          const end = Math.min(total, part.start + (Number.isFinite(part.count) ? part.count : total));
          for (let i = part.start; i + 2 < end + 0; i += 3) {
            const v = [0, 1, 2].map((q) => {
              const at = idx ? idx.getX(i + q) : i + q; let to = seen.get(at);
              if (to === undefined) {
                to = b.pos.length / 3; seen.set(at, to);
                p.fromBufferAttribute(A.position, at).applyMatrix4(o.matrixWorld); n.fromBufferAttribute(A.normal, at).applyMatrix3(nm).normalize();
                b.pos.push(p.x, p.y, p.z); b.nor.push(n.x, n.y, n.z);
                if (uvs) { t.fromBufferAttribute(uvs, at); if (b.map.matrix) t.applyMatrix3(b.map.matrix); b.uv.push(t.x, b.map.flipY ? 1 - t.y : t.y); } else b.uv.push(0, 0);
                const s = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
                if (cols) b.col.push(s(cols.getX(at)) * b.tint[0], s(cols.getY(at)) * b.tint[1], s(cols.getZ(at)) * b.tint[2]); else b.col.push(...b.tint);
              }
              return to;
            });
            b.tri.push(v[0], flip ? v[2] : v[1], flip ? v[1] : v[2]);
          }
        }
      });
    }
    return [...buckets.values()].filter((b) => b.tri.length);
  }

  // Join corners that are the same, so the triangle count can be brought down.
  function weld(b, scale) {
    const n = b.pos.length / 3, map = new Map(), to = new Uint32Array(n), keep = [];
    for (let i = 0; i < n; i++) {
      const k = [0, 1, 2].map((q) => Math.round(b.pos[i * 3 + q] * scale)).join() + '|' + [0, 1, 2].map((q) => Math.round(b.nor[i * 3 + q] * 12)).join() + '|' + Math.round(b.uv[i * 2] * 8192) + ',' + Math.round(b.uv[i * 2 + 1] * 8192) + '|' + Math.round(b.col[i * 3] * 32);
      let j = map.get(k); if (j === undefined) { j = keep.length; map.set(k, j); keep.push(i); } to[i] = j;
    }
    pickCorners(b, keep); const tri = []; for (let i = 0; i < b.tri.length; i += 3) { const x = to[b.tri[i]], y = to[b.tri[i + 1]], z = to[b.tri[i + 2]]; if (x !== y && y !== z && x !== z) tri.push(x, y, z); } b.tri = tri;
  }
  function pickCorners(b, keep) { for (const [k, w] of [['pos', 3], ['nor', 3], ['uv', 2], ['col', 3]]) { const a = b[k], o = new Float32Array(keep.length * w); for (let i = 0; i < keep.length; i++) for (let q = 0; q < w; q++) o[i * w + q] = a[keep[i] * w + q]; b[k] = o; } }

  async function convert(items, progress) {
    const say = progress || (() => {}), missing = new Set(), urls = [];
    say('Loading the 3D readers…'); await load();
    try {
      say('Reading the model…');
      const objects = [];
      for (const it of items) { const o = await read(await unpack(it.files), missing, urls, it.main); objects.push({ object: o, matrix: it.matrix ? new lib.Matrix4().fromArray(it.matrix) : null }); }
      const list = collect(objects);
      if (!list.length) throw new Error('That file has no surfaces in it (it may be a point cloud). Export it as a mesh.');
      const min = [1e30, 1e30, 1e30], max = [-1e30, -1e30, -1e30];
      for (const b of list) for (let i = 0; i < b.pos.length; i++) { const v = b.pos[i], q = i % 3; if (!Number.isFinite(v)) throw new Error('That model is damaged.'); if (v < min[q]) min[q] = v; if (v > max[q]) max[q] = v; }
      const size = max.map((v, i) => Math.max(1e-6, v - min[i])), big = Math.max(...size);
      say('Making it lighter for phones…'); await new Promise((ok) => setTimeout(ok, 30));
      for (const b of list) weld(b, 20000 / big);
      let tris = list.reduce((a, b) => a + b.tri.length / 3, 0);
      if (tris > MAX_TRIS) {
        await lib.MeshoptSimplifier.ready; // Only the dense parts are cut down: a plain wall has nothing to spare.
        const dense = list.filter((b) => b.tri.length > 6000), few = tris - dense.reduce((a, b) => a + b.tri.length / 3, 0), f = Math.max(0.02, (MAX_TRIS - few) / (tris - few));
        for (const b of dense) {
          const want = Math.max(3, Math.floor(b.tri.length * f / 3) * 3), src = new Uint32Array(b.tri);
          let r = lib.MeshoptSimplifier.simplify(src, b.pos, 3, want, 0.05)[0];
          if (r.length > want * 1.4) r = lib.MeshoptSimplifier.simplifySloppy(src, b.pos, 3, null, want, 0.2)[0];
          b.tri = Array.from(r);
        }
      }
      for (const b of list) { const to = new Map(), keep = []; b.tri = b.tri.map((i) => { let j = to.get(i); if (j === undefined) { j = keep.length; to.set(i, j); keep.push(i); } return j; }); pickCorners(b, keep); }
      const used = list.filter((b) => b.tri.length); tris = used.reduce((a, b) => a + b.tri.length / 3, 0);
      say('Packing the pictures…');
      const pics = new Map(); for (const b of used) if (b.map && !pics.has(b.map.image)) { const c = picture(b.map); if (c) pics.set(b.map.image, { c, tris: 0 }); }
      for (const b of used) { const q = b.map && pics.get(b.map.image); if (q) q.tris += b.tri.length; }
      const kept = [...pics.values()].sort((a, b) => b.tris - a.tris).slice(0, 64), side = kept.length <= 4 ? 2048 : kept.length <= 16 ? 1024 : 512;
      for (let i = 0; i < kept.length; i++) { kept[i].i = i; kept[i].blob = await shrink(kept[i].c, side); }
      const picOf = (b) => { const q = b.map && pics.get(b.map.image); return q && q.blob ? q.i : -1; };
      // Same picture together: fewer things to draw.
      used.sort((a, b) => picOf(a) - picOf(b));
      const verts = used.reduce((a, b) => a + b.pos.length / 3, 0), idx = tris * 3;
      const V = new ArrayBuffer(verts * 24), dv = new DataView(V), I = new Uint32Array(idx), groups = [];
      let vo = 0, io = 0;
      for (const b of used) {
        const n = b.pos.length / 3, first = io, pic = picOf(b);
        for (let i = 0; i < n; i++) {
          const o = (vo + i) * 24;
          for (let q = 0; q < 3; q++) { dv.setUint16(o + q * 2, Math.round((b.pos[i * 3 + q] - min[q]) / size[q] * 65535), true); dv.setInt8(o + 8 + q, Math.max(-127, Math.min(127, Math.round(b.nor[i * 3 + q] * 127)))); dv.setUint8(o + 20 + q, Math.max(0, Math.min(255, Math.round(b.col[i * 3 + q] * 255)))); }
          dv.setFloat32(o + 12, b.uv[i * 2], true); dv.setFloat32(o + 16, b.uv[i * 2 + 1], true); dv.setUint8(o + 23, 255);
        }
        for (const t of b.tri) I[io++] = t + vo;
        vo += n;
        const last = groups[groups.length - 1]; if (last && last[2] === pic) last[1] += io - first; else groups.push([first, io - first, pic]);
      }
      let at = 0; const plist = kept.map((q) => { const e = [at, q.blob.size, q.blob.type]; at += q.blob.size; return e; });
      let head = JSON.stringify({ verts, idx, min, size, groups, pics: plist }); while (head.length % 4) head += ' ';
      const pre = new Uint8Array(8 + head.length); pre.set([86, 83, 72, 49]); new DataView(pre.buffer).setUint32(4, head.length, true); for (let i = 0; i < head.length; i++) pre[8 + i] = head.charCodeAt(i);
      return { blob: new Blob([pre, V, I.buffer, ...kept.map((q) => q.blob)]), tris, missing: [...missing] };
    } catch (e) {
      if (/^(That|There|A picture)/.test(e.message)) throw e;
      console.warn('[virtual show] model:', e); throw new Error('That model couldn’t be read (' + String(e.message || e).slice(0, 140) + '). Exporting it again as GLB usually fixes this.');
    } finally { urls.forEach((u) => URL.revokeObjectURL(u)); }
  }

  // xLights places a mesh as: move × turn z × turn y × turn x × scale.
  function xlightsMatrix(o) {
    const L = lib, num = (k, d) => (Number.isFinite(parseFloat(o[k])) ? parseFloat(o[k]) : d), r = (k) => num(k, 0) * Math.PI / 180, M = () => new L.Matrix4();
    return M().makeTranslation(num('WorldPosX', 0), num('WorldPosY', 0), num('WorldPosZ', 0)).multiply(M().makeRotationZ(r('RotateZ'))).multiply(M().makeRotationY(r('RotateY'))).multiply(M().makeRotationX(r('RotateX'))).multiply(M().makeScale(num('ScaleX', 1), num('ScaleY', 1), num('ScaleZ', 1))).toArray();
  }
  // The house already in the owner's xLights layout, by way of the show player.
  async function fromXlights(progress) {
    const say = progress || (() => {}); await load();
    const get = async (u) => { const r = await fetch('/api/admin/virtual/xlights-house' + u, { credentials: 'include' }); if (!r.ok) { const d = await r.json().catch(() => null); throw new Error((d && d.error) || 'That didn’t work.'); } return r; };
    const { meshes } = await (await get('')).json(), items = [];
    for (const o of meshes) {
      say('Getting ' + o.ObjFile + '…');
      const file = async (n) => ({ name: n, blob: await (await get('/file/' + encodeURIComponent(n))).blob() });
      const obj = await file(o.ObjFile), files = [obj], t = await obj.blob.text();
      const lib1 = (/^mtllib\s+(.+)$/m.exec(t) || [])[1];
      if (lib1) { const m = await file(lib1.trim().replace(/\\/g, '/').split('/').pop()).catch(() => null); if (m) { files.push(m); for (const n of new Set([...(await m.blob.text()).matchAll(/^\s*map_Kd\s+(.+)$/gm)].map((x) => x[1].trim().replace(/\\/g, '/').split('/').pop()))) { const p = await file(n).catch(() => null); if (p) files.push(p); } } }
      items.push({ files, matrix: xlightsMatrix(o) });
    }
    return convert(items, progress);
  }
  window.SPVirtualModel = { look, convert, fromXlights, ACCEPT };
})();
