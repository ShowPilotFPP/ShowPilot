# ShowPilot install counter (+ app show directory)

A small Node app that counts how many ShowPilot installs are running, by
version and update channel, plus an opt-in map of where shows are.
ShowPilot-Lite is retired: its check-ins are answered and dropped, and its
old records are removed when the counter starts.
It also hosts the ShowPilot phone app's **nearby-shows directory** (see
below), which is separate and opt-in.
It is **not** part of the ShowPilot app; installs only send a once-a-day
check-in to it. It's meant to run on any small Linux box behind a
Cloudflare Tunnel.

## What an install sends

```json
{ "id": "random-uuid", "product": "showpilot", "version": "0.33.266", "location": "off", "platform": "linux" }
```

- `platform` (from v0.33.290-beta) is `windows`, `macos`, `linux` or `docker`,
  and nothing more exact. Anything in a Docker container is `docker`. Installs
  on older versions don't send it and count as "Not reported yet".
- `id` is random and made on the install the first time; it identifies nothing.
- `location` is the owner's choice in **Settings → General → Install count**:
  `off` (default), `country`, `region` (state/province) or `city` (town).
- The install never sends a location. When the owner opted in, the counter
  reads Cloudflare's visitor-location headers and keeps only the level they
  picked. Town positions are rounded to about 10 km.
- The counter stores a SHA-256 hash of the ID, never the IP address, and
  replies with an empty `204`. Nothing is sent back to the install.
- Installs that stop checking in are deleted after about 13 months.

## Setup

```bash
git clone --depth 1 https://github.com/ShowPilotFPP/ShowPilot.git /opt/showpilot-src
cp -r /opt/showpilot-src/tools/install-counter /opt/showpilot-install-counter
cd /opt/showpilot-install-counter
npm install --omit=dev
pm2 start server.js --name showpilot-install-counter
pm2 save
```

It listens on `127.0.0.1:3040` (change with `PORT` / `HOST`). Data lives in
`./data/installs.db` (change with `DATA_DIR`).

Then in Cloudflare:

1. **Tunnel:** add a public hostname for the domain the app points at (see
   `DEFAULT_URL` in `lib/install-count.js`) → `http://localhost:3040`.
2. **Town and state for the map:** on that domain's zone, turn on
   **Rules → Settings → Managed Transforms → Add visitor location headers**.
   Without it only countries show on the map.

Optional: make the stats page private by starting it with `STATS_KEY=yourkey`
and opening `/?key=yourkey`.

Directory admin page (`/admin`): add a user on the server, in this folder:
`node admin-user.js add <username>` (asks for a password, at least 10
characters). `node admin-user.js list` and `node admin-user.js remove <name>`
manage users. The page and its API stay off (404) until a user exists.

## Support reports (logs.showpilot.dev)

"Send to support" in ShowPilot (Settings → Debug) and the FPP plugin posts a
report here. The report is built and cleaned on the sender's own server
(tokens, passwords, IP addresses, web addresses, the show's name and location
are taken out, and the owner can read it before sending). This app stores it
as received, with the time and no IP address, until an admin deletes it.
Read, download and delete them in the **Support reports** section of
`/admin`.

Setup: in the Cloudflare tunnel, add a public hostname `logs.showpilot.dev`
→ `http://localhost:3040` (same app). On that hostname only
`POST /api/support` answers; everything else is a 404. Use another name with
`SUPPORT_HOST=...`.

Limits: 2 MB per report, 5 reports an hour per sender (a hash of the
Cloudflare client IP, kept in memory for an hour, never stored), 120 an hour
in total.

## Endpoints

| Path | What |
|---|---|
| `POST /ping` | Check-in from an install (204, no body) |
| `GET /` | Stats page: total, platforms, update channels, up to date, versions, trend, map and places |
| `GET /api/stats` | The same numbers as JSON |
| `GET /api/live` | Live updates for the stats page (Server-Sent Events; pushes new numbers whenever an install checks in) |
| `GET /news.json` | News from ShowPilot: the messages showing now |
| `GET /api/admin/news`, `POST /api/admin/news/save` `end` `delete` | Admin: news messages |
| `POST /api/shows/checkin` | Listed show's once-a-minute check-in (directory) |
| `POST /api/shows/remove` | Show whose owner turned listing off (directory) |
| `GET /api/shows/nearby?lat=&lng=&radius_mi=` | Phone app: listed shows near a point (directory) |
| `GET /api/shows/directory?lat=&lng=&radius_mi=` | Phone app: Directory of Shows map (directory) |
| `GET /admin` | Directory admin page (sign in with a user from `admin-user.js`) |
| `POST /api/admin/login` `logout` `password`, `GET /api/admin/me` | Admin sign-in |
| `GET /api/admin/directory` | Admin: every show, refused check-ins, blocked shows |
| `POST /api/admin/directory/check` `remove` `block` `unblock` `dismiss` | Admin actions, body `{ "idHash": "…" }` (`block` also takes `reason`) |
| `POST /api/support` | Support report from ShowPilot or the plugin: `{ product, version, email?, message, bundle }` → `{ ok, ref }` |
| `GET /api/admin/support`, `GET /api/admin/support/:ref`, `GET /api/admin/support/:ref/download`, `POST /api/admin/support/delete` | Admin: list, read (marks read), download, delete (`{ "ref": "SP-…" }`) |

"Running" means checked in within the last 30 days. Daily totals are saved
for the trend line (all installs, and since v0.33.287-master.13 those on
Master).

The update channel comes from the version alone (`-master.N` = Master,
`-beta.N` = Beta, otherwise Stable); nothing extra is sent. "Up to date"
counts installs on the newest version seen on their channel.

## Map library

`public/jsvectormap.min.*` and `public/world.js` are jsvectormap 1.7.0
(MIT, see `public/LICENSE-jsvectormap`).

## ShowPilot app directory

Only shows whose owner turns on **Settings → Interaction Safeguards → List
my show in the ShowPilot app** check in here (once a minute). Code:
`directory.js`.

**What a listed show sends:** its install ID (we keep a hash), product,
version, name, town, public `viewerUrl` / `apiBaseUrl`, location, whether
it's rounded (`fuzzed`), `live`, `hasAudio`, `nowPlaying`. (Older installs
also send a `radiusMi`; it's ignored.) The location is rounded to about a
mile **on the show** unless its owner turned rounding off, so the exact spot
never reaches the directory.

**Ownership check:** before listing (and again daily, or when the address
changes) the directory fetches `<apiBaseUrl>/api/public/show-info` and
requires its `listingId` to match the one derived from the install ID. That
stops anyone listing a site that isn't theirs, and proves phones can reach
it. Only public `https://` addresses are fetched (private and local
addresses are refused after DNS lookup).

**`GET /api/shows/nearby`** answers:

```json
{ "shows": [ { "id": "…", "name": "…", "viewerUrl": "https://…/", "apiBaseUrl": "https://…",
  "lat": 36.1, "lng": -94.1, "distanceMi": 0.4, "town": "…",
  "live": true, "hasAudio": true, "nowPlaying": "…" } ] }
```

- **Listing distance is fixed, the same for every show** (not a setting):
  a phone sees a show within 1 mile of it (`LISTING_RADIUS_MI`). For a
  rounded location the directory adds 0.75 mile (`FUZZ_SLACK_MI`, the
  farthest the rounded point can be from the real spot), so a phone at the
  show always sees it. `radius_mi` from the app can only narrow that.
- Live shows first, then nearest. At most 50.
- `live` is false once a show hasn't checked in for 2.5 minutes; a show that
  hasn't checked in for a day drops out; after 30 days it is deleted.
- The phone's `lat`/`lng` are used to answer the request and never stored.

`GET /api/shows/directory?lat=&lng=&radius_mi=` — the app's **Directory of
Shows** (map + list). Every listed show within the distance the user picked:
1–100 miles, default 25 (the app converts km). Nearest first, at most 200.
Each show adds `address` (owner-entered, may be empty) and `fuzzed` (true =
the pin is rounded to about a mile because there's no address). The app shows
a Navigate button only when `address` is set. `/nearby` results carry
`address` and `fuzzed` too.

Check-ins: the 20-second rate limit only applies to the unchanged heartbeat;
a check-in that changes a listed detail (name, town, address, location,
address of the show, phone audio) goes through at once, so an owner's edit
shows up straight away.

**Routing:** nothing extra. The directory is served on the counter's own
public hostname (the one in `DEFAULT_URL` of `lib/install-count.js`), so the
app calls `https://<counter host>/api/shows/nearby` and listed shows check in
to `https://<counter host>/api/shows/…` (`DEFAULT_URL` in
`lib/app-listing.js`; override with `appDirectoryUrl` in config.js or
`SHOWPILOT_APP_DIRECTORY_URL`).

Testing only: `VERIFY_REWRITE_TO=http://127.0.0.1:3100` sends the ownership
check to a local server instead of the show's real address.

## Directory admin

`/admin`, signed in with a username and password (`admin-user.js`). The
session is an HttpOnly cookie for 14 days; 5 wrong passwords for a username
in 15 minutes lock that username for a while.

The page opens with how many shows are in the app and whether anything needs
attention, then has six tabs (each has its own address, e.g. `/admin#support`):

- **Shows:** a map, a search box, and one line per show that opens for its
  details and actions. States: *Playing now*, *Ready, not playing* (checking in),
  *Gone quiet* (2.5 min to 1 day without a check-in: still in the app, shown as
  not live), *Out of the app* (quiet over a day; deleted after 30 days).
- **Needs attention:** shows that were turned away, with the reason in plain
  words and what the owner should do (`explain()` in `admin/index.html` matches
  the refusal texts in `directory.js`: change both together), and listed shows
  that went quiet or whose daily address check is failing. A refusal clears when
  that show's check-in works. A refused install whose web address already
  belongs to a listed show goes under *Copies* and isn't counted as needing
  attention (usually a test install restored from the show's backup).
- **Blocked:** hidden from the app; check-ins get `403` and the owner's ShowPilot
  shows "Not listed: this show was removed…". **Unblock** puts it straight back.
- **Support reports:** read, copy, download, delete.
- **News:** write, edit, stop or delete a message for the Dashboard of every
  ShowPilot from 0.33.290-beta.89 on (`news.js`). It can be limited to some
  platforms, end on a day, and have one https:// button. Installs read
  `GET /news.json` about every 5 minutes while someone has the admin open; those
  requests aren't logged or counted. Anyone who can sign in here can post to
  every install, so keep the admin users few and their passwords strong.
- **See what a phone sees:** runs `/nearby` and `/directory` for any point, or for
  a show with *See it as a phone does*.

**Test this show** runs live against the show: its `show-info` and listing ID, the
viewer page, and `/api/now-playing-audio` at its pin. Passing re-verifies the
listing. **Remove** takes a show out now; if its owner still has listing on, it
comes back on its next check-in (about a minute).
