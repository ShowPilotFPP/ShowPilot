// Settings → Audio → Faster music on phones: how far the smaller copies are
// (lib/small-audio.js). The switches themselves are in index.html.
(function () {
  'use strict';
  let timer = null;
  const $ = (id) => document.getElementById(id);
  const mb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB');
  const songs = (n) => n + (n === 1 ? ' song' : ' songs');
  function draw(d) {
    const box = $('spSmallAudioStatus'); if (!box) return;
    const left = d.songs - d.ready - d.skipped.length, lines = [];
    if (d.problem) lines.push(d.problem);
    if (d.on && !d.songs) lines.push('No songs are stored here yet. They come in when your show player syncs.');
    if (d.on && d.songs && left > 0) lines.push(`${d.ready} of ${songs(d.songs)} ready${d.now ? ', working on ' + d.now : ''}. You can leave this page.`);
    if (d.on && d.songs && left <= 0) lines.push(`Ready: ${songs(d.ready)}.`);
    if (!d.on && d.ready) lines.push(`Off. ${songs(d.ready)} still ${d.ready === 1 ? 'has a copy' : 'have copies'}, ready for when you turn it on again.`);
    if (d.ready) lines.push(`The copies take ${mb(d.bytes)} on disk; those songs are ${mb(d.before)}.`);
    if (d.on && d.skipped.length) lines.push(`${songs(d.skipped.length)} sent as usual: ` + d.skipped.slice(0, 5).map((s) => `${s.name} (${s.why.replace(/\.$/, '').toLowerCase()})`).join(', ') + (d.skipped.length > 5 ? ' and more.' : '.'));
    const text = lines.join('\n');
    if (box.textContent !== text) { box.textContent = text; box.style.whiteSpace = 'pre-line'; }
    $('spSmallAudioDelete').hidden = !d.ready;
    clearTimeout(timer); if (d.on && left > 0 && !d.problem) timer = setTimeout(show, 2000);
  }
  async function ask(path, method) {
    try { const r = await fetch('/api/admin/audio-small' + path, { method, credentials: 'include' }); if (r.ok) draw(await r.json()); } catch (_) { /* the next look tries again */ }
  }
  function show() { clearTimeout(timer); if ($('spSmallAudioStatus')) ask('', 'GET'); }
  window.spSmallAudio = {
    show,
    async toggle(on) { await window.saveSetting('audio_small', on ? 1 : 0); ask('/check', 'POST'); },
    async remove() { $('spSmallAudioDelete').disabled = true; await ask('', 'DELETE'); $('cfg_audio_small').checked = false; $('spSmallAudioDelete').disabled = false; },
  };
})();
