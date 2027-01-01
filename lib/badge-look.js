'use strict';
// Badge designer, server side (v0.33.291-beta.26+): the saved design
// (config.badge_design) applied to a song. All the rules live in
// public/badge-design.js, which the viewer page and the admin preview share.
const B = require('../public/badge-design');

let last = { raw: null, design: null, rev: '' };
function current(cfg) {
  const raw = (cfg && cfg.badge_design) || '';
  if (raw !== last.raw || !last.design) {
    const design = B.clean(raw);
    last = { raw, design, rev: B.rev(design) };
  }
  return last;
}
const design = (cfg) => current(cfg).design;
// '' while the designer is off or badges are hidden.
const rev = (cfg) => (cfg && cfg.viewer_show_badges === 0 ? '' : current(cfg).rev);
const css = (cfg) => (rev(cfg) ? B.css(design(cfg)) : '');
// { badgeLook: { cls, layer, name } } for a song with badges, else {}.
function forSong(badges, hasCover, cfg) {
  return badges.length && rev(cfg) ? { badgeLook: B.markup(design(cfg), badges, hasCover) } : {};
}
module.exports = { design, rev, css, forSong, clean: B.clean };
