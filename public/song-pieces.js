// Parts of a song, for the virtual show (public/virtual.js): which smaller copy
// this browser can play exactly in time, and putting a song together from
// pieces while it's already playing. The same ways as the viewer page's player
// (rf-compat.js, "Quicker and smaller music"), which has its own copy because
// it is one file; a fix there belongs here too.
(function () {
  'use strict';
  const OPUS_PROBES = [
    ['opus', 'T2dnUwACAAAAAAAAAABUTFBTAAAAAExLxngBE09wdXNIZWFkAQI4H4C7AAAAAABPZ2dTAAAAAAAAAAAAAFRMUFMBAAAAjhi+0AEZT3B1c1RhZ3MJAAAAU2hvd1BpbG90AAAAAE9nZ1MABABaAAAAAAAAVExQUwIAAADFW2d4GAMDAwMDAwMDAwMDAwNrRzIlJiMkJScpJfz//vz//vz//vz//vz//vz//vz//vz//vz//vz//vz//vz//vz//nyH/PGPhyqMRAnreOK6ldOdOxMCS8qebcl9+rkVvIkjNfanFxeQugqxhysZ5bmYyxPlvKyX980cOzm1UNXk0y9+YpfOdsP/fon+wB4bOrDP7ysdcZjwT/yFKAo2F+RoVKGkxhKl5Q6ZGg/zfIgAZUWh2xtghBAol8Dhf7GPfuthuH+Ohdo0/Dc95jVX8/eGy57Up+GsTEBCdJaEbl6+XSNWEtRsRdPGZSNyoycujzn8WAp8CAHiqCVSosZToh465i1J0ci4oAVHaoxDr85VINH599E0JSfoV9/FPM17nxeIX2DD/3wIA0sS+MH10YqJTYfSvHYnHwD77i3ZRvAs2bbcFEbDGsSsQAB8CAKVzYyVhWJJdYlIzLrCysYUu8eVRNQ+KFpfiluRhsMaxKxDr3wIAfFNkvBE6/y+ectyz4JXLGMhflPVsnad9X/ZhmrErEBffAgB7DxK7vCwix3FP2dRWxGeBYnbtxYuJ6Rats3RhmrErEP1fAgB7DxK7vCuXlbT/fPOqL7XC6lcgfsuLepsPRYBwYZqxKxMD3wIAew8Su7wsBM6CCGCctM/+Libuz6JYPW2muAlItBYGwxrErECQHwIAevVbCJZTU22gfb575NvBJbl3cTb5GRp/Zr61yOklZEGwxrErEP6fAgB7DxK8CXJFwjlXRCxDb1RQcAlkjcGrfV4kHLb8YZqxKxMUA==', 0.1665],
    ['webm', 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZxAAA1MVSalmqirXsYMPQkBEiYhAfgAAAAAAAE2AiVNob3dQaWxvdFdBiVNob3dQaWxvdBZUrmvKrsjXgQFzxYEBnIEAg4EChoZBX09QVVNjopNPcHVzSGVhZAECUB+AuwAAAAAAVqqECfQ3wFa7hATEtADhjbWIQOdwAAAAAACfgQIfQ7Z1EAACzeeEAAAAAKOHgQAAgPz//qOHgQAUgPz//qOHgQAogPz//qOHgQA8gPz//qOHgQBQgPz//qOHgQBkgPz//qOHgQB4gPz//qOHgQCMgPz//qOHgQCggPz//qOHgQC0gPz//qOHgQDIgPz//qOHgQDcgPz//qOHgQDwgPz//qPvgQEEgHyH/PGPhyqMRAnreOK6ldOdOxMCS8qebcl9+rkVvIkjNfanFxeQugqxhysZ5bmYyxPlvKyX980cOzm1UNXk0y9+YpfOdsP/fon+wB4bOrDP7ysdcZjwT/yFKAo2F+RoVKGkxhKl5Q6ZGg/zo8uBARiAfIgAZUWh2xtghBAol8Dhf7GPfuthuH+Ohdo0/Dc95jVX8/eGy57Up+GsTEBCdJaEbl6+XSNWEtRsRdPGZSNyoycujzn8WAqjtoEBLIB8CAHiqCVSosZToh465i1J0ci4oAVHaoxDr85VINH599E0JSfoV9/FPM17nxeIX2DD/6OpgQFAgHwIA0sS+MH10YqJTYfSvHYnHwD77i3ZRvAs2bbcFEbDGsSsQACjqoEBVIB8CAKVzYyVhWJJdYlIzLrCysYUu8eVRNQ+KFpfiluRhsMaxKxDr6OngQFogHwIAfFNkvBE6/y+ectyz4JXLGMhflPVsnad9X/ZhmrErEBfo6iBAXyAfAgB7DxK7vCwix3FP2dRWxGeBYnbtxYuJ6Rats3RhmrErEP1o6mBAZCAfAgB7DxK7vCuXlbT/fPOqL7XC6lcgfsuLepsPRYBwYZqxKxMD6OrgQGkgHwIAew8Su7wsBM6CCGCctM/+Libuz6JYPW2muAlItBYGwxrErECQKOtgQG4gHwIAevVbCJZTU22gfb575NvBJbl3cTb5GRp/Zr61yOklZEGwxrErEP6o6mBAcyAfAgB7DxK8CXJFwjlXRCxDb1RQcAlkjcGrfV4kHLb8YZqxKxMUA==', 0.167],
  ];
  const rawDecode = (ctx, buf) => new Promise((ok, no) => { const p = ctx.decodeAudioData(buf, ok, no); if (p && p.catch) p.catch(no); });
  const noAnswer = () => new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 3000));
  // → { fmt, drop } or null. A tiny file with a beep 0.1 s in, cut the way the
  // server cuts songs; only a browser that plays it exactly in time gets Opus.
  let way = null;
  function opus(live) {
    if (!way) way = (async () => {
      const ctx = live || new OfflineAudioContext(1, 1, 44100);
      for (const [fmt, b64, skip] of OPUS_PROBES) {
        try {
          const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const b = await Promise.race([rawDecode(ctx, u.buffer), noAnswer()]);
          const d = b.getChannelData(0); let from = -1, to = -1;
          for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.3) { if (from < 0) from = i; to = i; }
          const off = from / b.sampleRate - (fmt === 'webm' ? 0.0995 : 0.1), long = (to - from) / b.sampleRate;
          const fits = (by) => Math.abs(off - by) < 0.003 && Math.abs(long - 0.04) < 0.004;
          if (from >= 0 && (fits(0) || fits(skip))) return { fmt, drop: !fits(0) };
        } catch (_) { /* the next one */ }
      }
      if (!live) way = null;   // ask again with the real output
      return null;
    })();
    return way;
  }
  // skip: what an Opus file wants dropped from its beginning, for a browser
  // that didn't.
  async function decode(ctx, buf, skip) {
    const b = await rawDecode(ctx, buf), w = skip ? await opus(ctx) : null;
    if (!w || !w.drop) return b;
    const off = Math.round(skip * b.sampleRate), out = ctx.createBuffer(b.numberOfChannels, Math.max(1, b.length - off), b.sampleRate);
    for (let ch = 0; ch < b.numberOfChannels; ch++) out.getChannelData(ch).set(b.getChannelData(ch).subarray(off));
    return out;
  }
  // Does a song that's already playing notice what's written into its buffer
  // further on? Tried once, silently.
  let notices = null, sure = false;
  function playsWhatIsAdded() {
    if (!notices) notices = (async () => {
      try {
        const c = new OfflineAudioContext(1, 4096, 44100), b = c.createBuffer(1, 4096, 44100), n = c.createBufferSource();
        n.buffer = b; n.connect(c.destination); n.start(0);
        const at = c.suspend(1024 / 44100).then(() => { b.getChannelData(0).fill(0.5, 2048); return c.resume(); });
        const out = await Promise.race([c.startRendering(), noAnswer()]);
        await at;
        return (sure = out.getChannelData(0)[3000] > 0.4);
      } catch (_) { return false; }
    })();
    return notices;
  }
  // Puts a piece in its place. joinSec: from where on it's used (the song
  // before that is already there).
  function layPiece(song, piece, startSec, joinSec) {
    const rate = song.sampleRate, off = Math.round(startSec * rate), skip = Math.max(0, Math.round(joinSec * rate) - off);
    const n = Math.min(piece.length, song.length - off) - skip, blend = joinSec > startSec ? Math.min(256, n) : 0;
    if (n <= 0) return;
    for (let ch = 0; ch < song.numberOfChannels; ch++) {
      const to = song.getChannelData(ch), from = piece.getChannelData(Math.min(ch, piece.numberOfChannels - 1));
      const at = off + skip;
      for (let i = 0; i < blend; i++) to[at + i] += (from[skip + i] - to[at + i]) * (i / blend);
      to.set(from.subarray(skip + blend, skip + n), at + blend);
    }
  }
  window.SongPieces = { opus, decode, playsWhatIsAdded, lay: layPiece, get noticesAdded() { return sure; } };
})();
