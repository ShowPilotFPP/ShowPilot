// ============================================================
// ShowPilot — Admin API
// Authenticated endpoints for managing the show.
// Auth: JWT in httpOnly cookie.
// ============================================================

const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const QRCode = require('qrcode');
const songTags = require('../lib/song-tags');
const { cleanBadge } = songTags;
const router = express.Router();
const config = require('../lib/config-loader');
const { db, getConfig, updateConfig, getNextUpInfo,
        listSnapshots, createSnapshot, restoreSnapshot, deleteSnapshot, renameSnapshot } = require('../lib/db');

// ============================================================
// Rate limiting
// ============================================================
// Limit login attempts to slow brute-force attacks. We track by source IP
// (which respects the trustProxy config setting — direct deployments see
// real remote IPs, reverse-proxy deployments see X-Forwarded-For).
//
// 8 attempts per 15 minutes per IP is generous for legitimate users
// (forgotten passwords, typos) but ruinous for online brute force when
// combined with bcrypt's slow comparison.
//
// We don't count successful logins toward the limit. The handler checks
// the result and only triggers the limiter on auth failures.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // Don't count successful logins. The limiter sees every request, but
  // skipSuccessfulRequests means a 200/2xx response doesn't burn the budget.
  skipSuccessfulRequests: true,
  // Key on the real client IP (lib/client-ip.js), not Express's req.ip. With
  // the default trustProxy:false behind a Cloudflare tunnel, req.ip is the
  // tunnel's 127.0.0.1 for EVERY visitor, so the limiter would be global —
  // one person's 8 bad tries would lock the real admin out of logging in.
  // client-ip trusts CF-Connecting-IP / X-Forwarded-For only from a local
  // peer or with trustProxy, so this stays per-attacker and unspoofable.
  keyGenerator: (req) => require('../lib/client-ip').clientIp(req) || req.ip,
  message: { error: 'Too many login attempts. Please wait a few minutes and try again.' },
});

// ============================================================
// Auth
// ============================================================

// Session length defaults to config.sessionDurationHours (typically 24h).
// If user has remember_me=1, we extend to 30 days.
const REMEMBER_ME_DAYS = 30;

function requireAdmin(req, res, next) {
  // Defensive: req.cookies is undefined if cookieParser hasn't run.
  // That's a server misconfiguration (see comment on cookieParser
  // ordering in server.js), but treat it as "not authed" so we
  // return a clean 401 JSON instead of an unhandled-error HTML page.
  const token = req.cookies && req.cookies[config.sessionCookieName];
  if (!token) return res.status(401).json({ error: 'Not logged in' });
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    if (!payload.userId) return res.status(401).json({ error: 'Invalid session' });
    const user = require('../lib/db').getUserById(payload.userId);
    if (!user || !user.enabled) {
      res.clearCookie(config.sessionCookieName);
      return res.status(401).json({ error: 'User no longer exists or is disabled' });
    }
    req.user = user;
    // This browser belongs to an admin: stop counting it as a viewer.
    require('../lib/admin-viewers').markAdminBrowser(req);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid session' });
  }
}

function issueSessionCookie(res, user, req) {
  const expiresIn = user.remember_me ? `${REMEMBER_ME_DAYS}d` : `${config.sessionDurationHours}h`;
  const maxAge = user.remember_me
    ? REMEMBER_ME_DAYS * 24 * 3600 * 1000
    : config.sessionDurationHours * 3600 * 1000;
  const token = jwt.sign({ userId: user.id, username: user.username }, config.jwtSecret, { expiresIn });
  // Auto-set `secure` flag whenever the request came in over HTTPS. We
  // detect via req.secure (which respects Express's `trust proxy` setting,
  // so reverse-proxy users get HTTPS detected via X-Forwarded-Proto when
  // they have trustProxy enabled). For plain-HTTP deployments (LAN-only,
  // testing) the flag stays off — otherwise the browser would reject the
  // cookie and the user couldn't log in at all.
  const cookieOpts = {
    httpOnly: true,
    sameSite: 'lax',
    secure: !!(req && req.secure),
  };
  // If remember_me is OFF, omit maxAge so it's a session cookie that dies with the browser
  if (user.remember_me) cookieOpts.maxAge = maxAge;
  res.cookie(config.sessionCookieName, token, cookieOpts);
}

// POST /api/admin/login — body: { username, password, rememberMe }
router.post('/login', loginLimiter, async (req, res) => {
  const { username, password, rememberMe } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  const { getUserByUsername, recordUserLogin, updateUser } = require('../lib/db');
  const user = getUserByUsername(String(username).trim());
  if (!user || !user.enabled) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Persist remember_me preference if it changed
  if (!!user.remember_me !== !!rememberMe) {
    updateUser(user.id, { remember_me: rememberMe ? 1 : 0 });
    user.remember_me = rememberMe ? 1 : 0;
  }

  recordUserLogin(user.id);
  issueSessionCookie(res, user, req);
  res.json({
    ok: true,
    username: user.username,
    mustChangePassword: !!user.must_change_password,
  });
});

router.post('/logout', (req, res) => {
  res.clearCookie(config.sessionCookieName);
  res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => {
  res.json({
    ok: true,
    username: req.user.username,
    userId: req.user.id,
    rememberMe: !!req.user.remember_me,
    mustChangePassword: !!req.user.must_change_password,
    theme: req.user.theme || null,
    // 'studio' (the new look, for everyone since beta.93) or 'classic'. The
    // layout in between ('new' or empty in the database) is gone.
    adminLayout: req.user.admin_layout === 'classic' ? 'classic' : 'studio',
    layoutNoticeSeen: req.user.layout_notice_seen === 1,
    // Cockpit tile layout; null = use the built-in default.
    cockpitLayout: (() => { try { const l = JSON.parse(req.user.cockpit_layout || 'null'); return Array.isArray(l) ? l : null; } catch (_) { return null; } })(),
    // View preferences that follow the user (v0.33.277).
    uiPrefs: readUiPrefs(req.user),
  });
});

function readUiPrefs(user) {
  try {
    const p = JSON.parse(user.ui_prefs || '{}');
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch (_) { return {}; }
}

// Save view preferences for the signed-in user (v0.33.277). Body:
// { prefs: { key: string | null } } — null forgets a key. Keys are the
// admin's own sp_… / sp-… names; values are short strings.
router.put('/me/prefs', requireAdmin, (req, res) => {
  const given = req.body && req.body.prefs;
  if (!given || typeof given !== 'object' || Array.isArray(given)) return res.status(400).json({ error: 'prefs object required' });
  const user = require('../lib/db').getUserById(req.user.id) || req.user;
  const cur = readUiPrefs(user);
  for (const [k, v] of Object.entries(given).slice(0, 50)) {
    if (!/^sp[-_][a-z0-9_-]{1,60}$/i.test(k)) continue;
    if (v == null) delete cur[k];
    else if (typeof v === 'string' && v.length <= (k === 'sp_menu' ? 20000 : 4000)) cur[k] = v;   // the menu can hold links
  }
  const keys = Object.keys(cur);
  if (keys.length > 100) for (const k of keys.slice(0, keys.length - 100)) delete cur[k];
  require('../lib/db').setUserUiPrefs(req.user.id, JSON.stringify(cur));
  res.json({ ok: true });
});

// Per-user theme preference. Stored on the user so the choice follows them
// across devices. The list here MUST stay in sync with ALL_THEMES in
// public/admin/index.html — additions go in both places. We validate
// against the allowlist rather than accepting any string both for DB
// hygiene and because the value is dropped into a CSS class on the body
// (`theme-${value}`), so an unbounded string would be a soft injection
// risk if rendering ever changes.
const ALLOWED_THEMES = new Set([
  'stage-dark', 'stage-light',
  'christmas', 'halloween', 'easter',
  'stpatricks', 'independence', 'valentines',
]);
// Admin layout preference (v0.33.208+), per user like the theme.
router.put('/me/layout', requireAdmin, (req, res) => {
  const { layout } = req.body || {};
  if (layout !== 'new' && layout !== 'classic' && layout !== 'studio') {   // 'new': pages still open from before beta.93
    return res.status(400).json({ error: 'Invalid layout' });
  }
  require('../lib/db').setUserAdminLayout(req.user.id, layout);
  res.json({ ok: true, layout });
});

// Cockpit tile layout, per user. The server checks the shape only (ids
// are the catalog in public/admin/cockpit-tiles.js, plus 'cat:<name>' for
// song categories); Cockpit skips ids it doesn't recognize. layout: null
// resets to the default.
router.put('/me/cockpit-layout', requireAdmin, (req, res) => {
  const { layout } = req.body || {};
  if (layout === null) {
    require('../lib/db').setUserCockpitLayout(req.user.id, null);
    return res.json({ ok: true, layout: null });
  }
  if (!Array.isArray(layout) || layout.length > 40) {
    return res.status(400).json({ error: 'Layout must be a list of up to 40 tiles' });
  }
  const seen = new Set();
  const clean = [];
  for (const t of layout) {
    const id = t && typeof t.id === 'string' ? t.id : '';
    const size = t && Number(t.size);
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(id) && !/^(cat|psa|phrase):[^\u0000-\u001f]{1,200}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid tile id' });
    }
    if (![1, 2, 4].includes(size)) return res.status(400).json({ error: 'Invalid tile size' });
    if (seen.has(id)) continue;
    seen.add(id);
    // Spacers (v0.33.249) also have a height in rows, 1-4.
    const rows = Number(t.rows);
    clean.push(Number.isInteger(rows) && rows >= 1 && rows <= 4 && rows !== 1 ? { id, size, rows } : { id, size });
  }
  require('../lib/db').setUserCockpitLayout(req.user.id, JSON.stringify(clean));
  res.json({ ok: true, layout: clean });
});

router.put('/me/layout-notice-seen', requireAdmin, (req, res) => {
  require('../lib/db').setUserLayoutNoticeSeen(req.user.id);
  res.json({ ok: true });
});

router.put('/me/theme', requireAdmin, (req, res) => {
  const { theme } = req.body || {};
  // null/empty clears the preference (falls back to default on next login)
  if (theme === null || theme === '' || theme === undefined) {
    require('../lib/db').setUserTheme(req.user.id, null);
    return res.json({ ok: true, theme: null });
  }
  if (typeof theme !== 'string' || !ALLOWED_THEMES.has(theme)) {
    return res.status(400).json({ error: 'Invalid theme' });
  }
  require('../lib/db').setUserTheme(req.user.id, theme);
  res.json({ ok: true, theme });
});

// ============================================================
// Config
// ============================================================

router.get('/config', requireAdmin, (req, res) => {
  const cfg = getConfig();
  delete cfg.admin_password_hash;
  if (config.audioLocked) cfg.audio_locked = true;
  res.json(cfg);
});

// Anonymous install count status for Settings → General (v0.33.266+).
// Miles or kilometres for this show (lib/units.js). ?refresh=1 looks up the
// country first if the show's coordinates changed.
router.get('/units', requireAdmin, async (req, res) => {
  try { res.json(await require('../lib/units').status(req.query.refresh === '1')); }
  catch (err) { res.json({ units: 'mi', country: '' }); }
});

// ShowPilot app listing (lib/app-listing.js): what's sent and the last result.
router.get('/app-listing', requireAdmin, (req, res) => {
  try { res.json(require('../lib/app-listing').status()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
// The "List my show" switch: saves it and waits for the directory, so the
// page shows "Listed" or "Removed" at once.
router.post('/app-listing/listed', requireAdmin, async (req, res) => {
  const al = require('../lib/app-listing');
  try { res.json(await al.setListed(!!(req.body && req.body.listed))); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
// Retry after a failed check-in (the page only offers it then).
router.post('/app-listing/check-in', requireAdmin, async (req, res) => {
  const al = require('../lib/app-listing');
  try { await al.tick(); res.json(al.status()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/install-count', requireAdmin, (req, res) => {
  try { res.json(require('../lib/install-count').status()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// News from ShowPilot (lib/news.js): messages that apply to this install.
router.get('/news', requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json({ messages: await require('../lib/news').current() }); }
  catch (e) { res.json({ messages: [] }); }
});

router.put('/config', requireAdmin, (req, res) => {
  const allowed = [
    'show_name',
    'viewer_control_mode',
    'managed_psa_enabled',
    'interrupt_schedule',
    'viewer_page_html',
    'viewer_page_css',
    // Jukebox safeguards
    'jukebox_queue_depth',
    'jukebox_sequence_request_limit',
    'prevent_multiple_requests',
    'viewer_request_limit',
    'block_request_currently_playing',
    'block_request_next_up',
    'jukebox_viewer_cancel',
    // Voting safeguards
    'prevent_multiple_votes',
    'allow_vote_change',
    'reset_votes_after_round',
    'tiebreak_enabled',
    'tiebreak_duration_sec',
    'block_vote_currently_playing',
    'block_vote_next_up',
    // tiebreak_active, tiebreak_started_at, tiebreak_deadline_at,
    // tiebreak_candidates are server-managed runtime state, not admin
    // settings — explicitly NOT whitelisted here so they can't be
    // overwritten via the settings save endpoint.
    // PSA
    'play_psa_enabled',
    'psa_frequency',
    'psa_trigger_mode',  // 'interactions' | 'sequences' (v0.30.0+)
    // Viewer presence
    'check_viewer_present',
    'viewer_present_mode',
    'show_latitude',
    'show_longitude',
    'check_radius_miles',
    'admin_skip_location',   // signed-in admins skip GPS + audio distance checks
    // Location code (v0.33.24+)
    'location_code_enabled',
    'location_code',
    // ShowPilot app listing (lib/app-listing.js)
    'app_listing_enabled',
    'app_listing_town',
    'app_listing_address',
    // Race mode (v0.33.155+)
    'race_duration_seconds',
    'race_end_on_sequence_end',
    'race_target_taps',
    'race_interrupt_winner',
    'race_instructions_text',
    'race_font_size',
    'race_use_template_css',
    // Sequence categories — display options only. The category list itself
    // (config.sequence_categories) is managed via /api/admin/categories.
    'viewer_show_categories',
    'viewer_multi_category',
    'viewer_dim_queued',
    'viewer_show_badges',
    'viewer_badge_position',
    'viewer_badge_bg',
    'viewer_badge_color',
    'uncategorized_label',
    'viewer_progress_bar',
    'viewer_progress_bar_position',
    'viewer_progress_bar_show_time',
    'viewer_progress_bar_color',
    // race_active, race_started_at, race_ends_at, race_winner are
    // server-managed runtime state — NOT whitelisted here.
    // Misc
    'hide_sequence_after_played',
    'cooldown_suppress_fpp_playlist',
    'cooldown_unit',
    'cooldown_default',
    'cooldown_show_cooled',
    'blocked_ips',
    // Spam guard (v0.33.288-beta.1+, lib/visitor-guard.js)
    'spam_guard_enabled', 'spam_guard_actions', 'spam_guard_window_sec', 'spam_guard_block_min',
    'spam_guard_ip_enabled', 'spam_guard_ip_ids', 'spam_guard_ip_block_min',
    // Viewer player decoration
    'player_decoration',
    'player_decoration_animated',
    'page_snow_enabled',           // legacy; kept whitelisted so older admin tabs / backups still round-trip
    'page_effect',                 // 'none' | 'snow' | 'leaves' | 'fireworks' | 'hearts' | 'stars' | 'bats' | 'confetti' | 'petals' | 'embers' | 'bubbles' | 'rain'
    'page_effect_color',           // CSS color or empty string for "use default for this effect"
    'page_effect_intensity',       // 'subtle' | 'medium' | 'heavy'
    'player_custom_color',
    // External access
    'public_base_url',
    'audio_enabled',
    'audio_gate_enabled',
    'audio_gate_radius_miles',
    'max_listeners',
    'audio_sync_offset_ms',
    'audio_daemon_port',
    'fpp_web_off',
    'viewer_source_obfuscate',
    'seo_description',
    'seo_indexing',
    'debug_overlay_enabled',
    'player_stats_enabled',
    'listener_timing_enabled',
    'sync_help_enabled',
    'show_timezone',
    'listener_timing_min_ms',
    'listener_timing_max_ms',
    'listener_timing_tip',
    'listener_beep_calibration', 'audio_quick_start', 'audio_small',
    'player_tall_layout',
    'player_auto_shrink',
    'debug_sync_probe',
    'debug_mic_measure',
    'debug_output_delay_comp',
    'install_count_enabled',
    'install_count_location',
    'install_count_notice_seen',
    'install_count_nudge_seen',
    'pwa_admin_enabled',
    'pwa_viewer_enabled',
    'pwa_viewer_name',
    'pwa_viewer_icon',
    // Translation settings
    'translation_enabled',
    'translation_backend',
    'translation_api_url',
    'translation_api_key',
    // Listen-on-phone launcher button
    'launcher_icon_source',
    'launcher_icon_data',
    'launcher_show_chrome',
    'launcher_size',
    'launcher_bg_color',
    'launcher_fg_color',
    // Visitor messages (v0.33.250+, lib/visitor-messages.js)
    'visitor_messages_enabled',
    'visitor_messages_when',
    'visitor_messages_max_length',
    'visitor_messages_cooldown_minutes',
    'visitor_messages_nightly_limit',
    'visitor_messages_filter_enabled',
    'visitor_messages_filter_words',
    'visitor_messages_accent',
    'visitor_messages_idle_minutes',
    'visitor_messages_theme',
    'visitor_messages_wall',
    'visitor_messages_wall_approve',
    'visitor_messages_wall_style',
    'visitor_messages_wall_count',
    'visitor_messages_wall_order',
    'show_buttons_enabled',
    'show_buttons_when',
    'show_buttons_viewer_gap_seconds',
    'show_buttons_heading',
    'show_buttons_layout',
    'custom_triggers_enabled',
    'custom_triggers_cooldown_seconds',
    'custom_triggers_when',
    'custom_triggers_viewer_gap_seconds',
    'custom_triggers_redirect_seconds',
    'lyrics_enabled',
  ];
  const updates = {};
  for (const k of allowed) {
    if (k in req.body) updates[k] = req.body[k];
  }
  require('../lib/visitor-messages').sanitizeSettings(updates);
  require('../lib/show-buttons').sanitizeSettings(updates);
  require('../lib/custom-triggers').sanitizeSettings(updates);
  if ('max_listeners' in updates) updates.max_listeners = Math.min(100000, Math.max(0, Math.floor(Number(updates.max_listeners)) || 0));
  if ('lyrics_enabled' in updates) updates.lyrics_enabled = updates.lyrics_enabled ? 1 : 0;
  require('../lib/app-listing').sanitizeSettings(updates);
  // Tiered cooldowns (v0.33.258, lib/cooldown.js)
  if ('cooldown_unit' in updates) updates.cooldown_unit = updates.cooldown_unit === 'songs' ? 'songs' : 'minutes';
  if ('cooldown_default' in updates) updates.cooldown_default = require('../lib/cooldown').toInt(updates.cooldown_default) || 0;
  if ('cooldown_show_cooled' in updates) updates.cooldown_show_cooled = updates.cooldown_show_cooled ? 1 : 0;

  // Sanitize psa_trigger_mode (v0.30.0+) to one of two allowed values.
  // Anything else falls back to 'interactions' (the default + safe option).
  if ('psa_trigger_mode' in updates && updates.psa_trigger_mode !== 'sequences') {
    updates.psa_trigger_mode = 'interactions';
  }

  // Badge look: these go into the viewer page's CSS, so only plain colors and
  // the two known positions are accepted.
  if ('viewer_badge_position' in updates && !['corner', 'inline'].includes(updates.viewer_badge_position)) {
    return res.status(400).json({ error: 'Badge position must be corner or inline' });
  }
  for (const k of ['viewer_badge_bg', 'viewer_badge_color']) {
    if (k in updates && !/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(String(updates[k]))) {
      return res.status(400).json({ error: 'Badge colors must be like #dc2626' });
    }
  }
  if ('install_count_location' in updates && !['off', 'country', 'region', 'city'].includes(updates.install_count_location)) {
    return res.status(400).json({ error: 'Location must be off, country, region or city' });
  }
  for (const k of ['install_count_enabled', 'install_count_notice_seen', 'install_count_nudge_seen', 'seo_indexing']) {
    if (k in updates) updates[k] = updates[k] ? 1 : 0;
  }
  // Search & link previews (lib/seo.js): one line of plain text.
  if ('seo_description' in updates) {
    updates.seo_description = String(updates.seo_description || '').replace(/\s+/g, ' ').trim()
      .slice(0, require('../lib/seo').DESCRIPTION_MAX);
  }
  if ('viewer_control_mode' in updates && !['VOTING', 'JUKEBOX', 'RACE', 'LISTEN', 'OFF'].includes(updates.viewer_control_mode)) {
    return res.status(400).json({ error: 'Unknown viewer mode' });
  }
  // When admin sets Voting, Jukebox or Race, remember it so the FPP "Turn On"
  // command (and admin's Turn On toggle) can restore it later. OFF and LISTEN
  // (Listen Only) are never remembered: switching to them keeps the last
  // active mode, which Listen Only also uses for its song list layout.
  const { RESTORABLE_MODES } = require('../lib/db');
  if (RESTORABLE_MODES.includes(updates.viewer_control_mode)) {
    updates.last_active_mode = updates.viewer_control_mode;
  } else if (updates.viewer_control_mode) {
    const cfg = getConfig();
    if (RESTORABLE_MODES.includes(cfg.viewer_control_mode)) updates.last_active_mode = cfg.viewer_control_mode;
  }

  const cfgBefore = getConfig();
  updateConfig(updates);
  try { require('../lib/app-listing').onSettingsSaved(updates, cfgBefore); } catch { /* best effort */ }
  if ('show_latitude' in updates || 'show_longitude' in updates) {
    try { require('../lib/units').refreshSoon(); } catch { /* best effort */ }
  }

  // If the admin actually changed viewer_control_mode (not just other
  // settings), emit the same event the plugin's mode-toggle endpoint
  // emits — so connected viewers refresh immediately instead of waiting
  // up to 3s for the polling fallback. Mirrors routes/plugin.js.
  if ('viewer_control_mode' in updates) {
    // Tell open pages, and start/stop a race (shared with the scheduler).
    require('./viewer').applyModeEffects(req.app.get('io'), updates.viewer_control_mode);
  }
  if ('show_timezone' in updates) require('../lib/template-schedule').recomputeAll();
  if (Object.keys(updates).some(k => k.startsWith('show_buttons_'))) pushShowButtons(req);
  // Remove buttons appear or go at once on open pages, not at the next poll.
  if ('jukebox_viewer_cancel' in updates) { const io = req.app.get('io'); if (io) io.emit('queueUpdated'); }
  // Install count (v0.33.267+): when the owner answers the notice or changes
  // the setting, check in now so the stats page reflects it right away.
  if ('install_count_enabled' in updates || 'install_count_location' in updates || 'install_count_notice_seen' in updates) {
    try { require('../lib/install-count').sendSoon(); } catch { /* best effort */ }
  }

  res.json({ ok: true });
});

// ============================================================
// User self-service: change own password
// ============================================================

router.post('/change-password', requireAdmin, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }

  const { setUserPassword } = require('../lib/db');
  const match = await bcrypt.compare(currentPassword || '', req.user.password_hash);
  if (!match) return res.status(401).json({ error: 'Current password incorrect' });

  const hash = await bcrypt.hash(newPassword, 10);
  setUserPassword(req.user.id, hash, false);
  res.json({ ok: true });
});

// ============================================================
// User management (admin actions on other users)
// ============================================================

router.get('/users', requireAdmin, (req, res) => {
  const { listUsers } = require('../lib/db');
  res.json({ users: listUsers() });
});

router.post('/users', requireAdmin, async (req, res) => {
  const { username, password, mustChangePassword } = req.body || {};
  const u = String(username || '').trim();
  if (!u) return res.status(400).json({ error: 'Username required' });
  if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(u)) {
    return res.status(400).json({ error: 'Username must be 2-32 characters: letters, digits, _ . -' });
  }
  if (!password || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const { getUserByUsername, createUser } = require('../lib/db');
  if (getUserByUsername(u)) {
    return res.status(409).json({ error: 'Username already exists' });
  }

  const hash = await bcrypt.hash(password, 10);
  const id = createUser({
    username: u,
    passwordHash: hash,
    mustChangePassword: !!mustChangePassword,
  });
  res.json({ ok: true, id });
});

router.patch('/users/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
  const { getUserById, getUserByUsername, updateUser, countUsers } = require('../lib/db');
  const target = getUserById(id);
  if (!target) return res.status(404).json({ error: 'User not found' });

  const fields = {};
  if ('username' in req.body) {
    const u = String(req.body.username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(u)) {
      return res.status(400).json({ error: 'Username must be 2-32 characters: letters, digits, _ . -' });
    }
    const existing = getUserByUsername(u);
    if (existing && existing.id !== id) {
      return res.status(409).json({ error: 'Username already exists' });
    }
    fields.username = u;
  }
  if ('enabled' in req.body) {
    const newEnabled = req.body.enabled ? 1 : 0;
    // Don't allow disabling the last enabled user — would lock everyone out
    if (!newEnabled && target.enabled && countUsers() <= 1) {
      return res.status(400).json({ error: 'Cannot disable the last enabled user' });
    }
    // Also don't allow disabling yourself
    if (!newEnabled && id === req.user.id) {
      return res.status(400).json({ error: 'You cannot disable your own account' });
    }
    fields.enabled = newEnabled;
  }
  if ('mustChangePassword' in req.body) {
    fields.must_change_password = req.body.mustChangePassword ? 1 : 0;
  }

  updateUser(id, fields);
  res.json({ ok: true });
});

router.post('/users/:id/reset-password', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
  const { newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  const { getUserById, setUserPassword } = require('../lib/db');
  const target = getUserById(id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const hash = await bcrypt.hash(newPassword, 10);
  // Force the user to change it on next login (since admin chose it)
  setUserPassword(id, hash, true);
  res.json({ ok: true });
});

router.delete('/users/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
  if (id === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account' });
  }
  const { getUserById, deleteUser, countUsers } = require('../lib/db');
  const target = getUserById(id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (countUsers() <= 1) {
    return res.status(400).json({ error: 'Cannot delete the last user' });
  }
  deleteUser(id);
  res.json({ ok: true });
});

// ============================================================
// Sequences
// ============================================================

router.get('/sequences', requireAdmin, (req, res) => {
  const { bustSequenceCovers } = require('../lib/cover-art');
  const rows = db.prepare(`SELECT * FROM sequences ORDER BY display_order, display_name`).all();
  // Tiered cooldowns (v0.33.258): the song's own value, what it ends up
  // using and where that comes from, and whether it's cooling down now.
  const cd = require('../lib/cooldown');
  const cfg = getConfig();
  const catMap = cd.categoryMap(cfg);
  // Which songs have lyrics (beta.36), for the Aa mark on the Sequences page.
  let withLyrics = new Set();
  try { require('../lib/lyrics'); withLyrics = new Set(db.prepare("SELECT LOWER(sequence_name) AS n FROM sequence_lyrics WHERE lines_json != '[]'").all().map(x => x.n)); } catch (_) {}
  for (const r of rows) {
    r.badges = songTags.badgesOf(r);
    r.categories = songTags.categoriesOf(r);
    r.has_lyrics = withLyrics.has(String(r.name).toLowerCase()) ? 1 : 0;
    const eff = cd.resolve(r, cfg, catMap);
    const st = cd.status(r, cfg, catMap);
    r.cooldown_own = cd.ownCooldown(r);
    r.cooldown_effective = eff.value;
    r.cooldown_from = eff.from;
    r.cooldown_now = st ? cd.describe(st) : null;
  }
  res.json(bustSequenceCovers(rows));
});

router.post('/sequences', requireAdmin, (req, res) => {
  const {
    name, display_name, artist, category, duration_seconds,
    visible = 1, votable = 1, jukeboxable = 1, sort_order = 0,
  } = req.body || {};

  if (!name || !display_name) return res.status(400).json({ error: 'name and display_name required' });
  // Register the category (if any) and use its canonical spelling.
  const categoryCanon = category ? require('../lib/categories').ensureCategory(category) : null;

  try {
    const info = db.prepare(`
      INSERT INTO sequences (name, display_name, artist, category, duration_seconds, visible, votable, jukeboxable, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, display_name, artist || null, categoryCanon || null, duration_seconds || null, visible, votable, jukeboxable, sort_order);
    res.json({ ok: true, id: info.lastInsertRowid });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Sequence name already exists' });
    }
    throw e;
  }
});

// PATCH is an alias for PUT here — both accept partial updates
router.patch('/sequences/:id', requireAdmin, (req, res) => updateSequence(req, res));
router.put('/sequences/:id', requireAdmin, (req, res) => updateSequence(req, res));

function updateSequence(req, res) {
  const id = Number(req.params.id);
  const fields = ['display_name', 'artist', 'category', 'image_url',
                  'duration_seconds', 'visible', 'votable', 'jukeboxable',
                  'is_psa', 'display_order', 'cooldown_minutes', 'cooldown', 'badge'];
  const updates = {};
  for (const k of fields) {
    if (k in req.body) updates[k] = req.body[k];
  }
  // Tiered cooldowns (v0.33.258): `cooldown` is the song's own value (null =
  // use its category's / the show's). An old-style cooldown_minutes is moved
  // into it, and the old column is cleared so it stops counting.
  if ('cooldown_minutes' in updates) {
    if (!('cooldown' in updates)) updates.cooldown = updates.cooldown_minutes;
    delete updates.cooldown_minutes;
  }
  if ('cooldown' in updates) {
    updates.cooldown = require('../lib/cooldown').toInt(updates.cooldown);
    updates.cooldown_minutes = 0;
  }
  const tagLists = {};
  for (const k of ['badges', 'categories']) if (Array.isArray(req.body[k])) tagLists[k] = req.body[k];
  if (Object.keys(updates).length === 0 && Object.keys(tagLists).length === 0) return res.json({ ok: true });
  // `badge` / `category` change the first one and keep the others; `badges` /
  // `categories` (arrays, first = main) replace them all (lib/song-tags.js).
  if ('badge' in updates || 'badges' in tagLists) {
    const cur = db.prepare(`SELECT badge, extra_badges FROM sequences WHERE id = ?`).get(id);
    Object.assign(updates, songTags.badgeCols(tagLists.badges || songTags.withFirst(songTags.badgesOf(cur), cleanBadge(updates.badge))));
  }
  if ('category' in updates || 'categories' in tagLists) {
    const cur = db.prepare(`SELECT category, extra_categories FROM sequences WHERE id = ?`).get(id);
    Object.assign(updates, categoryUpdate(tagLists.categories || songTags.withFirst(songTags.categoriesOf(cur), updates.category)));
  }

  const setClause = Object.keys(updates).map(k => `${k} = @${k}`).join(', ');
  // A renamed song in an A–Z list moves to its new spot (GitHub #112).
  const seqOrder = require('../lib/sequence-order');
  const wasAZ = 'display_name' in updates && !('display_order' in updates) && seqOrder.isAlphabetical(db);
  db.prepare(`UPDATE sequences SET ${setClause} WHERE id = @id`).run({ ...updates, id });
  if (seqOrder.keepAZ(db, wasAZ)) {
    const io = req.app.get('io');
    if (io) io.emit('sequencesReordered');
  }
  res.json({ ok: true });
}

// ---- Badge designer (v0.33.291-beta.26, lib/badge-look.js) ----
router.get('/badge-design', requireAdmin, (req, res) => {
  res.json({ design: require('../lib/badge-look').design(getConfig()) });
});
router.put('/badge-design', requireAdmin, (req, res) => {
  const design = require('../lib/badge-look').clean((req.body || {}).design);
  updateConfig({ badge_design: JSON.stringify(design) });
  const io = req.app.get('io');
  if (io) io.emit('queueUpdated'); // open viewer pages fetch their state again
  res.json({ ok: true, design });
});

// ---- Sequence categories (see lib/categories.js) ----
// Category is addressed by NAME in the JSON body (names may contain
// characters that are awkward in a URL path).
function notifyCategoriesChanged(req) {
  const io = req.app.get('io');
  // Reuse the existing event: admin tabs reload the sequence list, and
  // viewers pick up the new grouping/visibility on their next state poll.
  if (io) io.emit('sequencesReordered');
}
function categoryResult(req, res, result) {
  if (result.error) return res.status(400).json(result);
  notifyCategoriesChanged(req);
  res.json(result);
}
router.get('/categories', requireAdmin, (req, res) => {
  res.json(require('../lib/categories').listCategoriesWithCounts());
});
router.post('/categories', requireAdmin, (req, res) => {
  categoryResult(req, res, require('../lib/categories').addCategory((req.body || {}).name));
});
router.post('/categories/enabled', requireAdmin, (req, res) => {
  const { name, enabled } = req.body || {};
  categoryResult(req, res, require('../lib/categories').setCategoryEnabled(name, !!enabled));
});
// Time-slot schedule (v0.33.248-beta.6): { name, schedule: { days, from, to } | null }
router.post('/categories/schedule', requireAdmin, (req, res) => {
  const { name, schedule } = req.body || {};
  categoryResult(req, res, require('../lib/categories').setCategorySchedule(name, schedule || null));
});
// Category cooldown (v0.33.258): { name, cooldown: number | null (= use the show's) }
router.post('/categories/cooldown', requireAdmin, (req, res) => {
  const { name, cooldown } = req.body || {};
  categoryResult(req, res, require('../lib/categories').setCategoryCooldown(name, cooldown));
});
router.post('/categories/rename', requireAdmin, (req, res) => {
  const { name, new_name } = req.body || {};
  categoryResult(req, res, require('../lib/categories').renameCategory(name, new_name));
});
router.post('/categories/delete', requireAdmin, (req, res) => {
  categoryResult(req, res, require('../lib/categories').deleteCategory((req.body || {}).name));
});
router.post('/categories/reorder', requireAdmin, (req, res) => {
  categoryResult(req, res, require('../lib/categories').reorderCategories((req.body || {}).names));
});
// A list of category names -> the columns, registering new names and using the
// registered spelling.
function categoryUpdate(list) {
  const { ensureCategory } = require('../lib/categories');
  const { MAX_CATEGORIES, categoriesOf, categoryCols } = songTags;
  const names = categoriesOf({ category: list[0], extra_categories: list.slice(1) }).slice(0, MAX_CATEGORIES);
  return categoryCols(names.map(ensureCategory));
}

// POST { ids: [..], badge: "New" | "", mode: 'set' | 'add' } — for several
// sequences at once (the Sequences page's selection toolbar). 'set' (default)
// makes it their only badge, or clears them; 'add' adds it to what each has,
// leaving songs that are full alone (`full` in the answer).
router.post('/sequences/bulk-badge', requireAdmin, (req, res) => {
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(Number).filter(Number.isFinite) : [];
  if (!ids.length) return res.status(400).json({ error: 'No sequences selected' });
  const badge = cleanBadge(req.body.badge);
  const adding = req.body.mode === 'add' && badge;
  const get = db.prepare(`SELECT id, badge, extra_badges FROM sequences WHERE id = ?`);
  const upd = db.prepare(`UPDATE sequences SET badge = @badge, extra_badges = @extra_badges WHERE id = @id`);
  let n = 0, full = 0;
  db.transaction(() => {
    for (const id of ids) {
      const row = get.get(id);
      if (!row) continue;
      const have = songTags.badgesOf(row);
      if (adding && have.some((b) => songTags.norm(b) === songTags.norm(badge))) continue;
      if (adding && have.length >= songTags.MAX_BADGES) { full++; continue; }
      n += upd.run({ ...songTags.badgeCols(adding ? [...have, badge] : [badge]), id }).changes;
    }
  })();
  const io = req.app.get('io');
  if (io) io.emit('sequencesReordered');
  res.json({ ok: true, updated: n, full });
});

// { ids, category, mode: 'set' | 'add' }: 'set' (default) changes the main
// category and keeps the extra ones, or with no name clears them all; 'add'
// puts the songs in that category as well.
router.post('/sequences/bulk-category', requireAdmin, (req, res) => {
  const { ids, category } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ids required' });
  const canon = category ? require('../lib/categories').ensureCategory(category) : null;
  const adding = req.body.mode === 'add' && canon;
  const get = db.prepare(`SELECT category, extra_categories FROM sequences WHERE id = ?`);
  const stmt = db.prepare(`UPDATE sequences SET category = @category, extra_categories = @extra_categories WHERE id = @id`);
  db.transaction(() => {
    for (const id of ids.map(Number)) {
      const have = songTags.categoriesOf(get.get(id));
      const next = adding ? [...have, canon] : canon ? songTags.withFirst(have, canon) : [];
      stmt.run({ ...songTags.categoryCols(next), id });
    }
  })();
  notifyCategoriesChanged(req);
  res.json({ ok: true, category: canon });
});

router.delete('/sequences/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  // Capture the media_name BEFORE delete so we can clean up cached audio.
  const seq = db.prepare(`SELECT media_name FROM sequences WHERE id = ?`).get(id);
  // Delete dependent rows first — jukebox_queue and votes have FK references
  // to sequences(id). SQLite enforces these with PRAGMA foreign_keys=ON;
  // deleting the sequence without clearing dependents throws a FK constraint error.
  db.prepare(`DELETE FROM jukebox_queue WHERE sequence_id = ?`).run(id);
  db.prepare(`DELETE FROM votes WHERE sequence_id = ?`).run(id);
  db.prepare(`DELETE FROM sequences WHERE id = ?`).run(id);
  if (seq && seq.media_name) {
    detachCacheForMediaName(seq.media_name);
  }
  res.json({ ok: true });
});

// Helper: detach audio_cache_files rows for the given media_name when a
// sequence is deleted. Prior to v0.33.172 this set media_name = NULL so
// pruneOrphanedHashes() could batch-clean the disk files later. After the
// schema change to UNIQUE(media_name, language), setting multiple rows to
// NULL violates the constraint (two NULLs with the same language). Instead
// we delete the rows outright here; disk file cleanup still happens via
// pruneOrphanedHashes() which checks for .bin files with no DB row.
function detachCacheForMediaName(mediaName) {
  try {
    db.prepare(`DELETE FROM audio_cache_files WHERE media_name = ?`).run(mediaName);
  } catch (err) {
    console.warn('[admin] cache detach failed:', err.message);
  }
}

// Reorder sequences in the admin table: expects { ids: [...] } in desired order.
// Writes display_order only — FPP playlist index (sort_order) is untouched.
router.post('/sequences/reorder', requireAdmin, (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids)) {
    return res.status(400).json({ error: 'ids must be an array' });
  }
  const stmt = db.prepare(`UPDATE sequences SET display_order = ? WHERE id = ?`);
  const tx = db.transaction((items) => {
    items.forEach((id, index) => {
      stmt.run(index + 1, Number(id));
    });
  });
  tx(ids);
  res.json({ ok: true });
});

// Sort alphabetically by display_name and re-assign display_order sequentially.
// Does not affect FPP playlist index.
router.post('/sequences/sort-alphabetically', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT id FROM sequences
    ORDER BY LOWER(display_name) ASC, LOWER(name) ASC
  `).all();
  const stmt = db.prepare(`UPDATE sequences SET display_order = ? WHERE id = ?`);
  const tx = db.transaction(() => {
    rows.forEach((r, i) => stmt.run(i + 1, r.id));
  });
  tx();
  res.json({ ok: true, sorted: rows.length });
});

// Delete inactive sequences: those no longer in the show player's playlist
// (active = 0, v0.33.247+) plus those switched off everywhere (not visible,
// not votable, not jukeboxable, not PSA — the pre-v0.33.247 meaning).
const INACTIVE_WHERE = `(active = 0 OR (visible = 0 AND votable = 0 AND jukeboxable = 0 AND is_psa = 0))`;
router.post('/sequences/delete-inactive', requireAdmin, (req, res) => {
  // Capture media_names of about-to-delete rows so cache cleanup can
  // follow. Same pattern as the single-delete endpoint.
  const doomed = db.prepare(`
    SELECT media_name FROM sequences
    WHERE ${INACTIVE_WHERE}
      AND media_name IS NOT NULL
  `).all();
  const result = db.prepare(`
    DELETE FROM sequences
    WHERE ${INACTIVE_WHERE}
  `).run();
  for (const row of doomed) {
    detachCacheForMediaName(row.media_name);
  }
  res.json({ ok: true, deleted: result.changes });
});

// Delete ALL sequences. Wrapped in a transaction so dependent rows (votes,
// jukebox queue, play history) come along too — these have ON DELETE CASCADE
// constraints, but the transaction still gives us atomicity if any of those
// cascade deletes were to fail. The frontend gates this behind a typed
// "DELETE ALL" confirmation so it's hard to fire accidentally.
router.post('/sequences/delete-all', requireAdmin, (req, res) => {
  const tx = db.transaction(() => {
    const r = db.prepare(`DELETE FROM sequences`).run();
    return r.changes;
  });
  try {
    const deleted = tx();
    // All sequences gone — every cache row is now orphaned. Detach them
    // all so the next prune sweeps them up. We don't drop the cache
    // wholesale here in case admin is reorganizing and plans to re-sync
    // the same files (saves re-upload).
    try {
      db.prepare(`UPDATE audio_cache_files SET media_name = NULL`).run();
    } catch (err) {
      console.warn('[admin] cache detach-all failed (table missing?):', err.message);
    }
    res.json({ ok: true, deleted });
  } catch (err) {
    console.error('[delete-all] failed:', err);
    res.status(500).json({ error: 'Delete failed: ' + err.message });
  }
});

// ============================================================
// Stats & history
// ============================================================

router.get('/stats', requireAdmin, (req, res) => {
  const cfg = getConfig();
  const totalViewers = db.prepare(`SELECT COUNT(*) AS n FROM active_viewers`).get().n;
  const activeViewers = db.prepare(`
    SELECT COUNT(*) AS n FROM active_viewers
    WHERE last_seen > datetime('now', '-${config.viewer.activeWindowSeconds} seconds')
  `).get().n;
  const totalVotes = db.prepare(`SELECT COUNT(*) AS n FROM votes WHERE round_id = ?`).get(cfg.current_voting_round).n;
  // Phones playing the show audio right now, and today's numbers (v0.33.249+).
  const listeners = require('../lib/listeners').todayStats();
  // queueLength excludes the in-flight (handed-off, currently-playing) entry —
  // those are tracked with handed_off_at IS NOT NULL.
  const queueLength = db.prepare(`
    SELECT COUNT(*) AS n FROM jukebox_queue
    WHERE played = 0 AND handed_off_at IS NULL
  `).get().n;

  // "Played by viewers": only plays viewers chose (votes and requests) — not
  // schedule fillers / resumes, and not PSAs, which ShowPilot adds itself
  // (v0.33.284-master.5).
  const totalPlays = db.prepare(`
    SELECT COUNT(*) AS n FROM play_history
    WHERE source IN ('vote', 'request')
  `).get().n;

  const topSequences = db.prepare(`
    SELECT sequence_name, COUNT(*) AS plays
    FROM play_history
    WHERE source IN ('vote', 'request', 'psa')
    GROUP BY sequence_name
    ORDER BY plays DESC
    LIMIT 10
  `).all();
  // Same list without PSAs, for the "Hide PSAs" box on the Top Sequences card.
  // A play counts as a PSA if it was handed out as one or the sequence is
  // currently flagged as a PSA.
  const topSequencesNoPsa = db.prepare(`
    SELECT ph.sequence_name, COUNT(*) AS plays
    FROM play_history ph
    LEFT JOIN sequences s ON s.name = ph.sequence_name
    WHERE ph.source IN ('vote', 'request') AND COALESCE(s.is_psa, 0) = 0
    GROUP BY ph.sequence_name
    ORDER BY plays DESC
    LIMIT 10
  `).all();

  // Now playing + next up — bundled into stats so admin only needs one poll
  const nowPlaying = db.prepare(`SELECT * FROM now_playing WHERE id = 1`).get() || {};
  const nowPlayingName = nowPlaying.sequence_name || null;

  // Same "Up Next" the viewer page shows. This used to be a separate copy of
  // only the queue/vote/plugin-next tiers, so it showed "—" whenever the
  // plugin reports no next — e.g. while the Remote Playlist itself plays, or
  // while a vote winner plays (the viewer shows the return point then).
  const { name: nextUp, source: nextUpSource } = getNextUpInfo(cfg, nowPlayingName);

  res.json({
    totalViewers,
    activeViewers,
    totalVotes,
    queueLength,
    totalPlays,
    topSequences,
    topSequencesNoPsa,
    currentRound: cfg.current_voting_round,
    nowPlaying: nowPlayingName,
    nextUp,
    nextUpSource,
    listenersNow: listeners.now,
    listenersPeakToday: listeners.peakToday,
    listenersToday: listeners.uniqueToday,
    // Visitor messages (v0.33.250+): unread count for the dashboard / tab badge.
    messagesEnabled: cfg.visitor_messages_enabled === 1,
    unreadMessages: require('../lib/visitor-messages').unreadCount(),
    virtualNews: require('../lib/virtual-show').newsCount(), // the Virtual Show needs updating (beta.18): a dot on its menu item
    pendingMessages: require('../lib/visitor-messages').pendingCount(), // waiting to go on the message wall
    fpp: require('../lib/fpp-monitor').summary(), // v0.33.278-master.13: Dashboard FPP card
  });
});

// ---- FPP monitor (v0.33.278-master.13+, lib/fpp-monitor.js) ----
// GET → everything the FPP page shows. Polling it also asks the show player
// to report every second while the page is open.
// ?watch=0 (the Cockpit's FPP tiles): read without counting as someone
// watching, so the show player stays on its normal 5-second reports.
router.get('/fpp', requireAdmin, (req, res) => {
  res.json(require('../lib/fpp-monitor').adminState(getConfig(), { watch: req.query.watch !== '0' }));
});
// POST { action: startPlaylist|stopGracefully|stopNow|preset|restartFppd, name?, repeat? }
// repeat: true (startPlaylist only) starts the playlist on repeat.
router.post('/fpp/command', requireAdmin, (req, res) => {
  const b = req.body || {};
  const r = require('../lib/fpp-monitor').command(String(b.action || ''), b.name, req.user && req.user.username, { repeat: b.repeat === true });
  if (r.error) return res.status(400).json(r);
  console.log(`[fpp] ${req.user && req.user.username} asked the show player to ${b.action}${b.name ? ' "' + String(b.name).slice(0, 100) + '"' : ''}${b.action === 'startPlaylist' && b.repeat === true ? ' on repeat' : ''}`);
  res.json(r);
});

// ---- PSAs page / Cockpit PSA tiles (v0.33.287-master.1+, lib/psa-now.js) ----
// GET → { psas, status }   status: { pending, last, showPlaying, support }
router.get('/psas', requireAdmin, (req, res) => {
  const psaNow = require('../lib/psa-now');
  psaNow.attach(req.app.get('io'));
  res.json({ psas: psaNow.list(), status: psaNow.status() });
});
// POST { name, when: 'now'|'next' } — name '' = the PSA that has gone longest without playing
router.post('/psas/play', requireAdmin, (req, res) => {
  const psaNow = require('../lib/psa-now');
  psaNow.attach(req.app.get('io'));
  const b = req.body || {};
  const name = typeof b.name === 'string' ? b.name.slice(0, 300) : '';
  const r = psaNow.request(name, b.when);
  if (!r.ok) return res.status(r.code || 400).json({ error: r.error, status: psaNow.status() });
  console.log(`[psa] ${req.user && req.user.username} sent "${r.status.pending.name}" (${b.when === 'now' ? 'play now' : 'play next'})`);
  res.json(r);
});
router.post('/psas/cancel', requireAdmin, (req, res) => {
  const psaNow = require('../lib/psa-now');
  psaNow.attach(req.app.get('io'));
  res.json(psaNow.cancel());
});

// ---- Help & FAQ for the viewer page ({HELP}, lib/help-faq.js) ----
// GET → { entries: [{ id, question, answer, answerHtml, imageUrl, imageAlt, hidden }] }
router.get('/help-faq', requireAdmin, (req, res) => {
  res.json({ entries: require('../lib/help-faq').list() });
});
// POST { id?, question, answer, imageUrl, imageAlt, hidden } → create or update
// An https:// imageUrl is downloaded first and kept like an upload.
router.post('/help-faq', requireAdmin, async (req, res) => {
  try {
    const hf = require('../lib/help-faq');
    const body = { ...(req.body || {}) };
    if (/^https:\/\//i.test(String(body.imageUrl || '').trim())) {
      const d = await hf.fetchImage(body.imageUrl);
      if (d.error) return res.status(400).json(d);
      body.imageUrl = d.imageUrl;
    }
    const r = hf.save(body);
    if (r.error) return res.status(400).json(r);
    res.json(r);
  } catch (e) {
    res.status(500).json({ error: 'Could not save the question.' });
  }
});
// POST { url } → { imageUrl }: download an image from an https:// address
// (then saved with an entry, like an upload).
router.post('/help-faq/image-from-url', requireAdmin, async (req, res) => {
  try {
    const r = await require('../lib/help-faq').fetchImage((req.body || {}).url);
    if (r.error) return res.status(400).json(r);
    res.json(r);
  } catch (e) {
    res.status(500).json({ error: 'Could not download the image.' });
  }
});
router.post('/help-faq/delete', requireAdmin, (req, res) => {
  res.json({ ok: true, deleted: require('../lib/help-faq').remove((req.body || {}).id) });
});
// POST { ids: [..] } in the new order
router.post('/help-faq/order', requireAdmin, (req, res) => {
  res.json({ ok: true, changed: require('../lib/help-faq').reorder((req.body || {}).ids) });
});
// POST raw image bytes → { imageUrl } (then saved with an entry)
router.post('/help-faq/image', requireAdmin, express.raw({ type: () => true, limit: '8mb' }), (req, res) => {
  const r = require('../lib/help-faq').saveImage(Buffer.isBuffer(req.body) ? req.body : null);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
// POST { answer } → { html }: preview of the answer's formatting
router.post('/help-faq/preview', requireAdmin, (req, res) => {
  res.json({ html: require('../lib/help-faq').answerHtml((req.body || {}).answer) });
});

// ---- Search & link previews: the share picture (lib/seo.js) ----
// POST raw image bytes → { ok, name, width, height }
router.post('/share-image', requireAdmin, express.raw({ type: () => true, limit: '9mb' }), (req, res) => {
  const seo = require('../lib/seo');
  const r = seo.saveShareImage(Buffer.isBuffer(req.body) ? req.body : null);
  if (r.error) return res.status(400).json(r);
  updateConfig({ seo_share_image: r.name });
  res.json({ ok: true, ...r });
});
router.delete('/share-image', requireAdmin, (req, res) => {
  updateConfig({ seo_share_image: '' });
  require('../lib/seo').removeShareImages('');
  res.json({ ok: true });
});
// GET → what link previews and search engines are shown (for the admin's preview card)
router.get('/share-preview', requireAdmin, (req, res) => {
  const seo = require('../lib/seo');
  const cfg = getConfig();
  const site = seo.siteBase(cfg, req);
  const img = seo.shareImage(cfg);
  res.json({
    address: site.base ? site.base + '/' : '',
    addressConfigured: site.configured,
    description: seo.description(cfg),
    image: img ? { url: '/share-image?v=' + img.name.split('-')[1], width: img.width || null, height: img.height || null } : null,
    usingAppIcon: !img && typeof cfg.pwa_viewer_icon === 'string' && cfg.pwa_viewer_icon.startsWith('data:image/'),
    hiddenSource: cfg.viewer_source_obfuscate === 1,
  });
});

// ---- Show buttons (v0.33.278-master.12+, lib/show-buttons.js) ----
// GET → { buttons, actions }  (actions: { effect: 'FPP effect (.eseq)', ... })
router.get('/show-buttons', requireAdmin, (req, res) => {
  const sb = require('../lib/show-buttons');
  const actions = {};
  for (const k of Object.keys(sb.ACTIONS)) actions[k] = sb.ACTIONS[k].label;
  res.json({ buttons: sb.list(), actions });
});
// POST { id?, label, icon, color, action, target, cooldownSeconds, enabled } → create or update
router.post('/show-buttons', requireAdmin, (req, res) => {
  const sb = require('../lib/show-buttons');
  const r = sb.save(req.body || {});
  if (r.error) return res.status(400).json(r);
  pushShowButtons(req);
  res.json(r);
});
router.post('/show-buttons/delete', requireAdmin, (req, res) => {
  const deleted = require('../lib/show-buttons').remove((req.body || {}).id);
  pushShowButtons(req);
  res.json({ ok: true, deleted });
});
// POST { ids: [..] } in the new order
router.post('/show-buttons/order', requireAdmin, (req, res) => {
  const changed = require('../lib/show-buttons').reorder((req.body || {}).ids);
  pushShowButtons(req);
  res.json({ ok: true, changed });
});
// POST { id } → runs it now (no cooldowns), for trying a prop out
router.post('/show-buttons/test', requireAdmin, (req, res) => {
  const r = require('../lib/show-buttons').test((req.body || {}).id, getConfig());
  if (r.error) return res.status(404).json(r);
  res.json(r);
});
// Open viewer pages pick up added/edited/removed buttons straight away.
// ---- Lyrics (v0.33.290-beta.1+, lib/lyrics.js, GitHub #139) ----
// GET → { enabled, songs: [{ name, displayName, artist, lyrics|null }] }.
router.get('/lyrics', requireAdmin, (req, res) => {
  const cfg = getConfig();
  // The automatic timing's last song (beta.37), so the list can say it's
  // being timed, or timed and waiting to be checked and saved.
  let autoJob = null;
  try { const j = require('../lib/auto-lyrics').status().job; if (j) autoJob = { sequence: j.sequence, state: !j.finishedAt ? 'running' : j.result && !j.saved ? 'waiting' : j.error && j.error !== 'Stopped.' ? 'failed' : 'done' }; } catch (_) {}
  res.json({ enabled: cfg.lyrics_enabled === 1, songs: require('../lib/lyrics').list(), autoJob });
});
// Upload one .xsq / .xtiming (raw body). ?name=<file name>[&sequence=<song>].
// Without sequence the file is matched to a song by its name (or the audio
// file named inside it). Only the words and times are kept.
router.post('/lyrics/upload', requireAdmin, express.raw({ type: () => true, limit: '80mb' }), (req, res) => {
  const name = String(req.query.name || 'upload.xsq').slice(0, 200);
  if (!/\.(xsq|xtiming|xml)$/i.test(name)) return res.status(400).json({ error: 'Pick an xLights sequence (.xsq) or timing file (.xtiming).' });
  const text = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!text) return res.status(400).json({ error: 'That file was empty.' });
  const r = require('../lib/lyrics').importFile(name, text, req.query.sequence || null);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
// { sequence, selected: [track names] } — first is the main voice.
router.post('/lyrics/tracks', requireAdmin, (req, res) => {
  const b = req.body || {};
  const r = require('../lib/lyrics').setSelection(b.sequence, b.selected);
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
router.post('/lyrics/delete', requireAdmin, (req, res) => {
  res.json({ ok: true, deleted: require('../lib/lyrics').remove((req.body || {}).sequence) });
});
// The merged lines, for the admin preview.
// ---- Show display (v0.33.290-beta.6+, lib/show-display.js) ----
function displayOut(req) {
  const sd = require('../lib/show-display');
  const s = sd.settings();
  const base = sd.publicUrl(req, getConfig());
  return { showName: getConfig().show_name || '', settings: s, url: base + '/display' + (s.keyRequired && s.key ? '?key=' + encodeURIComponent(s.key) : ''), screenUrls: Object.fromEntries((s.screens || []).map(x => [x.id, base + '/display?key=' + encodeURIComponent(x.key)])), maxScreens: sd.MAX_SCREENS, base, hasBaseUrl: !!String(getConfig().public_base_url || '').trim(), defaults: sd.DEFAULTS, defaultSections: sd.defaultSections({}) };
}
router.get('/display', requireAdmin, (req, res) => res.json(displayOut(req)));
router.put('/display', requireAdmin, (req, res) => {
  try { require('../lib/show-display').save(req.body || {}); }
  catch (e) { if (e.status === 400) return res.status(400).json({ error: e.message, tooLong: true }); throw e; }
  res.json(displayOut(req));
});
router.post('/display/key', requireAdmin, (req, res) => { require('../lib/show-display').makeKey(); res.json(displayOut(req)); });
router.post('/display/screens/:id/key', requireAdmin, (req, res) => {
  if (!require('../lib/show-display').screenKey(String(req.params.id))) return res.status(404).json({ error: 'No such screen.' });
  res.json(displayOut(req));
});
router.post('/display/reset', requireAdmin, (req, res) => { require('../lib/show-display').reset(); res.json(displayOut(req)); });
router.post('/display/background', requireAdmin, express.raw({ type: () => true, limit: '9mb' }), (req, res) => {
  const r = require('../lib/show-display').setBackground(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  if (r.error) return res.status(400).json(r);
  res.json(displayOut(req));
});
router.delete('/display/background', requireAdmin, (req, res) => { require('../lib/show-display').clearBackground(); res.json(displayOut(req)); });
// For the admin's preview (/display?demo=1 in a frame).
router.get('/display/demo-qr.svg', requireAdmin, async (req, res) => {
  try {
    const svg = await QRCode.toString(require('../lib/show-display').qrTarget(req, getConfig()), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  } catch (e) { res.status(500).end(); }
});
router.get('/display/background-file', requireAdmin, (req, res) => {
  const f = require('../lib/show-display').backgroundFile();
  if (!f) return res.status(404).end();
  res.sendFile(f);
});
router.get('/display/setup-qr.svg', requireAdmin, async (req, res) => {
  try {
    const svg = await QRCode.toString(displayOut(req).url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  } catch (e) { res.status(500).json({ error: 'Could not make the QR code.' }); }
});

// Fix words (v0.33.290-beta.5+): { sequence, track, text, s?, e?, save? }.
router.post('/lyrics/fix', requireAdmin, express.json({ limit: '1mb' }), (req, res) => {
  const b = req.body || {};
  const opts = { save: !!b.save };
  if (Number.isFinite(Number(b.s)) && Number.isFinite(Number(b.e)) && b.s !== null && b.e !== null && b.s !== undefined) { opts.s = Number(b.s); opts.e = Number(b.e); }
  const r = require('../lib/lyrics').fixWords(String(b.sequence || ''), String(b.track || ''), String(b.text || ''), opts);
  res.status(r.error ? 400 : 200).json(r);
});
router.post('/lyrics/restore', requireAdmin, (req, res) => {
  const b = req.body || {};
  const r = require('../lib/lyrics').restoreWords(String(b.sequence || ''), String(b.track || ''));
  res.status(r.error ? 400 : 200).json(r);
});
router.get('/lyrics/track', requireAdmin, (req, res) => {
  const r = require('../lib/lyrics').trackLines(String(req.query.sequence || ''), String(req.query.track || ''));
  if (!r) return res.status(404).json({ error: 'Not found.' });
  res.json(r);
});
// A lyric track as an xLights timing file (beta.30+).
router.get('/lyrics/xtiming', requireAdmin, (req, res) => {
  const r = require('../lib/lyrics').xtiming(String(req.query.sequence || ''), String(req.query.track || ''));
  if (!r) return res.status(404).json({ error: 'Not found.' });
  res.set('Content-Disposition', 'attachment; filename="' + r.fileName.replace(/"/g, '') + '"; filename*=UTF-8\'\'' + encodeURIComponent(r.fileName));
  res.type('application/xml').send(r.xml);
});
// The song's audio for the Lyrics page's preview (beta.22+): ShowPilot's
// own copy (the Listen on Phone cache, with seeking), else straight from the
// show player's audio daemon.
router.get('/lyrics/audio', requireAdmin, (req, res) => {
  const name = String(req.query.sequence || '');
  const seq = db.prepare('SELECT name, media_name FROM sequences WHERE name = ? COLLATE NOCASE LIMIT 1').get(name);
  if (!seq) return res.status(404).json({ error: 'No such song.' });
  res.set('Cache-Control', 'private, no-store');
  let f = null;
  try { f = require('../lib/audio-cache').getCachedFileForSequence(seq.name); } catch (_) { f = null; }
  if (f && f.path) { res.type(f.mimeType || 'audio/mpeg'); return res.sendFile(f.path); }
  const cfg = getConfig();
  if (!seq.media_name || !cfg.plugin_fpp_host) return res.status(404).json({ error: 'ShowPilot doesn’t have this song’s audio yet. It gets it when the show player shares audio for Listen on Phone.' });
  const r = require('http').get({ hostname: cfg.plugin_fpp_host, port: cfg.audio_daemon_port || 8090, path: '/audio/' + encodeURIComponent(seq.media_name) }, (up) => {
    if (up.statusCode !== 200) { up.resume(); if (!res.headersSent) res.status(404).json({ error: 'The show player didn’t send this song’s audio.' }); return; }
    res.type(up.headers['content-type'] || 'audio/mpeg');
    up.pipe(res);
    res.on('close', () => up.destroy());
  });
  r.on('error', () => { if (!res.headersSent) res.status(503).json({ error: 'Couldn’t reach the show player for the audio.' }); });
  r.setTimeout(8000, () => { r.destroy(); if (!res.headersSent) res.status(503).json({ error: 'The show player took too long to send the audio.' }); });
});
// Automatic lyric timing (beta.25+, lib/auto-lyrics.js): an add-on that
// downloads its engine when asked, then times pasted lyrics to the song.
router.get('/lyrics/auto', requireAdmin, (req, res) => res.json(require('../lib/auto-lyrics').status()));
router.post('/lyrics/auto/install', requireAdmin, async (req, res) => res.json(await require('../lib/auto-lyrics').installEngine()));
router.post('/lyrics/auto/remove', requireAdmin, (req, res) => { const r = require('../lib/auto-lyrics').removeEngine(); res.status(r.error ? 409 : 200).json(r); });
router.post('/lyrics/auto/start', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const al = require('../lib/auto-lyrics');
  if (al.batchStatus().batch && al.batchStatus().batch.running) return res.status(400).json({ error: 'A batch is running. Wait for it, or stop it.' });
  const r = await al.start(String(b.sequence || ''), String(b.text || '').slice(0, 40000), { anchors: Array.isArray(b.anchors) ? b.anchors.slice(0, 2000) : null, source: b.source && typeof b.source === 'object' ? { track: String(b.source.track || '').slice(0, 200), artist: String(b.source.artist || '').slice(0, 200), timed: !!b.source.timed } : null });
  res.status(r.error ? 400 : 200).json(r);
});
// Words from the lyrics database (beta.41), for the paste box and batches.
router.post('/lyrics/auto/find', requireAdmin, async (req, res) => {
  const r = await require('../lib/auto-lyrics').findWords(String((req.body || {}).sequence || ''));
  res.status(r.error ? 400 : 200).json(r);
});
router.post('/lyrics/auto/speed', requireAdmin, (req, res) => { const r = require('../lib/auto-lyrics').setSpeed(String((req.body || {}).speed || '')); res.status(r.error ? 400 : 200).json(r); });
router.get('/lyrics/auto/batch', requireAdmin, (req, res) => res.json(require('../lib/auto-lyrics').batchStatus()));
router.post('/lyrics/auto/batch', requireAdmin, (req, res) => {
  const b = req.body || {};
  const r = require('../lib/auto-lyrics').startBatch(Array.isArray(b.sequences) ? b.sequences.slice(0, 300) : null);
  res.status(r.error ? 400 : 200).json(r);
});
router.post('/lyrics/auto/batch/cancel', requireAdmin, (req, res) => res.json(require('../lib/auto-lyrics').cancelBatch()));
router.post('/lyrics/auto/batch/clear', requireAdmin, (req, res) => { const r = require('../lib/auto-lyrics').clearBatch(); res.status(r.error ? 400 : 200).json(r); });
router.post('/lyrics/auto/cancel', requireAdmin, (req, res) => res.json(require('../lib/auto-lyrics').cancel()));
router.post('/lyrics/auto/save', requireAdmin, (req, res) => {
  const b = req.body || {};
  const r = require('../lib/auto-lyrics').save(String(b.id || ''), Array.isArray(b.edits) ? b.edits.slice(0, 500) : null);
  res.status(r.error ? 400 : 200).json(r);
});
router.get('/lyrics/lines', requireAdmin, (req, res) => {
  res.json(require('../lib/lyrics').linesFor(String(req.query.sequence || '')) || { lines: [] });
});

// ---- Custom Triggers (v0.33.288-beta.9+, lib/custom-triggers.js) ----
// GET → { triggers, actions, baseUrl, reserved }.
router.get('/triggers', requireAdmin, (req, res) => {
  const ct = require('../lib/custom-triggers');
  const sb = require('../lib/show-buttons');
  const cfg = getConfig();
  res.json({ triggers: ct.list(), actions: ct.actionList(), ...require('../lib/play-song').options(), baseUrl: (cfg.public_base_url || '').trim().replace(/\/+$/, ''), pluginPolling: sb.pluginWanted(cfg) });
});
// Effect / sequence, command preset and script names from the show player
// (lib/fpp-names.js), for the Triggers page's pickers. ?fresh=1 skips the
// 30-second cache.
router.get('/fpp-names', requireAdmin, async (req, res) => {
  res.json(await require('../lib/fpp-names').names({ fresh: req.query.fresh === '1' }));
});
router.post('/triggers', requireAdmin, (req, res) => {
  const r = require('../lib/custom-triggers').save(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
});
router.post('/triggers/delete', requireAdmin, (req, res) => {
  res.json({ ok: true, deleted: require('../lib/custom-triggers').remove((req.body || {}).id) });
});
router.post('/triggers/enabled', requireAdmin, (req, res) => {
  const b = req.body || {};
  res.json({ ok: true, changed: require('../lib/custom-triggers').setEnabled(b.id, !!b.enabled) });
});
router.post('/triggers/test', requireAdmin, (req, res) => {
  const r = require('../lib/custom-triggers').test((req.body || {}).id, getConfig());
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
});
// QR code (SVG) for a trigger's address. Needs the public address
// (Settings → General) so the code points somewhere phones can reach.
router.get('/triggers/:id/qr', requireAdmin, async (req, res) => {
  const t = require('../lib/custom-triggers').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  const base = (getConfig().public_base_url || '').trim().replace(/\/+$/, '');
  if (!base) return res.status(400).json({ error: 'Set your show\'s public web address in Settings → General first.' });
  try {
    const svg = await QRCode.toString(base + '/' + t.code, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.set('Content-Type', 'image/svg+xml');
    if (req.query.download) res.set('Content-Disposition', 'attachment; filename="trigger-' + t.code + '.svg"');
    res.send(svg);
  } catch (e) { res.status(500).json({ error: 'Could not make the QR code.' }); }
});

function pushShowButtons(req) {
  const io = req.app.get('io');
  if (!io) return;
  try { io.emit('showButtonsUpdate', require('../lib/show-buttons').viewerState(getConfig(), require('../lib/db').getNowPlaying())); } catch { /* best effort */ }
}

// ---- Visitor messages (v0.33.250+, lib/visitor-messages.js) ----
// GET ?filter=all|unread&limit=&offset= → { messages, total, unread }
router.get('/messages', requireAdmin, (req, res) => {
  const vm = require('../lib/visitor-messages');
  const f = ['unread', 'pending', 'public'].includes(req.query.filter) ? req.query.filter : 'all';
  res.json(vm.list({ filter: f, limit: req.query.limit, offset: req.query.offset }));
});
// POST { ids: [..] } or { all: true }, with read: true|false (default true)
router.post('/messages/read', requireAdmin, (req, res) => {
  const vm = require('../lib/visitor-messages');
  const b = req.body || {};
  const changed = vm.setRead({ ids: b.ids, all: b.all === true, read: b.read !== false });
  res.json({ ok: true, changed, unread: vm.unreadCount() });
});
// Message wall (v0.33.252+): POST { ids: [..], show: true|false }. Only
// messages the visitor agreed to share can be shown.
router.post('/messages/public', requireAdmin, (req, res) => {
  const vm = require('../lib/visitor-messages');
  const b = req.body || {};
  const changed = vm.setPublic({ ids: b.ids, show: b.show !== false });
  res.json({ ok: true, changed, pending: vm.pendingCount() });
});
// POST { ids: [..] } | { allRead: true } | { all: true }
router.post('/messages/delete', requireAdmin, (req, res) => {
  const vm = require('../lib/visitor-messages');
  const b = req.body || {};
  const deleted = vm.remove({ ids: b.ids, allRead: b.allRead === true, all: b.all === true });
  res.json({ ok: true, deleted, unread: vm.unreadCount() });
});
router.get('/messages/export', requireAdmin, (req, res) => {
  const csv = require('../lib/visitor-messages').toCsv();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="visitor-messages-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('\uFEFF' + csv);
});
// Live preview of the message box for the admin (same markup and CSS as the
// viewer page). ?accent=%23rrggbb (optional), ?bg=dark|light, ?max=N,
// ?wall=cards|bubbles|ticker to also show the message wall with sample messages,
// ?theme=dark|light for the box style.
router.get('/messages/preview', requireAdmin, (req, res) => {
  const vm = require('../lib/visitor-messages');
  const accent = /^#[0-9a-f]{6}$/i.test(String(req.query.accent || '')) ? String(req.query.accent).toLowerCase() : '';
  const max = Math.min(1000, Math.max(20, parseInt(req.query.max, 10) || 280));
  const light = req.query.bg === 'light';
  const wallStyle = vm.WALL_STYLES.includes(req.query.wall) ? req.query.wall : '';
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const sample = [
    { id: 1, name: 'Sam', message: 'Loved the Mariah song! Best show on the block 🎄', at: ago(2) },
    { id: 2, name: 'The Garcia family', message: 'We drive by every year. The kids say thank you!', at: ago(9) },
    { id: 3, name: '', message: 'Can you add Feliz Navidad next year?', at: ago(24) },
    { id: 4, name: 'Jo', message: 'That finale gave me chills ✨', at: ago(47) },
  ];
  const theme = req.query.theme === 'light' ? 'light' : 'dark';
  const state = { open: true, maxLength: max, accent: accent || vm.DEFAULT_ACCENT, customAccent: !!accent, theme,
    wall: { enabled: !!wallStyle, style: wallStyle || 'cards', items: wallStyle ? sample : [] } };
  const bg = light
    ? 'linear-gradient(135deg,#fdf6ec,#f3e7d3)'
    : 'radial-gradient(ellipse at top,#1d2a4d 0%,#0b1020 70%)';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>html,body{margin:0}body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;' +
    'font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:' + (light ? '#2b2118' : '#e8eef7') + ';background:' + bg + '}' +
    'body{flex-direction:column;gap:4px}' +
    vm.BOX_CSS + '</style></head><body>' + vm.boxHtml(state) + (wallStyle ? vm.wallHtml(state) : '') +
    '<script>document.querySelector("form").addEventListener("submit",function(e){e.preventDefault();var s=this.querySelector(".sp-message-status");' +
    's.textContent="Thanks! Your message was sent to the show.";s.setAttribute("data-kind","ok");});' +
    'document.querySelector("textarea").addEventListener("input",function(){var c=document.querySelector(".sp-message-count");c.textContent=this.value.length+"/"+this.maxLength;' +
    'if(this.value.length>=this.maxLength*0.9)c.setAttribute("data-near","");else c.removeAttribute("data-near");});</script></body></html>');
});
// The built-in word list, for the admin's "Reset to the built-in list" button.
router.get('/messages/default-words', requireAdmin, (req, res) => {
  res.json({ words: require('../lib/visitor-messages').DEFAULT_FILTER_WORDS });
});

router.get('/history', requireAdmin, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 1000);
  const rows = db.prepare(`
    SELECT * FROM play_history ORDER BY played_at DESC LIMIT ?
  `).all(limit);
  res.json(rows);
});

// Reset votes for current round
router.post('/reset-votes', requireAdmin, (req, res) => {
  const cfg = getConfig();
  db.prepare(`DELETE FROM votes WHERE round_id = ?`).run(cfg.current_voting_round);
  db.prepare(`DELETE FROM vote_log WHERE round_id = ? AND kind = 'vote'`).run(cfg.current_voting_round);
  res.json({ ok: true });
});

// Reset and restart the current race (admin manually re-fires the race)
router.post('/race/reset', requireAdmin, (req, res) => {
  const cfg = getConfig();
  const { startRace } = require('./viewer');
  const io = req.app.get('io');
  const endsAt = startRace(cfg);
  if (io) {
    io.emit('raceStarted', { endsAt });
    io.emit('raceTapUpdate', { counts: [], bars: {}, leadingSequence: null });
  }
  // Schedule new timer
  if (endsAt) {
    const ms = new Date(endsAt).getTime() - Date.now();
    if (ms > 0) {
      const viewerModule = require('./viewer');
      const { getRaceLeader } = require('../lib/db');
      viewerModule._raceTimerHandle = setTimeout(() => {
        viewerModule._raceTimerHandle = null;
        const latestCfg = getConfig();
        if (latestCfg.race_active && !latestCfg.race_winner) {
          const leader = getRaceLeader();
          if (leader) {
            const seq = db.prepare(`SELECT display_name, artist FROM sequences WHERE name = ? LIMIT 1`).get(leader.sequence_name);
            viewerModule.resolveRace(io, leader.sequence_name, seq?.display_name || leader.sequence_name, seq?.artist || '', leader.count);
          } else {
            db.prepare(`UPDATE config SET race_active = 0 WHERE id = 1`).run();
            if (io) io.emit('raceEnded', { noWinner: true });
          }
        }
      }, Math.max(ms, 0));
    }
  }
  res.json({ ok: true, endsAt });
});

// Purge jukebox queue
// Only requests that haven't played yet; the played ones stay so the Queue
// page's "Recently played requests" list survives a purge.
router.post('/purge-queue', requireAdmin, (req, res) => {
  db.prepare(`DELETE FROM jukebox_queue WHERE played = 0`).run();
  const io = req.app.get('io');
  if (io) io.emit('queueUpdated');
  res.json({ ok: true });
});

// Plugin status (for admin dashboard display)
router.get('/plugin-status', requireAdmin, (req, res) => {
  const { pluginStatus } = require('./plugin');
  res.json({
    lastSeen: pluginStatus.lastSeen,
    version: pluginStatus.version,
    lastSyncAt: pluginStatus.lastSyncAt,
    lastSyncPlaylist: pluginStatus.lastSyncPlaylist,
    lastSyncCount: pluginStatus.lastSyncCount,
    lastSyncDuplicates: pluginStatus.lastSyncDuplicates || [],
    // Out-of-date show player, for the Dashboard banner (beta.18+); null when up to date.
    update: require('../lib/show-player-update').status(getConfig()),
  });
});

// ============================================================
// Stats date ranges (v0.33.241+)
// ============================================================
// The Stats tab's From/To are calendar days in the show's time zone (Settings
// → show time zone, else the server's). Timestamps are stored in UTC as
// 'YYYY-MM-DD HH:MM:SS', so a day is turned into the UTC instants where it
// starts and ends. Comparing against a bare date (the old way) put the
// evening before "today" into today for shows west of UTC.
const STATS_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function statsSqlUtc(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
function statsPad(n) { return String(n).padStart(2, '0'); }
// Start of a calendar day (plus addDays) in tz, as UTC ms.
function statsDayStart(dateStr, tz, addDays = 0) {
  const { zonedToUtc } = require('../lib/template-schedule');
  const m = STATS_DATE_RE.exec(dateStr);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + addDays));
  return zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0, tz);
}
function statsLocalDate(ms, tz) {
  const w = require('../lib/template-schedule').wallTime(ms, tz);
  return `${w.y}-${statsPad(w.mo)}-${statsPad(w.d)}`;
}
// SQL clause + params limiting `col` to the From/To days (either optional).
function statsDateClause(col, from, to) {
  const tz = require('../lib/template-schedule').showTimezone();
  let clause = '';
  const params = [];
  if (from && STATS_DATE_RE.test(from)) { clause += ` AND ${col} >= ?`; params.push(statsSqlUtc(statsDayStart(from, tz))); }
  if (to && STATS_DATE_RE.test(to))     { clause += ` AND ${col} < ?`;  params.push(statsSqlUtc(statsDayStart(to, tz, 1))); }
  return { clause, params };
}

// ============================================================
// Visitor analytics — backs the Stats tab charts
// ============================================================
//
// ?from=YYYY-MM-DD&to=YYYY-MM-DD (show time zone, both optional; no from =
// since the first recorded activity, no to = today) — the same range as the
// per-sequence table. Returns time-bucketed series (unique visitors, visits,
// jukebox requests, votes) with every bucket in the range present (zeros
// included), plus summary KPIs for today, the range and all time. Buckets:
// hourly for 1–2 days, daily up to 120 days, monthly beyond.
//
// Optional, for shows that only run a few hours a night:
//   bucket=5m|15m|30m|1h|1d   bucket size instead of the automatic one (with
//                              show hours, automatic is 15 min for one night,
//                              30 min up to 3, an hour up to 14, else nights)
//   showFrom=HH:MM&showTo=HH:MM  show hours: only count activity between these
//                              clock times each night ("18:00" to "00:30" runs
//                              past midnight). Range totals follow them too.
//   view=typical              one evening-shaped series: each time slot added
//                              up across every night in the range (the page
//                              can divide by activeNights for an average).
// With show hours or the typical view, a night runs from 4 AM to 4 AM (the
// Stats rule in lib/page-stats.js), so activity after midnight stays with the
// evening it belongs to, and the range covers whole nights. More than
// AUDIENCE_MAX_BUCKETS buckets returns no series and a bucketLimit note.
//
// Visits only count page loads whose script checked in (confirmed IS NOT 0,
// see lib/visit-tracking.js). Votes come from vote_log, which keeps every
// round; the votes table only holds the current one.
//
// The route is named /stats/audience instead of /stats/visitors because most
// ad/tracking blockers (uBlock Origin, AdGuard, Brave shields) flag any URL
// containing "visitors" as analytics tracking and silently block the request
// — even on first-party admin pages.
function statsAudience(req, res) {
  try {
    const { showTimezone, wallTime } = require('../lib/template-schedule');
    const tz = showTimezone();
    let from = req.query.from ? String(req.query.from) : '';
    let to = req.query.to ? String(req.query.to) : '';
    if ((from && !STATS_DATE_RE.test(from)) || (to && !STATS_DATE_RE.test(to))) {
      return res.status(400).json({ error: 'Invalid date' });
    }
    const today = statsLocalDate(Date.now(), tz);
    if (!from) {
      const row = db.prepare(`
        SELECT MIN(t) AS t FROM (
          SELECT MIN(visited_at) AS t FROM viewer_visits WHERE confirmed IS NOT 0
          UNION ALL SELECT MIN(requested_at) FROM jukebox_queue
          UNION ALL SELECT MIN(voted_at) FROM vote_log
        )
      `).get();
      from = row && row.t ? statsLocalDate(Date.parse(row.t.replace(' ', 'T') + 'Z'), tz) : today;
    }
    if (!to) to = today;
    if (to < from) [from, to] = [to, from];

    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const days = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000) + 1;

    const AUDIENCE_BUCKETS = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '1d': 'day' };
    const bucketParam = AUDIENCE_BUCKETS[String(req.query.bucket || '')] !== undefined ? String(req.query.bucket) : 'auto';
    const typical = String(req.query.view || '') === 'typical';
    const parseTime = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v)); return m && +m[1] < 24 && +m[2] < 60 ? [+m[1], +m[2]] : null; };
    const sf = req.query.showFrom ? parseTime(req.query.showFrom) : null;
    const st = req.query.showTo ? parseTime(req.query.showTo) : null;
    if ((req.query.showFrom && !sf) || (req.query.showTo && !st) || (!!sf !== !!st)) {
      return res.status(400).json({ error: 'Show hours need a From and a To time, like 18:00 and 00:30' });
    }
    // Show hours as minutes after midnight; from === to means the whole day.
    const win = sf ? { a: sf[0] * 60 + sf[1], b: st[0] * 60 + st[1] } : null;
    const inWin = (m) => !win || win.a === win.b || (win.a < win.b ? (m >= win.a && m < win.b) : (m >= win.a || m < win.b));
    const winMinutes = !win || win.a === win.b ? 1440 : (win.b - win.a + 1440) % 1440;
    // Whole nights (4 AM to 4 AM) when show hours or the typical view are on;
    // calendar days otherwise, as before.
    const NIGHT_START = require('../lib/page-stats').DAY_START_HOUR;
    const byNight = !!win || typical;
    const { zonedToUtc } = require('../lib/template-schedule');
    const rangeEdge = (y, mo, d, addDays) => {
      const x = new Date(Date.UTC(y, mo - 1, d + addDays));
      return zonedToUtc(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate(), byNight ? NIGHT_START : 0, 0, tz);
    };
    const startMs = rangeEdge(fy, fm, fd, 0);
    const endMs = rangeEdge(ty, tm, td, 1);
    const startSql = statsSqlUtc(startMs);
    const endSql = statsSqlUtc(endMs);

    // Bucket size in minutes, or 'day' / 'month' / 'night'.
    let step = AUDIENCE_BUCKETS[bucketParam];
    if (typical) {
      if (step === undefined || step === 'day') step = win ? 15 : 60;
    } else if (step === undefined && win) {
      // Auto with show hours: finer, since the chart only covers a few hours a night.
      step = days === 1 ? 15 : (days <= 3 ? 30 : (days <= 14 ? 60 : 'day'));
    } else if (step === undefined) {
      step = days <= 2 ? 60 : (days <= 120 ? 'day' : 'month');
    }
    if (step === 'day' && byNight) step = 'night';
    const bucketStep = typical ? 'time' : (step === 60 ? 'hour' : (typeof step === 'number' ? 'minute' : step));

    // Wall-clock time in the show's zone. The offset is looked up once per
    // UTC quarter hour (time zone changes happen on those), so long ranges
    // don't build thousands of date formatters.
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const offsets = new Map();
    const wall = (ms) => {
      const q = Math.floor(ms / 900000);
      let off = offsets.get(q);
      if (off === undefined) {
        const p = {};
        for (const x of fmt.formatToParts(new Date(q * 900000))) p[x.type] = x.value;
        off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - q * 900000;
        offsets.set(q, off);
      }
      const d = new Date(ms + off);
      return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
    };
    const dateKey = (y, mo, d) => `${y}-${statsPad(mo)}-${statsPad(d)}`;
    const nightOf = (w) => {
      if (w.h >= NIGHT_START) return dateKey(w.y, w.mo, w.d);
      const x = new Date(Date.UTC(w.y, w.mo - 1, w.d - 1));
      return dateKey(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
    };
    // Typical view: slots in the order of an evening, starting at the show
    // hours' From time (or 4 AM).
    const tStart = win && win.a !== win.b ? win.a : NIGHT_START * 60;
    const timeKey = (m) => `${statsPad(Math.floor(m / 60) % 24)}:${statsPad(m % 60)}`;
    const keyOf = (w) => {
      const m = w.h * 60 + w.mi;
      if (typical) { const k = Math.floor(((m - tStart + 1440) % 1440) / step) * step; return timeKey((tStart + k) % 1440); }
      if (step === 'month') return `${w.y}-${statsPad(w.mo)}`;
      if (step === 'day') return dateKey(w.y, w.mo, w.d);
      if (step === 'night') return nightOf(w);
      const fl = Math.floor(m / step) * step;
      return `${dateKey(w.y, w.mo, w.d)} ${statsPad(Math.floor(fl / 60))}:${statsPad(fl % 60)}`;
    };

    // Every bucket in the range, so the x-axis always spans what was picked.
    const AUDIENCE_MAX_BUCKETS = 2000;
    const perNight = typeof step === 'number' ? Math.ceil(winMinutes / step) : 1;
    const needed = typical ? perNight : (step === 'month' ? Math.ceil(days / 28) : days * perNight);
    const tooMany = needed > AUDIENCE_MAX_BUCKETS;
    const buckets = new Map();
    const addBucket = (key) => {
      if (!buckets.has(key)) buckets.set(key, { bucket: key, uniques: 0, visits: 0, requests: 0, votes: 0, _ids: new Set(), _nightIds: new Map() });
    };
    if (!tooMany) {
      if (typical) {
        for (let k = 0; k < perNight; k++) addBucket(timeKey((tStart + k * step) % 1440));
      } else if (typeof step === 'number') {
        for (let t = startMs; t < endMs; t += 5 * 60000) { const w = wall(t); if (inWin(w.h * 60 + w.mi)) addBucket(keyOf(w)); }
      } else {
        for (let i = 0; i < days; i++) {
          const d = new Date(Date.UTC(fy, fm - 1, fd + i));
          const w = { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: 12, mi: 0 };
          addBucket(keyOf(w));
        }
      }
    }

    // Rows are grouped by 5-minute UTC slot in SQL, then each slot is mapped
    // to its local bucket once (works for half-hour time zones and DST).
    const slot = (col) => `strftime('%Y-%m-%d %H:', ${col}) || printf('%02d', CAST(strftime('%M', ${col}) AS INTEGER) / 5 * 5)`;
    const slotInfo = new Map();
    const infoFor = (s) => {
      let info = slotInfo.get(s);
      if (info === undefined) {
        const w = wall(Date.parse(s.replace(' ', 'T') + ':00Z'));
        info = inWin(w.h * 60 + w.mi) ? { key: keyOf(w), night: nightOf(w) } : null;
        slotInfo.set(s, info);
      }
      return info;
    };
    // Range totals inside the show hours (with no show hours the SQL totals
    // below are used, as before).
    const winTotals = { uniques: 0, visits: 0, requests: 0, votes: 0 };
    const winIds = new Set();
    const activeNights = new Set();

    const visitRows = db.prepare(`
      SELECT ${slot('visited_at')} AS slot, visitor_id, COUNT(*) AS n
      FROM viewer_visits
      WHERE confirmed IS NOT 0 AND visited_at >= ? AND visited_at < ?
      GROUP BY slot, visitor_id
    `).all(startSql, endSql);
    for (const r of visitRows) {
      const info = infoFor(r.slot);
      if (!info) continue;
      activeNights.add(info.night);
      winTotals.visits += r.n;
      if (r.visitor_id) winIds.add(r.visitor_id);
      const b = buckets.get(info.key);
      if (!b) continue;
      b.visits += r.n;
      if (r.visitor_id) {
        b._ids.add(r.visitor_id);
        // Typical view: a visitor counts once per night in each slot.
        if (typical) { let ids = b._nightIds.get(info.night); if (!ids) b._nightIds.set(info.night, ids = new Set()); ids.add(r.visitor_id); }
      }
    }
    const countBySlot = (table, col) => db.prepare(`
      SELECT ${slot(col)} AS slot, COUNT(*) AS n FROM ${table}
      WHERE ${table === 'jukebox_queue' ? 'by_admin = 0 AND ' : ''}${col} >= ? AND ${col} < ? GROUP BY slot
    `).all(startSql, endSql);
    for (const [kind, table, col] of [['requests', 'jukebox_queue', 'requested_at'], ['votes', 'vote_log', 'voted_at']]) {
      for (const r of countBySlot(table, col)) {
        const info = infoFor(r.slot);
        if (!info) continue;
        activeNights.add(info.night);
        winTotals[kind] += r.n;
        const b = buckets.get(info.key);
        if (b) b[kind] += r.n;
      }
    }
    winTotals.uniques = winIds.size;

    const series = Array.from(buckets.values()).map(({ _ids, _nightIds, ...b }) => ({
      ...b,
      uniques: typical ? Array.from(_nightIds.values()).reduce((n, ids) => n + ids.size, 0) : _ids.size,
    }));

    // Summary KPIs between two UTC timestamps.
    const totals = (a, z) => {
      const v = db.prepare(`
        SELECT COUNT(*) AS visits, COUNT(DISTINCT visitor_id) AS uniques
        FROM viewer_visits WHERE confirmed IS NOT 0 AND visited_at >= ? AND visited_at < ?
      `).get(a, z);
      const requests = db.prepare(`SELECT COUNT(*) AS n FROM jukebox_queue WHERE by_admin = 0 AND requested_at >= ? AND requested_at < ?`).get(a, z).n;
      const votes = db.prepare(`SELECT COUNT(*) AS n FROM vote_log WHERE voted_at >= ? AND voted_at < ?`).get(a, z).n;
      return { uniques: v.uniques, visits: v.visits, requests, votes };
    };
    const todayStart = statsSqlUtc(statsDayStart(today, tz));
    const todayEnd = statsSqlUtc(statsDayStart(today, tz, 1));

    // Page loads in the range that never checked in (left out above). Loads
    // from the last 10 minutes may still check in, so they aren't counted yet.
    const leftOut = db.prepare(`
      SELECT COUNT(*) AS n FROM viewer_visits
      WHERE confirmed = 0 AND visited_at >= ? AND visited_at < ? AND visited_at < datetime('now', '-10 minutes')
    `).get(startSql, endSql).n;

    // Viewers off: the charts keep counting what the show last used (votes or
    // requests), so a Voting show's numbers don't turn to 0 (GitHub #140).
    const cfg = getConfig();
    res.json({
      from,
      to,
      today,
      timezone: tz,
      mode: cfg.viewer_control_mode,
      activityMode: cfg.viewer_control_mode === 'OFF' ? cfg.last_active_mode : cfg.viewer_control_mode,
      bucketStep,
      bucketMinutes: typeof step === 'number' ? step : null,
      bucket: bucketParam,
      view: typical ? 'typical' : 'timeline',
      showHours: win ? { from: timeKey(win.a), to: timeKey(win.b) } : null,
      byNight,
      nights: days,
      activeNights: activeNights.size,
      bucketLimit: tooMany ? { needed, max: AUDIENCE_MAX_BUCKETS } : null,
      series,
      leftOut,
      summary: {
        today: totals(todayStart, todayEnd),
        range: win ? winTotals : totals(startSql, endSql),
        allTime: totals('0000-00-00', '9999-12-31'),
      },
    });
  } catch (err) {
    console.error('[stats/audience] failed:', err.message, err.stack);
    res.status(500).json({ error: err.message });
  }
}
router.get('/stats/audience', requireAdmin, statsAudience);

// Show the current show token (for pasting into FPP plugin)
router.get('/show-token', requireAdmin, (req, res) => {
  res.json({ showToken: config.showToken });
});

// Smaller songs for phones (lib/small-audio.js): how far it is, start now,
// and undo: switch it off and delete every copy. The songs aren't touched.
router.get('/audio-small', requireAdmin, (req, res) => res.json(require('../lib/small-audio').status()));
router.post('/audio-small/check', requireAdmin, (req, res) => { const s = require('../lib/small-audio'); s.work(); res.json(s.status()); });
router.delete('/audio-small', requireAdmin, (req, res) => {
  updateConfig({ audio_small: 0 });
  const s = require('../lib/small-audio'); const removed = s.removeAll();
  res.json({ removed, ...s.status() });
});

// Audio cache stats — file count and total bytes used. Drives the
// "Audio cache: N files, X MB" display in the admin Settings tab.
router.get('/audio-cache/stats', requireAdmin, (req, res) => {
  const audioCache = require('../lib/audio-cache');
  res.json(audioCache.getCacheStats());
});

// Clear the entire audio cache. Useful when the plugin uploaded files
// with a format issue (e.g. a bad ffmpeg invocation produced unplayable
// M4A) and we need to force a fresh re-sync. Removes both the on-disk
// files AND the database rows. Next plugin sync will repopulate.
router.post('/audio-cache/clear', requireAdmin, (req, res) => {
  const fs = require('fs');
  const audioCache = require('../lib/audio-cache');
  const { db } = require('../lib/db');
  let removed = 0;
  try {
    // Walk the on-disk cache dir directly — handles cases where the
    // DB and disk got out of sync.
    const dir = audioCache.cacheDir();
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.bin'));
    for (const f of files) {
      try { fs.unlinkSync(`${dir}/${f}`); removed++; } catch (_) { /* ignore */ }
    }
    // Then truncate the DB table so subsequent manifest queries return empty.
    db.prepare('DELETE FROM audio_cache_files').run();
    res.json({ ok: true, removed });
  } catch (err) {
    console.error('[admin/audio-cache/clear] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// List all cached audio files with metadata. Drives the per-file table
// in admin Settings → Audio Cache, which lets admins see exactly what's
// cached and delete individual entries. Joins against sequences so the
// admin can see which display name (if any) each cache row maps to —
// orphan rows show as "(no sequence)".
router.get('/audio-cache/files', requireAdmin, (req, res) => {
  const { db } = require('../lib/db');
  try {
    const rows = db.prepare(`
      SELECT
        c.hash,
        c.media_name,
        c.size_bytes,
        c.mime_type,
        c.cached_at,
        s.display_name AS sequence_display_name,
        s.id AS sequence_id
      FROM audio_cache_files c
      LEFT JOIN sequences s ON s.media_name = c.media_name
      ORDER BY c.cached_at DESC
    `).all();
    res.json({ files: rows });
  } catch (err) {
    console.error('[admin/audio-cache/files] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Delete one specific cache entry (file + DB row). Useful for evicting
// known-bad uploads without nuking the whole cache. Hash is validated
// to match the SHA-256 hex format before touching the filesystem.
router.delete('/audio-cache/files/:hash', requireAdmin, (req, res) => {
  const fs = require('fs');
  const audioCache = require('../lib/audio-cache');
  const { db } = require('../lib/db');
  const hash = String(req.params.hash || '').toLowerCase();
  if (!audioCache.isValidHash(hash)) {
    return res.status(400).json({ error: 'Invalid hash format' });
  }
  try {
    const filePath = audioCache.pathForHash(hash);
    let fileRemoved = false;
    try {
      fs.unlinkSync(filePath);
      fileRemoved = true;
    } catch (_) {
      // File may already be gone; not an error from the user's POV.
    }
    const r = db.prepare(`DELETE FROM audio_cache_files WHERE hash = ?`).run(hash);
    res.json({ ok: true, fileRemoved, rowsRemoved: r.changes });
  } catch (err) {
    console.error('[admin/audio-cache/files/:hash] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Prune orphaned cache entries (rows whose media_name is NULL or no
// longer matches any sequence). Returns the count removed. Same as the
// plugin endpoint but admin-authenticated, callable from the Audio
// Cache UI.
router.post('/audio-cache/prune', requireAdmin, (req, res) => {
  const audioCache = require('../lib/audio-cache');
  try {
    const removed = audioCache.pruneOrphanedHashes();
    res.json({ ok: true, removed });
  } catch (err) {
    console.error('[admin/audio-cache/prune] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// Multi-language audio variants (admin manual upload)
// ============================================================
// These endpoints let the admin upload alternate-language audio files
// for any sequence that already has a default track in the cache.
// The FPP plugin only uploads the default/primary track; language
// variants are managed manually here.
//
// GET  /audio-cache/languages/:sequence  — list available languages
// POST /audio-cache/languages/:sequence  — upload a variant (raw body)
// DELETE /audio-cache/languages/:sequence/:lang — remove a variant

router.get('/audio-cache/languages/:sequence', requireAdmin, (req, res) => {
  const audioCache = require('../lib/audio-cache');
  const seqName = decodeURIComponent(req.params.sequence);
  try {
    const languages = audioCache.getLanguagesForSequence(seqName);
    res.json({ ok: true, sequenceName: seqName, languages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post(
  '/audio-cache/languages/:sequence',
  requireAdmin,
  express.raw({ type: '*/*', limit: '50mb' }),
  (req, res) => {
    const audioCache = require('../lib/audio-cache');
    const { getSequenceByName } = require('../lib/db');
    const seqName = decodeURIComponent(req.params.sequence);
    const lang = String(req.query.lang || '').toLowerCase().trim();
    const claimedHash = String(req.query.hash || '').toLowerCase();
    const mimeType = req.query.mimeType
      ? String(req.query.mimeType)
      : (req.headers['content-type'] || 'audio/mpeg');

    if (!lang || lang === 'default') {
      return res.status(400).json({ error: 'lang query param required and must not be "default"' });
    }
    if (!/^[a-z]{2,10}$/.test(lang)) {
      return res.status(400).json({ error: 'lang must be 2-10 lowercase letters (e.g. "es", "fr")' });
    }
    if (!audioCache.isValidHash(claimedHash)) {
      return res.status(400).json({ error: 'Invalid hash format' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Empty body — expected raw audio bytes' });
    }

    // Sequence must exist and have a media_name — we key language rows by media_name
    const seq = getSequenceByName(seqName);
    if (!seq) return res.status(404).json({ error: 'Sequence not found' });
    if (!seq.media_name) {
      return res.status(400).json({ error: 'Sequence has no audio file yet — sync from your show player first' });
    }

    try {
      audioCache.storeLanguageFile(req.body, claimedHash, seq.media_name, lang, mimeType);
      console.log(`[admin/language-upload] stored ${lang} variant for "${seqName}" (${req.body.length} bytes)`);
      res.json({ ok: true, sequenceName: seqName, lang, hash: claimedHash, sizeBytes: req.body.length });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

router.delete('/audio-cache/languages/:sequence/:lang', requireAdmin, (req, res) => {
  const audioCache = require('../lib/audio-cache');
  const { getSequenceByName } = require('../lib/db');
  const seqName = decodeURIComponent(req.params.sequence);
  const lang = String(req.params.lang || '').toLowerCase();

  if (lang === 'default') {
    return res.status(400).json({ error: 'Cannot delete the default track via this endpoint' });
  }

  const seq = getSequenceByName(seqName);
  if (!seq) return res.status(404).json({ error: 'Sequence not found' });
  if (!seq.media_name) return res.status(400).json({ error: 'Sequence has no media_name' });

  try {
    const deleted = audioCache.deleteLanguageFile(seq.media_name, lang);
    res.json({ ok: true, deleted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// Translation management endpoints (v0.33.175+)
// ============================================================

router.get('/translation/cache', requireAdmin, (req, res) => {
  try {
    const { getTranslationCacheStats } = require('../lib/translator');
    const rows = getTranslationCacheStats();
    // Enrich with template names
    const enriched = rows.map(r => {
      const tpl = db.prepare(`SELECT name FROM viewer_page_templates WHERE id = ? LIMIT 1`).get(r.template_id);
      return { ...r, template_name: tpl ? tpl.name : null };
    });
    res.json({ ok: true, rows: enriched });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/translation/cache', requireAdmin, (req, res) => {
  try {
    const { clearTranslationCache } = require('../lib/translator');
    clearTranslationCache();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/translation/cache/:templateId/:lang', requireAdmin, (req, res) => {
  try {
    const { db: dbLib } = require('../lib/db');
    dbLib.prepare(`DELETE FROM translation_cache WHERE template_id = ? AND lang = ?`)
      .run(Number(req.params.templateId), req.params.lang);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Test the configured translation backend with a short fixed string
router.get('/translation/test', requireAdmin, async (req, res) => {
  try {
    const { getConfig } = require('../lib/db');
    const cfg = getConfig();
    if (cfg.translation_enabled !== 1) {
      return res.json({ ok: false, error: 'Translation is not enabled' });
    }
    const backend = cfg.translation_backend || 'mymemory';
    const https = require('https');
    const http = require('http');
    const testInput = 'Now playing';
    const lang = 'es';

    // Test the configured backend directly — no cache, no full HTML pipeline
    let output;
    if (backend === 'deepl') {
      const apiKey = cfg.translation_api_key || '';
      if (!apiKey) return res.json({ ok: false, error: 'DeepL API key not configured' });
      const r = await new Promise((resolve, reject) => {
        const data = JSON.stringify({ text: [testInput], target_lang: 'ES' });
        const req2 = https.request({ hostname: 'api-free.deepl.com', path: '/v2/translate', method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `DeepL-Auth-Key ${apiKey}`, 'Content-Length': Buffer.byteLength(data) }
        }, res2 => { let b=''; res2.on('data',c=>b+=c); res2.on('end',()=>{ try{resolve(JSON.parse(b))}catch(e){reject(e)} }); });
        req2.on('error', reject); req2.write(data); req2.end();
      });
      output = r.translations?.[0]?.text || testInput;
    } else if (backend === 'libretranslate') {
      const apiUrl = cfg.translation_api_url || 'https://libretranslate.com';
      const apiKey = cfg.translation_api_key || '';
      const body = JSON.stringify({ q: testInput, source: 'en', target: lang, format: 'text', ...(apiKey ? { api_key: apiKey } : {}) });
      const u = new URL(apiUrl + '/translate');
      const lib = u.protocol === 'https:' ? https : http;
      const r = await new Promise((resolve, reject) => {
        const req2 = lib.request({ hostname: u.hostname, port: u.port || 443, path: u.pathname + '/translate',
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        }, res2 => { let b=''; res2.on('data',c=>b+=c); res2.on('end',()=>{ try{resolve(JSON.parse(b))}catch(e){reject(e)} }); });
        req2.on('error', reject); req2.write(body); req2.end();
      });
      output = r.translatedText || testInput;
    } else {
      // MyMemory
      const r = await new Promise((resolve, reject) => {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(testInput)}&langpair=en|${lang}`;
        https.get(url, res2 => { let b=''; res2.on('data',c=>b+=c); res2.on('end',()=>{ try{resolve(JSON.parse(b))}catch(e){reject(e)} }); }).on('error', reject);
      });
      output = r?.responseData?.translatedText || testInput;
    }

    res.json({ ok: true, input: testInput, output, lang, backend });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================================
// Viewer Page Templates (CRUD)
// ============================================================

router.get('/templates', requireAdmin, (req, res) => {
  // Summary list — don't ship the HTML body in the list endpoint (can be huge).
  // Include `locked` so the sidebar can show the 🔒 badge.
  const rows = db.prepare(`
    SELECT id, name, is_active, is_builtin, locked,
           LENGTH(html) AS html_length,
           created_at, updated_at
    FROM viewer_page_templates
    ORDER BY is_builtin DESC, name ASC
  `).all();
  // admin_preview: the template signed-in admins see at the show's address
  // (beta.20+, GitHub #127).
  const pv = Number(getConfig().admin_preview_template_id) || 0;
  res.json(rows.map(r => ({ ...r, admin_preview: !r.is_active && r.id === pv ? 1 : 0 })));
});

// Admin preview (v0.33.288-beta.20+, GitHub #127): { on: true } makes this
// template what signed-in admins see at the show's normal address (with an
// "Admin preview" bar), so a page can be tried during the show without
// visitors seeing it. { on: false } turns it off. One template at a time;
// never the live one.
router.post('/templates/:id/admin-preview', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT id, is_active FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  const on = !!(req.body && req.body.on);
  if (on && row.is_active) return res.status(400).json({ error: 'This page is already live, so everyone sees it.' });
  const cur = Number(getConfig().admin_preview_template_id) || 0;
  if (on) updateConfig({ admin_preview_template_id: id });
  else if (cur === id) updateConfig({ admin_preview_template_id: 0 });
  res.json({ ok: true, adminPreviewId: on ? id : (cur === id ? 0 : cur) });
});

router.get('/templates/:id', requireAdmin, (req, res) => {
  const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Template not found' });
  res.json(row);
});

router.post('/templates', requireAdmin, (req, res) => {
  const { name, html } = req.body || {};
  if (!name || !html) return res.status(400).json({ error: 'name and html required' });
  const result = db.prepare(`
    INSERT INTO viewer_page_templates (name, html, is_active, is_builtin)
    VALUES (?, ?, 0, 0)
  `).run(String(name).trim(), String(html));
  res.json({ ok: true, id: result.lastInsertRowid });
});

router.put('/templates/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { name, html, favicon_url } = req.body || {};
  const existing = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!existing) return res.status(404).json({ error: 'Template not found' });
  if (existing.locked) return res.status(423).json({ error: 'Template is locked. Unlock to edit.' });

  const updates = [];
  const params = { id, now: new Date().toISOString() };
  if (name !== undefined) { updates.push('name = @name'); params.name = String(name).trim(); }
  if (html !== undefined) { updates.push('html = @html'); params.html = String(html); }
  if (favicon_url !== undefined) {
    // Light validation — accept empty string (clears favicon), URL-ish strings,
    // or data: URLs from the file-upload path. Cap data URLs at ~200KB encoded
    // (a roomy ceiling for any reasonable favicon — even a 256x256 PNG fits)
    // to prevent someone from stuffing a large image into the field.
    const v = String(favicon_url);
    if (v.length > 200000) {
      return res.status(413).json({ error: 'Favicon too large (max ~200KB after base64 encoding).' });
    }
    updates.push('favicon_url = @favicon_url');
    params.favicon_url = v;
  }
  if (updates.length === 0) return res.json({ ok: true });

  updates.push('updated_at = @now');
  db.prepare(`UPDATE viewer_page_templates SET ${updates.join(', ')} WHERE id = @id`).run(params);
  res.json({ ok: true });
});

router.delete('/templates/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  if (row.is_builtin) return res.status(400).json({ error: "Can't delete built-in template. Duplicate and customize instead." });
  if (row.is_active) return res.status(400).json({ error: "Can't delete the active template. Activate another first." });
  if (row.locked) return res.status(423).json({ error: "Can't delete a locked template. Unlock it first." });
  db.prepare(`DELETE FROM viewer_page_templates WHERE id = ?`).run(id);
  if ((Number(getConfig().admin_preview_template_id) || 0) === id) updateConfig({ admin_preview_template_id: 0 });
  res.json({ ok: true });
});

// Toggle the lock state. Locked templates can be viewed but edits, commits,
// renames, and deletes are blocked until unlocked. This protects committed
// templates (especially purchased ones) from accidental overwrites during
// designer experimentation.
router.post('/templates/:id/toggle-lock', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  const newLocked = row.locked ? 0 : 1;
  db.prepare(`UPDATE viewer_page_templates SET locked = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(newLocked, id);
  res.json({ ok: true, locked: newLocked });
});

// ---- Server log (v0.33.249+) ----
// GET /server-log?lines=300&filter=queue  -> { lines: [...], startedAt }
// GET /server-log/download                -> the whole log as a text file
router.get('/server-log', requireAdmin, (req, res) => {
  const sl = require('../lib/server-log');
  const n = Math.max(1, Math.min(3000, parseInt(req.query.lines, 10) || 300));
  res.json({ lines: sl.recent(n, String(req.query.filter || '').slice(0, 100)), ...sl.info() });
});
router.get('/server-log/download', requireAdmin, (req, res) => {
  const sl = require('../lib/server-log');
  const cfg = getConfig();
  const pkg = require('../package.json');
  const header = [
    `ShowPilot server log`,
    `Version: ${pkg.version}`,
    `Node: ${process.version} on ${process.platform}/${process.arch}`,
    `Downloaded: ${new Date().toISOString()}  (server up since ${sl.info().startedAt})`,
    `Server time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown'}${cfg.show_timezone ? `, show time zone: ${cfg.show_timezone}` : ''}`,
    `Viewer mode: ${cfg.viewer_control_mode}, interrupt schedule: ${cfg.interrupt_schedule ? 'on' : 'off'}`,
    `Show player: ${cfg.plugin_version ? 'plugin v' + cfg.plugin_version : 'unknown'}, last seen ${cfg.plugin_last_seen_at || 'never'} (UTC)`,
    `Times in the log are UTC.`,
    '-'.repeat(60),
    '',
  ].join('\n');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="showpilot-log-${stamp}.txt"`);
  res.set('Cache-Control', 'no-store');
  res.send(header + sl.redact(sl.fullText()));
});

// ---- Send to support (from master.15; in the beta since beta.17) ----
// GET  /support/preview -> the exact report text that Send would post
// POST /support/send { message, email? } -> { ok, ref }
// Built and cleaned here (lib/support-bundle.js); sent only on Send.
function supportHosts(req) {
  const out = [req.hostname];
  for (const h of String(req.get('x-forwarded-host') || '').split(',')) out.push(h.trim().replace(/:\d+$/, ''));
  return out.filter((h) => h && h !== 'localhost' && h !== '127.0.0.1');
}
router.get('/support/preview', requireAdmin, (req, res) => {
  try {
    const text = require('../lib/support-bundle').build({ hosts: supportHosts(req) });
    res.set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send(text);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Viewer problems and refused requests/votes (lib/viewer-problems.js), as
// plain text for Settings → Debug. ?hours= 1..168 (default 24).
router.get('/viewer-problems', requireAdmin, (req, res) => {
  const h = Math.min(168, Math.max(1, parseInt(req.query.hours, 10) || 24));
  try {
    res.set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send(require('../lib/viewer-problems').summaryText(h));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Listeners' sync reports (lib/listen-reports.js), as plain text for
// Settings → Debug.
router.get('/listen-reports', requireAdmin, (req, res) => {
  try {
    res.set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send(require('../lib/listen-reports').summaryText());
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/support/send', requireAdmin, async (req, res) => {
  const { message, email } = req.body || {};
  if (!String(message || '').trim()) return res.status(400).json({ error: 'Please describe the problem.' });
  try {
    const r = await require('../lib/support-bundle').send({ message, email, hosts: supportHosts(req) });
    res.json({ ok: true, ref: r.ref });
  } catch (e) {
    console.warn('[support] sending the report failed:', e.message);
    res.status(502).json({ error: `Couldn't send the report: ${e.message}` });
  }
});

// ---- Global CSS (v0.33.249+, GitHub #36) ----
// PUT takes { css?, enabled? }. Saving new css keeps the old one as the
// "previous" version; restore swaps the two, so a restore can be undone.
const GLOBAL_CSS_MAX = 512 * 1024;
function globalCssInfo() {
  const c = getConfig();
  return { css: c.viewer_global_css || '', enabled: c.viewer_global_css_enabled === 0 ? 0 : 1, hasPrevious: !!(c.viewer_global_css_prev || '') };
}
router.get('/global-css', requireAdmin, (req, res) => res.json(globalCssInfo()));
router.put('/global-css', requireAdmin, (req, res) => {
  const b = req.body || {};
  const c = getConfig();
  const updates = {};
  if ('css' in b) {
    if (typeof b.css !== 'string') return res.status(400).json({ error: 'css must be text' });
    if (Buffer.byteLength(b.css) > GLOBAL_CSS_MAX) return res.status(400).json({ error: 'The global CSS is over 512 KB' });
    if (b.css !== (c.viewer_global_css || '')) {
      updates.viewer_global_css = b.css;
      updates.viewer_global_css_prev = c.viewer_global_css || '';
    }
  }
  if ('enabled' in b) updates.viewer_global_css_enabled = b.enabled ? 1 : 0;
  if (Object.keys(updates).length) {
    updates.viewer_global_css_rev = (Number(c.viewer_global_css_rev) || 0) + 1;
    updateConfig(updates);
  }
  res.json({ ok: true, ...globalCssInfo() });
});
router.post('/global-css/restore', requireAdmin, (req, res) => {
  const c = getConfig();
  if (!(c.viewer_global_css_prev || '')) return res.status(400).json({ error: 'There is no previous version to restore' });
  updateConfig({
    viewer_global_css: c.viewer_global_css_prev,
    viewer_global_css_prev: c.viewer_global_css || '',
    viewer_global_css_rev: (Number(c.viewer_global_css_rev) || 0) + 1,
  });
  res.json({ ok: true, ...globalCssInfo() });
});

router.post('/templates/:id/activate', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT id, name FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  const tx = db.transaction(() => {
    db.prepare(`UPDATE viewer_page_templates SET is_active = 0`).run();
    db.prepare(`UPDATE viewer_page_templates SET is_active = 1 WHERE id = ?`).run(id);
  });
  tx();
  // The page that just went live no longer needs an admin preview.
  if ((Number(getConfig().admin_preview_template_id) || 0) === id) updateConfig({ admin_preview_template_id: 0 });
  // Open viewer pages switch to the new template live (v0.33.231+).
  const io = req.app.get('io');
  if (io) io.emit('viewerTemplateChanged', { templateId: id });
  console.log(`[viewer-page] switched to "${row.name}" by ${req.user.username}`);
  res.json({ ok: true });
});

// ---- Scheduled template switches (v0.33.231+) ----
router.get('/template-schedules', requireAdmin, (req, res) => {
  res.json(require('../lib/template-schedule').list());
});
router.post('/template-schedules', requireAdmin, (req, res) => {
  const r = require('../lib/template-schedule').create(req.body);
  if (r.error) return res.status(400).json(r);
  res.json({ ok: true, id: r.id });
});
router.put('/template-schedules/:id', requireAdmin, (req, res) => {
  const r = require('../lib/template-schedule').update(Number(req.params.id), req.body);
  if (r.error) return res.status(r.status || 400).json(r);
  res.json({ ok: true });
});
router.delete('/template-schedules/:id', requireAdmin, (req, res) => {
  if (!require('../lib/template-schedule').remove(Number(req.params.id))) return res.status(404).json({ error: 'Schedule not found.' });
  res.json({ ok: true });
});
router.post('/template-schedules/:id/run-now', requireAdmin, (req, res) => {
  if (!require('../lib/template-schedule').runNow(Number(req.params.id), req.app.get('io'))) return res.status(404).json({ error: 'Schedule or template not found.' });
  res.json({ ok: true });
});

router.post('/templates/:id/duplicate', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  const newName = `${row.name} (copy)`;
  // Carry over the Visual Designer state (mode + settings/blocks) so a
  // copy of a Settings- or Blocks-mode template reopens in that mode
  // instead of falling back to Code mode.
  const result = db.prepare(`
    INSERT INTO viewer_page_templates
      (name, html, is_active, is_builtin, mode, settings_json, blocks_json, favicon_url)
    VALUES (?, ?, 0, 0, ?, ?, ?, ?)
  `).run(
    newName, row.html,
    row.mode || 'code', row.settings_json || '', row.blocks_json || '', row.favicon_url || ''
  );
  res.json({ ok: true, id: result.lastInsertRowid });
});

// ============================================================
// Visual Designer
//
// Settings & Blocks modes both generate HTML. We store the form values
// (settings_json) and block layout (blocks_json) on the template row so
// users can reopen and continue editing in those modes. The 'mode' column
// records which mode produced the current html.
//
// Live preview workflow: client PATCHes pending values to /draft, server
// re-renders draft_html and stores it. The viewer page can be loaded with
// ?preview=<id> to render against the draft instead of html. Promote draft
// to html with /commit when user clicks Save.
// ============================================================

router.get('/designer/blocks', requireAdmin, (req, res) => {
  const { listBlockTypes } = require('../lib/visual-designer');
  res.json({ blocks: listBlockTypes() });
});

router.get('/designer/defaults', requireAdmin, (req, res) => {
  const { DEFAULT_SETTINGS } = require('../lib/visual-designer');
  res.json({ settings: DEFAULT_SETTINGS });
});

// Sections editor (beta, v0.33.258-beta.1): HTML for one library block,
// with its default content, to insert into a hand-built template. Wrapped
// in one <div> (so a block made of several parts moves as one section) with
// a comment naming it, which the Sections tab shows as the section's name.
router.post('/designer/render-block', requireAdmin, (req, res) => {
  const { BLOCK_TYPES } = require('../lib/visual-designer');
  const type = String((req.body && req.body.type) || '');
  const def = Object.prototype.hasOwnProperty.call(BLOCK_TYPES, type) ? BLOCK_TYPES[type] : null;
  if (!def) return res.status(400).json({ error: 'Unknown block' });
  // Settings for the block (v0.33.268+): only the block's own settings, as
  // plain values or lists of plain values. They're kept on the wrapper so
  // the Sections tab can show the block's settings again later.
  const props = {};
  const given = (req.body && typeof req.body.props === 'object' && req.body.props) || {};
  const known = new Set([...Object.keys(def.defaultProps || {}), ...Object.keys(def.propTypes || {})]);
  const plain = (v) => v == null || ['string', 'number', 'boolean'].includes(typeof v);
  for (const [k, v] of Object.entries(given)) {
    if (!known.has(k)) continue;
    if (plain(v)) props[k] = typeof v === 'string' ? v.slice(0, 5000) : v;
    else if (Array.isArray(v) && v.length <= 100 && v.every(r => r && typeof r === 'object' && !Array.isArray(r) && Object.values(r).every(plain))) {
      props[k] = v.map(r => Object.fromEntries(Object.entries(r).slice(0, 10).map(([a, b]) => [String(a).slice(0, 40), typeof b === 'string' ? b.slice(0, 2000) : b])));
    }
  }
  let inner;
  try { inner = def.render({ ...def.defaultProps, ...props }); } catch (e) { return res.status(500).json({ error: 'Could not build that block' }); }
  const name = String(def.label || type).replace(/--+|[<>]/g, '');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  res.json({ html: '<div class="sp-added-block" data-sp-block="' + esc(type) + '" data-sp-props="' + esc(JSON.stringify(props)) + '"><!-- sp-added: ' + name + ' -->' + String(inner || '').trim() + '</div>' });
});

// PATCH a draft for the active template (or one specified by ?id=).
// Body: { mode: 'settings'|'blocks'|'code', settings, blocks, html }
// Returns the rendered draft HTML so the client can refresh the preview.
router.post('/templates/:id/draft', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  if (row.locked) return res.status(423).json({ error: 'Template is locked. Unlock to edit.' });

  const { renderSettingsTemplate, renderBlocksTemplate } = require('../lib/visual-designer');
  const { mode, settings, blocks, html } = req.body || {};
  let draftHtml = '';
  let settingsJson = '';
  let blocksJson = '';

  if (mode === 'settings') {
    draftHtml = renderSettingsTemplate(settings || {});
    settingsJson = JSON.stringify(settings || {});
  } else if (mode === 'blocks') {
    draftHtml = renderBlocksTemplate(blocks || [], settings || {});
    blocksJson = JSON.stringify(blocks || []);
    settingsJson = JSON.stringify(settings || {});
  } else {
    // 'code' mode — html is authoritative
    draftHtml = String(html || '');
  }

  const updates = ['draft_html = @draft_html', 'draft_updated_at = CURRENT_TIMESTAMP', 'mode = @mode'];
  const params = { id, draft_html: draftHtml, mode: mode || 'code' };
  if (settingsJson) { updates.push('settings_json = @settings_json'); params.settings_json = settingsJson; }
  if (blocksJson) { updates.push('blocks_json = @blocks_json'); params.blocks_json = blocksJson; }
  db.prepare(`UPDATE viewer_page_templates SET ${updates.join(', ')} WHERE id = @id`).run(params);

  res.json({ ok: true, html: draftHtml });
});

// Commit the draft as the live HTML. Clears draft fields.
router.post('/templates/:id/commit', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare(`SELECT * FROM viewer_page_templates WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ error: 'Template not found' });
  if (row.locked) return res.status(423).json({ error: 'Template is locked. Unlock to commit changes.' });
  if (!row.draft_html) return res.status(400).json({ error: 'No draft to commit' });
  db.prepare(`
    UPDATE viewer_page_templates
    SET html = draft_html,
        draft_html = '',
        draft_updated_at = NULL,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(id);
  res.json({ ok: true });
});

// Discard the current draft and return to the saved html.
router.post('/templates/:id/discard-draft', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare(`
    UPDATE viewer_page_templates
    SET draft_html = '', draft_updated_at = NULL
    WHERE id = ?
  `).run(id);
  res.json({ ok: true });
});

// ============================================================
// Cover art endpoints
// ============================================================

// Auto-fetch cover for a single sequence (MusicBrainz primary, iTunes fallback)
router.post('/sequences/:id/fetch-cover', requireAdmin, async (req, res) => {
  const seq = db.prepare(`SELECT id, name, display_name, artist FROM sequences WHERE id = ?`).get(Number(req.params.id));
  if (!seq) return res.status(404).json({ error: 'Sequence not found' });
  try {
    const { autoFetchCover, bustCoverUrl } = require('../lib/cover-art');
    const localPath = await autoFetchCover(seq);
    if (!localPath) return res.json({ ok: false, message: 'No cover found' });
    db.prepare(`UPDATE sequences SET image_url = ? WHERE id = ?`).run(localPath, seq.id);
    const io = req.app.get('io');
    if (io) io.emit('sequencesReordered'); // re-use to trigger list refresh
    res.json({ ok: true, image_url: bustCoverUrl(localPath) });
  } catch (err) {
    console.error('fetch-cover error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Auto-fetch covers for ALL sequences missing one (background job)
router.post('/sequences/fetch-all-covers', requireAdmin, async (req, res) => {
  const missing = db.prepare(`
    SELECT id, name, display_name, artist FROM sequences
    WHERE (image_url IS NULL OR image_url = '') AND visible = 1
  `).all();
  // Respond immediately and run async — don't block the request
  res.json({ ok: true, queued: missing.length });

  const { autoFetchCover } = require('../lib/cover-art');
  const update = db.prepare(`UPDATE sequences SET image_url = ? WHERE id = ?`);

  for (const seq of missing) {
    try {
      const localPath = await autoFetchCover(seq);
      if (localPath) {
        update.run(localPath, seq.id);
        console.log(`Fetched cover for: ${seq.display_name || seq.name}`);
      } else {
        console.log(`No cover found for: ${seq.display_name || seq.name}`);
      }
    } catch (e) {
      console.warn(`Cover fetch failed for ${seq.name}:`, e.message);
    }
    // Be nice to MusicBrainz — they rate-limit at 1 req/s
    await new Promise(r => setTimeout(r, 1100));
  }
  console.log(`Bulk cover fetch complete (processed ${missing.length}).`);
});

// Manual search — returns candidate covers from both sources
router.get('/cover-search', requireAdmin, async (req, res) => {
  const artist = String(req.query.artist || '').trim();
  const title = String(req.query.title || '').trim();
  if (!title) return res.status(400).json({ error: 'title required' });
  try {
    const { searchCovers } = require('../lib/cover-art');
    const candidates = await searchCovers(artist, title);
    res.json({ candidates });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Manual TRACK search — used by the per-row search modal in the Sequences
// tab. Different from /cover-search above (which takes artist+title and is
// used for the cover-only picker): this takes a single free-form query
// string and returns candidates with title, artist, AND cover. The user
// chooses one and the frontend POSTs to /sequences/:id/apply-search-result
// to write all three fields atomically.
router.get('/track-search', requireAdmin, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.status(400).json({ error: 'q required' });
  try {
    const { searchTracks } = require('../lib/cover-art');
    const results = await searchTracks(q);
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Apply a chosen search result to a sequence — atomic update of
// display_name + artist + cover. Frontend sends back the title/artist
// strings AND the coverUrl (the high-res variant from the search result),
// because the search result list is held in the browser and these are
// trivially small to round-trip.
router.post('/sequences/:id/apply-search-result', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const seq = db.prepare(`SELECT id FROM sequences WHERE id = ?`).get(id);
  if (!seq) return res.status(404).json({ error: 'Sequence not found' });
  const { title, artist, coverUrl } = req.body || {};
  if (!title) return res.status(400).json({ error: 'title required' });

  // Pull the cover file first; if it fails we don't want to leave the row
  // half-updated (new title/artist but stale cover). We're tolerant of
  // missing cover URLs — those just don't update the image.
  let localCoverPath = null;
  if (coverUrl) {
    try {
      const { downloadCover } = require('../lib/cover-art');
      localCoverPath = await downloadCover(coverUrl, id);
    } catch (err) {
      // Don't fail the whole apply over a cover problem — surface it but
      // still write the title/artist updates the user explicitly chose.
      console.warn(`[apply-search-result] cover download failed for seq ${id}:`, err.message);
    }
  }

  const updates = ['display_name = ?', 'artist = ?'];
  const params = [String(title).trim(), String(artist || '').trim()];
  if (localCoverPath) {
    updates.push('image_url = ?');
    params.push(localCoverPath);
  }
  params.push(id);
  // A renamed song in an A–Z list moves to its new spot (GitHub #112).
  const seqOrder = require('../lib/sequence-order');
  const wasAZ = seqOrder.isAlphabetical(db);
  db.prepare(`UPDATE sequences SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  seqOrder.keepAZ(db, wasAZ);

  const io = req.app.get('io');
  if (io) io.emit('sequencesReordered');

  const { bustCoverUrl } = require('../lib/cover-art');
  res.json({
    ok: true,
    image_url: localCoverPath ? bustCoverUrl(localCoverPath) : null,
    coverApplied: !!localCoverPath,
  });
});

// Set a sequence's cover from a specific URL (used by manual search modal)
router.post('/sequences/:id/cover', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const seq = db.prepare(`SELECT id FROM sequences WHERE id = ?`).get(id);
  if (!seq) return res.status(404).json({ error: 'Sequence not found' });
  const { url } = req.body || {};
  if (!url) return res.status(400).json({ error: 'url required' });
  try {
    const { downloadCover, bustCoverUrl } = require('../lib/cover-art');
    const localPath = await downloadCover(url, id);
    db.prepare(`UPDATE sequences SET image_url = ? WHERE id = ?`).run(localPath, id);
    const io = req.app.get('io');
    if (io) io.emit('sequencesReordered'); // re-use to trigger list refresh
    res.json({ ok: true, image_url: bustCoverUrl(localPath) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload a cover image from the admin's computer (v0.33.247+). Raw image
// bytes in the body; saved like downloaded covers (data/covers/<id>.jpg —
// browsers render PNG/GIF/WebP fine under that name).
router.post('/sequences/:id/cover-upload', requireAdmin,
  express.raw({ type: () => true, limit: '10mb' }),
  (req, res) => {
    const id = Number(req.params.id);
    const seq = db.prepare(`SELECT id FROM sequences WHERE id = ?`).get(id);
    if (!seq) return res.status(404).json({ error: 'Sequence not found' });
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || buf.length < 100) return res.status(400).json({ error: 'No image received' });
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const isGif = buf.slice(0, 4).toString('ascii') === 'GIF8';
    const isWebp = buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
    if (!isJpeg && !isPng && !isGif && !isWebp) {
      return res.status(400).json({ error: 'That file is not a JPEG, PNG, GIF or WebP image.' });
    }
    const fs = require('fs');
    const path = require('path');
    const { coverDir, bustCoverUrl } = require('../lib/cover-art');
    const localPath = `/covers/${id}.jpg`;
    fs.writeFileSync(path.join(coverDir(), `${id}.jpg`), buf);
    db.prepare(`UPDATE sequences SET image_url = ? WHERE id = ?`).run(localPath, id);
    const io = req.app.get('io');
    if (io) io.emit('sequencesReordered');
    res.json({ ok: true, image_url: bustCoverUrl(localPath) });
  });

// ---- Sequence list CSV export / import (v0.33.247+, lib/sequence-csv.js) ----
// GET ?format=showpilot (all fields) | rf (Remote Falcon's six columns)
router.get('/sequences/export', requireAdmin, (req, res) => {
  const { buildCsv } = require('../lib/sequence-csv');
  const format = req.query.format === 'rf' ? 'rf' : 'showpilot';
  const rows = db.prepare(`SELECT * FROM sequences ORDER BY display_order, display_name`).all();
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const csv = buildCsv(rows, format, (p) => (host ? `${proto}://${host}${p}` : p));
  const stamp = new Date().toISOString().slice(0, 10);
  const fname = format === 'rf' ? `sequences-remote-falcon-${stamp}.csv` : `sequences-showpilot-${stamp}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
  res.send('\uFEFF' + csv);
});

// POST { csv, dryRun, addMissing }. Rows match sequences by name
// (case-insensitive). Blank cells never overwrite. With addMissing, names
// ShowPilot doesn't have yet are added as inactive; the next playlist sync
// that lists them makes them active and keeps the imported details.
router.post('/sequences/import', requireAdmin, (req, res) => {
  const { readRecords } = require('../lib/sequence-csv');
  const { csv, dryRun, addMissing } = req.body || {};
  let records;
  try { records = readRecords(csv); } catch (e) { return res.status(400).json({ error: e.message }); }
  const existing = new Map(db.prepare(`SELECT id, name, badge, extra_badges, category, extra_categories FROM sequences`).all().map((r) => [r.name.toLowerCase(), r]));
  const matched = records.filter((r) => existing.has(r.name.toLowerCase()));
  const missing = records.filter((r) => !existing.has(r.name.toLowerCase()));
  if (dryRun) {
    return res.json({ ok: true, total: records.length, matched: matched.length, missing: missing.length,
      missingNames: missing.slice(0, 8).map((r) => r.name) });
  }
  const FIELDS = ['display_name', 'artist', 'image_url', 'category', 'visible', 'votable', 'jukeboxable', 'is_psa', 'cooldown', 'badge'];
  const pick = (r, cur) => {
    const u = {};
    for (const k of FIELDS) if (k in r) u[k] = r[k];
    if ('cooldown' in u) u.cooldown_minutes = 0; // the song's own cooldown now lives in `cooldown`
    // Each column replaces its own part (first / the others); the rest stays.
    if ('category' in r || 'more_categories' in r) {
      const have = songTags.categoriesOf(cur);
      Object.assign(u, categoryUpdate([r.category || have[0], ...(r.more_categories || have.slice(1))].filter(Boolean)));
    }
    if ('badge' in r || 'more_badges' in r) {
      const have = songTags.badgesOf(cur);
      Object.assign(u, songTags.badgeCols([r.badge || have[0], ...(r.more_badges || have.slice(1))]));
    }
    return u;
  };
  let updated = 0, added = 0;
  db.transaction(() => {
    for (const r of matched) {
      const u = pick(r, existing.get(r.name.toLowerCase()));
      if (!Object.keys(u).length) continue;
      const set = Object.keys(u).map((k) => `${k} = @${k}`).join(', ');
      updated += db.prepare(`UPDATE sequences SET ${set} WHERE id = @id`).run({ ...u, id: existing.get(r.name.toLowerCase()).id }).changes;
    }
    if (addMissing) {
      let order = (db.prepare(`SELECT MAX(display_order) AS m FROM sequences`).get().m || 0);
      const ins = db.prepare(`
        INSERT INTO sequences (name, display_name, artist, image_url, category, visible, votable, jukeboxable, is_psa, cooldown, badge, extra_badges, extra_categories, active, sort_order, display_order)
        VALUES (@name, @display_name, @artist, @image_url, @category, @visible, @votable, @jukeboxable, @is_psa, @cooldown, @badge, @extra_badges, @extra_categories, 0, 0, @display_order)`);
      for (const r of missing) {
        const u = pick(r);
        added += ins.run({
          name: r.name, display_name: u.display_name || r.name, artist: u.artist || null,
          image_url: u.image_url || null, category: u.category || null,
          visible: u.visible ?? 1, votable: u.votable ?? 1, jukeboxable: u.jukeboxable ?? 1,
          is_psa: u.is_psa ?? 0, cooldown: u.cooldown ?? null, badge: u.badge || null,
          extra_badges: u.extra_badges || null, extra_categories: u.extra_categories || null, display_order: ++order,
        }).changes;
      }
    }
  })();
  const io = req.app.get('io');
  if (io) io.emit('sequencesReordered');
  res.json({ ok: true, updated, added });
});

// Clear a cover (delete file + null the URL)
router.delete('/sequences/:id/cover', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const seq = db.prepare(`SELECT id, image_url FROM sequences WHERE id = ?`).get(id);
  if (!seq) return res.status(404).json({ error: 'Sequence not found' });
  if (seq.image_url && seq.image_url.startsWith('/covers/')) {
    const fs = require('fs');
    const path = require('path');
    const filePath = path.join(__dirname, '..', 'data', 'covers', `${id}.jpg`);
    try { fs.unlinkSync(filePath); } catch (e) { /* file may not exist */ }
  }
  db.prepare(`UPDATE sequences SET image_url = NULL WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// ============================================================
// Title/artist metadata scraping
// ============================================================

// Scrape one sequence's metadata (used by per-row button)
router.post('/sequences/:id/scrape-metadata', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const seq = db.prepare(`SELECT id, name FROM sequences WHERE id = ?`).get(id);
  if (!seq) return res.status(404).json({ error: 'Sequence not found' });
  try {
    const { scrapeMetadata } = require('../lib/metadata-scraper');
    const meta = await scrapeMetadata(seq.name);
    if (!meta || !meta.title) {
      return res.json({ ok: false, message: 'No metadata found' });
    }
    const seqOrder = require('../lib/sequence-order');
    const wasAZ = seqOrder.isAlphabetical(db);
    db.prepare(`UPDATE sequences SET display_name = ?, artist = ? WHERE id = ?`)
      .run(meta.title, meta.artist || null, id);
    if (seqOrder.keepAZ(db, wasAZ)) {
      const io = req.app.get('io');
      if (io) io.emit('sequencesReordered');
    }
    res.json({ ok: true, ...meta });
  } catch (err) {
    console.error('scrape-metadata error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Scrape ALL sequences (background job, returns immediately)
router.post('/sequences/scrape-all-metadata', requireAdmin, async (req, res) => {
  // Optional: include-completed flag — by default we re-scrape everything
  // (per user preference: overwrite manual edits). Pass {skipExisting: true}
  // to opt into preserve-mode.
  const skipExisting = !!(req.body && req.body.skipExisting);
  const where = skipExisting
    ? `WHERE visible = 1 AND (artist IS NULL OR artist = '')`
    : `WHERE visible = 1`;
  const rows = db.prepare(`SELECT id, name FROM sequences ${where}`).all();

  res.json({ ok: true, queued: rows.length });

  const { scrapeMetadata } = require('../lib/metadata-scraper');
  const update = db.prepare(`UPDATE sequences SET display_name = ?, artist = ? WHERE id = ?`);
  // Titles change below; an A–Z list is sorted again at the end (GitHub #112).
  const seqOrder = require('../lib/sequence-order');
  const wasAZ = seqOrder.isAlphabetical(db);
  let success = 0;
  let failed = 0;
  console.log(`[metadata] Scraping ${rows.length} sequences (skipExisting=${skipExisting})`);

  for (const row of rows) {
    try {
      const meta = await scrapeMetadata(row.name);
      if (meta && meta.title) {
        update.run(meta.title, meta.artist || null, row.id);
        success++;
        console.log(`[metadata] ${row.name} → "${meta.title}" / "${meta.artist || ''}" (${meta.source})`);
      } else {
        failed++;
      }
    } catch (e) {
      failed++;
      console.warn(`[metadata] Failed for ${row.name}:`, e.message);
    }
    // Be nice to iTunes — they don't publish a strict rate limit but we'll
    // pace ourselves at ~3/sec to stay under any reasonable threshold.
    await new Promise(r => setTimeout(r, 350));
  }

  console.log(`[metadata] Bulk scrape complete: ${success} updated, ${failed} skipped/failed`);
  if (seqOrder.keepAZ(db, wasAZ)) console.log('[metadata] the list was A-Z, sorted it again with the new titles');

  // Tell admin clients to refresh their sequence list
  const io = req.app.get('io');
  if (io) io.emit('sequencesReordered'); // reuse existing event — admin reloads list
});

// ============================================================
// Per-sequence stats report
// Returns one row per sequence with plays/votes/requests/last_played.
// Optional ?from=YYYY-MM-DD&to=YYYY-MM-DD to scope the date range.
// ============================================================
function statsSequences(req, res) {
  const from = req.query.from ? String(req.query.from) : null;
  const to = req.query.to ? String(req.query.to) : null;

  // SQL date scoping clause (days in the show's time zone)
  const { clause: dateClause, params: dateParams } = statsDateClause('played_at', from, to);

  const sequences = db.prepare(`
    SELECT id, name, display_name, artist, image_url, last_played_at
    FROM sequences ORDER BY display_order, display_name
  `).all();

  // Plays per sequence (viewer-driven only)
  const playsBySource = db.prepare(`
    SELECT sequence_name,
           SUM(CASE WHEN source = 'vote' THEN 1 ELSE 0 END) AS votes_played,
           SUM(CASE WHEN source = 'request' THEN 1 ELSE 0 END) AS requests_played,
           SUM(CASE WHEN source = 'psa' THEN 1 ELSE 0 END) AS psa_played,
           SUM(CASE WHEN source = 'schedule' THEN 1 ELSE 0 END) AS schedule_played,
           COUNT(*) AS total_played,
           MAX(played_at) AS last_played_history
    FROM play_history
    WHERE 1=1${dateClause}
    GROUP BY sequence_name
  `).all(...dateParams);

  // Build lookup for fast merge
  const playsMap = {};
  for (const row of playsBySource) playsMap[row.sequence_name] = row;

  // Total votes received per sequence. vote_log, not votes: votes only holds
  // the current round.
  const { clause: voteDateClause, params: voteParams } = statsDateClause('voted_at', from, to);
  const votesReceived = db.prepare(`
    SELECT sequence_name, COUNT(*) AS votes_received
    FROM vote_log
    WHERE 1=1${voteDateClause}
    GROUP BY sequence_name
  `).all(...voteParams);
  const votesMap = {};
  for (const row of votesReceived) votesMap[row.sequence_name] = row.votes_received;

  // Total requests received per sequence
  const { clause: reqDateClause, params: reqParams } = statsDateClause('requested_at', from, to);
  const requestsReceived = db.prepare(`
    SELECT sequence_name, COUNT(*) AS requests_received
    FROM jukebox_queue
    WHERE by_admin = 0${reqDateClause}
    GROUP BY sequence_name
  `).all(...reqParams);
  const requestsMap = {};
  for (const row of requestsReceived) requestsMap[row.sequence_name] = row.requests_received;

  const rows = sequences.map(seq => {
    const p = playsMap[seq.name] || {};
    return {
      id: seq.id,
      name: seq.name,
      display_name: seq.display_name || seq.name,
      artist: seq.artist || '',
      image_url: seq.image_url || null,
      total_played: p.total_played || 0,
      votes_played: p.votes_played || 0,
      requests_played: p.requests_played || 0,
      psa_played: p.psa_played || 0,
      schedule_played: p.schedule_played || 0,
      votes_received: votesMap[seq.name] || 0,
      requests_received: requestsMap[seq.name] || 0,
      last_played_at: p.last_played_history || seq.last_played_at,
    };
  });

  // Sort by viewer-driven plays desc by default
  rows.sort((a, b) =>
    (b.votes_played + b.requests_played) - (a.votes_played + a.requests_played)
  );

  res.json({ rows, from, to });
}
router.get('/stats/sequences', requireAdmin, statsSequences);

// The Stats tab's From/To as a UTC range for lib/stats-extra.js (same days
// as the song table).
function statsRange(from, to) {
  const tz = require('../lib/template-schedule').showTimezone();
  return {
    start: from && STATS_DATE_RE.test(from) ? statsSqlUtc(statsDayStart(from, tz)) : null,
    end: to && STATS_DATE_RE.test(to) ? statsSqlUtc(statsDayStart(to, tz, 1)) : null,
  };
}
// Stats → Listeners (lib/listen-visits.js): one night, with who's listening
// now when it's tonight. ?night=YYYY-MM-DD (none = tonight)&against=year|week|none
router.get('/stats/listening', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(require('../lib/listen-visits').night(String(req.query.night || ''), String(req.query.against || 'none')));
});
// ?span=night|month|all&night=
router.get('/stats/listening/songs', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ songs: require('../lib/listen-visits').songs(String(req.query.span || 'month'), String(req.query.night || '')) });
});
// How many requests and votes went through, and why the others didn't
// (lib/pick-outcomes.js), for the From/To range.
router.get('/stats/outcomes', requireAdmin, (req, res) => {
  const day = (v) => (v && STATS_DATE_RE.test(String(v)) ? String(v) : '');
  res.set('Cache-Control', 'no-store');
  res.json(require('../lib/pick-outcomes').summary(statsRange(day(req.query.from), day(req.query.to))));
});
// "Export all stats": a zip of CSVs for the From/To range. The song table,
// visitor charts and listener table come from the same handlers as the page
// (with the page's chart settings passed along), so the numbers match.
router.get('/stats/export.zip', requireAdmin, (req, res) => {
  const run = (handler, query) => {
    let out = null;
    let code = 200;
    handler({ query }, { status(c) { code = c; return this; }, json(d) { out = d; return this; } });
    if (code !== 200 || !out) throw new Error((out && out.error) || 'stats failed');
    return out;
  };
  try {
    const from = req.query.from && STATS_DATE_RE.test(String(req.query.from)) ? String(req.query.from) : '';
    const to = req.query.to && STATS_DATE_RE.test(String(req.query.to)) ? String(req.query.to) : '';
    const q = { from, to };
    for (const k of ['bucket', 'view', 'showFrom', 'showTo']) if (req.query[k]) q[k] = String(req.query[k]);
    const songs = run(statsSequences, { from, to });
    const audience = run(statsAudience, q);
    const L = require('../lib/listeners');
    const extra = require('../lib/stats-extra');
    // Dates as the charts resolved them (no From = first activity, no To = today).
    const files = extra.exportFiles({
      range: statsRange(from, to), from: audience.from, to: audience.to,
      songs, audience, listeners: L.byDay(from || audience.from, to || audience.to),
      outcomes: require('../lib/pick-outcomes').summary(statsRange(from, to)),
      visits: require('../lib/listen-visits').exportRows(statsRange(from, to)),
    });
    const buf = extra.zip(files);
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', `attachment; filename="showpilot-stats-${audience.from}_to_${audience.to}.zip"`);
    res.set('Cache-Control', 'no-store');
    res.send(buf);
  } catch (err) {
    console.error('[stats/export.zip] failed:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// CSV export
router.get('/stats/sequences.csv', requireAdmin, (req, res) => {
  // Reuse the sequences endpoint logic — just call ourselves internally
  // by duplicating the query. Simpler than abstracting since it's a small endpoint.
  const from = req.query.from ? String(req.query.from) : null;
  const to = req.query.to ? String(req.query.to) : null;
  const { clause: dateClause, params: dateParams } = statsDateClause('played_at', from, to);

  const sequences = db.prepare(`SELECT name, display_name, artist FROM sequences ORDER BY display_name`).all();
  const playsBySource = db.prepare(`
    SELECT sequence_name,
           SUM(CASE WHEN source = 'vote' THEN 1 ELSE 0 END) AS votes_played,
           SUM(CASE WHEN source = 'request' THEN 1 ELSE 0 END) AS requests_played,
           COUNT(*) AS total_played,
           MAX(played_at) AS last_played_history
    FROM play_history
    WHERE 1=1${dateClause}
    GROUP BY sequence_name
  `).all(...dateParams);
  const playsMap = {};
  for (const row of playsBySource) playsMap[row.sequence_name] = row;

  const csvEscape = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const lines = ['Sequence,Artist,Total Plays,Votes Played,Requests Played,Last Played'];
  for (const seq of sequences) {
    const p = playsMap[seq.name] || {};
    lines.push([
      csvEscape(seq.display_name || seq.name),
      csvEscape(seq.artist || ''),
      p.total_played || 0,
      p.votes_played || 0,
      p.requests_played || 0,
      csvEscape(p.last_played_history || ''),
    ].join(','));
  }

  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', `attachment; filename="showpilot-stats-${new Date().toISOString().slice(0,10)}.csv"`);
  res.send(lines.join('\n'));
});

// ============================================================
// Reset stats — separate endpoints for granular resets
// ============================================================
router.post('/stats/reset/play-history', requireAdmin, (req, res) => {
  db.prepare(`DELETE FROM play_history`).run();
  db.prepare(`UPDATE sequences SET last_played_at = NULL, plays_since_hidden = 0`).run();
  const io = req.app.get('io');
  if (io) io.emit('sequencesReordered');
  res.json({ ok: true });
});

router.post('/stats/reset/votes', requireAdmin, (req, res) => {
  db.prepare(`DELETE FROM votes`).run();
  db.prepare(`DELETE FROM vote_log`).run();
  require('../lib/pick-outcomes').reset('vote');
  // Reset round counter so a fresh round starts cleanly
  const cfg = getConfig();
  updateConfig({ current_voting_round: (cfg.current_voting_round || 0) + 1 });
  const io = req.app.get('io');
  if (io) io.emit('voteReset');
  res.json({ ok: true });
});

router.post('/stats/reset/queue', requireAdmin, (req, res) => {
  db.prepare(`DELETE FROM jukebox_queue`).run();
  require('../lib/pick-outcomes').reset('request');
  const io = req.app.get('io');
  if (io) io.emit('queueUpdated');
  res.json({ ok: true });
});

router.post('/stats/reset/all', requireAdmin, (req, res) => {
  db.prepare(`DELETE FROM play_history`).run();
  db.prepare(`DELETE FROM votes`).run();
  db.prepare(`DELETE FROM vote_log`).run();
  db.prepare(`DELETE FROM jukebox_queue`).run();
  require('../lib/pick-outcomes').reset();
  db.prepare(`UPDATE sequences SET last_played_at = NULL, plays_since_hidden = 0`).run();
  const cfg = getConfig();
  updateConfig({ current_voting_round: (cfg.current_voting_round || 0) + 1 });
  const io = req.app.get('io');
  if (io) {
    io.emit('sequencesReordered');
    io.emit('voteReset');
    io.emit('queueUpdated');
  }
  res.json({ ok: true });
});

// ============================================================
// Queue management — full queue with admin remove
// ============================================================
router.get('/queue', requireAdmin, (req, res) => {
  // Return the full queue: pending (handed_off_at IS NULL), in-flight (NOT NULL & played=0), and recently played
  const pending = db.prepare(`
    SELECT q.id, q.sequence_name, q.requested_at, q.viewer_token, q.handed_off_at, q.played,
           s.display_name, s.artist, s.image_url
    FROM jukebox_queue q
    LEFT JOIN sequences s ON s.name = q.sequence_name
    WHERE q.played = 0
    ORDER BY q.requested_at ASC, q.id ASC
  `).all();

  // Jukebox mode lists the last played REQUESTS. Other modes have no
  // requests, so they list the last songs played from the play history
  // (vote winners, PSAs and the show's own schedule), each with its source.
  const recentMode = getConfig().viewer_control_mode === 'JUKEBOX' ? 'requests' : 'plays';
  const recentlyPlayed = recentMode === 'requests' ? db.prepare(`
    SELECT q.id, q.sequence_name, q.requested_at, q.played_at,
           s.display_name, s.artist, s.image_url
    FROM jukebox_queue q
    LEFT JOIN sequences s ON s.name = q.sequence_name
    WHERE q.played = 1
    ORDER BY q.played_at DESC
    LIMIT 20
  `).all() : db.prepare(`
    SELECT ph.id, ph.sequence_name, ph.played_at, ph.source,
           s.display_name, s.artist, s.image_url
    FROM play_history ph
    LEFT JOIN sequences s ON s.name = ph.sequence_name
    ORDER BY ph.played_at DESC, ph.id DESC
    LIMIT 20
  `).all();

  // Songs cooling down right now (v0.33.286, GitHub #96), soonest-free
  // first, so the Queue page can show the time left and clear one.
  const cd = require('../lib/cooldown');
  const cfg = getConfig();
  const catMap = cd.categoryMap(cfg);
  const cooling = db.prepare(`
    SELECT id, name, display_name, artist, image_url, category,
           last_played_at, plays_since_hidden, cooldown_minutes, cooldown, cooldown_cleared_at
    FROM sequences
    WHERE last_played_at IS NOT NULL AND active = 1 AND is_psa = 0
  `).all();
  const cooldowns = [];
  for (const s of cooling) {
    const st = cd.status(s, cfg, catMap);
    if (!st) continue;
    cooldowns.push({
      id: s.id, sequence_name: s.name, display_name: s.display_name, artist: s.artist, image_url: s.image_url,
      unit: st.unit, left: st.left, until: st.until || null, text: cd.describe(st),
    });
  }
  cooldowns.sort((a, b) => a.left - b.left);

  res.json({ pending, recentlyPlayed, recentMode, cooldowns });
});

// Clear one song's cooldown now (v0.33.286, GitHub #96). Its next play
// starts the cooldown again as normal.
router.post('/cooldowns/:id/clear', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const r = db.prepare(`UPDATE sequences SET cooldown_cleared_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id);
  if (!r.changes) return res.status(404).json({ error: 'Song not found' });
  const io = req.app.get('io');
  if (io) { io.emit('sequencesReordered'); io.emit('queueUpdated'); }
  res.json({ ok: true });
});

// Clear every song's cooldown now (GitHub #105), like the "ShowPilot -
// Clear Cooldowns" FPP command.
router.post('/cooldowns/clear-all', requireAdmin, (req, res) => {
  const n = require('../lib/cooldown').clearAll(getConfig());
  const io = req.app.get('io');
  if (io) { io.emit('sequencesReordered'); io.emit('queueUpdated'); }
  res.json({ ok: true, cleared: n });
});

router.delete('/queue/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare(`DELETE FROM jukebox_queue WHERE id = ?`).run(id);
  const io = req.app.get('io');
  if (io) io.emit('queueUpdated');
  res.json({ ok: true });
});

// ============================================================
// Sequence snapshots — save/restore the sequences list as a named snapshot
// ============================================================

router.get('/snapshots', requireAdmin, (req, res) => {
  res.json({ snapshots: listSnapshots() });
});

router.post('/snapshots', requireAdmin, (req, res) => {
  const { name, description } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  try {
    const result = createSnapshot(String(name).trim(), description ? String(description).trim() : null);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/snapshots/:id/restore', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'invalid id' });
  try {
    const restored = restoreSnapshot(id);
    if (restored === 0) return res.status(404).json({ error: 'snapshot not found or empty' });
    res.json({ ok: true, restored });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.patch('/snapshots/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'invalid id' });
  const { name, description } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  renameSnapshot(id, String(name).trim(), description ? String(description).trim() : null);
  res.json({ ok: true });
});

router.delete('/snapshots/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'invalid id' });
  deleteSnapshot(id);
  res.json({ ok: true });
});

// ============================================================
// Geocoding — address → lat/lng via OpenStreetMap Nominatim
//
// Nominatim's usage policy requires a real User-Agent identifying the
// application + an absolute rate limit of 1 request/second. We proxy
// server-side so:
//   (1) We can set a proper User-Agent (browsers can't override it freely)
//   (2) We don't leak the admin's IP/headers to Nominatim
//   (3) We can rate-limit if needed (admin UI is not high-volume anyway)
// ============================================================
let _lastGeocodeAt = 0;
router.get('/geocode', requireAdmin, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.status(400).json({ error: 'query required' });
  if (q.length > 250) return res.status(400).json({ error: 'query too long' });

  // Simple rate limit: at most 1 geocode per second per server.
  // Nominatim's policy is strict; admins doing setup don't need more.
  const now = Date.now();
  const sinceLast = now - _lastGeocodeAt;
  if (sinceLast < 1000) {
    await new Promise(r => setTimeout(r, 1000 - sinceLast));
  }
  _lastGeocodeAt = Date.now();

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`;
    const r = await fetch(url, {
      headers: {
        // Nominatim usage policy requires an identifiable User-Agent.
        // Don't claim to be a browser.
        'User-Agent': 'ShowPilot-Admin/1.0 (https://github.com/ShowPilotFPP/ShowPilot)',
        'Accept': 'application/json',
      },
    });
    if (!r.ok) return res.status(502).json({ error: 'geocode upstream returned ' + r.status });
    const results = await r.json();
    if (!Array.isArray(results) || results.length === 0) {
      return res.json(null);
    }
    const top = results[0];
    res.json({
      lat: parseFloat(top.lat),
      lng: parseFloat(top.lon),
      displayName: top.display_name || '',
    });
  } catch (err) {
    console.error('[geocode] error:', err.message);
    res.status(500).json({ error: 'geocode failed: ' + err.message });
  }
});

// ============================================================
// QR code generator
// Returns a PNG of the viewer URL as a QR code. Generated server-side
// so no client-side QR library is needed in the admin UI.
// ============================================================
router.get('/qr-code', requireAdmin, async (req, res) => {
  const cfg = getConfig();
  const url = (cfg.public_base_url || '').trim();
  if (!url) {
    return res.status(400).json({ error: 'public_base_url not configured' });
  }
  try {
    // SVG output scales perfectly at any size — no pixelation when printed
    // or displayed on large screens. The viewBox is set by the qrcode library
    // automatically; width/height are omitted so CSS controls the display size.
    const svg = await QRCode.toString(url, {
      type: 'svg',
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    });
    // Strip the fixed width/height attrs the library adds so the SVG scales
    // freely via CSS on the client side.
    const scalable = svg.replace(/(<svg[^>]*)\s+width="[^"]*"\s+height="[^"]*"/, '$1');
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(scalable);
  } catch (err) {
    console.error('[qr-code] generation failed:', err.message);
    res.status(500).json({ error: 'QR generation failed' });
  }
});

module.exports = router;
// Expose the auth middleware so other route modules (e.g. backup) can
// reuse it without duplicating jwt-verify boilerplate. Backup needs
// admin auth on its in-app endpoints; the first-boot endpoints are
// gated separately via lib/backup.isFirstBoot().
module.exports.requireAdmin = requireAdmin;
