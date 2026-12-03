// Search engines and link previews for the viewer page.
//
// When someone pastes the show's address into Facebook, iMessage, Discord or
// a text message, the preview card (title, description, picture) comes from
// Open Graph <meta> tags in the page's <head>. Those sites never run the
// page's JavaScript, so the tags have to be in the HTML the server sends.
// Google uses the same description for its results, and reads the
// structured data (JSON-LD) below to understand that the page is a place
// people visit, with a town and an address.
//
// Settings → General → Search & link previews:
//   seo_description   short description ('' = one is written from the show name and town)
//   seo_share_image   file name of the uploaded preview picture in data/share-image ('' = none)
//   seo_indexing      1 = search engines may list the viewer page, 0 = ask them not to
//
// A template's own tags always win: a tag is only added when the template
// doesn't already have it.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMAGE_DIR = path.join(__dirname, '..', 'data', 'share-image');
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // Facebook's own limit
const DESCRIPTION_MAX = 300;

function escAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Text of an HTML fragment (for the <title>): tags removed, the common
// entities decoded, whitespace collapsed.
function htmlText(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// The show's public address, without a trailing slash. Uses the Public web
// address from Settings → General; without one, the address this request
// came in on (good enough for previews, but not used for the canonical link).
function siteBase(cfg, req) {
  const configured = String((cfg && cfg.public_base_url) || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^\s/]+/i.test(configured)) return { base: configured, configured: true };
  if (!req) return { base: '', configured: false };
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = fwdProto === 'https' || fwdProto === 'http' ? fwdProto : req.protocol;
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  if (!/^[a-z0-9.\-:[\]]+$/i.test(host)) return { base: '', configured: false };
  return { base: `${proto}://${host}`, configured: false };
}

function indexingAllowed(cfg) {
  return !cfg || cfg.seo_indexing !== 0;
}

function showName(cfg) {
  return String((cfg && cfg.show_name) || '').trim() || 'Light Show';
}

// The town and address are only made public when the owner listed the show
// in the ShowPilot app (Settings → ShowPilot app). An address can be saved
// there without listing, because saving it also sets the show location for
// the location checks, so having one is not a choice to publish it.
function listed(cfg) {
  return !!cfg && require('./app-listing').enabled(cfg);
}

function town(cfg) {
  return listed(cfg) ? String(cfg.app_listing_town || '').trim() : '';
}

function publicAddress(cfg) {
  return listed(cfg) ? String(cfg.app_listing_address || '').trim() : '';
}

// The admin's description, or a plain one written from the show name and
// (if the show is listed) its town. Worded to fit every viewer mode.
function description(cfg) {
  const own = String((cfg && cfg.seo_description) || '').replace(/\s+/g, ' ').trim();
  if (own) return own.slice(0, DESCRIPTION_MAX);
  const where = town(cfg) ? ` in ${town(cfg)}` : '';
  return `${showName(cfg)} is a light show synchronized to music${where}. ` +
    `Open this page at the show to see what's playing and join in.`;
}

// ---- Preview picture ----
function imageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}
const MIME = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

// Width and height from the image header, or null. Facebook shows a big
// preview on the first share only when it's told the size up front.
function imageSize(buf, ext) {
  try {
    if (ext === 'png') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (ext === 'gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (ext === 'webp') {
      const kind = buf.slice(12, 16).toString('ascii');
      if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (kind === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
      }
      if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      return null;
    }
    if (ext === 'jpg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { i++; continue; }
        const len = buf.readUInt16BE(i + 2);
        // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC)
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch { /* fall through */ }
  return null;
}

function cleanImageName(name) {
  const s = String(name || '');
  return /^share-[a-z0-9]+-[0-9a-f]+\.(jpg|png|gif|webp)$/.test(s) ? s : '';
}

let _sizeCache = { name: '', size: null };
// { name, file, mime, width, height } for the uploaded picture, or null
// (none uploaded, or its file is gone, e.g. after restoring a backup).
function shareImage(cfg) {
  const name = cleanImageName(cfg && cfg.seo_share_image);
  if (!name) return null;
  const file = path.join(IMAGE_DIR, name);
  if (_sizeCache.name !== name) {
    let size = null;
    try {
      const fd = fs.openSync(file, 'r');
      try {
        const head = Buffer.alloc(256 * 1024);
        const n = fs.readSync(fd, head, 0, head.length, 0);
        size = imageSize(head.slice(0, n), name.split('.').pop());
      } finally { fs.closeSync(fd); }
    } catch { return null; }
    _sizeCache = { name, size };
  } else if (!fs.existsSync(file)) {
    return null;
  }
  const ext = name.split('.').pop();
  return { name, file, mime: MIME[ext], width: _sizeCache.size && _sizeCache.size.width, height: _sizeCache.size && _sizeCache.size.height };
}

// Saves an uploaded picture and returns { name, width, height } or { error }.
// The caller stores `name` in config.seo_share_image. Older pictures are removed.
function saveShareImage(buf) {
  if (!buf || !buf.length) return { error: 'No image was received.' };
  if (buf.length > MAX_IMAGE_BYTES) return { error: 'That picture is larger than 8 MB. Please use a smaller one.' };
  const ext = imageType(buf);
  if (!ext) return { error: 'That file is not a JPEG, PNG, GIF or WebP image.' };
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
  const name = `share-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(IMAGE_DIR, name), buf);
  removeShareImages(name);
  const size = imageSize(buf, ext) || {};
  return { name, width: size.width || null, height: size.height || null };
}

// Deletes every stored picture except `keep`.
function removeShareImages(keep) {
  let names = [];
  try { names = fs.readdirSync(IMAGE_DIR); } catch { return; }
  for (const n of names) {
    if (n === keep || !cleanImageName(n)) continue;
    try { fs.unlinkSync(path.join(IMAGE_DIR, n)); } catch { /* ignore */ }
  }
}

// Absolute address of the preview picture: the uploaded one, else the
// viewer app icon if one was uploaded (square, so a small card), else none.
function imageInfo(cfg, base) {
  if (!base) return null;
  const img = shareImage(cfg);
  if (img) {
    const v = img.name.split('-')[1];
    return { url: `${base}/share-image?v=${v}`, width: img.width, height: img.height, large: !img.width || img.width >= 600 };
  }
  if (cfg && typeof cfg.pwa_viewer_icon === 'string' && cfg.pwa_viewer_icon.startsWith('data:image/')) {
    return { url: `${base}/viewer-icon`, width: null, height: null, large: false };
  }
  return null;
}

// ---- Structured data (schema.org JSON-LD) ----
function structuredData(cfg, base, img) {
  const name = showName(cfg);
  const place = {
    '@type': 'TouristAttraction',
    name,
    description: description(cfg),
  };
  if (base) place.url = base + '/';
  if (img) place.image = img.url;
  const address = publicAddress(cfg);
  if (address) {
    // The show is listed with an address, which the app already shows
    // publicly, so the exact location may be shared too. Without one, only
    // the town (also only when listed).
    place.address = address;
    const lat = Number(cfg.show_latitude), lng = Number(cfg.show_longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
      place.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lng };
    }
  } else if (town(cfg)) {
    place.address = { '@type': 'PostalAddress', addressLocality: town(cfg) };
  }
  place.isAccessibleForFree = true;
  const graph = [place];
  if (base) graph.push({ '@type': 'WebSite', name, url: base + '/' });
  return { '@context': 'https://schema.org', '@graph': graph };
}

function jsonLdScript(obj) {
  // `<` escaped so nothing in a show name can close the <script> early.
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

// ---- Head tags ----
function headPart(html) {
  const end = html.search(/<\/head\s*>/i);
  return end >= 0 ? html.slice(0, end) : '';
}

function hasMeta(head, key) {
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`<meta[^>]+(?:name|property)\\s*=\\s*["']?${k}["'\\s/>]`, 'i').test(head);
}

function pageTitle(html, cfg) {
  const m = headPart(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return (m && htmlText(m[1])) || showName(cfg);
}

// Adds the search and link-preview tags the page doesn't already have.
// `site` is siteBase()'s result.
function injectHead(html, cfg, site) {
  if (typeof html !== 'string' || !html) return html;
  const head = headPart(html);
  const base = site && site.base;
  const title = pageTitle(html, cfg);
  const desc = description(cfg);
  const img = imageInfo(cfg, base);
  const tags = [];
  const add = (key, tag) => { if (!hasMeta(head, key)) tags.push(tag); };

  if (!indexingAllowed(cfg)) add('robots', '<meta name="robots" content="noindex, nofollow">');
  add('description', `<meta name="description" content="${escAttr(desc)}">`);
  if (site && site.configured && !/<link[^>]+rel\s*=\s*["']?canonical/i.test(head)) {
    tags.push(`<link rel="canonical" href="${escAttr(base + '/')}">`);
  }
  add('og:type', '<meta property="og:type" content="website">');
  add('og:site_name', `<meta property="og:site_name" content="${escAttr(showName(cfg))}">`);
  add('og:title', `<meta property="og:title" content="${escAttr(title)}">`);
  add('og:description', `<meta property="og:description" content="${escAttr(desc)}">`);
  if (base) add('og:url', `<meta property="og:url" content="${escAttr(base + '/')}">`);
  if (img && !hasMeta(head, 'og:image')) {
    tags.push(`<meta property="og:image" content="${escAttr(img.url)}">`);
    if (img.width && img.height) {
      tags.push(`<meta property="og:image:width" content="${img.width}">`);
      tags.push(`<meta property="og:image:height" content="${img.height}">`);
    }
    tags.push(`<meta property="og:image:alt" content="${escAttr(showName(cfg))}">`);
  }
  add('twitter:card', `<meta name="twitter:card" content="${img && img.large ? 'summary_large_image' : 'summary'}">`);
  if (!/<script[^>]+application\/ld\+json/i.test(head)) tags.push(jsonLdScript(structuredData(cfg, base, img)));

  if (!tags.length) return html;
  const block = '\n' + tags.join('\n') + '\n';
  if (/<\/head\s*>/i.test(html)) return html.replace(/<\/head\s*>/i, block + '</head>');
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + block);
  return `<head>${block}</head>\n` + html;
}

// For the "hide page source" stub (server.js): the finished page's title,
// search/preview tags and icons, so link previews and search results look
// the same whether or not the source is hidden.
function stubHead(html) {
  const head = headPart(html);
  const keep = [];
  const t = head.match(/<title[^>]*>[\s\S]*?<\/title>/i);
  if (t) keep.push(t[0]);
  const metas = head.match(/<meta[^>]+>/gi) || [];
  for (const m of metas) {
    if (/(?:name|property)\s*=\s*["']?(?:description|robots|og:[\w:]+|twitter:[\w:]+|theme-color)["'\s/>]/i.test(m)) keep.push(m);
  }
  const links = head.match(/<link[^>]+>/gi) || [];
  for (const l of links) {
    if (/rel\s*=\s*["']?(?:canonical|icon|shortcut icon|apple-touch-icon|manifest)["'\s/>]/i.test(l)) keep.push(l);
  }
  const ld = head.match(/<script[^>]+application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || [];
  keep.push(...ld);
  return keep.join('\n');
}

// Plain text shown on the stub's loading screen (and read by crawlers
// that don't run JavaScript): the page title and its description.
function stubAbout(html, cfg) {
  const head = headPart(html);
  const m = head.match(/<meta[^>]+name\s*=\s*["']?description["'\s][^>]*>/i);
  const c = m && m[0].match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
  const desc = c ? htmlText(c[1] != null ? c[1] : c[2]) : description(cfg);
  return { title: pageTitle(html, cfg), description: desc };
}

// ---- robots.txt and sitemap.xml ----
function robotsTxt(cfg, site) {
  const lines = ['User-agent: *'];
  if (indexingAllowed(cfg)) {
    lines.push('Allow: /', 'Disallow: /admin/');
    if (site && site.base) lines.push('', `Sitemap: ${site.base}/sitemap.xml`);
  } else {
    lines.push('Disallow: /');
  }
  return lines.join('\n') + '\n';
}

function sitemapXml(cfg, site) {
  const urls = indexingAllowed(cfg) && site && site.base
    ? `  <url><loc>${escAttr(site.base + '/')}</loc><changefreq>daily</changefreq></url>\n`
    : '';
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '</urlset>\n';
}

module.exports = {
  siteBase,
  description,
  injectHead,
  stubHead,
  stubAbout,
  shareImage,
  saveShareImage,
  removeShareImages,
  robotsTxt,
  sitemapXml,
  escAttr,
  DESCRIPTION_MAX,
  // for checks
  _imageSize: imageSize,
  _structuredData: structuredData,
};
