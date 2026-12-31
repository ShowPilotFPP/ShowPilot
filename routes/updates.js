// ============================================================
// ShowPilot — In-app updater routes (v0.33.0+)
// ============================================================
// Wraps lib/updater.js with HTTP endpoints. Auth applied at mount
// time in server.js (requireAdmin). Mounted as a sibling of the
// /api/admin/backup and /api/admin/cloudflared routers.
//
// All endpoints return 503 when the updater is unavailable (Docker
// container, demo mode) so the UI can render its own "no updates here"
// state without separately probing capabilities.

const express = require('express');
const router = express.Router();

const updater = require('../lib/updater');
const updateToken = require('../lib/update-token');
const db = require('../lib/db');
const supervisor = require('../lib/process-supervisor');
const config = require('../lib/config-loader');

router.use(express.json({ limit: '1mb' }));

// Shared response builder for both /status and /check (the only
// difference being whether the GitHub fetch is forced).
async function buildStatusResponse({ force }) {
  const current = updater.readPackageVersion();
  // On Master, releases aren't offered, so "Check now" doesn't re-ask
  // GitHub for them (v0.33.277-master.2: fewer requests toward its limit).
  const masterChannel = updater.getChannel() === 'master' && !updater.onBetaBuild(current);
  const check = await updater.checkForUpdate({ force: force && !masterChannel });
  const updateState = db.getUpdateState();
  const snapshotMeta = updater.readSnapshotMeta();

  const latestTag = check.latest && check.latest.tag;
  // Update channel (v0.33.276+). Master installs follow main and aren't
  // offered releases (a release is already on main when it's tagged).
  const channel = updater.getChannel();
  const onMaster = channel === 'master' && !updater.onBetaBuild(current);
  const updateAvailable = (latestTag && !onMaster)
    ? updater.compareVersions(latestTag, current) > 0
    : false;
  // Beta channel (v0.33.219+). A beta build can be numerically newer than
  // the latest stable, so the normal check never offers stable again —
  // returnToStable does, whenever this install runs a prerelease.
  // With a branch picked on the owner's own repo there are no channels.
  const betaCheck = updater.pickedBranch() ? { beta: null, error: null } : await updater.checkBeta({ force });
  const onBeta = updater.onBetaBuild(current);
  const masterCheck = onMaster || updater.isMasterVersion(current) ? await updater.checkMaster({ force }) : { master: null, error: null };
  // The beta channel is only offered when a beta NEWER than this install
  // exists (v0.33.222+). Betas are published only when there's something to
  // test, so most of the time there's none and the section stays hidden.
  // Also offered when this install runs a beta and the beta branch holds
  // different code under the same version number (a rebuilt beta).
  let betaAvailable = !!(betaCheck.beta && betaCheck.beta.version &&
    updater.compareVersions(betaCheck.beta.version, current) > 0);
  if (!betaAvailable && onBeta && betaCheck.beta && betaCheck.beta.version &&
      updater.compareVersions(betaCheck.beta.version, current) === 0) {
    const head = await updater.readHeadSha();
    if (head && head !== betaCheck.beta.sha) betaAvailable = true;
  }

  // The newest release's notes missing from the (cached) list: fetch them
  // directly, once, and keep them with the cached check (v0.33.261).
  const notes = check.latest && Array.isArray(check.latest.notes) ? check.latest.notes : null;
  if (updateAvailable && notes && latestTag && !notes.some(n => updater.compareVersions(n.tag, latestTag) === 0) && !check.latest._noteTried) {
    check.latest._noteTried = true;
    try {
      const n = await updater.fetchReleaseNote(latestTag);
      if (n) notes.unshift(n);
    } catch (_) { /* shown as "notes not on GitHub yet" */ }
  }
  // Master (v0.33.276+): what's new = the updates on main since this
  // install, each commit message being that update's changelog.
  const masterHead = onMaster ? await updater.readHeadSha() : null;
  const masterAvailable = !!(onMaster && masterCheck.master && masterCheck.master.head === masterHead &&
    (masterCheck.master.available || masterCheck.master.behindBy > 0));
  const commitNote = (c) => {
    const first = String(c.message).split('\n')[0];
    const v = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)\s*[—–-]/.exec(first);
    return parseReleaseNote({ tag: v ? v[1] : c.shortSha, body: c.message, url: 'https://github.com/' + updater.repoSlug() + '/commit/' + c.sha, publishedAt: c.date });
  };
  const masterNotes = masterAvailable ? (masterCheck.master.changes || []).map(commitNote)
    .filter(n => n.title || n.items.length).slice(0, 15) : null;
  // Up to date on Master (v0.33.282-master.2): the Master updates this
  // install has since the last release come first (they have no GitHub
  // Release, so the release notes alone showed the previous version), then
  // the earlier releases.
  let installedMaster = [];
  if (onMaster && !masterAvailable && updater.isMasterVersion(current) && masterHead && Array.isArray(notes)) {
    const base = notes.find(n => updater.compareVersions(n.tag, current) < 0);
    const changes = base ? await updater.changesSince(base.tag, masterHead) : null;
    installedMaster = (changes || []).map(commitNote)
      .filter(n => /-master\.\d+$/.test(n.version) && (n.title || n.items.length)).slice(0, 15);
  }
  const newList = masterNotes || (updateAvailable ? whatsNew(notes, current, latestTag)
    : installedMaster.concat(recentNotes(notes, current)));

  return {
    currentVersion: current,
    latestVersion: latestTag,
    latestRelease: check.latest ? { ...check.latest, notes: undefined, _noteTried: undefined } : null,
    // With an update waiting: what it brings. Up to date: what's in the
    // installed version, then a few earlier ones (v0.33.260).
    whatsNew: newList,
    // An update with no notes found anywhere yet (just shipped): the page says so.
    whatsNewPending: !masterNotes && updateAvailable && !newList.some(n => latestTag && updater.compareVersions(n.version, latestTag) === 0),
    whatsNewInstalled: !updateAvailable && !masterAvailable,
    updateAvailable,
    updaterAvailable: updater.isUpdaterAvailable(),
    supervisor: supervisor.detectSupervisor(),
    isDocker: supervisor.detectSupervisor() === 'docker',
    // Windows without the installer: no in-app updates.
    needsWindowsInstaller: updater.needsWindowsInstaller(),
    // The last update didn't work: { message, target, at }. Says whether it was undone.
    updateProblem: updater.lastProblem(),
    isDemoMode: !!config.demoMode,
    lastCheckAt: check.at ? new Date(check.at).toISOString() : null,
    lastCheckError: check.error || null,
    onBeta,
    channel,
    onMaster,
    updateRepo: updater.repoSlug(),
    updateRepoIsDefault: updater.repoSlug() === updater.DEFAULT_REPO,
    updateBranch: updater.pickedBranch(),        // '' = main
    updateRepoHasToken: updater.hasToken(),      // the token itself is never sent
    updateReposSaved: updateToken.saved(),       // [{ repo, branch }] with a saved token, latest first
    master: masterCheck.master,
    masterAvailable,
    masterCheckError: masterCheck.error || null,
    // A beta or Master build on the Stable channel: offer the latest
    // release to go back to (it can be numerically older).
    returnToStable: (!onMaster && updater.isPrerelease(current) && latestTag && !updateAvailable) ? latestTag : null,
    beta: betaCheck.beta,
    betaAvailable,
    betaCheckError: betaCheck.error || null,
    // GitHub's hourly limit for this network is used up until then (ISO), or null.
    githubLimitedUntil: updater.githubLimitedUntil() ? new Date(updater.githubLimitedUntil()).toISOString() : null,
    rollback: (updateState && updateState.previous_version_sha && snapshotMeta) ? {
      previousVersionTag: updateState.previous_version_tag,
      snapshotVersion: snapshotMeta.version,
      snapshotCreatedAt: snapshotMeta.createdAt,
      lastUpdateAt: updateState.last_update_at,
    } : null,
  };
}

// ------------------------------------------------------------
// GET /api/admin/updates/status
// ------------------------------------------------------------
// Returns current version, latest known version, supervisor info,
// rollback availability, and whether the updater is permitted to act
// on this deployment. The UI calls this on page load and after every
// action.
// Dashboard banner (beta.19+): is a newer ShowPilot out? Answers at once
// from the last check (see updater.notice()). Docker installs are told to
// pull the new image; demo mode never shows it.
// "What's new" (v0.33.259): the changelog of every release newer than this
// install, up to the one it would update to, newest first. Each release body
// is its changelog (title line, "- " bullets, then Source / credit lines);
// only the title and the bullets are shown.
const NOTE_SKIP = /^(source:|co-authored-by:|claude-session:|signed-off-by:|mirrored to |main only|🤖|https?:\/\/)/i;
// Links on a line of their own, also when wrapped in _( )_ or similar
// (v0.33.276: a session link was being glued onto the last bullet).
const NOTE_LINK_ONLY = /^[\s_*(\[<]*https?:\/\/\S+[\s_*)\]>]*$/i;
function parseReleaseNote(n) {
  const lines = String(n.body || '').split(/\r?\n/).map(l => l.trim());
  let title = '';
  const items = [];
  for (const l of lines) {
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(l)) break;   // footer below a rule (e.g. "Generated by …")
    if (!l || NOTE_SKIP.test(l) || NOTE_LINK_ONLY.test(l) || /^_?generated (by|with) /i.test(l)) continue;
    const bullet = /^[-*•]\s+(.*)$/.exec(l);
    if (bullet) { items.push(bullet[1]); continue; }
    if (!title) { title = l.replace(/^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?\s*[—–-]\s*/, ''); continue; }
    if (items.length) items[items.length - 1] += ' ' + l; // wrapped bullet
  }
  return { version: String(n.tag).replace(/^v/, ''), title: title.slice(0, 200), items: items.slice(0, 25).map(s => s.slice(0, 600)), url: n.url, publishedAt: n.publishedAt };
}
function whatsNew(notes, current, latest) {
  if (!Array.isArray(notes) || !latest) return [];
  return notes
    .filter(n => updater.compareVersions(n.tag, current) > 0 && updater.compareVersions(n.tag, latest) <= 0)
    .slice(0, 15)
    .map(parseReleaseNote)
    .filter(n => n.title || n.items.length);
}

// Up to date (v0.33.260): the installed version's notes and the 5 before it.
function recentNotes(notes, current) {
  if (!Array.isArray(notes) || !current) return [];
  return notes
    .filter(n => updater.compareVersions(n.tag, current) <= 0)
    .slice(0, 6)
    .map(parseReleaseNote)
    .filter(n => n.title || n.items.length);
}

router.get('/notice', (req, res) => {
  if (config.demoMode) return res.json({ notice: null });
  const n = updater.notice();
  if (!n) return res.json({ notice: null });
  res.json({ notice: { ...n, isDocker: supervisor.detectSupervisor() === 'docker', canUpdateHere: updater.isUpdaterAvailable() } });
});

// The update runs in the background (beta.66): checks first (their errors
// come back as before, so "Update anyway" still works), then it starts and
// this answers at once. The page follows it with GET /progress.
async function startUpdate(res, force, label, apply) {
  if (updater.getProgress().running) return res.status(409).json({ error: 'An update is already running.' });
  const errors = await updater.preflightChecks({ force: force === true });
  if (errors.length) return res.status(409).json({ error: 'Pre-flight checks failed', preflightErrors: errors });
  if (!updater.startInBackground(label, apply)) return res.status(409).json({ error: 'An update is already running.' });
  res.json({ ok: true, started: true, message: 'Updating…' });
}
router.get('/progress', (req, res) => { res.json(updater.getProgress()); });

router.get('/status', async (req, res) => {
  try {
    res.json(await buildStatusResponse({ force: false }));
  } catch (err) {
    console.error('[updates/status] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------------
// POST /api/admin/updates/check
// ------------------------------------------------------------
// Force a fresh GitHub API check, bypassing the in-memory cache.
// Returns the same shape as /status so the UI can refresh in one call.
router.post('/check', async (req, res) => {
  try {
    res.json(await buildStatusResponse({ force: true }));
  } catch (err) {
    console.error('[updates/check] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------------
// POST /api/admin/updates/apply
// ------------------------------------------------------------
// Applies the latest release. Body: { tag: string } — required so the
// UI can confirm what the user clicked Update on, even if a newer
// release lands between page load and click.
router.post('/apply', async (req, res) => {
  if (!updater.isUpdaterAvailable()) {
    return res.status(503).json({
      error: supervisor.detectSupervisor() === 'docker'
        ? 'In-app updates are disabled in Docker — this container is managed by its host (e.g. Watchtower).'
        : 'In-app updates are disabled.'
    });
  }

  const { tag, force } = req.body || {};
  if (!tag || typeof tag !== 'string') {
    return res.status(400).json({ error: 'tag is required' });
  }

  // Confirm the requested tag matches what we believe is latest.
  // Prevents replay-style mistakes where a stale browser tab clicks
  // an old tag after newer releases have shipped.
  const check = await updater.checkForUpdate({ force: false });
  if (!check.latest || check.latest.tag !== tag) {
    return res.status(409).json({
      error: 'Tag does not match the latest release; please refresh.',
      requestedTag: tag,
      latestTag: check.latest && check.latest.tag,
    });
  }

  await startUpdate(res, force, 'apply update to ' + tag, () => updater.applyUpdate(tag, { force: force === true, skipPreflight: true }));
});

// ------------------------------------------------------------
// POST /api/admin/updates/apply-beta  (v0.33.219+)
// ------------------------------------------------------------
// Installs the latest beta build — debugging and testing only. Body:
// { sha: string, acknowledged: true, force?: boolean }. `acknowledged`
// must be sent explicitly (the UI's "I understand" box), and the sha must
// still be the tip of the beta branch.
// ------------------------------------------------------------
// Update channel (v0.33.276+): { channel: 'stable' | 'master' }
// ------------------------------------------------------------
// ------------------------------------------------------------
// Update source (v0.33.277): { repo: 'owner/repo' | GitHub URL | '', branch?, token? }
// ------------------------------------------------------------
// '' (or ShowPilot's own) goes back to ShowPilot; the token and branch stay
// saved for next time (lib/update-token.js). Otherwise it must be a copy of ShowPilot, checked here before
// saving. branch: blank = main. token: a GitHub token that can read the repo,
// for a private one; blank keeps the one already saved for this repo.
router.post('/repo', async (req, res) => {
  const body = req.body || {};
  const raw = String(body.repo || '').trim();
  let slug = '', branch = '', token = null;
  if (raw) {
    slug = updater.normalizeRepo(raw);
    if (!slug) return res.status(400).json({ error: 'Enter the repo as account/repo, like ShowPilotFPP/ShowPilot, or paste its github.com address (with nothing after the repo name).' });
    if (slug.toLowerCase() === updater.DEFAULT_REPO.toLowerCase()) slug = '';
  }
  if (slug) {
    branch = String(body.branch || '').trim();
    if (branch && !updater.BRANCH_RE.test(branch)) return res.status(400).json({ error: "That isn't a valid branch name." });
    if (String(body.token || '').trim()) {
      token = updateToken.clean(body.token);
      if (!token) return res.status(400).json({ error: "That doesn't look like a GitHub token. It starts with github_pat_ or ghp_." });
    } else token = updateToken.get(slug);
    const get = (p) => updater.ghGetJson('https://api.github.com/repos/' + slug + p, { auth: token }).catch(() => ({ status: 0, body: null }));
    const cantReach = (r) => res.status(502).json({ error: r.rateLimited
      ? "GitHub's hourly limit for this network is used up. Try again later."
      : 'Could not reach GitHub to check ' + slug + ' (HTTP ' + r.status + '). Try again.' });

    const repo = await get('');
    if (repo.status === 401) return res.status(400).json({ error: "GitHub didn't accept that token. Check that all of it was copied and that it hasn't expired." });
    if (repo.status === 404) {
      return res.status(400).json({ error: token
        ? "That token can't see " + slug + '. Check the name, and that the token was given access to that repo.'
        : 'GitHub has no public repo called ' + slug + ". If it's private, add a GitHub token below." });
    }
    if (repo.status !== 200) return cantReach(repo);
    const ref = branch || 'main';
    const b = await get('/branches/' + encodeURIComponent(ref));
    if (b.status === 404) return res.status(400).json({ error: slug + ' has no branch called ' + ref + '.' });
    if (b.status === 403 && token && !b.rateLimited) return res.status(400).json({ error: "That token can't read the code in " + slug + '. Give it the Contents permission (read-only).' });
    if (b.status !== 200) return cantReach(b);
    const pkg = await updater.packageJson(slug, ref, token).catch(() => ({ status: 0 }));
    if (!(pkg.status === 200 && pkg.body && pkg.body.name === 'showpilot')) {
      return res.status(400).json({ error: slug + " doesn't look like a copy of ShowPilot (its package.json isn't ShowPilot's)." });
    }
  }
  try { if (token) updateToken.save(slug, token, branch || 'main'); } catch (e) {
    return res.status(500).json({ error: 'Could not save the token: ' + e.message });
  }
  // Always a named branch, so an install on a beta build follows it too.
  db.updateConfig({ update_repo: slug, update_branch: slug ? (branch || 'main') : '' });
  updater.resetChecks();
  res.json(await buildStatusResponse({ force: true }));
});

// A repo's branches, for the dropdown: { repo, token? }. token: one that was
// just typed; otherwise the saved one, if there is one. Nothing is saved.
router.post('/repo/branches', async (req, res) => {
  const body = req.body || {}, slug = updater.normalizeRepo(String(body.repo || '').trim());
  if (!slug || slug.toLowerCase() === updater.DEFAULT_REPO.toLowerCase()) return res.json({ branches: [] });
  const token = updateToken.clean(body.token) || updateToken.get(slug);
  const names = [];
  for (let page = 1; page <= 10; page++) {
    const r = await updater.ghGetJson('https://api.github.com/repos/' + slug + '/branches?per_page=100&page=' + page, { auth: token }).catch(() => ({ status: 0, body: null }));
    if (r.status !== 200 || !Array.isArray(r.body)) {
      if (names.length) break;
      return res.json({ branches: [], error: r.rateLimited ? "GitHub's hourly limit for this network is used up, so type the branch."
        : r.status === 401 ? "GitHub didn't accept that token."
        : r.status === 404 ? (token ? "That token can't see " + slug + '.' : 'No public repo called ' + slug + ". If it's private, add a GitHub token below.")
        : r.status === 403 ? "That token can't read the code in " + slug + '. Give it the Contents permission (read-only).'
        : "Couldn't get the branches from GitHub, so type the branch." });
    }
    names.push(...r.body.map((b) => String(b && b.name)).filter((n) => updater.BRANCH_RE.test(n)));
    if (r.body.length < 100) break;
  }
  const first = (n) => (n === 'main' ? 0 : n === 'beta' ? 1 : 2);
  res.json({ repo: slug, branches: names.sort((a, b) => first(a) - first(b) || a.localeCompare(b)) });
});

// Forget a repo's saved GitHub token: { repo } (without it, the update
// source's). A private update source can't be read after this.
router.delete('/repo/token', async (req, res) => {
  const slug = updater.normalizeRepo(String((req.body && req.body.repo) || '').trim()) || updater.repoSlug();
  try { updateToken.remove(slug); } catch (e) { return res.status(500).json({ error: 'Could not remove the token: ' + e.message }); }
  updater.resetChecks();
  res.json(await buildStatusResponse({ force: true }));
});

router.post('/channel', async (req, res) => {
  const ch = req.body && req.body.channel;
  if (ch !== 'stable' && ch !== 'master') return res.status(400).json({ error: 'channel must be stable or master' });
  db.updateConfig({ update_channel: ch });
  res.json(await buildStatusResponse({ force: true }));
});

// ------------------------------------------------------------
// POST /api/admin/updates/apply-master  (v0.33.276+)
// ------------------------------------------------------------
// Installs the tip of main on a Master-channel install. Body:
// { sha: string, force?: boolean }; the sha must still be the tip of main.
router.post('/apply-master', async (req, res) => {
  if (!updater.isUpdaterAvailable()) {
    return res.status(503).json({
      error: supervisor.detectSupervisor() === 'docker'
        ? 'In-app updates are disabled in Docker. For the Master channel, run the :master image instead.'
        : 'In-app updates are disabled.'
    });
  }
  if (updater.getChannel() !== 'master') return res.status(409).json({ error: 'Switch to the Master channel first.' });
  const { sha, force } = req.body || {};
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) return res.status(400).json({ error: 'sha is required' });
  const check = await updater.checkMaster({ force: true });
  if (!check.master || check.master.sha !== sha) {
    return res.status(409).json({ error: 'Master changed since this page loaded; please refresh.', latestSha: check.master && check.master.sha });
  }
  const head = await updater.readHeadSha();
  if (head && head === sha) return res.status(409).json({ error: 'This server is already on the latest Master update.' });
  await startUpdate(res, force, 'apply master ' + sha.slice(0, 7), () => updater.applyMasterUpdate(sha, { force: force === true, skipPreflight: true }));
});

router.post('/apply-beta', async (req, res) => {
  if (!updater.isUpdaterAvailable()) {
    return res.status(503).json({
      error: supervisor.detectSupervisor() === 'docker'
        ? 'In-app updates are disabled in Docker. To test a beta, run the :beta image instead.'
        : 'In-app updates are disabled.'
    });
  }
  const { sha, acknowledged, force } = req.body || {};
  if (acknowledged !== true) {
    return res.status(400).json({ error: 'Beta builds are for debugging and testing only; acknowledgement is required.' });
  }
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    return res.status(400).json({ error: 'sha is required' });
  }
  const check = await updater.checkBeta({ force: true });
  if (!check.beta || check.beta.sha !== sha) {
    return res.status(409).json({ error: 'The beta build changed since this page loaded; please refresh.', latestSha: check.beta && check.beta.sha });
  }
  const installed = updater.readPackageVersion();
  const cmp = check.beta.version ? updater.compareVersions(check.beta.version, installed) : -1;
  let allowed = cmp > 0;
  if (!allowed && cmp === 0 && updater.isPrerelease(installed)) {
    const head = await updater.readHeadSha();
    allowed = !!(head && head !== check.beta.sha);   // same version, rebuilt beta
  }
  if (!allowed) {
    return res.status(409).json({ error: 'No beta newer than this version is available.' });
  }
  await startUpdate(res, force, 'apply beta ' + sha.slice(0, 7), () => updater.applyBetaUpdate(sha, { force: force === true, skipPreflight: true }));
});

// ------------------------------------------------------------
// POST /api/admin/updates/rollback
// ------------------------------------------------------------
// Reverts to the previous version. No body required — there's only
// ever one previous version on disk.
router.post('/rollback', async (req, res) => {
  if (!updater.isUpdaterAvailable()) {
    return res.status(503).json({ error: 'Rollback is disabled in this deployment.' });
  }

  try {
    const result = await updater.applyRollback();
    res.json({
      ok: true,
      message: `Rolled back to ${result.rolledBackTo}. Restarting now…`,
      rolledBackTo: result.rolledBackTo,
    });
    updater.scheduleCleanExit('rollback to ' + result.rolledBackTo);
  } catch (err) {
    console.error('[updates/rollback] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
