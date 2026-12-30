'use strict';
// ============================================================
// More than one badge / category per song (v0.33.291-beta.25+)
// ============================================================
// sequences.badge and sequences.category keep holding the FIRST badge and the
// MAIN category, so older versions, backups, templates and Remote Falcon
// exports read them as before. The others live next to them as JSON arrays:
//
//   sequences.extra_badges      ["Funny","Classic"]   (up to MAX_BADGES in all)
//   sequences.extra_categories  ["Instrumental"]
//
// The main category alone decides the song's heading, whether it's hidden
// (switched off / outside its schedule) and its category cooldown. The extra
// ones only count for "random song from a category" and the admin's filter.
// Rule kept by the *Cols helpers: extras are only set when there is a first one.
// ============================================================

const MAX_BADGES = 3;
const MAX_CATEGORIES = 10;
const MAX_BADGE_LEN = 24;

const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

function parse(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; } catch (_) { return []; }
}

// Trimmed, no blanks, no repeats (capitals ignored), order kept.
function tidy(list, max) {
  const seen = new Set();
  const out = [];
  for (const v of list) {
    if (typeof v !== 'string') continue;
    const s = clean(v);
    if (!s || seen.has(norm(s))) continue;
    seen.add(norm(s));
    out.push(s);
    if (out.length === max) break;
  }
  return out;
}

function cleanBadge(v) { return clean(v).slice(0, MAX_BADGE_LEN).trim() || null; }

const badgesOf = (row) => (row ? tidy([row.badge, ...parse(row.extra_badges)], MAX_BADGES) : []);
const categoriesOf = (row) => (row ? tidy([row.category, ...parse(row.extra_categories)], MAX_CATEGORIES) : []);
const inCategory = (row, name) => categoriesOf(row).some((c) => norm(c) === norm(name));

// What the viewer page gets for a song: its badges, and with the badge
// designer on, their ready-made markup (lib/badge-look.js).
function badgeFields(cfg) {
  const look = require('./badge-look');
  return (row, cover) => { const badges = badgesOf(row); return { badges, ...look.forSong(badges, !!cover, cfg) }; };
}

// List -> the two columns.
function badgeCols(list) {
  const b = tidy(parse(list).map(cleanBadge), MAX_BADGES);
  return { badge: b[0] || null, extra_badges: b.length > 1 ? JSON.stringify(b.slice(1)) : null };
}
function categoryCols(list) {
  const c = tidy(parse(list), MAX_CATEGORIES);
  return { category: c[0] || null, extra_categories: c.length > 1 ? JSON.stringify(c.slice(1)) : null };
}

// Replace the first entry and keep the others; blank removes it, and the next
// one (if any) becomes the first.
function withFirst(list, value) {
  const rest = list.slice(1).filter((x) => norm(x) !== norm(value));
  return clean(value) ? [clean(value), ...rest] : rest;
}

module.exports = { MAX_BADGES, MAX_CATEGORIES, norm, parse, cleanBadge, badgesOf, categoriesOf, inCategory, badgeFields, badgeCols, categoryCols, withFirst };
