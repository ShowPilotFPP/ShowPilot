# ShowPilot help (every page in one file)

All of ShowPilot's in-app help, for version 0.33.293-beta.1. Give this file to an AI assistant to ask it how to do something in ShowPilot. It is built from `public/admin/help/` by `node tools/build-help.js`; don't edit it by hand.

## Contents

- **Start here**: [Getting started](#help-getting-started), [How ShowPilot works](#help-how-it-works), [Signing in](#help-signing-in)
- **Show control**: [Dashboard](#help-dashboard), [FPP Monitor](#help-fpp-monitor), [Sequences](#help-sequences), [PSAs](#help-psas), [Triggers](#help-triggers), [Lyrics](#help-lyrics), [Queue](#help-queue), [Messages](#help-messages), [Visitors](#help-visitors), [Stats](#help-stats)
- **Viewer page**: [Template Editor](#help-viewer-editor), [Help & FAQ](#help-viewer-help-faq), [Page Effects](#help-viewer-effects), [Listen-on-Phone](#help-viewer-phone), [Scheduled Switches](#help-viewer-schedule), [Global CSS](#help-viewer-globalcss), [Translation](#help-viewer-translation), [Show Display](#help-settings-show-display), [Virtual Show](#help-virtual-show)
- **Settings**: [General](#help-settings-general), [Jukebox](#help-settings-jukebox), [Voting](#help-settings-voting), [Race](#help-settings-race), [Show Buttons](#help-settings-show-buttons), [Audio](#help-settings-audio), [Install as App](#help-settings-app), [ShowPilot App](#help-settings-showpilot-app), [Interaction Safeguards](#help-settings-safeguards), [Public Access](#help-settings-public-access), [Backup & Restore](#help-settings-backup), [Cockpit settings](#help-settings-cockpit), [Home Assistant](#help-settings-home-assistant), [Updates](#help-settings-updates), [Debug](#help-settings-debug)
- **Player, tools & users**: [Plugin](#help-plugin), [Audio Normalizer](#help-tools-normalizer), [Announcements](#help-tools-announcer), [Users](#help-users)
- **Guides**: [Phone audio, start to finish](#help-phone-audio), [Connecting your show player](#help-fpp-plugin), [Viewer page templates](#help-templates), [Cockpit (tablet remote)](#help-cockpit), [Troubleshooting](#help-troubleshooting)

---

<a id="help-getting-started"></a>
## Getting started

_From first sign-in to a live viewer page._

This page takes you from your first sign-in to a live viewer page that people can vote or request songs on. Each step is short and links to the page with the details. For how the pieces fit together, see [How ShowPilot works](#help-how-it-works).

> **Tip:** Press **F1** (or the **?** button) on any admin page to open help for that page.

A brand-new ShowPilot opens a **setup wizard** that does all of this with you, one step at a time. Everything saves as you go, and **Finish later** leaves a reminder on the Dashboard. To open it again, go to **Plugin** and press **Open the setup wizard**. The steps below are the same thing by hand.

### 1. Sign in

Open the admin in your browser and sign in. A brand-new ShowPilot has one account: username **admin**, password **admin**. The setup wizard starts by having you pick your own username and password.

Moving from another ShowPilot? On a brand-new install the sign-in page also offers to restore a previous backup, so you don't have to set everything up again. See [Signing in](#help-signing-in).

### 2. Name your show

Go to **Settings › General** and fill in **Show name**. It becomes the browser tab title on your viewer page (unless your template sets its own) and is used as a friendly name in a few other places.

### 3. Connect your show player

ShowPilot doesn't play anything itself. Your show player (Falcon Player, FPP) runs the show, and the ShowPilot plugin on it talks to ShowPilot.

1. Install the ShowPilot plugin in FPP (**Content Setup › Plugin Manager**, search for **ShowPilot**), open **Content Setup › ShowPilot** there and press **Find ShowPilot**, then **Connect**.
2. ShowPilot shows the same 4-digit number as FPP. Press **Approve**.
3. Back in FPP, pick your playlist and press **Send songs to ShowPilot**. In ShowPilot, the plugin status at the bottom of the menu changes to **plugin online**.

Treat the show token like a password: anyone who has it can control your show. Full steps are in [Connecting your show player](#help-fpp-plugin).

### 4. Check your sequences

Once connected, the plugin sends ShowPilot the songs in your FPP playlist, and they appear on the **Sequences** page. Songs that drop out of the playlist later are kept but marked inactive and hidden from viewers.

On the Sequences page you can:

- give each song a friendly **Display Name** and **Artist** (or try **Auto-Fill Song Info**),
- add cover art with **Fetch Covers**,
- choose which songs viewers see and can pick with the **Visible**, **Vote** and **Jukebox** switches,
- mark announcements as **PSA**, so they play between songs and never appear in the list.

You can also add a song by hand under **Add Sequence**, using the name exactly as it appears on your show player. See [Sequences](#help-sequences).

### 5. Pick a viewer page template

The viewer page is what your audience sees on their phones. Its look comes from a template.

1. Open **Viewer Page › Template Editor**.
2. Choose a template from the **Templates** list.
3. Click **Set Active**.

Click **Show** in the top bar to open your viewer page in a new tab and check it. You can edit any template or start one with **+ New**. See [Viewer page templates](#help-templates) and [Template Editor](#help-viewer-editor).

### 6. Choose how viewers take part

ShowPilot has four ways for viewers to interact, called modes:

| Mode | What viewers do |
| --- | --- |
| **Voting** | Vote for the next song; the most votes wins. |
| **Jukebox** | Request songs, which play in order. |
| **Race** | Tap their favorite song as fast as they can; the leader wins. |
| **Listen only** | See what's playing and listen on their phones, but not vote or request. |

Pick one with **Mode** in the top bar or on the [Dashboard](#help-dashboard). Fine-tune each mode under [Settings › Voting](#help-settings-voting), [Settings › Jukebox](#help-settings-jukebox) or [Settings › Race](#help-settings-race).

> **Tip:** If your page is reachable from the internet, set up [Interaction Safeguards](#help-settings-safeguards) so only people near your show can vote or request.

### 7. Turn viewers on

Flip the **Viewer control** switch in the top bar (or on the Dashboard) to on. Your viewer page now accepts votes, requests or taps, and ShowPilot starts telling your show player what to play next. Turn it off at the end of the night; your show keeps running on its own schedule.

### 8. Tell people where to find you

- The **Viewer QR Code** on the Dashboard gives visitors a code to scan. It appears once you've entered your **Public web address** in [Settings › General](#help-settings-general).
- To let visitors hear the music on their phones, follow [Phone audio, start to finish](#help-phone-audio).

If something isn't working, see [Troubleshooting](#help-troubleshooting).

---

<a id="help-how-it-works"></a>
## How ShowPilot works

_Viewer control modes, the queue, and how the show player and ShowPilot talk._

ShowPilot sits between your audience and your show player. Viewers use a web page on their phones; ShowPilot collects their votes and requests and tells your show player (Falcon Player, through the ShowPilot plugin) what to play next. This page explains the moving parts.

### The three pieces

- **Your show player** (FPP) runs the lights and music, following its own playlist and schedule, just as it would without ShowPilot.
- **The ShowPilot plugin** runs on the show player. It keeps ShowPilot informed and asks it what viewers want.
- **ShowPilot** hosts the viewer page and this admin, keeps the votes and the request queue, and decides what plays next.

### How the show player and ShowPilot talk

The plugin checks in with ShowPilot regularly and proves who it is with your **Show Token** from the [Plugin](#help-plugin) page.

The plugin:

- **Sends your playlist.** When it syncs, the songs in your FPP playlist appear on the [Sequences](#help-sequences) page. Songs no longer in the playlist become inactive: kept with all their details, but hidden from viewers.
- **Reports what's playing**, what's scheduled next, and the exact position in the song, about twice a second while music plays. That's what drives **Now playing**, **Up next** and phone audio sync.
- **Asks what to play next.** ShowPilot answers with the vote winner, the next request, the race winner or a PSA, depending on the mode. The plugin hands that song to FPP; afterwards FPP returns to its own schedule.

The admin shows **plugin online** while ShowPilot has heard from the plugin within the last minute, and **plugin offline** otherwise. Setup is covered in [Connecting your show player](#help-fpp-plugin).

### Viewer control and modes

**Viewer control** is the master switch. While it's off, ShowPilot only watches: it shows what's playing but never tells the show player what to do, and viewers can watch but not vote or request. Turning it back on returns to the mode you used last.

| Mode | What viewers do | What gets played |
| --- | --- | --- |
| **Voting** | Each viewer gets one vote per round. | The song with the most votes plays next. A new round starts when that song begins. |
| **Jukebox** | Viewers request songs. | Requests play in the order they arrived. |
| **Race** | Viewers tap a song as fast as they can. | The leader wins when the race ends and plays next, or straight away if you allow interrupting. |
| **Listen only** | Viewers see what's playing and can listen on their phones. | Nothing new is added. Requests already in the queue still play. |

When nobody votes or requests, your show simply follows its own schedule.

#### Voting ties

If two songs are tied for the lead, ShowPilot can run a short tiebreak where viewers vote again between just those songs. If there is still no winner when time runs out, the votes are cleared and the show plays its scheduled song. See [Settings › Voting](#help-settings-voting).

#### Race

A race ends on a timer, when the current song ends, or when a song reaches a set number of taps, depending on your settings. See [Settings › Race](#help-settings-race).

### The queue

In Jukebox mode, every request goes into the queue. ShowPilot hands requests to the show player **one at a time**: the next one is only handed over once the previous one has started playing, so nothing is skipped or lost. A request that has been handed over shows as **Sent to the show player**.

To keep the queue tidy:

- a request that was never handed over is dropped after 2 hours,
- a handed-over request that never starts is dropped after 5 minutes.

You can watch and edit the queue on the [Queue](#help-queue) page or the [Dashboard](#help-dashboard).

### PSAs and cooldowns

- **PSAs** are announcement sequences. ShowPilot slips one in between songs after a set number of viewer interactions or songs. This only happens while viewers can take part: not when viewer control is off or in Listen only. PSAs are never listed for viewers.
- **Cooldowns** stop a song from being picked again too soon after it plays. A viewer who tries is told the song was recently played and to pick another.

### What viewers see

Viewers open your ShowPilot address (or scan your QR code) and get the active template from [Viewer Page › Template Editor](#help-viewer-editor). The page updates live and shows:

- what's playing and what's up next,
- the song list, with voting, request or race buttons depending on the mode,
- the request queue or vote counts, if your template includes them,
- a **Listen** button for phone audio, if it's turned on (see [Phone audio, start to finish](#help-phone-audio)).

Location checks, access codes and other limits on who can take part are set in [Interaction Safeguards](#help-settings-safeguards).

---

<a id="help-signing-in"></a>
## Signing in

_Signing in, staying signed in, and lost passwords._

How to sign in to the ShowPilot admin, stay signed in, change your password, and get back in if you've forgotten it.

### The sign-in page

Enter your **Username** and **Password** and click **Log in** (or press Enter). Usernames aren't fussy about spaces at either end, but passwords must match exactly.

If the details are wrong you'll see **Invalid credentials**. The same message appears for an account that has been disabled on the [Users](#help-users) page, so if you're sure of your password, ask another admin whether your account is switched off.

> **Careful:** After 8 failed attempts from the same place within 15 minutes, ShowPilot shows **Too many login attempts. Please wait a few minutes and try again.** Wait, then try again. Successful sign-ins don't count towards the limit.

### First sign-in on a new install

A brand-new ShowPilot has one account: username **admin**, password **admin**. As soon as you sign in, the setup wizard has you pick your own username and a password of at least 8 characters before you carry on. You can also add a sign-in for someone who helps you.

#### Restoring a backup instead

On a brand-new install, the sign-in page also shows **New install? You can restore from a previous ShowPilot backup** with a file picker. Choose a ShowPilot backup file and confirm. ShowPilot restores the backup and restarts itself, and the page reloads after a few seconds. If it can't restart on its own, the page tells you to restart ShowPilot and reload. Then sign in with a username and password from the backup, not admin/admin.

This option disappears once the default admin password has been changed. After that, restore from [Settings › Backup & Restore](#help-settings-backup).

### Remember me on this device (30 days)

Tick **Remember me on this device (30 days)** to stay signed in on this browser for 30 days, even after you close it. Leave it unticked on a shared or public computer: you're then signed out when the browser closes.

Your choice is saved with your account, and the [Users](#help-users) list shows **30-day session** for accounts that use it.

### Signing out

Click your name at the bottom of the menu, then **Log out**. (In the classic layout, **Log out** is at the top right.) Signing out on one browser doesn't affect others.

### Changing your password

1. Open **Users**.
2. Click **Change My Password**.
3. Enter your **Current password**, then your **New password** twice (**Confirm new password**).
4. Click **Change Password**.

New passwords must be at least 4 characters. Longer is much better, especially if your admin can be reached from the internet.

When another admin resets your password, you'll be asked to change it the next time you sign in, the same way as on first sign-in.

### Forgot your password?

#### Another admin can reset it

Everyone in the **Users** list has full admin rights. Ask someone who can still sign in to open **Users**, click **Reset PW** next to your account and set a temporary password. You sign in with it and are asked to choose your own straight away. See [Users](#help-users).

#### Nobody can sign in

ShowPilot has no "email me a reset link". If there's no other admin, you need access to the computer ShowPilot runs on. If your server's host manages ShowPilot for you, ask them instead.

The fix is to delete the account from ShowPilot's database and restart. When **no accounts at all** are left, ShowPilot creates the default **admin** / **admin** account again on start-up, and asks for a new password when you sign in. Your sequences, settings and templates are not affected.

From the ShowPilot folder on that computer, with the sqlite3 tool installed:

```
sqlite3 data/showpilot.db "DELETE FROM users WHERE username='admin';"
```

Then restart ShowPilot.

> **Important:** The default account only comes back when the users list is completely empty. If you had other accounts too, delete those as well (or reset one of them as above), otherwise you'll still have no way in.

> **Tip:** Make a backup from [Settings › Backup & Restore](#help-settings-backup) before touching the database.

---

<a id="help-dashboard"></a>
## Dashboard

The Dashboard is your show at a glance: what's playing, how many people are watching, and the controls you need during a show night. It refreshes itself every few seconds.

ShowPilot has two admin layouts. The new look is the standard one and comes first; the [classic layout](#help-dashboard) is covered at the end.

### Notices at the top

Banners appear above the Dashboard only when there's something to act on:

- **An update for the ShowPilot plugin in FPP is available.** Shows the installed and newest plugin versions, with a link to FPP's Plugin Manager. Click **Dismiss** to hide it until the next version comes out. If your plugin is too old to work properly with this ShowPilot, the banner turns red, says why, and can't be dismissed: update the plugin.
- **A new ShowPilot version is available.** Click **What's new & update** (or **What's new**) to open [Settings › Updates](#help-settings-updates), or **Dismiss** to hide it until the next one.
- **News from ShowPilot.** A short message from the people who make ShowPilot. **Dismiss** hides it for good, on every device. ShowPilot reads the messages from installs.showpilot.dev while the admin is open; nothing about your show is sent, and your visitors never see them.
- **Unread visitor messages.** Shows how many messages are waiting, and how many are waiting for the message wall. Click **Read them** to open [Messages](#help-messages).

### Now playing

The card at the top shows the song that's playing, its artist, an **ON AIR** light and the mode you're in. When nothing is playing it says **Nothing playing** and **OFF AIR**. If ShowPilot knows the song's length, a progress bar shows time played and time left.

**Up next** shows the song that plays next, and where it comes from: the **vote leader**, **from the queue**, or **scheduled** by your show player. While requests are waiting in Jukebox or Listen only, it lists the first four under **Still to play from the queue** instead.

### Viewer control and modes

Both are in the top bar, on every admin page.

#### Viewer control

Turns audience interaction on or off. While it's off, viewers can still watch your page but can't vote, request or race, and ShowPilot doesn't tell your show player what to play. Turning it on brings back the mode you used last (Voting, the first time).

#### Mode

Choose **Off**, **Voting**, **Jukebox**, **Race** or **Listen only**. Picking a mode while viewer control is off turns it on. Choosing **Off** is the same as switching viewer control off. What each mode does is explained in [How ShowPilot works](#help-how-it-works).

### Show numbers

| Number | What it counts |
| --- | --- |
| **Watching now** | People with your viewer page open right now. |
| **Listening on phones** | Phones playing your show's audio right now. Click it to see them. |
| **Requests waiting** | Jukebox requests that haven't played yet. |
| **Votes this round** | Votes cast for the next song. In Race it's **Taps this race**. |
| **Time left in song** | How long the song that's playing still has. |
| **Show player** | Whether the plugin on your show player is **Online** or **Offline**. |

### Show control

Each button asks you to confirm first.

| Button | What it does |
| --- | --- |
| **Reset votes** | Clears every vote in the current round, so voting starts again from zero. |
| **Purge queue** | Deletes every request that hasn't played yet. Played requests stay in the history. |
| **Reset race** | Clears all taps and starts a new race straight away. |

### Live panel

This panel follows the mode:

- **Live vote** (Voting): the top songs this round with vote bars. The round closes when the current song ends.
- **Tap race** (Race): the songs with the most taps.
- **Request queue** (Jukebox, Listen only and Off): every request that hasn't played, in the order it will play. Click **Remove** to take one out. Requests marked **sent to the show player** are already handed over and can't be removed here.

### Top sequences

The six songs played most often because of viewers, all time, with play counts. Tick **Hide PSAs** to leave announcements out of the list. ShowPilot remembers your choice. The full numbers are on the [Stats](#help-stats) page.

### Viewer QR Code

A scannable code that opens your viewer page, to print on a sign or show on a screen at your display.

- **Copy URL** copies the viewer page address.
- **Download SVG** saves the code as an image that stays sharp at any size.

The code only appears once you've entered a **Public web address** in [Settings › General](#help-settings-general). Until then this card tells you to set it.

### Top bar and menu

The top bar is on every admin page. It has:

- the **Viewers on/off** switch and the **Off / Voting / Jukebox / Race / Listen only** buttons,
- the viewer count (and phones listening),
- **Show**, which opens your viewer page in a new tab.

The menu on the left is grouped into **Show**, **Audience**, **Look** and **System**. **Cockpit (tablet)** opens a big-button remote; see [Cockpit](#help-cockpit). At the bottom you see whether the plugin on your show player is online, and your name.

**Click your name** to:

- pick a color **theme** (the menu stays open, so you can try a few),
- **Switch to classic view**,
- **Log out** (see [Signing in](#help-signing-in)).

Theme and layout are saved for you only; nobody else's admin changes.

### Customize menu

Make the menu your own: click **Customize menu** at the bottom of it.

- **Move** something by dragging it, also into another group. Groups move the same way, by their heading. On a phone, drag by the dots. From the keyboard, Alt+↑ and Alt+↓ move the page or group you're on.
- **Take something out** with its **X**. The page itself keeps working, and stays in the list on the right so you can add it back.
- **Rename** an item or a group by clicking its name and typing. Clear an item's name to get the original back.
- **Groups** can be added, moved and removed. A group with an empty name has no heading.
- **Add to your menu** lists everything that can go in: every page, single parts of a page (such as **Voting** in Settings), a few controls (**Viewer control**, **Reset votes**, **Reset race**, **Purge queue**) and **Your own link**, such as the address of your show player. Click one to add it, or drag it where you want it.

Changes are saved as you go, for you only. **Undo** takes back the last change, and **Standard menu** puts everything back the way it came. New pages in an update are added to your menu by themselves.

> **Note:** the classic layout has its own fixed row of pages; your menu shows in the standard layout.

### Classic layout

Click your name at the bottom of the menu, then **Switch to classic view**. The classic layout has a **New look** button at the top to switch back. Its Dashboard has the same information, arranged differently:

- a **Now playing** / **Up next** card,
- number cards: **Active viewers**, **Listening on phones** (with today's total phones and the most at once), **Votes (round)**, **Queue depth**, **Sequences played** and **Total sequences**,
- a **Show Control** card with the **Viewer Control** switch, the **Mode** menu, **Reset Votes**, **Purge Queue**, and **Reset Race** in Race mode,
- **Top Sequences (all time)**, showing the top ten, with **Hide PSAs**,
- the **Viewer QR Code**.

A status strip under the header shows now playing, up next, the queue count and round votes on every page.

---

<a id="help-fpp-monitor"></a>
## FPP Monitor

A live view of your show's main FPP, right in ShowPilot: what's playing, what's next, how healthy the Pi is, and the MultiSync remotes it sees. You can also start a playlist, stop the show, run a command preset or restart FPPD from here.

ShowPilot doesn't connect to FPP itself. Your show player sends its status to ShowPilot, so this page works wherever ShowPilot runs, including away from your show's network. On FPP that needs the ShowPilot plugin (**ShowPilot Blackbox**) 0.14.26 or newer. The page fills in a few seconds after the plugin checks in.

If your show player isn't FPP and reports its own short name, the page uses that name instead of "FPP" (in the menu, the Dashboard strip and the controls).

While the page is open it updates about every second. When it's closed, your show player reports every few seconds, which keeps the Dashboard strip current.

### At the top

A colored dot and the state: **Playing**, **Idle**, **Paused**, **Stopping** or **Test mode**, with FPP's host name and when the last report arrived.

- **Green** means everything looks fine.
- **Amber** means something to keep an eye on: a warm CPU (70°C or more), a disk getting full (15% free or less), a MultiSync remote FPP hasn't seen for two minutes, a remote's CPU at 70°C or more, FPP not sending MultiSync packets while phone audio is on (turn on **Send MultiSync Packets** under Status/Control → MultiSync, then restart FPPD), or a warning FPP itself shows.
- **Red** means act now: a hot CPU (80°C or more, on the main FPP or a remote), a disk almost full (5% free or less), or no report from your show player for over a minute (**Not checking in**).

Each problem is listed under the state. **Open FPP** opens FPP's own pages in a new tab. It only works when your device is on the same network as FPP.

### Now playing

The sequence playing, its playlist and position in it, and a progress bar with time played and time left. Below that: what FPP's scheduler starts next and when, and whether the scheduler is on.

### Health

- **CPU temperature**, colored green, amber or red as above.
- **CPU**, **Memory** and **Disk used** bars, with the free space in GB.
- **Uptime**.
- Every other sensor FPP reports (for example a cape's voltage or a second temperature) as small chips.

### System

FPP's mode (player or remote), version, hardware, OS, host name, IP address, the plugin version, and when the last report came in.

### Controls

| Control | What it does |
|---|---|
| **Start playlist** | Starts the playlist you pick, once, replacing what's playing. The list comes from FPP. |
| **Run preset** | Runs one of FPP's command presets (Content Setup › Command Presets). |
| **Stop gracefully** | Lets the current song finish, then stops. |
| **Stop now** | Stops the show immediately. Asks first. |
| **Restart FPPD** | Restarts FPP's player. The show stops for a few seconds. Asks first. |

Controls only work while your show player is checking in. Each one runs within a second or two. **Recent controls** lists them with who pressed each and whether it worked. A control your show player doesn't pick up within 30 seconds is dropped, so nothing runs long after you pressed it.

> **Note:** There's no volume control, reboot or shutdown here on purpose. Volume is best set once at FPP or your transmitter, and a mis-tap on reboot in the middle of a show is a bad night.

### MultiSync

Every other system FPP sees on its network (remotes, other players, controllers that answer MultiSync), with its address, mode, version and when FPP last heard from it. A green dot means it was seen in the last two minutes.

With the ShowPilot plugin 0.14.27 or newer, each FPP in the list also shows what it's doing (**Status**), its **CPU temp**, **CPU**, **Memory** and **Uptime**. A remote's temperature is flagged like the main FPP's: amber at 70°C, red at 80°C. Systems that aren't FPP (controllers, for example) show "—".

The **eye** at the end of each row works like the Visible switch on the Sequences page: click the green eye to hide a system (it turns grey), which takes it off the list and its warnings off this page and the Dashboard strip. Use it for things you don't need to watch, such as a spare Pi. **Show hidden** lists hidden systems again (dimmed); click its grey eye to bring it back. What you hide is remembered for your account.

### Dashboard strip

Once your show player reports, the [Dashboard](#help-dashboard) shows a one-line strip: FPP's state, the song, and the CPU temperature, colored like the dot above. Click it to open this page.

---

<a id="help-sequences"></a>
## Sequences

Your song list. Here you choose what viewers see for each sequence (name, artist, cover art, category, badge), what they can vote for or request, and how long a song rests after it plays. The list itself comes from your show player: see [Connecting your show player](#help-fpp-plugin).

### Where the list comes from

There is no sync button on this page. Each time the FPP plugin syncs, ShowPilot updates the list from your show player's playlist:

- New sequences are added, visible and switched on for voting and the jukebox.
- Your own display names, artists and cover art are kept. A sync only fills in a name, artist or cover that is still blank (or still the raw file name).
- A sequence that is no longer in the playlist becomes **Inactive**: it keeps all its details but is hidden from viewers, and its pending requests and votes are cleared. It becomes active again, details intact, when the playlist lists it again.

The count next to the title shows how many are active and inactive.

> **Tip:** If a yellow note says a song is listed more than once in your playlist, ShowPilot still shows it once, and requests and vote winners play the first copy. Remove the extra copy on your show player if that's not what you want.

### The table

| Column | What it does |
|---|---|
| **Status** | Green dot: in your show player's playlist. Red: inactive. |
| **Art** | Click to add or change the cover (see below). |
| **Display Name** | The title viewers see. Click and type to edit; it saves when you click away. |
| **Sequence Name** | The name on your show player. Read-only. |
| **Playlist #** | Position in the playlist from the last sync. Hidden by default. If the wrong song plays, check this matches your playlist and sync again. |
| **Artist** | Click and type to edit. |
| **Category** | Groups the song on the viewer page. Pick **+ New category…** to create one on the spot. The funnel button next to it filters the list to that category; **+** puts the song in more categories (see below). |
| **Badge** | A short label such as New or Fan Favorite. Pick **Custom…** for your own text (up to 24 characters). **+** gives the song more badges, up to 3. Badges only show if you turn them on (see Song badges below). |
| **Visible** | Listed on the viewer page. |
| **Vote** | Can be voted for in Voting mode. |
| **Jukebox** | Can be requested in Jukebox mode. |
| **PSA** | Played as an announcement between songs and never listed for viewers. The [PSAs](#help-psas) page lists them and can send one to the show right now. |
| **Cooldown** | How long after this song plays before viewers can pick it again (minutes, or songs, depending on [Settings › Jukebox](#help-settings-jukebox)). Leave it empty to use the category's or the show's cooldown; the faded number shows what applies. **0** means it never cools down. |

Drag the **⋮⋮** handle to change the order songs appear in here and on the viewer page. This never changes what your show player plays: picks are always matched to the playlist by name.

#### More than one badge or category

The **+** next to a song's badge or category opens all of them for that song. When a song has more, the button shows how many (**+2**); hover it to see which.

- **Badges:** pick up to 3, for example New and Funny. They show in the order you pick them.
- **Categories:** the **Main** category sets the song's heading on the viewer page, whether it's hidden when a category is off or outside its schedule, and its category cooldown. The ones under **Also in** count when a trigger or show player command plays a random song from that category, and in the category filter on this page. Viewers see each song once, under its main category, unless you turn on **List songs under every category they're in** (see Categories below).

If you clear a song's first badge or main category, its next one takes that place.

#### Row buttons

- **Play** previews the song's audio in your browser (not on the show speakers). Click again to stop. Hover to see whether it's playing from ShowPilot's audio cache or through the show player.
- **Search** looks the song up online and lets you pick the right match. Clicking a result sets the display name, artist and cover in one go. If the first results are wrong, add or remove the artist and search again.
- **Languages** (only for songs with an audio file) lets you upload an alternate-language audio track. Phone listeners then get a language choice. The file must be exactly as long as the original, or it won't stay in sync.
- **Delete** removes the sequence from ShowPilot. The file on your show player isn't touched, so if the song is still in the playlist it comes back, with default details, at the next sync.

#### Cover art

Clicking the art opens a cover picker. It searches automatically using the title and artist; click a cover to use it. You can also **Use URL** to download an image from a web address, **Choose image…** to upload one (JPEG, PNG, GIF or WebP, up to 10 MB, square works best), or **Remove** the cover.

### Search, filters and view options

- **Search sequences…** matches display name, sequence name, artist, categories and badges.
- **All**, **Active**, **Inactive** and **Hidden** (Visible switched off) filter the list, with counts.
- A row of category pills appears once songs have categories. Categories that are off, or outside their schedule right now, are marked; hover a pill to see why.
- **Compact rows** fits more songs on screen. **Icon switches** shows Visible, Vote, Jukebox and PSA as small icons (lit = on).
- **Columns ▾** shows, hides and reorders columns and the row buttons. **Reset columns** goes back to the default. Hidden columns keep their values.

These view choices are remembered in your browser.

### Changing many songs at once

Tick the boxes on the left (the header box selects every row the current filter shows). A toolbar appears with **Show**, **Hide**, **Category…**, **Badge…**, **Cooldown…**, **Re-scrape titles**, **Delete selected** and **Clear** (deselect).

- **Category…**: **Also put in** adds a category to what each song has, **Set main category** changes the main one, and **Remove all categories** clears them.
- **Badge…**: **Add badge** adds one to what each song has (songs that already have 3 are left alone), **Set as the only badge** replaces them, and **Remove all badges** clears them.

### Buttons at the top

| Button | What it does |
|---|---|
| **Fetch Covers** | Looks up covers for every song that has none. Runs in the background, about a second per song. |
| **Auto-Fill Song Info** | Looks up a clean title and artist for every song from its file name. |
| **Sort A→Z** | Orders the list alphabetically by display name. Only the display order changes. |
| **Import CSV** | Updates songs from a ShowPilot or Remote Falcon sequence CSV. |
| **Export CSV ▾** | **ShowPilot (all fields)** is a full copy of the list including switches and cooldowns. **Remote Falcon format** has the six columns Remote Falcon uses. |
| **Delete Inactive** | Deletes inactive songs, plus any switched off everywhere (not visible, votable, jukebox or PSA). |
| **Delete All** | Deletes every sequence, with its play history, votes and queue. You must type DELETE ALL to confirm. Sync again afterwards to start fresh. |

> **Careful:** **Auto-Fill Song Info** and **Re-scrape titles** overwrite display names and artists you typed yourself. For one song, use the row's **Search** button instead.

**Importing:** rows are matched to your songs by sequence name. ShowPilot first tells you how many match. Blank cells in the file never overwrite anything. In the ShowPilot format, a song's other categories and badges are in the **moreCategories** and **moreBadges** columns, separated by `|`. If the file has songs you don't have yet, you can choose to add them as Inactive; they become active, with the imported details, once your playlist includes them.

Below the table, **Add Sequence** adds a song by hand. The sequence name must match the name on your show player exactly.

### Categories

Categories group songs under headings on the viewer page. Each category row has:

- an on/off switch: off hides all its songs from viewers and blocks votes and requests for them (your show player's own schedule is not affected),
- a **Cooldown** for its songs (empty = the show's cooldown; a song's own cooldown wins),
- **Add schedule** / **Schedule**: show the category only on chosen days and times, in the show's time zone. Outside the schedule it behaves as if switched off. A time range can run past midnight,
- **Rename** and **Delete** (its songs aren't deleted: they become uncategorized, or move to their next category if they have one),
- a drag handle to set the order of headings on the viewer page.

Songs with no category are always shown. Display options:

- **Show category headings on the viewer page**. With headings off, categories still control visibility but the list keeps its normal order.
- **List songs under every category they're in** (off by default) shows a song under its main category and its extra ones. Every copy is the same song: votes, requests and "In queue" match on all of them. Turning a category off (or its schedule ending) only takes the song off that heading; it's hidden, and votes and requests for it are refused, once all its categories are off. The cooldown still comes from the main category. It needs category headings on.
- **Heading for uncategorized sequences** is the heading those songs get.
- **Dim songs that are already in the request queue** makes requested songs stand back in the list.

### Song badges

- **Show badges on the viewer page** switches them all on or off.
- Without the designer, **Badge position**, **Badge color** and **Text color** give every badge the same look; the preview updates as you change them.

#### Badge designer

Tick **Use the badge designer** to give each badge its own style, placement and colors. It's only on computer-sized screens. Your designs show on every phone, and your template's own badge styling (if it has any) isn't used while the designer is on. Changes save by themselves.

- **Ready-made looks** set all your badges at once: Holiday mix, Flags, Glow only, Side tags, Stickers or Matching pills. **Undo look** brings back what you had.
- **By badge name** (the default): each badge looks the same on every song. **All others** is for badges you haven't designed. **By order**: a song's first badge gets the 1st design, its second the 2nd, and its third the 3rd.
- **Style:** Pill, Angled flag, Side tag, Outline, Sticker or None (no label).
- **Placement:** click a spot on the small song. **Left / right** and **Up / down** nudge the badge from there. Each style remembers its own placement. **On the cover** uses the top right corner for songs, or pages, without a cover.
- **Glow:** a glowing outline around the whole song, with any style. With the style **None**, the glow is all that marks the song. If two of a song's badges glow, the first one's glow is used.
- **Preview:** sample songs as a list or as cards, at phone or wide size, on a light or dark page.

On your viewer page, badges measure your template's layout and fit themselves to it, and titles and artists make room so a badge doesn't cover them.

The **CSS** tab is for finer changes. **Generated CSS** shows what the designer made. **Your CSS** is yours to write, and always wins over the generated CSS. **Copy to my CSS** puts the current badge's rules there as a start. A badge's label is `.showpilot-chip-<name>`, for example `.showpilot-chip-fan-favorite`, and its glow is `.showpilot-glow-<name>`.
- **Dim songs that are already in the request queue** helps viewers spot what's already coming up.

### Sequence Snapshots

A snapshot saves your whole list (display names, artists, order, visibility and so on) so you can bring it back later, for example a Halloween setup you restore next year. Enter a name and optional description, then **Save Snapshot**.

**Restore** updates your songs to the snapshot's values, adds back songs that no longer exist, and hides songs that aren't in it. Play history, votes and the queue are kept. **Rename** and **Delete** only affect the snapshot, never your current list.

> **Tip:** Save a snapshot before big changes like **Auto-Fill Song Info** or an import. For a backup of everything, see [Backup & Restore](#help-settings-backup).

---

<a id="help-psas"></a>
## PSAs

Everything about public service announcements (PSAs) in one place: short sequences you play between songs, such as your FM frequency, tip-jar reminders, safety messages or sponsor thanks. Here you can send one to the show right now, choose which sequences are PSAs, and set up automatic PSAs.

PSAs never show on the viewer page, and visitors can't vote for them or request them.

### Send a PSA

The box at the top says what's going on: whether the show is playing, a PSA on its way, or how the last one went.

Each PSA has two buttons:

- **Play now** cuts in right away. The song it interrupted carries on from where it stopped once the PSA ends. If a visitor's request is playing at that moment, the PSA plays straight after the request instead of cutting it off.
- **Play next** plays the PSA when the current song ends.

Each button asks for a second tap (**Tap again to play now**) so a stray tap doesn't interrupt the show. If you don't tap again within a few seconds, nothing happens.

**Any PSA** plays whichever PSA has gone the longest without playing, so several PSAs take turns.

This works in every viewer mode, including **Off** and **Listen only**, because you pressed the button yourself. While a PSA is on its way, votes and requests wait and play after it: a voting round stays open (the votes still count), and the next request plays after the PSA.

If you change your mind, **Cancel** stops a PSA that hasn't been sent yet. One that has already gone to your show player may still play.

> **Important:** The PSA has to be in the playlist your show player takes requests from (the **Remote Playlist** in the plugin's settings), the same as for votes and requests. A PSA that isn't there shows **Not in your show player's playlist** and can't be sent.

> **Careful:** You can only send a PSA while a song is playing. When the show is idle there's nothing to cut into, and the page says so.

Sending PSAs needs the ShowPilot plugin on FPP **0.14.37** or newer. With an older plugin the page tells you to update it.

#### When a PSA doesn't play

The box shows why, for example:

- **… started instead**: your show player played another song. Check that the PSA is in the Remote Playlist and sync your songs again.
- **Your show player didn't pick it up**: ShowPilot didn't hear from your show player while the PSA was waiting. Check that the show is playing and the plugin is up to date.

### Which sequences are PSAs

Every PSA is listed with its artist, length and when it last played. **Remove** stops treating that sequence as a PSA (the sequence itself stays).

To add one, pick it under **Mark a sequence as a PSA** and press **Add**. You can also use the **PSA** switch on the [Sequences](#help-sequences) page; both do the same thing.

A PSA tagged **Automatic PSAs skip it (Visible is off)** has its **Visible** switch turned off on the Sequences page. You can still send it from here, but automatic PSAs leave it out.

### Automatic PSAs

Turn on **Inject PSAs into the show** and ShowPilot slips a PSA in every so often. Each time one is due, ShowPilot picks the PSA that has gone the longest without playing.

#### When to fire

Choose how ShowPilot counts toward the next PSA:

| Option | How it counts | Best for |
|---|---|---|
| **After every N viewer interactions (votes / requests)** | Each vote or jukebox request adds one. After N of them, the next viewer-driven play is replaced with a PSA. | Shows where most songs are picked by viewers. |
| **After every N sequences played** | Each song your show player starts adds one. PSAs themselves don't count. | Shows that mostly run their own playlist and want regular reminders whether or not anyone is voting. |

> **Careful:** In interactions mode, if nobody is voting or requesting, PSAs never play. If you want them on a schedule, use sequences mode.

#### Frequency

The N in the option above: how many interactions, or how many songs, between PSAs. The default is **5**, and you can set 1 to 100. A viewer changing their vote doesn't count as a new interaction. A PSA you send yourself also starts the count again.

> **Tip:** Automatic PSAs never play while the viewer mode is **Off** or **Listen only**. The count keeps going in the background, so they pick up again when you switch back. PSAs you send yourself work in every mode.

### On the Cockpit

The Cockpit has a tile for each PSA and an **Any PSA** tile, each with **Play now** and **Play next**. See [Cockpit](#help-cockpit).

---

<a id="help-triggers"></a>
## Triggers

A trigger is a short web address for your show, such as `/Santa` or `/RockAndRoll`, that runs something on the show when a phone opens it. Print its QR code on a sign or a prop and visitors set it off by scanning it.

Opening a trigger's address loads your normal show page, sets the trigger off, and shows a small pop-up at the top of the page saying whether it worked. Link previews in messaging apps only ever see your show page, so pasting a link somewhere never sets a trigger off.

A trigger can:

- start an **FPP effect** over the show: an .eseq effect, or a sequence (.fseq) played as an effect,
- run an **FPP command preset**, which covers anything FPP can do, playlists included,
- run an **FPP script**,
- **play a song** next or right away, or
- **play a random song from a category** next or right away.

You set the effect, preset or playlist up in FPP. On this page you choose the address, what it calls and how often it can be used.

### Settings

**Triggers enabled** turns every trigger on or off. Triggers are off until you tick this.

**Default cooldown for each trigger (seconds)**: after a trigger is used, it doesn't work again for anyone until this runs out (60 by default). Each trigger can set its own cooldown instead.

**Individual viewer cooldown (seconds)** is how long one phone waits between any two triggers (10 by default).

**Triggers work** decides when triggers can be used:

- **Only while the show runs** means viewer control is on and a song is playing.
- **Any time, even off hours** lets triggers work whenever your show player is connected.

Each trigger can choose differently.

> **Important:** Set your show's public web address in **Settings › General**. Trigger addresses and QR codes use it. Until it's set, the page shows addresses using the browser you're on, and QR codes can't be made.

### The trigger list

Each row shows the address (click it to open it), the name, what it runs, its cooldown, when it works, when it expires and how many times it has been used. The **Enabled** switch turns one trigger on or off.

- **QR** shows the trigger's QR code, with **Download (SVG)** for printing. SVG stays sharp at any size.
- **Test** runs it straight away, ignoring cooldowns and show hours, so you can check it from the house.
- **Edit** and **Delete** change or remove it. While you're adding or editing a trigger, **+ Add trigger**, **Edit** and **Delete** wait until you Save or Cancel, so nothing you've typed is lost. QR codes that point to a deleted trigger stop working.

### Adding or editing a trigger

**Address** is the part after your show's web address. Use letters, numbers, `-` and `_`. Capitals don't matter when someone opens it, so `/santa` works for `/Santa`. Addresses ShowPilot already uses (such as `admin`) can't be taken.

**Name** and **Icon** show in the pop-up on your show page. The icon is one emoji; its list offers the ones your other triggers already use.

**What it does** and the field under it:

- **FPP effect (.eseq or .fseq)**, **FPP command preset**, **FPP script**: pick the name from the list, which ShowPilot reads from your show player (press **↻** to read it again), or type it exactly as it is in FPP. An .fseq plays as an effect with FPP's FSEQ Effect Start, which needs the ShowPilot plugin **0.14.46** or newer.
- **Play a song next / now**: pick the song.
- **Play a random song from a category next / now**: pick a category from the Sequences page. The trigger picks a song from it (songs that have it as an extra category count too), but not the one playing and, when there are enough to choose from, not the last two played.

**Cooldown (seconds)** overrides the default cooldown. Leave it empty to use the default.

**Works** overrides the default for when it can be used.

**Expires** stops the trigger after a date and time, for example a QR code for one night. After that, the page tells visitors it has ended. Leave it empty to keep it forever.

**Message after it fires** is what the pop-up says once it worked, like "Ho ho ho! Look at the roof!". Without one it says "Sent! Watch the lights." (or which song is coming up, for song triggers).

### How songs from a trigger play

Song triggers work the same way as **Play now** and **Play next** on the PSAs page. They work in every viewer mode. While the song is on its way, votes and requests wait and play after it: a voting round stays open and the next request plays after the song. **Now** cuts in, and the interrupted song carries on afterwards. If a visitor's request is playing, the song plays right after it instead.

> **Important:** Song triggers only work while a song is playing, even when the trigger is set to work any time: the song goes in next to or after the one that's playing, so it can't start a show that's stopped. The song has to be in your **Remote Playlist**, the same as for PSAs. Song triggers need the ShowPilot plugin on FPP **0.14.37** or newer.

### Playlists, and whether a trigger interrupts the show

ShowPilot doesn't decide whether an FPP trigger interrupts the song that's playing; the FPP command does:

- An **effect** plays over the show without stopping it. If it uses the same lights as the song, it takes them over while it runs.
- A command preset with **Insert Playlist Immediate** takes over the player. **Insert Playlist After Current** waits for the song to end.

> **Careful:** FPP has a single "after the current song" slot, which ShowPilot also uses for vote winners and requests. A preset that inserts a playlist after the current song can replace a visitor's request waiting there. To play songs without that risk, use the song trigger types above.

### Why a trigger didn't work

The pop-up tells the visitor why:

- **Isn't active right now**: triggers are off, or that trigger is switched off.
- **Has ended**: its expiry date has passed.
- **Works while the show is running**: it's set to work only while the show runs, and the show isn't running.
- **The show isn't connected**: your show player hasn't checked in during the last minute.
- **Someone just set this one off**: it's still in its cooldown.
- **Come back while the show is running**: it plays a song, and no song is playing.

If the show uses the GPS location check, the phone is asked for its location first. The access code isn't asked for, because scanning a QR code at your display already shows the visitor is there.

The plugin on FPP also has commands that play songs the same way: **ShowPilot - Play Song Next / Now** and **ShowPilot - Play Random From Category Next / Now**. They need plugin **0.14.39** or newer.

### Changing the pop-up

The pop-up works on every template. To restyle it, show your own instead, set off a trigger from a button in your design with `ShowPilotTrigger('Santa')`, or run your own animation when one fires, see **Trigger pop-up** in the [Template reference](/admin/template-reference.html#triggers).

---

<a id="help-lyrics"></a>
## Lyrics

Lyrics shows karaoke-style words on your viewer page, highlighted word by word in time with the song. It helps visitors who are deaf or hard of hearing follow along, and lets everyone else sing along.

The words come from the lyric timing tracks you already made in xLights to sequence singing faces. Nothing has to be typed in again.

### Turning it on

Tick **Show lyrics on the viewer page**. Lyrics are off until you do.

Song lyrics are copyrighted. Showing them on your page is your call, so check you're allowed to where you are.

### Adding lyrics to songs

Drop xLights files on the box, or click it to pick them. You can pick many at once.

- A **sequence** (.xsq) works: ShowPilot finds the timing tracks inside it.
- An **exported timing track** (.xtiming) works too. In xLights, right-click the timing track and export it.

Each file is matched to a song by its file name, or by the audio file named inside the sequence. If a file doesn't match any song, use **Upload** on that song's row instead.

Only the words and their times are kept. The file itself isn't stored, so a big sequence is fine.

When you change the lyrics in xLights, upload the file again (or use **Replace** on the song's row).

### Picking the tracks

A sequence often has several timing tracks: beats, a lead singer, a chorus, maybe backup vocals. ShowPilot picks every lyric track by itself and merges them by time, so a chorus that sings a verse on its own isn't missed. Open **Tracks & preview** on a song to change which tracks show.

- Every ticked track shows, merged in time order, all in the same style.
- Where two tracks sing the same words at the same time, the line shows once.
- Different words at the same time (a lead line and a "ding dong" behind it) both show.
- **What viewers see** lists every line with its start time.

A lyric track in xLights has lines (phrases) and words. If a track only has lines, the words are spread evenly over each line. If a track has the whole song as one line, or one word per line, ShowPilot breaks its words into lines at the pauses instead. A long line with a comma in the middle (two sung lines in one) is split at the comma.

Sound-only lines ("ah ah ah", "Oooh", "E E E", "mm") are left out. They're usually backing vocals timed for singing faces, not words anyone needs to read.

### Fixing the words

Lyric tracks are often spelled by sound so singing faces move right ("thin king" for "thinking"). Those spellings show on the viewer page too. To fix them without touching your sequence:

1. Open **Tracks & preview** on the song and press **Fix words** on the track.
2. Paste the correct lyrics. The whole song is fine, even if the track only sings part of it. Paste it line by line and those lines become the lines viewers see.
3. Press **Line them up**. Each word takes the time of the word it best matches, so the timing doesn't move. You see every line before and after. Lines marked **check this line** didn't match well.
4. Press **Save these words**.

To fix just one line, use **Edit** on it under **Or fix one line**. **Put back the original words** undoes all fixes on that track.

Uploading the file again (or **Replace**) brings back the words from the file.

### What visitors see

While a song with lyrics plays, an **Aa** button shows in the Listen on Phone player, next to the volume button. Tapping it opens the lyrics above the player:

- the whole song, with the line being sung lit up and its words lighting up as they're sung,
- it scrolls along by itself; scrolling with a finger stops that for a few seconds so people can read back,
- **Aa** changes the text size (the phone remembers it),
- it works on iPhones, Android phones and computers.

If the visitor is listening on their phone, the words follow their phone's audio. Otherwise they follow the show (your speakers or FM).

Template authors can also show the lyrics right inside the page, or open them from a button of their own. See **Lyrics** in the template reference.

### Things to know

- The lyrics are only as accurate as the timing track in xLights.
- PSAs aren't listed here.
- Removing a song's lyrics only removes them from ShowPilot, not from your sequence.

### Hear it with the lyrics

Open **Tracks & preview** for a song and press ▶ above **What viewers see**. The song plays and the lyrics follow along: the line being sung is highlighted and its words light up as they're sung, the way phones show them. Click any line to play from just before it, or drag the bar to move around the song.

The sound is ShowPilot's own copy of the song (the one Listen on Phone uses). If ShowPilot doesn't have it yet, it asks the show player for it; a song neither has can't be played here.

### Time pasted lyrics automatically (experimental)

No xLights lyric track for a song? Press **Auto-time** on its row, paste the words (one sung line per line) and press **Time these lyrics**. ShowPilot separates the singing from the music, listens for the words and times every one of them. Where it hears nothing over a stretch that clearly has singing (a whispered or heavily processed bridge, say), it listens to that stretch again on its own, which usually catches it. On a typical home server it takes a few minutes per song, and you can leave the page while it works.

When it's done you see the lines with their times. Press ▶ to play the song and check them:

- Lines marked **Not heard** had few of their words recognised, so their timing is a guess. That often means the song doesn't actually sing that line (say, a chorus you pasted three times that's only sung twice): use **Leave out**. Otherwise nudge them.
- **Starts here** fixes a line that's far off: play the song and press it on that line as the line starts. The line moves there, and lines after it that weren't heard are spread out again up to the next line that was. If you move a line onto the end of the one before, that one is shortened to end where this one starts.
- **−0.1** / **+0.1** move a whole line a tenth of a second earlier or later.
- **Save these lyrics** saves them as the song's **Auto-timed** track, the only one ticked. Your xLights tracks stay; tick them again under **Tracks & preview** any time.
- **Change the words and try again** goes back to the words. Timing the same song again is quick (about a second), because the separated vocals and what was heard are kept, so it's also the way to get fixes in a newer ShowPilot without redoing the slow part.

**Find the words online** (in the Auto-time box) looks the song up on lrclib.net, a free community lyrics database, by its title, artist and length, and fills the box. Check the words, then **Time these lyrics**. When the database has a start time for each line, those go along too (as long as you leave the words as found) and place any line the engine couldn't hear.

**Find and time lyrics for the songs without them** (above the list) does that for every song without lyrics, one after another in the background, and saves each as its Auto-timed track. You can leave the page; it carries on after a restart. The list shows each song's result: saved (with how much was heard; open it to check), not found (paste those yourself), instrumental, or what went wrong. Lyrics found online are community-submitted; showing them is your call, as with any lyrics.

**How long it takes** depends on the server's processors: separating the singing from the music is the slow part, then listening for the words. On two fast processors a 3-minute song takes about 4 to 5 minutes; a small cloud server with shared processors can take two or three times that. The Auto-time box says how many processors ShowPilot has to work with, shows the time so far while it works, and afterwards how long each part took. **Listening: Faster** uses a smaller speech model that listens in under half the time but times fewer words exactly (the first switch downloads it, about 85 MB). Timing the same song again, with changed words, reuses the separated singing and what was heard, so it takes seconds.

**The engine** is an add-on: the first time, **Download the engine** fetches about 650 MB into ShowPilot's data folder (the vocal separator and a speech recogniser). It needs to reach npmjs.org, github.com and huggingface.co once; if a download stops, press it again and it carries on where it left off. It checks the disk first: it needs about 1.2 GB free while it installs (npm's download copies are deleted afterwards), and won't start without it. After that, everything runs on your server with nothing downloaded while a song is timed; songs aren't sent anywhere. **Remove the engine** deletes it and its saved work; lyrics you saved stay.

What it needs:

- The song's audio in ShowPilot (as for Listen on Phone), or reachable on the show player.
- **ffmpeg** on the ShowPilot server. The Windows and Mac installers and the Docker image include it.
- **Memory:** at least 2 GB on the ShowPilot server (separating the vocals takes about 1.5 GB while it runs). With 3 GB or more it uses a more accurate speech model; with 2–3 GB a lighter one (rougher timing). For a Proxmox container, raise its Memory. On Docker Desktop, raise the limit in **Settings → Resources**; on Windows with WSL, put `memory=4GB` under `[wsl2]` in the `.wslconfig` file in your user folder, run `wsl --shutdown` and start Docker Desktop again. Each step runs on its own and hands its memory back when done, and if memory still runs out, the timing stops with a message; ShowPilot keeps running.
- A regular 64-bit Linux, macOS or Windows install. ShowPilot's Docker image works too. An older Docker image, built on Alpine Linux, says it can't: pull the newest one.

How well it does depends on the song: a clear lead voice times well (in tests, most words within a third of a second of hand-made timing); choirs, heavy effects and fast rap are harder. It's English only for now.

### Download a track for xLights

Under **Tracks & preview**, every track has **Download**: it saves that track as an xLights timing file (`.xtiming`), with a layer of lines and a layer of words. Handy for an Auto-timed track: in xLights, import it into the song's sequence (**Import Timing Track**), then right-click the words layer and choose **Breakdown Words** to get the mouth shapes for singing faces.

---

<a id="help-queue"></a>
## Queue

The Queue page shows the jukebox requests waiting to play and the songs that played most recently. Use it during a show to see what's coming, and to take out a request you don't want to play.

The page refreshes itself every few seconds while it's open. Click **Refresh** to update it straight away.

### Pending requests

Every request that hasn't played yet, oldest first, which is the order they play in. Each one shows its cover art, name and artist, and when it was requested (for example *requested 3m ago*). When nothing is waiting, the list says **— Empty —**.

Requests come from viewers in **Jukebox** mode. In other modes this list is usually empty.

#### Sent to the show player

ShowPilot passes requests to your show player one at a time. Once the next request has been handed over, it's marked **Sent to the show player** in green: it's waiting in the show player's own queue and plays in turn. The next request is handed over only after this one starts playing, which keeps requests from being skipped.

A request that has been sent can't be removed from here.

#### Remove

Click **Remove** next to a request that hasn't been sent yet to take it out of the queue. You're asked to confirm.

Visitors can remove their own requests too, if you turn on **Let visitors remove their own requests** in [Settings › Jukebox](#help-settings-jukebox).

> **Tip:** The Dashboard's **Request queue** panel shows the same list, with an **×** to remove a request, so you don't have to leave the Dashboard during a show.

### Clear Queue

Removes every request that hasn't played yet. You're asked to confirm, and it can't be undone. The recently played list is kept.

Use it to start a show night with an empty queue, or after a rush of requests you'd rather not play. The **Purge queue** button on the [Dashboard](#help-dashboard) does the same thing.

### Cooling down

Songs that played recently and can't be picked again yet, with how long until they're free: a number of songs or minutes, depending on how cooldowns are counted in [Settings › Jukebox](#help-settings-jukebox). It only lists songs while something is cooling down.

- **Clear cooldown** on a song makes it available to viewers right away.
- **Clear all** does that for every song at once, after you confirm.

Either way, a song cools down again the next time it plays.

> **Tip:** Cooldowns counted in songs only run down while other songs play, so the last songs of one night are still cooling down when the next show starts. To start each night fresh, add the **ShowPilot - Clear Cooldowns** command (ShowPilot plugin for FPP, version 0.14.38 or newer) to the playlist or schedule that starts your show. It does the same as **Clear all**.

### Recently played

The last 20 songs, newest first, with how long ago each one played.

- In **Jukebox** mode the heading is **Recently played requests (last 20)** and the list shows only requests.
- In every other mode the heading is **Recently played (last 20)** and the list shows every song played, each labelled with where it came from: **vote winner**, **request**, **PSA** or **show schedule**.

For longer history and totals, see [Stats](#help-stats).

### Requests that don't play

ShowPilot tidies the queue on its own so old requests don't pop up later:

- A request that is still waiting **2 hours** after it was made is dropped. This mostly happens when the show player was offline or viewer control was off for a long time.
- A request that was sent to the show player but hasn't started within **5 minutes** is dropped.

If requests keep disappearing this way, check that your show player shows **plugin online** and see [Troubleshooting](#help-troubleshooting).

### Switching modes with requests waiting

- **Listen only** stops new requests, but requests already in the queue still play, so nobody loses a song they asked for.
- Turning **viewer control** off stops ShowPilot sending anything to the show player. Waiting requests stay in the list, but can be dropped after 2 hours as above.

The queue size, how many requests one viewer can have waiting, repeats of the same song, and song cooldowns are set in [Settings › Jukebox](#help-settings-jukebox). How the queue fits into the rest of ShowPilot is explained in [How ShowPilot works](#help-how-it-works).

---

<a id="help-messages"></a>
## Messages

Visitors can send you a short message from your viewer page: a thank-you, a song suggestion, a shout-out. Messages are private, only you see them here, unless you turn on the **Message wall** to show some of them on the page.

Messages are off until you turn them on, and the message box only appears where your template has the `{MESSAGE_BOX}` placeholder. See [Viewer page templates](#help-templates).

### Visitor messages

The list of messages you've received, newest first. Unread messages have a colored edge and say **new**. Each one shows when it arrived, the name the visitor typed (or **No name**), and **words hidden** if the word filter masked something.

Each message has:

- **Mark read** / **Mark unread**.
- **Delete** (asks first).
- **Show on wall** / **Take off wall**, only on messages whose sender ticked the box to have it shown. A pill says **Wants to be on the wall** or **On the wall**.

At the top:

| Control | What it does |
|---|---|
| **Show** list | **All messages**, **Unread only**, **Waiting for the wall** (asked to be shown, not approved yet) or **On the wall**. |
| **Refresh** | Reloads the list. |
| **Mark all read** | Marks every message read. |
| **Export CSV** | Downloads your messages as a spreadsheet file. |
| **Delete read** | Deletes every message you've already read. This can't be undone. |

The list loads 100 at a time; **Show more** loads the next 100.

> **Tip:** You don't have to keep this tab open. The **Messages** tab shows an unread count, and the Dashboard shows a banner when new messages arrive.

### Settings

#### Accept messages from visitors

The master switch. Off by default. While messages are off or closed (see **When** below), the message box is hidden from the viewer page.

#### Look of the box

- **Accent color** is the box's highlight color. **Use default** goes back to the standard one.
- **Box style**: **Dark card (for dark pages)** or **Light card (for light pages)**. Pick the one that matches your template.
- **Dark page** / **Light page** only change the background behind the preview, so you can see how the box sits on either.

The preview shows how visitors will see the box; you can type in it to try it. The box keeps its own card on any template. Template authors can restyle it with CSS; the settings card lists the class and variables to use.

#### When

- **Only while the show is on** (default): the box is open while viewer control isn't off and a song is playing or played recently.
- **Any time**: always open.

**Close the box this many minutes after the last song** covers the gaps between songs when you use **Only while the show is on**. The default is **15**; you can set 1 to 120.

#### Limits

| Setting | Default | What it does |
|---|---|---|
| **Longest message (characters)** | 280 | From 20 to 1000. |
| **Minutes between messages (per visitor)** | 2 | How long one visitor must wait before sending another. 0 = no wait. |
| **Most messages per visitor per night** | 5 | 0 = no limit. A "night" is the last 12 hours. |

ShowPilot also has its own built-in limits against floods of messages, so one person can't fill your inbox.

If you've turned on the access code or the "viewer must be at the show" location check in [Interaction Safeguards](#help-settings-safeguards), visitors have to pass it to send a message too.

#### Hide bad words

**Hide bad words** is on by default. Matching words are replaced with `***` rather than rejected, so the visitor can't test what gets through.

The list below is the words to hide, one per line. End a word with `*` to also catch longer words that start with it (for example `fudge*` also catches "fudges"). Common disguises are caught automatically: numbers or symbols for letters, stretched or spaced-out letters, and accented or fancy letters. So list each word once, spelled normally.

Click **Save word list** after editing. **Reset to the built-in list** replaces your list with ShowPilot's default one.

### Message wall

Shows visitors' messages on your viewer page. Add `{MESSAGE_WALL}` to your template where they should appear. The wall hides itself while it's empty.

While the wall is on, the message box gets a **Show my message on this page** checkbox. Only messages sent with that box ticked can ever appear on the wall; everything else stays private.

- **Show messages on the viewer page** turns the wall on.
- **Before a message shows**: **I approve each one first (recommended)**, or **Show it automatically**. Automatic still masks words from your list, and you can take any message off the wall from the list above.
- **Layout**: **Cards**, **Chat bubbles** or **Scrolling ticker**. The preview above shows the wall in the layout you pick, with sample messages.
- **How many to show**: the newest 1 to 30 messages. The default is 8.

> **Careful:** With **Show it automatically**, anything a visitor writes appears on your page right away, apart from words on your list. For a family audience, approving each one first is safer.

---

<a id="help-visitors"></a>
## Visitors

See who has been using your viewer page and stop anyone who spams it. You can block a phone, an internet address (IP), or both, and an automatic spam guard catches the worst of it for you.

### The visitor list

Each phone gets a **visitor ID** (like `74FDD43E`) the first time it opens your page. It stays the same when the page is reloaded, and clearing cookies doesn't change it either, because the page keeps its own copy.

For each visitor you see its IP address, when it was last seen, and what it did: votes, requests, messages, button presses and so on, with the last song or message. Pick a time range at the top, or type an ID, IP, song or message in the search box. **Only visitors who did something** hides phones that only looked at the page.

- **The flag** next to an IP address is the country it's in. Point at it for the name. Home network addresses have no flag.
- **N visitors share this IP** means several phones used the same address lately. That's normal on a phone carrier, a school or a business network.
- **N turned away** counts actions that were refused because the visitor is blocked.
- **Activity** lists that visitor's last 100 actions, with times.
- **Remove** takes a visitor off the list. A block on it stays, and if it comes back it shows up again.

### Where visitors come from

Above the list there's a button for each country, busiest first, with how many visitors and actions (votes, requests, messages and so on) came from it. Press one to list only that country's visitors, and press it again to list everyone. **Unknown** is home network addresses and any address without a known country. You can also type a country in the search box.

The country is looked up in a list that comes with ShowPilot, so your visitors' addresses aren't sent anywhere. It's a good guess, not proof: someone using a VPN shows the VPN's country, and now and then a network is listed under the wrong one.

### Blocking someone

Press **Block…** next to a visitor, then choose:

- **Block:** this visitor ID, this IP, or both. A visitor ID only stops that phone. An IP stops every phone on that address.
- **How long:** **1 hour**, **Until 6 AM** (the rest of tonight), or **Forever**.
- **What it blocks:** **Actions only** keeps the page and the audio working but turns away votes, requests, messages and button presses. **Whole page** also stops the page and its audio.

A blocked visitor just sees your page's usual "that didn't work" message (or **That isn't available right now.**). They aren't told they're blocked. With **Whole page** their page goes dark within a few seconds, even if it's already open, and shows a plain page saying it isn't available.

> **Tip:** The browser you're signed in to the admin with is never blocked. To try a block on yourself, use another browser or a private window.

> **Careful:** Blocking an IP can block innocent viewers who share it. Start with the visitor ID; use the IP only if the person keeps coming back with new IDs.

### Blocked

Everyone blocked right now, how long for, and how many times they were turned away. **Unblock** lifts a block straight away; a page that went dark comes back on its own within a few seconds. Blocks that ended in the last day stay listed, greyed out.

**Block an IP address or range** blocks an address you already know, like `203.0.113.7`, or a range like `203.0.113.0/24`. Ranges wider than `/16` aren't allowed, and you can't block your own address.

### Spam guard

When a visitor sends far more actions than a person would, the spam guard blocks its actions for a while. By default that's **more than 30 actions in 120 seconds**, blocked for **30 minutes**. Tap races don't count, since tapping fast is the point, and neither do removed requests (they have their own limit). Auto-blocks show in the lists above as **Auto-blocked**, and you can unblock them there.

**Also block an IP that shows up as many different visitors** catches someone clearing their phone or running a script to look like many phones. It's off by default, because a whole school or phone carrier can put many real people behind one address. If you turn it on, keep the number generous.

> **Tip:** If the page warns that every visitor shows the same or a local IP, the real addresses aren't reaching ShowPilot (usually a reverse proxy). IP blocks would then block everyone, so use visitor ID blocks.

---

<a id="help-stats"></a>
## Stats

Two tabs. **Overview**: how many people visited your viewer page, and which songs got played, voted for and requested. **Listeners**: who listened on their phone, night by night.

> **Note:** A browser signed in to this admin never counts in Stats, and neither does anything it did in the 12 hours after. Your own test requests and votes still work and still play, but they aren't added to visits, listeners, requests, votes or tries that didn't go through. A song your request played still shows under **Plays** and **From requests**, because it did play. Requests and votes you made before v0.33.290-beta.81 stay in the numbers.

### Overview

Everything on this tab follows the same date range.

### Choosing a date range

Pick **From** and **To** dates, or use a shortcut:

| Button | Range |
|---|---|
| **Today** | Today only. |
| **Yesterday** | Yesterday only (with show hours on, last night's show). |
| **7 days** | Today and the 6 days before. |
| **30 days** | Today and the 29 days before. |
| **This season** | October 1 through January 1, covering Halloween and Christmas. Before October 1, it shows the season that ended last January. |
| **All time** | Clears both dates. |

When the page first opens, both dates are empty, which means all time. Days are counted in your show's time zone.

### Visitor Analytics

Three summary boxes, **Today**, **Range** (the dates you picked) and **All time**, each with:

- **Unique**: different visitors.
- **Visits**: page visits, including repeat visits by the same person.
- **Requests**: song requests. While your show is in Voting mode this reads **Votes** instead.

Below them, charts show **Unique Visitors**, **Total Visits** and **Total Requests** (or **Total Votes**) across the range.

A page load only counts once the viewer page's own script checks in, so bots, link previews and scanners that just fetch the page are left out. If any page loads in the range were left out this way, the note under the charts says how many.

Visitors are recognized with a cookie and a shortened version of their network address. The data stays on your ShowPilot server.

#### Seeing the busy times of a night

Three rows of buttons above the charts choose what they cover. One click each, and ShowPilot remembers your choices for your admin user. The line under the buttons says in plain words what the charts are showing, for example "Showing Nov 27, 6:30pm to 11:30pm, every 15 minutes."

- **Show**: **Night by night** shows every night in your dates one after another. **Typical night** adds all those nights together into one evening, so you can see when your show is usually busiest. With Typical night, pick **Total** (all nights added up) or **Average** (per night; nights with no visitors don't count, so nights you were dark don't pull it down).
- **Hours**: **All day** counts the whole day. **Show hours** only counts your show's hours each night, and the **Range** box counts only those hours too. The first time, pick when your show starts and ends and click **Use these hours**; after that it's one click, and **change** sets new times. An end time earlier than the start, like 6:00 PM to 12:30 AM, runs past midnight.
- **Detail**: how much time each point on the chart covers, from **5 min** to **1 day**. **Auto** picks for you. With show hours on, Auto shows one night every 15 minutes, up to 3 nights every 30 minutes, up to 2 weeks hour by hour, and longer ranges night by night. With all day, it's hours for one or two days, days up to 120 days, and months beyond.

With show hours or Typical night, a night runs from 4 AM to 4 AM, so visits after midnight stay with the evening they belong to, and **From** and **To** pick whole nights.

If you pick more detail than the chart can show (more than 2,000 points, for example 5 minutes over a whole season), the charts stay empty and the line under the buttons says so. Pick **Auto**, a bigger **Detail** or **Show hours**.

> **Tip:** To see last night's show in detail, click **Yesterday**, then **Show hours**. To find your busiest half hour of the season, click **This season**, then **Typical night**, **Show hours** and **30 min**.

### Requests and votes that went through

How many of the requests people tried to make got into the queue, and why the others didn't. In Voting mode it counts votes instead; if your dates have both, both are shown.

Reasons are listed most common first, each with how often it happened and, where there's something you can do, what to change. Some worth knowing:

| Reason | What it means |
|---|---|
| **Opened in Facebook, Instagram or another app** | The page was opened inside an app whose built-in browser won't share the phone's location, and your location check is on. |
| **Phone didn't share its location** | The visitor said no, location is off, or it took too long to find. |
| **Too far from the show** | The phone shared its location, and it's outside your distance. |
| **Queue was full** | Your queue limit was reached. See [Settings › Jukebox](#help-settings-jukebox). |
| **Your show's location isn't set** | The location check is on without a location, so everyone is turned away. See [Settings › Interaction Safeguards](#help-settings-safeguards). |

Every try counts, so one person tapping three times counts three times. Moving a vote to another song, tiebreak votes and race taps aren't counted, and neither are taps the page answers by itself, such as a song marked as just played.

Counting starts when you update to a version that has this; the line at the bottom shows the date. Only totals are kept, nothing about who tried.

### Requests by song

The 10 most requested songs in the date range, most requested at the top. **Show all** lists every requested song; songs nobody requested are left out. Hover over (or tap) a bar to see how many of those requests played. It counts the same requests as the **Requests received** column in the song table below.

### Song table

One row per sequence, sorted so the songs viewers chose most are at the top.

To sort by something else, click a column heading. Click it again to reverse the order. The arrow shows which column is in use, and the table remembers your choice next time.

- **Sequence** and **Artist** sort A to Z first.
- The number columns sort most first.
- **Last played** sorts newest first. Songs that haven't played in the range always go at the end.

**Back to the usual order**, above the table, puts the songs viewers chose most back at the top. **Export PDF** uses the order you picked; **Export CSV** always uses the usual order.

| Column | What it counts in the range |
|---|---|
| **Plays** | Every time the song played, including your show player's own schedule and PSAs. |
| **From votes** | Plays because it won a vote. |
| **From requests** | Plays because a viewer requested it. |
| **Votes received** | Votes cast for it. |
| **Requests received** | Requests made for it. |
| **Last played** | When it last played. |

> **Tip:** Compare **Requests received** with **From requests**. A popular song that rarely gets to play may have a long cooldown; see [Settings › Jukebox](#help-settings-jukebox).

### Exporting

- **Export CSV** downloads the song table for the current range as a spreadsheet file.
- **Export PDF** downloads a report: the song table, and a second page with the visitor summary and the three charts.
- **Export all stats** downloads a `.zip` with all the stats for your dates, as spreadsheet (CSV) files that open in Excel, Numbers or Google Sheets. It's named after the dates, like `showpilot-stats-2026-11-01_to_2026-11-30.zip`.

| File | What's in it |
|---|---|
| `songs.csv` | The song table. |
| `viewers.csv` | One row per viewer who requested or voted: requests, votes, how many played, nights and favourite song. Viewers are shown by the first 8 characters of their ID only. |
| `nights.csv` | One row per night: visitors, requests, votes, songs played and the average wait from request to play. |
| `audience.csv` | The visitor charts, set up as they are on the page (night by night or typical night, detail and show hours). |
| `summary.csv` | The Today, range and All time boxes. |
| `phone-listeners.csv` | Phones that opened the player and the most at once, per day. |
| `listening.csv` | Every time a phone listened: when it started and stopped, the phone, its system and browser, and how long sound took. |
| `went-through.csv` | How many requests and votes went through, and why the others didn't. |
| `requests.csv`, `votes.csv`, `plays.csv` | Every request, vote and song played, one per line. |
| `README.txt` | The dates, the time zone and what each file holds. |

Times in the files are in your show's time zone. A night runs from 4 AM to 4 AM, so requests after midnight count toward the evening before.

### Reset stats

These take effect immediately and can't be undone, so export first if you want a record.

| Button | What it clears |
|---|---|
| **Reset Play History** | All play counts and last-played dates, and with them the songs on past nights in **Listeners**. |
| **Reset Votes** | All votes, current and past, and starts a fresh voting round. Also clears the votes in **Requests and votes that went through**. |
| **Clear Queue** | Every viewer request ShowPilot has kept, waiting or already played. Because **Requests received** is counted from these, it also sets those counts back to zero, along with the requests in **Requests and votes that went through**. |
| **Reset Everything** | All of the above. |

None of these touch Visitor Analytics or the listening history. **Reset Play History** does take the song bars away from past nights on the Listeners tab, since they're drawn from what played; the phones and totals stay. To start a new season with clean song stats while keeping a copy of the old one, export first, then reset.

> **Careful:** **Clear Queue** here is stronger than the one on the [Queue](#help-queue) tab, which only removes requests that haven't played yet.

### Listeners

Who used **Listen on Phone**. The number of phones listening on the Dashboard and at the top of the admin opens this tab too.

Pick a night at the top right, or step through them with the arrows. A night runs from 4 AM to 4 AM in your show's time zone. Tonight updates by itself every 10 seconds.

#### With you right now

One line per phone with the player open: its make and model, system and browser, since when, a block for each song it has heard, and how its sound is doing. Click a phone to see its visit, with the songs and times.

| It says | It means |
|---|---|
| **With the lights** | Its sound is in time with your show. |
| **Catching up** | Its sound is a little off, and the player is easing it back. |
| **Loading the song** | The player is open and a song is playing, but there's no sound yet. |
| **Waiting for a song** | No song with sound has played since it opened the player. |
| **Paused, or just quiet** | It played, but hasn't reported its timing for a bit: paused, screen locked, or between songs. |
| **Too far away** | The audio distance limit turned it away. |

#### The night, song by song

Each bar is one song, as wide as the song is long and as tall as the number of phones that were there for it. Green stayed to the end; amber left during it. Point at a bar for its details, or tap it on a phone.

**Next to** lays another night over the bars as a soft shape: the same weekday last year, or a week earlier.

#### From your page to sound

How many phones opened your page that night, tapped Listen on Phone, and heard the show, and why some never got sound. **How long they waited** is measured from the player opening to the first sound.

#### Phones and browsers

**What phones they have** counts the phones that heard the show that night by make and model. **What they opened your page in** counts browsers and apps; the amber part tapped Listen on Phone and never got sound, so a browser that has trouble stands out.

How much a phone tells depends on the phone:

| Phone | What you see |
|---|---|
| Android in Chrome, Samsung Internet or Edge | Make and model, when your page is opened over https. |
| Android in Firefox | Usually just **Android phone**. |
| iPhone | Just **iPhone**: Apple doesn't tell websites the model. Facebook and Instagram often do. |
| The ShowPilot app | **iPhone** or **Android phone**. |

A model without a name ShowPilot knows is shown by its code. Visits from before v0.33.290-beta.84 only know the kind of phone and the browser.

#### Songs that hold a crowd

Of the phones that were there for a song, how many stayed to the end, for this night, the last 30 nights or every night. Leaving in the last 5 seconds counts as staying.

> **Note:** A phone whose screen locks can stop checking in and look like it left, so read these numbers as close, not exact.

#### Every night

Phones and the most at once, for every night. Click one to see it above.

Listening history is kept for good, so you can compare seasons. Nights from before v0.33.290-beta.81 have only the day's totals, and only as far back as they were still kept (90 days). What's stored is the phone's make and model, its system and browser, and when it listened: no name, address, network or location.

For more on phone audio, see [Phone audio, start to finish](#help-phone-audio).

---

<a id="help-viewer-editor"></a>
## Template Editor

This is where you build and edit the page your viewers see. You can keep several templates (say, one for Halloween and one for Christmas), but only one is live at a time. For how templates and placeholders work in general, see [Viewer page templates](#help-templates).

### Templates list

The list on the left shows every template. Click one to open it. Badges show its state:

| Badge | Means |
|---|---|
| **ACTIVE** | The template viewers see right now. |
| **BUILT-IN** | Comes with ShowPilot. You can edit it, but you can't delete it. |
| 🔒 | Locked against edits (see [Lock](#help-viewer-editor)). |

The buttons above the list work on the selected template:

- **+ New** asks for a name and creates a simple starter page with the song list, queue and the basic pop-up messages.
- **Duplicate** makes a copy called "(copy)". The copy keeps the same editing mode, settings and blocks. Duplicate a template before big changes so you can always go back.
- **👁 Admin preview** lets you try a page during the show without touching the live one. It sets the selected template as the page shown at **your show's address followed by `/admin-preview`** (it opens in a new tab; **Open admin preview →** above opens it again). Only someone signed in to the admin can open that address, with a purple **Admin preview** bar at the bottom; anyone else is sent to the normal page. Your show's normal address keeps showing the live page to everyone, you included. The preview shows the template's latest edits, saved or not, like the Live Preview. One template at a time; it has a **PREVIEW** tag in the list. **✕ Stop admin preview** turns it off, and it also ends when that template goes live.
- **Set Active** makes the selected template the live viewer page. Open viewer pages switch to it straight away, without a refresh.
- **Delete** removes the template after you confirm. You can't delete the active template, a built-in one or a locked one.

> **Tip:** **Set Active** puts the template's last *saved* version live, not unsaved changes. Click **Save Changes** first.

> **Tip:** To change templates automatically on a date (for example, Halloween to Christmas on November 1), use [Scheduled Switches](#help-viewer-schedule).

### Name, lock and favicon

- The name box at the top renames the template. The new name is saved when you click **Save Changes**.
- The **SAVED** / **UNSAVED** badge tells you whether you have changes that aren't live yet.
- **Custom favicon for viewer page** (click to open) sets the small icon shown in the browser tab. **Upload** a square image under 150 KB, or paste an address in **Or URL**. **Remove** clears it. It's saved with **Save Changes**. Browsers hold on to favicons, so viewers may need a hard refresh to see a new one.

#### Lock

**🔓 Lock** protects a finished template. While it's locked, a banner says so and you can't edit, save, rename or delete it. You can still look at it, preview it and make it active. Click **Unlock** to edit again.

### The four ways to edit

The tabs above the editor give you different ways to work. Which ones you see depends on how the template was made.

#### ⚙️ Settings

A simple form that builds a complete page for you: **Show name (big title)**, **Subtitle**, **Intro text**, **FM frequency**, two lines of **Show Hours**, four colors (**Background top**, **Background bottom**, **Primary / accent**, **Text**), an optional **Background image URL**, and **Social Links**. Good for getting a page up quickly without designing anything.

#### 🧱 Blocks

The Visual Designer. Pick blocks from **+ Add Block** on the left (Hero, Now Playing, Song List, Queue, Countdown, FAQ, Sponsors, Image and many more) and they appear in **Page Layout**. Drag a block by its header, or use ▲ and ▼, to reorder. Click a block's header to open its settings. × removes it.

Blocks marked **✓ On page** are already there. Some blocks only make sense once per page, and ShowPilot asks before adding a second one. The page's background and text colors come from the **Settings** tab.

> **Careful:** Settings and Blocks each build a whole page. The page shows whichever of the two you changed last, so stick to one of them for a given template.

#### ⌨️ Code

The full HTML of the page, in a code editor. Use it to paste in a template you got from someone else, or to hand-build a page with placeholders like `{NOW_PLAYING}` and `{PLAYLISTS}`. The full list is on the **📖 Template reference** page (the link is at the right of the tabs, or open the [template reference](/admin/template-reference.html) from here).

**📄 Load from file…** replaces this template's code with an .html file from your computer (up to 2 MB). It becomes an unsaved change: check the preview, then save or discard it.

**💾 Save to file…** downloads the template's code as it is now, unsaved changes included, as an .html file named with the template and the date and time, like `Candy Canes - 20261213-1348.html`, so copies never overwrite each other.

> **Important:** Once you edit a page in **Code**, it counts as hand-built. The **Settings** and **Blocks** tabs are hidden for it, because using them would replace your page. The **Sections** tab appears instead. To build with Settings or Blocks again, click **+ New**.

#### 🧩 Sections (beta)

For hand-built pages only. It lists the parts of your page from top to bottom, so you can make changes without touching code:

- Drag a part by its dots to move it (or click in it and press Alt+↑ / Alt+↓); 👁 hides it from visitors (it stays in the page so you can show it again); ⧉ duplicates it; 🗑 removes it.
- ✎ (or clicking the name) opens the part's text in plain boxes you can type in. **Edit HTML of this section** is there for anything else.
- **＋ Add block here** inserts a ready-made block from the Blocks library between two parts.
- **↶ Undo** steps back through your changes.
- **Show scripts & pop-ups** also lists the page's scripts, styles and pop-up messages, which are kept in place.

Tags on each part show when it appears, such as **Voting only**, **Jukebox only** or **Show off only**, and **Live info** for parts filled in by the show.

> **Tip:** Words in curly brackets, like `{NOW_PLAYING}`, are filled in with live show info. Leave them as they are.

### Live Preview, Save Changes and Discard Changes

Every edit is kept as an unsaved draft and shown in **Live Preview** on the right, using your real songs and settings. Viewers don't see any of it until you click **Save Changes**. **Discard Changes** throws the draft away and goes back to the last saved version. Drafts are kept on the server, so a draft you started in another browser shows up here as unsaved too.

The ↻ button reloads the preview. **Open viewer page →** opens the live page in a new tab.

> **Careful:** The preview runs your template's own scripts. If a script gets stuck, the preview can freeze this page. Next time you open it, ShowPilot shows **Preview paused** instead, with **Discard unsaved changes** and **Load preview anyway**. Your live viewer page isn't affected by an unsaved draft.

### Keeping a copy of a template

Use **💾 Save to file…** to download the page as an .html file. To bring it back, use **📄 Load from file…** on a new or duplicated template. Templates are also included in your [backups](#help-settings-backup).

---

<a id="help-viewer-help-faq"></a>
## Help & FAQ

Questions and answers for your viewer page, such as how to hear the music, how to request a song, or where to park. You write them once here and every template can show them.

### Showing them on your page

Put one of these placeholders in your template (see [Viewer page templates](#help-templates)):

| Placeholder | Shows |
|---|---|
| `{HELP}` | The questions, one under another. Tapping a question opens its answer. |
| `{HELP_BUTTON}` | A **Help & FAQ** button. Tapping it opens the questions in a pop-up. |

You can use both on one page. In the Visual Designer, add the **Help & FAQ** block and pick **The questions, on the page** or **A Help & FAQ button**. The Visual Designer's own **FAQ** block is different: its questions belong to that one page.

Both work on a phone. While every question is hidden, `{HELP}` and the button don't show at all.

### Different questions for each mode

Each question has **Show in**: the viewer modes it shows in (Jukebox, Voting, Listen only, Race and Off). For example, **How do I vote?** only makes sense while voting is on. When you change the mode, the questions on viewers' open pages change with it; they don't need to reload.

If no question is left to show in the current mode, `{HELP}` and the button hide until there is one again.

Changes show the next time a viewer page loads.

### Starter questions

ShowPilot starts you off with seven questions. Edit them to suit your show:

- **How do I hear the music?** and **Where can I park?** start **hidden**, because they need your own details. Replace the text in [square brackets], such as your radio station, then choose **Show**.
- The rest are shown straight away, each in the modes it's about. Check they match how you run your show:
  - **How do I request a song?** and **Why hasn't my request played yet?**: Jukebox.
  - **How do I vote?**: Voting.
  - **Why can't I pick a song?**: Listen only.
  - **Can I listen on my phone?** (and **How do I hear the music?**): every mode except Off.
- **Where can I park?** shows in every mode.

The list marks questions that still have [brackets] to fill in.

### The list

Each question shows whether it's shown or hidden, which modes it's limited to (if any), and whether it has an image.

- Drag a question by its dots to change the order on the page (or click in its row and press Alt+↑ / Alt+↓).
- **Hide** takes a question off the viewer page without deleting it; **Show** puts it back.
- **Edit** opens it; **Delete** removes it for good.

### Adding or editing a question

Choose **+ Add a question**, or **Edit** on a question.

| Setting | What it does |
|---|---|
| **Question** | What viewers tap, up to 200 characters. |
| **Answer** | Shown when the question is opened, up to 4,000 characters. The **Preview** underneath shows how it will look. |
| **Image (optional)** | A picture above the answer, such as a photo of where to park or of the radio dial. **Upload image** takes a JPEG, PNG, GIF or WebP (up to 8 MB) from your computer. Or paste an image's web address (starting with https://) and click **Add from address**: ShowPilot downloads it once and keeps its own copy, so viewers' phones never load it from the other site, and it keeps working if that site removes it. **Remove image** takes it off. |
| **Describe the image** | Read out by screen readers in place of the picture. |
| **Hidden** | Keeps the question off the viewer page. |
| **Show in** | The viewer modes the question shows in. Tick them all for every mode. |

Then choose **Save question**.

#### Formatting answers

Answers are plain text with a few extras:

- A blank line starts a new paragraph.
- Lines starting with `- ` become a bulleted list.
- `**bold**` and `*italic*`.
- `[link text](https://example.com)` makes a link. Links to other websites open in a new tab.
- `{audio-timing-icon}` shows the icon of the phone player's **Audio timing** button, so viewers know which button to tap. **Insert Audio timing icon** under the answer puts it where your cursor is.

HTML isn't allowed in answers; it shows as typed.

### Styling

The questions use your page's font and text color. For the class names and color settings your template's CSS can use, see **📖 Template reference** in the Template Editor.

---

<a id="help-viewer-effects"></a>
## Page Effects

Extra touches on top of whichever template is active: a seasonal animation across the whole page, and a bar showing how far into the song the show is. Each setting saves as soon as you change it.

### Page-wide effects

An ambient effect that drifts, falls or twinkles across the entire viewer page. It works with any template, so you don't have to edit your page to add snow in December.

#### Effect

Choose **None** (the default), **❄️ Snow**, **🍂 Leaves**, **🎆 Fireworks**, **💗 Hearts**, **✨ Twinkling stars**, **🦇 Bats**, **🎉 Confetti**, **🌸 Petals**, **🔥 Embers**, **🫧 Bubbles** or **🌧️ Rain**.

Open viewer pages pick up a change within a few seconds, without a refresh.

> **Tip:** Visitors who have turned on their phone's or computer's reduce-motion accessibility setting see no effect at all. That's on purpose.

#### Intensity

How much of the effect there is: **Subtle**, **Medium** (the default) or **Heavy**. Start with Subtle or Medium and check the page on a phone: a heavy effect can get in the way of reading the song list on a small screen.

#### Color tint

Each effect has its own sensible color (snow is white, leaves are orange, hearts are pink, and so on). To change it, use the color picker or type any CSS color (for example `#ff7a00` or `gold`) in the box next to it. **Use default** clears your choice and goes back to the effect's own color.

### Song progress bar

A slim bar showing how far into the current song the show is, and how much time is left. It hides between songs, and for sequences with no known length. Changes reach open viewer pages within a few seconds.

#### Show song progress bar on the viewer page

Turns the bar on for every template. Off by default.

> **Tip:** If you build your own template, you can instead place the bar exactly where you want it with the `{NOW_PLAYING_PROGRESS}` placeholder. See [Viewer page templates](#help-templates).

#### Position

- **On the player (bottom of the screen when it's closed)**, the default: the bar sits on the top edge of the Listen-on-Phone player. When the player is closed, it moves to the bottom edge of the screen.
- **Top of the screen**: the bar sits along the top edge of the page.

#### Bar color

By default the bar matches the Listen-on-Phone player's theme (see [Listen-on-Phone](#help-viewer-phone)). Pick a color to override it, or click **Match player theme** to go back to the default.

#### Show time left next to the bar

Adds the time remaining (for example 2:41) beside the bar. On by default. Turn it off for a cleaner look.

---

<a id="help-viewer-phone"></a>
## Listen-on-Phone

How the Listen-on-Phone player and its button look on your viewer page. These settings are only about appearance. Whether phone audio is on, the distance gate, sync offset and the listener timing button live in [Settings › Audio](#help-settings-audio). For the whole picture, see [Phone audio, start to finish](#help-phone-audio).

All settings here save as soon as you change them. They're separate from the admin's own theme: viewers see what you pick here.

### Listen-on-Phone Player Decoration

#### Decoration theme

Dresses up the audio player bar with seasonal decorations. Choose **None** (the default) or one of the themes: New Year's, Lunar New Year, Valentine's, Mardi Gras, St. Patrick's, Easter, Independence Day, Halloween, Día de los Muertos, Diwali, Thanksgiving, Hanukkah, Christmas, Kwanzaa, or **Snow (winter generic)**.

Two themes move with the show: **New Year's Live** (the mirror ball reacts to the music) and **Christmas Live** (the string lights react to the music).

> **Tip:** Pair the player theme with a matching [page effect](#help-viewer-effects) for a consistent seasonal look.

#### Custom player bar color

Only shown, and only used, when **Decoration theme** is **None**. Handy when you have a themed viewer page and want the player to match it.

- **Solid color**: pick a color, or type one (for example `#1a1a2e`).
- **Gradient**: pick a **Top** and **Bottom** color and a **Direction** (top to bottom, bottom to top, left to right, right to left, or one of two diagonals).

The **Preview** shows how the bar will look. **Reset to default** goes back to the standard dark player.

#### Enable animations (twinkle, fall, drift)

Lets the decorations move. On by default. Turn it off if you want the decorations to stay still.

#### Shrink the phone player automatically

On phones the player opens big: the song title and artist in large type, a progress bar with the time left, what's up next, large play, mute and lyrics buttons, and a **Sound out of time? Adjust** button for the audio timing. With this on, it shrinks to a small bar (cover, title, play/pause, lyrics and close) after 8 seconds or as soon as the visitor scrolls the page. They tap the bar, or swipe it up, to open it big again; the handle at the top, or a swipe down, shrinks it. Off: it stays big until the visitor shrinks it. On by default. Tablets and computers keep the one-row player. Takes effect when viewers reload the page.

(This replaces the old **Larger two-row player on phones** option.)

### Audio Sync Help

**Show the audio sync help panel** shows or hides the help for listeners whose audio doesn't line up with the lights. That's the **Audio Sync Help** block (add it to your page in the Template Editor's Blocks or Sections tab), plus any part of a hand-built template marked with `data-showpilot-sync-help`. On by default. The help only appears when Listen on Phone is on and **Let listeners adjust audio timing** is on in [Settings › Audio](#help-settings-audio). Takes effect when viewers reload the page.

### Listen-on-Phone Launcher Button

The floating button viewers tap to open the audio player. Changes take effect when viewers reload the page, except the colors, which reach open pages within a few seconds.

#### Icon

Pick **Default (headphones emoji)**, one of the built-in icons (headphones, Christmas tree, pumpkin, ghost, snowflake, music notes, heart, shamrock, star), or **Custom image…**.

With **Custom image…**, an **Upload icon** box appears. Choose a PNG, JPG, SVG or WebP under 250 KB. It's saved straight away and shown below. **Clear custom icon** removes it. Square images work best.

#### Show round button background

- **On** (the default): the classic round button with the icon inside.
- **Off**: just the icon. Your image becomes the button, so pick one that clearly looks tappable. A transparent PNG works best.

#### Button color and Icon color

The defaults are red and white. **Use default** next to each puts it back.

- **Icon color** only changes the built-in icons. Emoji and uploaded images keep their own colors.
- With the round background off, only the icon color is used.

> **Tip:** Template authors can also set `--sp-launcher-bg` and `--sp-launcher-fg` in their CSS. Colors you choose here win over the template's.

#### Size

**Small (40 px)**, **Medium (52 px)** (the default) or **Large (72 px)**. The preview under it shows how viewers will see the button.

> **Tip:** Want a Listen button inside your page text as well? Put `{LISTEN_BUTTON}` in your template. See [Viewer page templates](#help-templates).

---

<a id="help-viewer-schedule"></a>
## Scheduled Switches

Switch the viewer page to another template at a set date and time, once or every year. A switch can also restore a sequence snapshot and change the viewer mode, so one entry can change your whole season: new page, new song list, new mode. Open viewer pages switch live, without a refresh.

> **Tip:** A typical setup: a Halloween template that switches on every year on October 1, and a Christmas template that switches on the fourth Thursday of November (Thanksgiving) at 6 PM.

### Show time zone

The time zone your switch times are in. **Server's zone** (the default) uses the clock of the machine ShowPilot runs on, which may not be your local time. If your browser is in a different zone, a tip next to the box suggests picking it.

Set this once to the zone your show is in, and every switch happens at your local time. Daylight-saving changes are handled for you. Changing the zone recalculates the upcoming switches.

### The list of switches

Each switch shows the template it switches to, its rule (for example "Every year on the fourth Thursday of November at 6:00 PM"), anything else it does, and its status:

- **Next:** when it will run next.
- **Done** (with when it ran): a one-time switch that has already happened.
- **Off**: turned off.

Buttons on each switch:

- **Edit** opens it in the form below.
- **Run now** does everything the switch does, right away, after you confirm. The viewer page changes immediately for everyone watching. Its schedule isn't affected.
- **Delete** removes it after you confirm.

### Add a scheduled switch

Click **Add a scheduled switch** to open the form.

#### Switch to

The template to make active. The one that's active now is marked **(active now)**. The switch puts that template's last saved version live, so finish and save it in the [Template Editor](#help-viewer-editor) first.

#### When

- **Once, on a date**: pick a date.
- **Every year, on a date**: pick a month and a day. A switch set for February 29 runs on February 28 in other years.
- **Every year, on a weekday (e.g. Thanksgiving)**: pick **first**, **second**, **third**, **fourth** or **last**, a weekday, and a month.

Then set the time after **at** (18:00 to start with). Times use the show time zone above.

#### Also restore

Optionally restores a sequence snapshot at the same moment, so the song list changes with the page. Choose **No snapshot** to leave your sequences alone. Snapshots are made on the [Sequences](#help-sequences) page.

#### and set the mode to

Optionally switches the viewer mode: **Voting**, **Jukebox**, **Race**, **Listen only** or **Off**. **(don't change)** leaves the mode as it is. See [How ShowPilot works](#help-how-it-works) for what each mode does.

#### Enabled

On by default. Untick it to keep the switch but stop it from running.

Click **Save** to add it, or **Cancel** to close the form. If something's wrong, a message appears above the buttons, for example when a one-time date and time has already passed.

### Good to know

- A one-time switch turns itself off after it runs.
- If ShowPilot wasn't running when a switch was due, it runs as soon as ShowPilot is back. If several were missed, only the latest one is applied.
- Home Assistant can also change the viewer page (see [Settings › Home Assistant](#help-settings-home-assistant)). Whichever changed it last wins.
- If you delete a template a switch uses, the switch shows **(deleted template)** and is skipped. Edit it to pick another template.

> **Careful:** A switch that sets the mode changes it for everyone straight away, even in the middle of a show. Pick a time before your show starts.

---

<a id="help-viewer-globalcss"></a>
## Global CSS

One stylesheet that loads on every viewer page, whichever template is active, and in the Template Editor's preview too. Use it to keep a season's colors and fonts in one place across several templates, or for a small fix you want everywhere without editing each template.

### How it fits with your templates

Global CSS loads *before* the template's own styles. So when both set the same thing, the template wins. If a rule here seems to do nothing, the template is probably setting the same property itself. Make your rule more specific, or change it in the template.

A good use is setting CSS variables once, then using them in your templates:

```
:root { --show-accent: #ff7a00; }
body { font-family: 'Creepster', cursive; }
```

ShowPilot's own parts (the Listen button, the progress bar, the message box, the winner announcement) have CSS variables you can set here too. They're listed under **CSS variables** on the [template reference](/admin/template-reference.html) page.

### Use the global CSS on viewer pages

The on/off switch, on by default. It saves the moment you tick or untick it, so it doubles as a quick off switch: untick it and pages go back to their own styles at once. Your CSS is kept while it's off.

### The CSS box and Save

Type or paste your CSS in the big box, then click **Save**. Open viewer pages pick it up the next time they load, and the preview in the Template Editor refreshes. The limit is 512 KB, far more than you'll need.

**📄 Load from file…** puts a .css file from your computer into the box (up to 512 KB). It isn't live until you click **Save**.

**💾 Save to file…** downloads what's in the box as a .css file named with the date and time, like `Global CSS - 20261213-1348.css`.

### ↶ Restore previous

Goes back to what was saved before your last **Save**, after you confirm. Clicking it again swaps back, so a restore can be undone. It's greyed out when there's no earlier version to go back to.

> **Tip:** If a change breaks your pages, untick **Use the global CSS on viewer pages** first to get viewers back to normal right away, then fix the CSS or use **↶ Restore previous**.

### Good to know

- Global CSS is saved in ShowPilot's database, so it survives updates and is included in [backups](#help-settings-backup).
- It applies to every template. For styles that belong to one template only, put them in that template instead (see the [Template Editor](#help-viewer-editor)).
- Only CSS goes here, not HTML or scripts.

---

<a id="help-viewer-translation"></a>
## Translation

Automatically shows your viewer page in each visitor's own language, based on their browser's language setting. Useful if many of your visitors speak another language. Song names and artist names are never translated.

### How it works

When a visitor opens your page, ShowPilot looks at the languages listed in their browser settings, skips English, and translates the page's text into the first other language on the list. Visitors whose browser lists only English get your page as it is.

Each translation is done once per language for each version of a template, then saved. The first visitor in a new language waits a moment while it's translated; everyone after that gets it instantly.

> **Important:** Translation assumes your template is written in English. MyMemory in particular always translates from English.

> **Tip:** The preview in the [Template Editor](#help-viewer-editor) is never translated, so you always see your page as you wrote it. To check a translation, open your viewer page in a browser set to another language.

### Enable automatic translation

Turns translation on or off. Off by default. When you turn it on, the backend settings below appear. It saves as soon as you tick or untick it.

### Translation backend

The service that does the translating. Your page's text is sent to it.

| Backend | Good for |
|---|---|
| **MyMemory (free, no setup required)** | The default. Nothing to set up. |
| **LibreTranslate (self-hosted)** | If you run your own LibreTranslate server. |
| **DeepL (higher quality, free tier)** | Better-sounding translations. Needs a free DeepL API key. |

#### LibreTranslate settings

- **LibreTranslate API URL**: the address of your LibreTranslate server. If left blank, the public LibreTranslate address is used.
- **API key**: only if your server requires one. Leave it blank otherwise.

#### DeepL settings

- **DeepL API key**: your key from DeepL's free developer plan. The free plan allows 500,000 characters a month. Each language is translated once per template version and then saved, which keeps usage down.

> **Careful:** LibreTranslate and DeepL share one key setting. If you switch between them, enter the right key for the new backend.

### 🧪 Test translation

Sends the words "Now playing" to your chosen backend and asks for Spanish. If it works you see **✓ Working** with the result. If not, you see what went wrong, for example a missing DeepL key. Translation must be enabled for the test to run.

### Translation Cache

The table lists every saved translation: the template, the language, its size and when it was made.

- **Clear** on a row deletes that one translation. It's rebuilt the next time a visitor in that language opens the page.
- **Clear All** deletes every saved translation, after you confirm.

You don't normally need to clear anything. Saving changes to a template makes its old translations out of date, and they're rebuilt automatically on the next visit.

> **Tip:** Clear a translation if a backend gave you a poor result and you've since switched to a better one, so visitors get a fresh translation.

---

<a id="help-settings-show-display"></a>
## Show Display

The show display is a full-screen page for a TV or monitor in your window. Its settings have their own page in the menu, **Show Display**, next to Viewer Page (until v0.33.290-beta.50 they were under Settings). People on the sidewalk see the QR code, what's playing, the live votes or requests, and short pop-ups like "Someone just voted for Carol of the Bells".

### The page

The page has three tabs (since v0.33.291-beta.22):

- **Settings**: what every screen shares. Keys, show times, what shows when the show is off or ShowPilot can't be reached, pop-ups, where the QR code goes, and showing the display inside another page.
- **Screens**: one screen at a time. Pick it at the top, then set its shape (landscape, or portrait turned left or right), how far to keep from the edges, what it shows and how it looks. The preview shows that screen. **Pause**, **◀** and **▶** under it stop and step through the panels while you look at one; your screens keep turning. **+ Add screen** and **Remove** are at the top too.
- **Layout editor**: your own layouts in HTML and CSS, with the preview beside them.

### Setting up a screen

1. Tick **Show display on**. Like the rest of the admin, changes on this page save by themselves.
2. Open the screen's address (**Screens** tab, **Address for this screen**) on the screen's browser: a smart TV, a streaming stick, an old laptop or a Raspberry Pi all work. **Show QR** gives you a code to scan with the screen's browser so you don't have to type the address.
3. Make the browser full screen (F11 on a computer) and leave it running.

With **Require a display key** on, only a link with the key opens the display. **Make a new key** stops screens that use the old link.

### More screens

For a second TV or monitor that should show something different, use **+ Add screen** on the **Screens** tab. Every screen opens the same display address with its own key, so each has its own link: **Copy link**, then open it on that screen. Pick what each one shows:

- **Same as the main screen**: whatever the main screen shows, including layout changes made by a show player.
- **Built-in panels**: the panels and sections set on this page.
- One of your own layouts.

A screen can also have **its own look** (under **Look**): its colors and accent color, screen shape, edge margin, text size, and whether the show name, clock and small QR code show. It starts from the main screen's look; changing the shape or edges of a screen that shares the main screen's look gives it its own. Everything else (panels and their parts, pop-ups, show times, the background picture) is shared. **Make a new key** on a screen stops only that screen's old link; **Remove** stops it altogether. A screen's link works even with **Require a display key** off. Up to 10 extra screens.

### What it shows

Under **Panels**, **Take turns, one at a time** shows one big panel at a time; **Everything at once** puts now playing, the live board and the QR code side by side, with messages along the bottom.

- **QR code**: your show page, with a headline that follows the mode and your own line under it (like your FM station).
- **Now playing**: song, artist, cover art, progress and what's next. Tick **Live lyrics** under its Sections to show the line being sung, big, with the next line under it, for songs that have lyrics (Lyrics page) while lyrics are on. Tick **Highlight each word as it's sung** under it to light up each word in the accent color as it's sung, like the phone does. In your own layout, use `{LYRICS_LINE}` and `{LYRICS_NEXT}`.
- **Live board**: the vote standings in Voting, the request queue in Jukebox, the taps in Race.
- **Message wall**: approved public visitor messages, without names.
- **Custom slide**: your own words.
- **Countdown**: between shows only, the time until the next show starts (set **Show times**).

Turn panels on or off and drag them (by the ⋮⋮ handle, or with the arrow keys on it) into the order you like. A panel with nothing to show is skipped.

### Sections

Each panel is made of parts, its **sections**. Under **Sections**, pick a panel, then:

- **Tick or untick** a part to show or hide it (say, hide the artist or the progress bar).
- **Move it** by dragging its ⋮⋮ handle (or focus the handle and use the up and down arrow keys). On the QR code and Now playing panels the code and the cover sit beside the words on a landscape screen when they are first (on the left) or last (on the right); anywhere else, and on a portrait screen, everything is one column in your order.
- **Change the words**: the labels ("Now playing", "Up next: …", "The show starts in") are yours to rewrite. Leave the QR headline or the board heading empty and they follow the mode.
- **+ Add a line**: up to four lines of your own per panel, from Small to Huge (Small, Medium, Large, Extra large, Huge). Handy for "Tune to 98.9 FM", a donation note or a sponsor.
- **Put this panel back** returns that panel to how it came.

**Everything at once** uses the same choices for what's shown and the words, in its own fixed layout. For a layout of your own, see **My own layout** below.

### Placeholders

Any text in a section can use placeholders. They're filled in live on the display, and the countdown, clock and time left tick every second. Click a text box, then a placeholder under the list to put it at the cursor, or type it yourself, in capitals with the braces.

| Placeholder | Shows |
|---|---|
| `{SHOW_NAME}` | Your show's name (Settings → General) |
| `{NOW_PLAYING}` | The song playing now |
| `{NOW_PLAYING_ARTIST}` | Its artist |
| `{NOW_PLAYING_TIMER}` | Time left in the song, like 1:09 |
| `{NEXT_PLAYLIST}` | The song up next |
| `{NEXT_PLAYLIST_ARTIST}` | Its artist |
| `{MODE}` | Voting, Jukebox, Tap race, Listen only or Off |
| `{VIEWER_LINK}` | Your show page's address, without https:// |
| `{WATCHING}` | How many people have the show page open |
| `{LISTENING}` | How many are listening on their phones |
| `{LYRICS_LINE}` | The lyric line being sung right now (empty between lines) |
| `{LYRICS_NEXT}` | The next lyric line |
| `{VOTES_TOTAL}` | Votes this round (taps in a race) |
| `{QUEUE_SIZE}` | Songs waiting in the request queue |
| `{SHOW_HOURS}` | The hours of the show on now or the next one: "Tonight 5:30 PM – 10 PM", "Friday 5:30 PM – 11 PM", or "Nightly 5:30 PM – 10 PM" when every day is the same |
| `{SHOW_START}` | When the next show starts, like "5:30 PM" |
| `{COUNTDOWN}` | Time until the next show starts, like 2:05:09 or 42:15, and "36 seconds" in the last minute |
| `{SHOW_END}` | When the show ends: tonight's show while it's on, else the next one (empty when no end time is set) |
| `{COUNTDOWN_END}` | Time left until tonight's show ends, while it's on |
| `{CLOCK}` | The time now |

A line whose placeholder has nothing to show right now is hidden instead of showing a gap: "Up next: {NEXT_PLAYLIST}" disappears when nothing is up next, and a line with `{COUNTDOWN}` only shows when there's a show coming up in **Show times**. Counts are only numbers: the display never shows who is watching or listening.

Some ideas:

- `{WATCHING} people are watching right now`
- `Tune to 98.9 FM · {NOW_PLAYING_TIMER} left`
- `Scan to vote at {VIEWER_LINK}`
- `Next show at {SHOW_START}`

### My own layout

**Save to file…** downloads the layout as one .html file (its CSS in a `<style>` block at the top), for a backup or to share. **Load from file…** adds a .html file as a new layout, or replaces the layout with the same name (so editing it in your own program and loading it again doesn't pile up copies). On the CSS tab, **Save the CSS to a file…** saves the CSS alone, and loading a .css file replaces the CSS of the layout you have open.

On the **Screens** tab, pick **+ A new layout of my own…** under **Layout** to write the display yourself in HTML and CSS, or one of your layouts to show it. A new layout opens in the **Layout editor** tab, with the code on the left and the live preview beside it. ShowPilot starts you off with an example you can change, and keeps doing the live parts: placeholders fill in and update, pop-ups appear, the page fits any screen, and **Look** (colors, background picture, text size, edge margin) still applies.

- **Saved layouts:** keep up to 20 (say, Christmas and Halloween) and pick which one each screen shows. The editor's own picker only chooses what you edit; **Show it on the main screen** puts it there. A layout a screen shows can't be deleted until you pick another one there.
- **How long:** each layout can have 250,000 characters of HTML and 100,000 of CSS (1.5 million for all of them together). The editor counts as you type. A layout over the limit isn't saved, and says so, so your screens keep showing what they did; it's never cut off. **+ New**, **Duplicate**, **Rename** and **Delete** are above the editor. **Start again from the example** puts the example back into the one you're editing.
- **The screen** is 1920 × 1080 (1080 × 1920 for a TV on its side), scaled to fit. Size things in pixels for that.
- **Text starts at** the Look's label size (`--f-label`), so plain text is readable from the street.
- **CSS variables** that follow your settings: `--accent`, `--f-label`, `--f-big`, `--f-huge` (the three text sizes) and `--m` (the edge margin).
- **Scripts are left out**, along with `on…=` attributes, frames and links to other pages. The display runs for weeks on a TV and shows words visitors chose (song requests, messages), so it stays plain HTML.
- Changes save by themselves and show in the preview straight away; screens pick them up within a few seconds.

#### Words and numbers

Every placeholder in the table under **Placeholders** works here too, anywhere in the text. One with nothing to show right now (no song playing) shows nothing.

#### Pictures and boards

These put a whole part in their place. Style them with the class in brackets.

| Placeholder | Puts in |
|---|---|
| `{QR_CODE}` | The QR code for your show page (`.sp-qr`; the picture is `.sp-qr img`, 300 px to start) |
| `{NOW_PLAYING_IMAGE}` | The song's cover art (`.sp-cover`, 360 px to start); nothing between songs |
| `{NOW_PLAYING_PROGRESS}` | The progress bar for the song (`.sp-progress`) |
| `{LIVE_BOARD}` | Votes, the request queue or race taps, by mode (`.sp-board`) |
| `{VOTE_BOARD}` / `{JUKEBOX_QUEUE}` / `{RACE_BOARD}` | The same, but only in that mode |
| `{MESSAGES}` | The three newest approved wall messages, without names (`.sp-messages`) |
| `{POPUP_AREA}` | Where pop-ups appear (`#sp-popup-area`). Without it they use the **Where** setting under Live pop-ups |

#### Showing parts only sometimes

Add `data-sp-when` to any element to show it only while something is true. List several with commas (any of them will do), and put `!` in front for "not":

| Word | True while |
|---|---|
| `on` / `off` | The show is on / off (off while the mode is Off, or no song for 10 minutes) |
| `playing` | A song is playing |
| `next` | Something is up next |
| `messages` | There are wall messages to show |
| `countdown` | The show is off and a show is coming up in **Show times** |
| `voting` / `jukebox` / `race` / `listen` | The show is on in that mode |
| `queue-empty` / `queue-populated` | Jukebox is taking requests, and nothing is waiting / songs are waiting |

For example `<div data-sp-when="!playing">` shows between songs, and `<aside data-sp-when="voting,jukebox">` only in Voting or Jukebox.

The layout also carries `data-sp-queue="empty"`, `"populated"` or `"none"` on its outer box, so your CSS can style the two cases too.

#### Text that fits its box

Put `data-sp-fit-text` on an element with a set width (and height) and the display picks the biggest font size at which its text fits, for long song names and short ones alike. It measures again when the text or the screen changes. Limit it with `data-sp-fit-min` and `data-sp-fit-max` in pixels (12 and 200 if you leave them out). It stays on one line; write `data-sp-fit-text="wrap"` to let it wrap and fit the height too.

```html
<h1 style="width:1600px" data-sp-fit-text data-sp-fit-max="160">{NOW_PLAYING}</h1>
```

#### Screens that take turns

Give elements `data-sp-screen` and they take turns, one at a time, for **Seconds on each screen**. Anything without it stays on screen all the time (a header with the clock, say).

```html
<section data-sp-screen>…now playing…</section>
<section data-sp-screen>{QR_CODE} Scan to vote</section>
```

#### Switching layouts from a schedule

The FPP plugin (0.14.47+) has a command, **ShowPilot - Set Show Display Layout**: pick one of your layouts, or **Built-in panels**, and the display switches within a couple of seconds. Put it in a playlist or a scheduled command preset to show, say, an intermission layout between shows and your main one while the show runs. With its **Screen** left empty (or **Main screen**) it changes the main screen, and any screen set to **Same as the main screen**; other screens keep their own layout. Pick a screen by name to change only that one, or **All screens** for every screen (plugin 0.14.54 and ShowPilot v0.33.291-beta.23 or later).

#### Where the QR code goes

**QR code goes to** sends the QR code somewhere other than your viewer page, like a short link. **Address shown as** changes what `{VIEWER_LINK}` and the address under the QR code say. Leave them empty for the viewer page.

### Pop-ups

Pick what gets a pop-up: votes, requests, race taps (every 25), show buttons and triggers, new messages on the wall, and a new song. **Group busy moments** turns three votes in a row into "3 people just voted". Pop-ups never say who did something.

### Look and screen

On the **Screens** tab, pick colors, an accent color, an optional background picture (shared by every screen) and the text size. The shape buttons at the top handle a TV turned on its side, and **Away from edges** helps TVs that cut off the edge of the picture. A screen showing your own layout only offers the colors behind it: the layout's CSS does the rest.

### Show times

Set the times for each day of the week: tick the days there's a show and give each a start and an end. **Same times every day** copies one day's times to the rest. Times are in the show's time zone (Settings → General).

**Special dates** override their weekday: a later show on Christmas Eve, an early one, or no show at all (untick **Show**). Tick **Every year** for a date that repeats; leave it unticked for this year only.

The countdown counts down to the next show from these, and `{SHOW_HOURS}` and `{SHOW_START}` show the hours of the show that's on or coming next.

### When the show is off

**The show counts as on** decides when the display shows the show (now playing, the live board) and when it shows the "off" screen:

- **While songs play** (the default): while the mode isn't Off and a song has played in the last 10 minutes. A sequence that plays before the show, like a static look at dusk, counts too.
- **During show times**: only between the start and end of **Show times**, and never while the mode is Off. A sequence before the show still gets the countdown. With no show times set, it works like **While songs play**.
- **Always on** / **Always off**: whatever plays.

The FPP plugin's commands **ShowPilot - Turn Show Display On**, **ShowPilot - Turn Show Display Off** and **ShowPilot - Set Show Display Mode** turn the display on or off and change this setting from a playlist or a schedule (plugin 0.14.54 and later).

When the show is off, the display shows what you pick: a countdown, the QR code, the custom slide, the display dimmed, or a black screen. **Protect the screen** moves everything a few pixels now and then, and **Reload the page every night** keeps a screen that runs for weeks fresh.

If the screen can't reach ShowPilot (the network drops, or ShowPilot restarts), it keeps what it had with **Reconnecting…** on top. After a minute it shows your **If ShowPilot can't be reached** message instead, with the QR code if you want it, so nobody reads numbers that are out of date. It goes back to normal on its own.

### Show it inside another page

Some kiosk, sign and dashboard pages show web pages in a frame, like a kiosk plugin on your show player. Browsers only let a site show ShowPilot in a frame when ShowPilot allows it. Turn on **Allow other sites to show it** and list the sites, one per line, as each address starts: `http://` or `https://`, the name, and a port if it has one. For a page on the show player itself, that's `http://localhost`. A site you write some other way (a path after the name, or `*` for every site) is left out, and the page says so.

**Tell that page how the display is doing** sends the framing page a short message when the display starts, connects, loses ShowPilot, comes back or goes out of date, and one every 30 seconds. They go to the sites in the list only, and hold no keys or show details:

```js
window.addEventListener('message', (e) => {
  if (e.data && e.data.source === 'showpilot-display') console.log(e.data.type);   // initialized, connected, lost, restored, stale, error, heartbeat
});
```

Only the show display can be framed. Every other ShowPilot page, the viewer page and admin included, stays blocked.

### Things to know

- The preview uses pretend votes and pop-ups. Changes show there straight away and reach your screens within a few seconds.
- The display isn't counted as a viewer and can't vote or request.

---

<a id="help-virtual-show"></a>
## Virtual Show

The virtual show is a page that draws your props and plays your real sequences on them, in time with the music. It's for people who can't make it out to the show. It's a test version for now.

It's a page of its own. Nothing is added to your viewer page; link to it from there, or from anywhere else, if you want to.

### Setting it up

1. **Get the layout.** ShowPilot asks the show player for the positions of your pixels. The show player has them if you've uploaded from xLights with FPP Connect and **Models** ticked. Under **Which props to draw**, untick what visitors shouldn't see, such as lights inside the house. Each tick shows in the preview right away. To clean up a long list, type part of a name in **Find a prop** or pick a group (props are grouped by their name, such as all the "Candy Cane" ones), then press **Show all listed** or **Hide all listed**. The filters show only the shown, the hidden, or the props drawn lighter.
2. **Add songs.** Add one song to try it, or **Add the rest**. Songs are only added while nothing is playing. Sequences over 20 minutes are left out of **Add the rest**. The buttons above the list show how many songs are ready, not added yet, missing props, out of date or in error; press one to list only those.
3. **Choose who can watch.** Off (only you, while signed in), people with the private link, or anyone.

**Faster: upload your sequences.** Drop .fseq files from your xLights show folder on the Songs card, or press **Choose files**. They're full files, so no props go missing, and they go as fast as your network allows; render a batch in xLights and drop them all at once. Each file is matched to a song by its name (Alpha.fseq is the song Alpha). Big files go up in pieces, so a tunnel doesn't refuse them, and an upload that stops picks up where it stopped when you try again. An uploaded song says **uploaded**; it isn't compared with the show player's copy, so upload it again after you change it. Each file gets a row under the drop zone that says where it is: waiting, uploading (with how far), waiting its turn, being added to the Virtual Show, then **Ready ✓**, or what went wrong. The heading counts how many are done, so a big batch never looks stuck. **Clear the list** tidies it once they're done.

**Copying from the show player** goes as fast as your network allows while nothing plays, and slows to 1 MB a second as soon as a song starts, even halfway through a copy, so the show always comes first.

The show player doesn't need every light in its sequence files. If your FPPs each have only their own lights (one of the **sparse** types in FPP Connect), ShowPilot takes what's missing from the show's other FPPs. Upload a changed sequence to all of them, because an older version isn't used. A song whose props have no lights in any of the files says **Missing props**, and the page tells you how many there are. Controllers that play from their own SD card, such as Falcons, can't give their part back; for those, upload the sequence to the show player as a **full** file (FSEQ v2, not sparse) in FPP Connect, then press **Add again**.

**Big matrices are drawn lighter.** The virtual show sends at most 80,000 colors a picture so phones keep up. When your props have more lights than that, the biggest ones (usually video matrices) are **drawn lighter**: every light is still drawn, but each block of 2×2 or 3×3 lights shares one color, blended between blocks. They're marked **Drawn lighter** in the prop list. Only a single prop with more than 60,000 lights is left out.

**Only the audio port?** If a firewall lets ShowPilot reach your show player only on the plugin's audio port (8090), ShowPilot notices and has the plugin send the files itself. To keep ShowPilot off the show player's web server (port 80) altogether, turn on **Only use the audio port** under **Settings → Audio**. Tools that need that web server, such as Normalize, are off while it's on.

**ShowPilot on a rented server, or anywhere else that isn't your home?** It can't reach your show player there, so your show player connects to it and sends the files itself. You don't have to set anything up: update the ShowPilot plugin to 0.14.51 or newer, and within a minute or two the page says so and **Get the layout** works. It sends slowly on purpose (about 1 MB a second, and a quarter of that while a song plays), so a long song can take a few minutes. A small server needs room for it: keep at least 1 GB of disk space free.

Press **Get the layout again** when you move or add props. ShowPilot also checks the show player every few minutes: when the layout there changed, the page says so, and when a song's sequence changed there, that song says **Out of date**. **Update out of date** adds all of those again. **Add all songs again** does every song in one go: it copies them again one after the other, while nothing is playing, and the copies you have keep working until the new ones are in.

The preview stays in sight while you scroll, so you can see what a setting does as you change it. On a wide screen the page uses the whole width, with a bigger preview.

**Copy link** copies the link to the virtual show. It also works when you opened the admin page over http:// at a network address.

### What people see

With the show on, they see the song that's playing now, live. **Let people pick a song when they like** also lets them play any song that's ready. Drag to look around, pinch or scroll to zoom.

**The starting view:** drag and zoom the preview to how the show should open, then press **Start from this view**. The round target button at the bottom of the show brings people back to it. **Back to straight on** undoes it.

**Walking around:** press an arrow key, or the walking button. Up and down walk, left and right turn, **A** and **D** step sideways, Shift goes faster, and dragging looks around. On a phone, move with the round pad. Esc or the reset button goes back to the normal view. People can go anywhere on the property but not through the house. If your 3D house comes with its yard, the edges of that yard are the property lines; otherwise it's an area around the house. There's no walking with **My photo**, since a photo is flat.

### After the show

Do your lights stay on after the last song, showing one still scene until bedtime? Under **Between shows**, at **After the show**, pick that sequence from the list of files on your show player. It doesn't have to be one of your ShowPilot songs and doesn't need music.

The virtual show keeps following your show player when viewer control goes off, so people see your last song to its end, then this sequence on repeat for as long as the player runs it. When the player stops, the virtual lights go off too, until something plays again (unless you picked a sequence for when nothing is playing). If ShowPilot restarts in the meantime, the props glow softly instead, as they do between songs.

Pick it again with **Add again** after you change the sequence.

### When nothing is playing

While your show player is stopped, the props glow softly. To show one of your own sequences instead, pick it under **When nothing is playing**. It plays on repeat, without sound, day and night until the show starts, also after the after-show sequence has ended. It can be the same sequence as **After the show**. Your real lights aren't affected.

**On a phone:** hold it sideways to see the whole show. The page goes full screen by itself where the browser allows it, and the control bar hides after a few seconds. Tap the picture to bring it back.

### Lyrics

When lyrics are turned on for your show (the **Lyrics** page) and a song has them, an **Aa** button appears in the control bar. They start off; each person turns them on, and their device remembers it. The line being sung is big, each word lights up as it's sung, and the next line waits underneath. During long breaks they fade away.

Under **Lyrics**, choose where they show: **In the sky**, clear of your lights, or **Above the controls**, like subtitles. With a phone held sideways there's room for one line only.

### The music

The lights follow the sound, so they stay in time. There's no download button and the file is sent scrambled, but someone determined can always record what they hear.

The distance limit for phone audio doesn't apply to this page, because its viewers aren't at the show. Make sure your music license covers that before making it public.

### Your house

Under **House**, pick what stands behind your lights:

- **A plain house**, sized to your roof lights. This is what you get to begin with.
- **My 3D model**: your real house. Drop the file in, or choose it. GLB works best; glTF, OBJ, FBX, DAE, USDZ, PLY, STL and ZIP files work too. An OBJ is only the shape: choose its MTL file and pictures along with it, or a ZIP with all of them. If something was missing, **Add the missing files** adds just those. If there's more than one model in a ZIP, you're asked which one is the house.
- **My photo**: a picture of the front of your house. Use the same one as your xLights background and line it up with the sliders.
- **No house**.

#### Ground and background

Every show starts with plain ground and a starry sky. Choose what fits yours:

- **Ground**: plain, snow or grass. If your 3D house comes with its own yard, that yard is drawn on top.
- **Background**: a starry sky, a moon and pine trees, or **My picture**. A wide picture works best, with the horizon along its bottom edge. **Brightness** makes a daytime picture dark enough for a night show.

Neither is there with **My photo**: the photo is the whole scene.

#### Getting a 3D model of your house

- **From xLights**: if your layout already has a 3D house in it, press **Use the house from xLights**. It comes from the show player, so upload once with FPP Connect and **Models** ticked first. It lands where it is in xLights.
- **With your phone**: a 3D scanning app can build one from photos you take while walking along the front of the house. Do it in daylight, then export it as GLB or glTF.
- **Drawn**: from a 3D drawing program, exported in one of the formats above.

#### Lining it up

The house in the model is made as wide as your lights and stood on the ground. A yard or driveway that comes with it is left out of the measuring. If it faces the wrong way, use **Turn a quarter**, then the controls for the rest. If it's lying on its back, there's a button for that.

**Size** has **Overall** and, on top of that, **Width**, **Height** and **Depth**, for a house that comes out the right width but too tall, say. Every control has a number box: type a value, use − and +, or click the control and use the arrow keys or the mouse wheel. Hold Shift for steps ten times as big. **Fit to my lights** puts the size and position back to the automatic fit; **Start over** also undoes the turn and the props you placed.

Roof and wall lights are moved to the edge of the model's roof and onto its walls by themselves. A roof line drawn straight in xLights bends with the roof: along the eave, out around a porch or a garage that sticks out, and back.

#### Lights in the wrong place?

Pick the prop, press **Click to place**, and click on the house in the preview. For a roof line, click its left end, every corner, and its right end, then **Done**; the lights follow as you go, and **Undo last** takes back a click. Anything else takes one click. Dragging still turns the view, so you can look from the side first. The prop stays on that spot of the house, even if you move the house later. Press the prop's name under **Placed by you** to put it back.

If lights catch on a tree or bush in front of the house, turn off **Put the house lights on the model's surface**.

Big models are cut down to about 220,000 triangles so phones can draw them. The work is done in your browser and the original file isn't kept.

### Moving heads

The show player knows where your moving heads hang, but not which channels turn them or set their color. Your xLights layout does. Open **Moving heads**, press **Choose file** and pick **xlights_rgbeffects.xml** from your xLights show folder. The file is read in your browser, and only the moving heads' settings are taken from it. Then press **Add all songs again**. Do both again after you change a moving head in xLights.

The beams follow pan, tilt, dimmer, shutter and color. Gobos, prisms, zoom, focus and strobing aren't drawn.

If a song says **No lights for** a moving head, none of your FPPs has its channels. A head without a controller in xLights is one example. Upload that sequence in full to the show player, then add the song again.

### Props the wrong size?

An xLights picture isn't to scale, so a big tree can come out twice its real height next to a candy cane. Under **How tall are they really?**, type the height in feet of the ones that look wrong. Props with the same name and a number (Tree 1, Tree 2) share one box, and a star on top counts with its tree. Empty the box to go back to the xLights size, which is the gray number.

Feet are measured against your house: from the size of your 3D model, or from the edge of the roof when the model has no usable scale. A 3D layout keeps its own sizes, so there are no boxes for it.

### Pixel sizes

Normally each prop is drawn at its **Pixel Size** from xLights, so a flood set to 100 is big and a seed pixel small. Change it in xLights, upload with **Models** ticked and press **Get the layout again**. **Bigger or smaller** changes all of them together; **Automatic** works the size out from the distance between pixels instead.

A flat xLights layout is stood up into a yard: props lower on your xLights picture come nearer. A 3D layout is used as it is.

Matrices over 25,000 pixels aren't drawn, and all props together can have up to 80,000; past that, the largest are left out. A matrix over 20,000 pixels changes a little less often than the rest, because it's a lot to download: two of them can double what each visitor's device loads. If your visitors' connections or your upload speed can't keep up, make the matrix smaller in xLights.

---

<a id="help-settings-general"></a>
## General

Settings that apply to your whole show, whichever viewer page template is active: your show's name, its public web address, and whether this install is counted.

### Show name

The name of your show, for example *Lights on Maple Street*. You can use up to 200 characters. The default is **My Light Show**.

ShowPilot uses it:

- as the browser tab title on your viewer page, unless your template has its own `<title>` tag (a title in the template always wins),
- as the name under the icon when viewers install your page as an app, unless you set a separate **App name** under [Settings › App](#help-settings-app),
- as the heading on ShowPilot's basic built-in viewer page.

Changes save as soon as you leave the box. Viewers see the new name the next time their page loads.

> **Tip:** Keep it short and recognizable. It's what people see in their browser tabs and history when they come back next night.

### Public web address

The full web address where people reach your show from the internet, for example `https://lights.example.com`. It must start with `https://`. It's the address of your viewer page, and ShowPilot uses it for:

- the **Viewer QR code** on the Dashboard,
- **phone audio** for listeners on cellular data or anywhere off your home network (people on your own network still use the faster direct path),
- the **ShowPilot phone app**: the app reaches your show through it, and the app's directory checks it belongs to this ShowPilot before listing your show.

Leave it blank if your ShowPilot isn't reachable from the internet. To set one up, see [Settings › Public Access](#help-settings-public-access).

> **Note:** Before v0.33.280 this was called **Public base URL** and lived in Settings › Audio. The saved address carried over; nothing to re-enter.

### Install count

Once a day, ShowPilot sends one anonymous check-in that says "one more install is running". It helps the people who make ShowPilot see how many shows use it, which versions they run and what they run on.

What is sent is only a random ID made on this install, the product name, the version, what it runs on (Windows, macOS, Linux or Docker, nothing more exact), and your map choice below. No show name, web address, IP address or settings are sent, and nothing comes back. The line **Exactly what's sent** shows the actual message, word for word.

The first time you open the admin after this feature arrives, a short notice asks whether to **Keep it on** or **Turn it off**. You can change your answer here at any time.

| Setting | What it does |
|---|---|
| **Count this install** | Sends the daily check-in. On by default. Turn it off and nothing is sent. |
| **Put my show on the map** | Optional. Adds your show to the public map of where ShowPilot shows are. Choose **Off** (the default), **Country only**, **State / region** or **Town**. Only available while **Count this install** is on. |

The map doesn't use your show's location setting. ShowPilot still sends no location; the counter makes a rough guess from the connection and keeps only the level you pick. **Town** is rounded to about 10 km, and is often the nearest big town rather than your own.

> **Tip:** If the checkbox is greyed out with a note under it, counting has been switched off for the whole server and can't be turned back on from here. Whoever runs your server can switch it off that way by setting `installCount: false` in `config.js`, or the environment variable `SHOWPILOT_NO_INSTALL_COUNT=1` (or `DO_NOT_TRACK=1`). A demo install never sends a count.

---

<a id="help-settings-jukebox"></a>
## Jukebox

Rules for song requests in **Jukebox** mode: how big the queue can get, how much one viewer can ask for, and how soon a song can be picked again. The **Song cooldown** settings at the bottom also apply in **Voting** mode. For how requests reach your show player, see [How ShowPilot works](#help-how-it-works).

Every change saves straight away and applies to the next request.

### Jukebox queue depth (max requests in queue)

The most requests that can wait in the queue at once, counted across all viewers. When the queue is full, viewers who try to add a song see "The queue is full. Try again later." You can set 0 to 100. The default is **0**, which means no limit.

A request counts until it starts playing, including requests already handed to your show player and waiting there.

> **Tip:** A long queue means a long wait, and people rarely stay an hour for their song. Divide how long you expect visitors to stay by your average song length for a sensible number. If your template shows the limit, use the `{QUEUE_DEPTH}` placeholder so the text always matches this setting.

### Max copies of the same song in queue

How many times one song can be waiting in the queue at once, across all viewers. Once it's reached, more requests for that song are turned away with "That sequence has been requested the maximum number of times. Try another." You can set 0 to 20; 0 means no limit. The default is **3**.

Set it to 1 if you'd rather never play the same song twice in a row from requests.

### Limit each viewer to … pending request(s) at a time

When ticked, each viewer can only have this many requests waiting at once. Their slot opens again once one of their requests plays. A viewer who tries for more is told how many they already have waiting and asked to wait. It's on by default, with a limit of **1**. You can allow 1 to 20.

This stops one person from filling the queue with their favorites. ShowPilot recognises a viewer by their phone's browser, so the same person on a second phone counts as a second viewer. For stronger protection, see [Interaction Safeguards](#help-settings-safeguards).

### Block requests for the song that's currently playing

Viewers can't request the song that's on right now; they get "That song is playing right now. Try another." On by default.

### Block requests for the song that's already up next

Viewers can't request the song that's next to play: the first song in the request queue or, if the queue is empty, the next song in your show player's schedule. They get "That song is already up next. Try another." On by default. It keeps the front of the queue from filling up with duplicates.

### Let visitors remove their own requests

When ticked, visitors can take back a request they made. Each visitor sees a **Remove** button next to their own requests in the queue list on the viewer page, and only their own. Off by default. It works in **Jukebox** mode only; in **Listen only** the buttons are hidden and nothing can be removed.

A request can be removed until it's sent to your show player. ShowPilot sends requests one at a time, when the show player asks for the next one, so only the request that's about to play is locked; everything behind it can still be removed. On FPP, when the show player asks depends on the plugin's settings:

- With **Interrupt Schedule** off, the plugin asks in the last few seconds of the song that's playing (its **Request/Vote Fetch Time**, 3 seconds by default). Visitors can remove even the next request until then.
- With **Interrupt Schedule** on, the plugin asks straight away, so the next request is locked almost as soon as it reaches the front of the queue.

If a visitor taps **Remove** just as the request is being sent, the show player gets it and the visitor is told "Too late to remove it: that song is already on its way to the show." A request is never both removed and played.

When a request is removed, the visitor's slot under **Limit each viewer to …** opens again, and the request no longer counts toward a PSA set to play every few requests.

A visitor can remove up to 20 requests a minute, far more than anyone needs; it only stops a script from adding and removing requests over and over.

ShowPilot recognises a visitor by their phone's browser, the same way as for the request limit. Someone who clears their browser's data, or opens the page in another browser, can't remove requests they made before.

If you design your own template, put the `{JUKEBOX_QUEUE}` placeholder on your page to get the buttons. The button has the class `queue-cancel`, and the visitor's own entries in the queue list have the class `showpilot-mine`, so you can style both. If your page has a `<div id="cancelSuccessful">`, ShowPilot shows it when a request is removed; otherwise your `requestSuccessful` message shows "Your request was removed." See [Viewer page templates](#help-templates).

### Hide song from the request list after it plays

When ticked, the song that's playing drops off the viewers' list, and can't be requested or voted for, until the next song starts. Off by default.

This only keeps a song away for one song. For a longer break, use **Song cooldown** below.

### Song cooldown

After a song plays, viewers can't request it, or vote for it, until its cooldown is over. It works in both Jukebox and Voting modes.

**Wait … before a song can be picked again** sets the cooldown for your whole show. Enter a number from 0 to 1440 and choose how to count it:

- **more songs** counts every song that starts after it, whatever its length. "3 more songs" means three other songs have to start first.
- **minutes** counts clock time from when the song started.

The default is **0**, no cooldown. Viewers who try to pick a cooling-down song are told when it's available again, for example "You can pick it again after 3 more songs".

When a song with a cooldown starts playing, any other requests for it still waiting in ShowPilot's queue are removed, so it doesn't play again straight away.

Categories and individual songs can have their own cooldown on the [Sequences](#help-sequences) page. A song's own cooldown wins, then its category's, then this show-wide one. Leave a song's or category's cooldown empty to use this one; set it to 0 for a song that never cools down.

> **Careful:** Switching between **more songs** and **minutes** doesn't convert numbers already set for categories or songs. "10" becomes 10 songs instead of 10 minutes, so check them on the Sequences page after switching.

#### Keep cooling-down songs on the page, greyed out, instead of hiding them

By default, a cooling-down song disappears from the viewer page until it's available again. Tick this to keep it on the page, greyed out, with a note such as "Available again after 3 more songs". Tapping it tells the viewer when it can be picked. Off by default.

If you design your own template, a cooling-down song has the class `showpilot-cooldown`, the attributes `data-cooldown` (for example "after 3 more songs") and `data-cooldown-left`, and a `.sequence-cooldown` note you can style. If your page has a `<div id="songCooldown">`, ShowPilot shows the tap message there. See [Viewer page templates](#help-templates).

#### Also skip cooled-down songs in the show player's normal playlist rotation

Cooldowns normally only affect what viewers can pick; your show player's own playlist still plays everything. Tick this and your show player also skips a song in its playlist while it's cooling down, then brings it back when the cooldown ends. Off by default. On FPP, this needs version 0.13.40 or newer of the ShowPilot plugin.

> **Tip:** Turn this on if a viewer pick and your playlist keep landing on the same song close together.

---

<a id="help-settings-voting"></a>
## Voting

Rules for **Voting** mode, where viewers vote and the song with the most votes plays next. Each "round" runs while one song plays: the leader when your show player is ready for the next song wins. For the bigger picture, see [How ShowPilot works](#help-how-it-works).

Song cooldowns (how long before a song can be voted for again) are set under [Settings › Jukebox](#help-settings-jukebox) and apply to voting too.

Every change saves straight away.

### Limit each viewer to one vote per round

Each viewer gets one vote per round. A second vote in the same round is turned away with "You have already voted this round". On by default. ShowPilot recognises a viewer by their phone's browser, so this stops one phone from stuffing the ballot.

Leave this on: the next option only works while it is.

#### Let viewers change their vote

With this on, a viewer who taps a different song moves their vote there instead of being turned away. They still have only one vote; the counts never show them voting twice. Tapping the song they already voted for does nothing. Off by default.

It's greyed out while **Limit each viewer to one vote per round** is off.

> **Tip:** Turn this on if people often vote, see another song they like better, and complain they can't switch.

### Auto-reset votes after winner plays

Clears all votes when the next song starts, so every round starts fresh and everyone can vote again. On by default, and recommended.

A PSA starting doesn't end the round: votes carry over, and the winner plays after the PSA.

> **Careful:** With this off, votes keep piling up from song to song and viewers who have voted can't vote again, so the same song can keep winning. You can clear votes by hand with **Reset Votes** on the [Dashboard](#help-dashboard).

### Block votes for the song that's currently playing

Viewers can't vote for the song that's on right now; they get "That song is playing right now. Try another." On by default.

### Block votes for the song that's already leading

Viewers can't vote for the song in the lead; they get "That song is already up next. Try another." If nobody has voted yet, the song your show player's schedule plays next counts as the leader. On by default.

It stops everyone piling onto the front-runner and keeps the vote competitive. Turn it off if you'd rather let a crowd favorite win by a landslide.

### Tiebreak

What happens when two or more songs are tied for the most votes.

With the tiebreak off (the default), the tied song that got its first vote earliest wins.

With **Enable tiebreak round on a tie** ticked, a tie at the top starts a tiebreak round instead:

1. Viewers see an urgent banner listing the tied songs, with a countdown.
2. Everyone can cast one tiebreak vote for one of the tied songs, even if they already voted this round.
3. As soon as one song leads on main votes plus tiebreak votes together, it wins and plays next.
4. If time runs out and it's still a tie, all votes for the round are thrown away and your show plays its scheduled next song.

**Tiebreak duration (seconds)** is the longest the tiebreak lasts. You can set 10 to 600 seconds; the default is **60**, and 30 to 90 seconds suits most shows. The tiebreak never runs past the end of the current song, even if the timer is longer.

> **Tip:** Keep the duration shorter than your typical song, or the song ending will usually decide the tiebreak before the timer does.

---

<a id="help-settings-race"></a>
## Race

Settings for **Race** mode. In a race, viewers tap their favorite song as many times as they like, and the song with the most taps when the race ends plays next. Each song gets a live bar, so everyone can watch the race unfold.

To start a race, choose **Race** in the **Mode** dropdown on the [Dashboard](#help-dashboard). A new race starts on its own every time a new song begins, with all taps set back to zero.

Every change saves straight away and applies from the next race.

### Race duration

How long each race lasts.

- **Race timer (seconds)** is the length of the race. Viewers see a shrinking bar and a countdown, and the bar turns red in the last 10 seconds. You can set 10 to 600 seconds; the default is **60**. When time runs out, the song with the most taps wins. If nobody tapped, there's no winner and your show carries on with its schedule.
- **End race when the current song ends (ignore timer)** drops the timer. The race stays open for the rest of the current song, and viewers see "Race ends with this song" instead of a countdown. In the song's last few seconds the song with the most taps wins and plays right after the current one. If nobody tapped, your show carries on with its schedule. When it's ticked, the timer setting is hidden. Off by default.

> **Important:** Ending with the song needs to know how long each song is. The FPP plugin sends song lengths when it syncs your playlist, so this works once your sequences have synced.

> **Tip:** A short race (30 to 90 seconds) creates excitement. Make sure it ends well before a typical song does, so the winner is ready in time.

### Win condition

**First to reach this many taps wins immediately** ends the race the moment any song reaches this many taps, even with time left. You can set 0 to 9999. The default is **0**, which turns it off: the race always runs until the timer, or the song, ends.

Pick a number your crowd can reach. Too high and it never triggers; too low and the first enthusiastic tapper wins on their own.

### Winner playback

**Interrupt current song and play winner immediately** cuts off the song that's playing and starts the winner straight away. Off by default: the winner plays after the current song finishes, like in Voting mode. A race that ends with the song never interrupts, because by then the song is over anyway.

Once a winner is decided, taps are turned away until the next song starts and a new race begins.

> **Careful:** Interrupting cuts songs off part-way, which can feel abrupt to people watching. It works best with short races and an audience that's mainly there to play.

### Viewer instructions

The text shown to viewers above the tap buttons during a race. It saves as you type. Plain text only; HTML isn't allowed.

Leave it blank to use the default: "Tap your favorite song as many times as you want — most taps wins!"

### Instruction font size

**Font size (CSS value)** sets the size of the instruction text. Use any CSS size, for example `0.9em`, `14px` or `1rem`. The default is **0.9em**. Leave it blank to go back to the default.

### Race styling

**Use template CSS for race UI (skip ShowPilot's built-in race styles)** stops ShowPilot adding its own look for the race rows, bars and buttons, so your template's CSS controls them entirely. Off by default: ShowPilot adds sensible styles that work with any template.

Only turn this on if your template already styles the race. The parts you'll need to style include `.race-row`, `.race-song-name`, `.race-tap-count`, `.race-bar-track`, `.race-bar-fill`, `.race-tap-btn` and `.race-instructions`. See [Viewer page templates](#help-templates).

> **Careful:** With this on and no race styles in your template, the race shows as plain, unstyled text and buttons.

---

<a id="help-settings-show-buttons"></a>
## Show Buttons

Buttons on your viewer page that visitors press to run something on your show while it plays. A button can start an FPP effect on top of the running sequence, run an FPP command preset, or run an FPP script. Use them for props a crowd will love to set off: a fog machine, a flood light, a strobe, a snow machine, an animatronic.

The buttons only appear where your template has the `{SHOW_BUTTONS}` placeholder. In the Visual Designer, add the **Show Buttons** block instead. See [Viewer page templates](#help-templates).

Every change saves straight away, and open viewer pages update within a second or two.

### Turning them on

**Show the buttons on the viewer page** turns the whole feature on or off. Off by default.

**Buttons work** decides when visitors can press them:

- **Only while a song is playing** (the default) hides the buttons between songs and when the show is over.
- **Any time (also between shows)** keeps them working while nothing plays, for example to light a prop on a dark display.

The buttons are always hidden while viewer control is **Off** on the [Dashboard](#help-dashboard), and while the FPP plugin isn't connected.

**Each visitor waits between presses (seconds)** stops one person from pressing every button over and over. You can set 0 to 600; the default is **10**.

**Heading above the buttons** is the text shown over the row of buttons. Leave it empty for no heading.

**Layout** is **A row that wraps** (buttons side by side, wrapping onto new lines on a phone) or **Two columns**, which suits four or more buttons.

### Buttons

Each button in the list shows how it looks, what it runs and how long it waits after a press. Drag a button by its dots to change the order on the page (or click in its row and press Alt+↑ / Alt+↓), **Edit** to change it, and **Delete** to remove it.

**Test** runs the button on your show straight away, ignoring its wait, so you can check your prop works. Buttons must be turned on for the plugin to pick it up.

#### Adding a button

Choose **+ Add a button**, then fill in:

| Setting | What it does |
|---|---|
| **Label** | The text on the button, up to 40 characters. |
| **Emoji (optional)** | Shown before the label, such as 💨 or 💡. |
| **Color** | The button's color. Tick **Page default** to use red, or a color your template sets. |
| **What it does** | **FPP effect (.eseq or .fseq)**, **FPP command preset** or **FPP script**. See below. |
| **Wait after a press (seconds)** | After anyone presses it, the button is greyed out for everyone for this long, with a countdown. 0 to 3600; the default is **30**. |
| **On (shown on the page)** | Untick to hide this one button without deleting it. |

#### What a button can run

- **FPP effect (.eseq)**: enter the effect's file name as FPP shows it in **Content Setup › File Manager › Effects**, for example `Flood.eseq`. The effect plays once on its own channels, on top of whatever sequence is playing, then those channels go back to the sequence. Export effects from xLights as an FPP effect (`.eseq`). A sequence (`.fseq`, from **File Manager › Sequences**) also works: FPP plays it as an effect with FSEQ Effect Start, which needs the ShowPilot plugin **0.14.46** or newer.
- **FPP command preset**: enter the name of a preset from FPP's **Content Setup › Command Presets**. A preset can hold any FPP command, so this is the most flexible choice: an overlay model effect, turning a GPIO output on, or a script with arguments.
- **FPP script**: enter a script's name from FPP's **File Manager › Scripts**, for example `fog_on.sh`.

> **Important:** If the playing sequence also lights the prop's channels, the effect takes them over while it runs, so the prop stops following the music for a moment. Buttons work best with props your sequences leave dark.

> **Tip:** A flood light is a good first test. In FPP, make a preset called "Flood Off" with **Overlay Model State** set to **Disabled** for the light's model. Then make a preset called "Flood On" with two commands: **Overlay Model Fill** on the light's model, and **Trigger Command Preset In Future** running "Flood Off" a few seconds later (FPP counts that wait in milliseconds, so 5000 is 5 seconds). Point the button at "Flood On".

### How a press reaches your show

When a visitor presses a button, ShowPilot checks its wait and the visitor's own wait, then holds the press for the FPP plugin. While buttons are on, the plugin checks for presses about twice a second and runs each one in FPP. A press usually reaches the show within a second. A press the plugin doesn't pick up within 15 seconds is dropped rather than firing late.

Access codes and location checks from [Interaction Safeguards](#help-settings-safeguards) apply to the buttons too, as does the blocked IP list.

---

<a id="help-settings-audio"></a>
## Audio

Everything about **Listen on Phone**, ShowPilot's built-in way for viewers to hear your show through their phones. For the whole picture, from syncing songs to fixing timing, see [Phone audio, start to finish](#help-phone-audio).

> **Tip:** If this page only shows **Phone audio is off for this show**, the server's host has switched phone audio off for your show. Viewers won't see a Listen button. Everything else in ShowPilot works as usual.

### Audio enabled

The master switch for ShowPilot's phone audio. Leave it on to let viewers listen on their phones.

Turn it off if you send audio another way (an FM transmitter, a separate phone-audio service, Icecast) and don't want ShowPilot involved at all. With it off:

- the Listen button disappears from your viewer page,
- ShowPilot stops serving audio,
- your show player stops uploading songs to ShowPilot, which saves disk space and makes syncing faster.

The other settings on this page have no effect while it's off.

### Listen-on-Phone player

#### Let listeners adjust audio timing

Adds a small timing button to the phone player. Phones can't measure the delay of Bluetooth speakers or car stereos, so a listener using one can shift the sound earlier or later until it lines up with the lights. Each listener's adjustment is saved on their own phone and applies after the page reloads.

#### Slider range

How far listeners can move the timing slider, in milliseconds. Negative values play the audio later (for "the music is early"); positive values play it earlier (for "the music is late"). The default is **−500 to +1000**. You can allow from −2000 up to +3000.

> **Tip:** Car stereos and Bluetooth speakers usually make audio late, so most listeners need the positive side. Keep the range tight enough that the slider is easy to use.

#### Show a tip in the timing sheet

Adds a hint in the timing sheet: play the show on a second phone's speaker and adjust until the two sound together. For step-by-step help right on the viewer page, add the **Audio Sync Help** block to your template in the Visual Designer.

### Most phones listening at once

Sets how many phones can listen at the same time. **0** means no limit, which is the default.

Every server has a point where too many phones slow it down for everyone. With a limit, the people already listening are protected. New listeners see "Lots of people are listening right now" and the music starts by itself as soon as there's room. A phone that was listening in the last 2 minutes always gets back in, so a locked screen or a lost signal doesn't cost anyone their place. Signed-in admins aren't counted or turned away.

### Faster music on phones

Two ways to get music to phones sooner and with less data. The Virtual Show uses them too. Both are off until you turn them on, and turning one off takes phones back to how it was within seconds.

- **Quick start:** someone who starts listening mid-song normally waits until the whole rest of the song is there. With this on, they hear it as soon as the first few seconds of music are there, and the rest downloads while it plays. The sound is the same. The page also gets its timing ready before anyone taps Listen, so the music starts sooner after the tap. On some Bluetooth speakers you may hear it shift slightly in the first few seconds, while it lines up with the show.
- **Smaller songs:** makes a copy of each song in a newer format (Opus, 128 kbps), usually about a third smaller, and sends that to phones that can play it. ShowPilot works through the songs you already have in the background, and does new ones as they come in. A little detail is lost, which is usually hard to hear. Phones that can't play the copies, and songs without one (because they're small already, for example), get the song as it is.

With **Quick start** on, a phone also keeps the songs it has heard, so one that comes around again isn't downloaded again (for up to 30 days, or until the phone needs the space).

**If your show is behind Cloudflare:** with Quick start on, every phone asks for the same pieces of a song, so Cloudflare can keep them and hand them out itself. Your internet connection then sends each piece about once, not once per phone. It normally does this by itself. If you have a rule that bypasses the cache for your whole site, add one for the songs:

1. In Cloudflare, open your domain, then **Caching → Cache Rules → Create rule**.
2. Choose **Edit expression** and paste this, with your own address in place of `show.example.com`:
   `(http.host eq "show.example.com" and starts_with(http.request.uri.path, "/api/audio-stream/") and http.request.uri.query contains "fix=1")`
3. Set it to **Eligible for cache**, leave the rest as it is, and put the rule last in the list.

Cloudflare's terms let them limit sites that send a lot of audio through their cache without a paid media plan. If you'd rather not have songs kept there, make a rule with the same expression set to **Bypass cache**. Everything works the same without it.

To see what a phone gets, open your viewer page with `?debug=1` at the end of the address and start listening. The **song file** line at the top says Opus (smaller) or MP3, how much was downloaded, and how long the first part took.

**Your songs are never changed.** The copies are kept apart from them, and need about two thirds as much disk space as the songs do. **Turn off and delete the copies** removes them all. Copies aren't in the backup made before an update, because they can always be made again.

### Audio distance gate

Only lets people listen if they're near your show. Recommended if you play licensed or copyrighted music without streaming rights. You can leave it off for original music, or music you have rights to stream.

- **Restrict audio playback to listeners within radius** turns it on.
- **Audio radius (miles)** is how close a listener has to be. It's usually smaller than the radius used for voting and requests.

When a viewer taps the Listen button, their phone does a fresh location check, so an old or faked location doesn't get through. Location is checked again every 15 minutes while they listen, so someone who drives away is cut off.

> **Admins:** with **Signed-in admins skip location checks** on in [Interaction Safeguards](#help-settings-safeguards), a phone that's signed in to the admin skips this limit, so you can listen from anywhere. Everyone else is still checked.

> **Important:** The gate measures distance from your show's location, which you set in [Interaction Safeguards](#help-settings-safeguards). Set that first, or the gate can't work.

### Audio sync offset

Moves the audio for **every** listener, in milliseconds, so you can match it to your speakers and lights. The change applies from the next song.

- Phones sound **ahead** of the lights: use a **positive** value (delays the audio).
- Phones sound **behind** the lights: use a **negative** value.
- The **−/+** button flips the sign.

> **Careful:** This affects everyone. If only one person is off, it's usually their own Bluetooth or car audio, and the listener timing button above is the right fix.

### Audio daemon

The **Daemon port** is where ShowPilot reaches the audio helper the FPP plugin runs on your show player. That helper reports exactly where each song is, many times a second, which is what keeps phones in sync. The default is **8090**. Only change it if you changed the port in the plugin too; the two must match.

**Only use the audio port** keeps ShowPilot off your show player's web server (port 80), for a show player behind a firewall that only lets ShowPilot through on the audio port. The music then comes from the audio port, and the plugin (0.14.51 or newer) sends the Virtual Show's files itself. Tools that need the web server, such as Normalize, are off while it's on.

### External audio access

Listeners on cellular data, or anywhere off your home network, can't reach your ShowPilot by its local address. Their players get the music from your **Public web address**, set in [Settings › General](#help-settings-general), while people on your own network still use the faster direct path.

---

<a id="help-settings-app"></a>
## Install as App

Lets people add ShowPilot to their home screen as an app that opens full-screen, without the browser's address bar. You can turn this on separately for your admin pages and for your viewer page.

This is about installing your own pages as a home-screen app. Listing your show in the ShowPilot phone app is on [Settings › ShowPilot App](#help-settings-showpilot-app).

### Admin app

Tick **Enable Install as App for admin** to let you and other admins install the admin pages as an app. It's called **ShowPilot Admin** and uses the ShowPilot icon; neither can be changed. Off by default.

After turning it on, reload the page so your browser notices. Then:

- **Chrome or Edge on a computer, and Android:** the browser offers to install, often with a small icon in the address bar. You can also use the **Install ShowPilot Admin** button.
- **iPhone and iPad (Safari):** tap Share, then **Add to Home Screen**. On these devices the button reads **How to install on iOS** and shows the steps.

The button changes to **Already installed** when you're using the installed app. If your browser isn't ready to install, tapping the button shows a short report of what it found and the likely reason, for example that the app is already installed, that you dismissed an install offer recently, or that the browser doesn't support installing apps.

> **Tip:** Installing the admin on a phone or tablet makes it quick to reach during the show. For a big-button remote, also look at the [Cockpit](#help-cockpit).

### Viewer app

Tick **Enable Install as App for viewer** to let viewers install your show page as an app. Off by default.

When it's on, browsers that support it show a small **Install app** button in the bottom-left corner of your viewer page. Viewers can tap × to hide it; it then stays hidden on that phone. On iPhone and iPad, viewers use Share, then **Add to Home Screen**.

#### App name

The name viewers see under the icon on their home screen. You can use up to 60 characters. Leave it blank to use your **Show name** from [Settings › General](#help-settings-general).

Keep it short. Where space is tight, only the first 12 characters are used, and phones cut long names off.

#### App icon

The picture viewers see on their home screen and on the **Install app** button. Choose a PNG or JPEG file; it saves as soon as you pick it, and a preview appears below. **Clear** removes it.

Use a square image, 512×512 pixels or larger. The file must be under 250 KB, and a 512×512 PNG usually is. Without an icon, viewers get the ShowPilot icon.

> **Tip:** Phones may crop the corners of the icon into a circle or rounded square, so keep important details away from the edges.

---

<a id="help-settings-showpilot-app"></a>
## ShowPilot App

Everything for the ShowPilot phone app is on this page. The page is marked **Coming soon** because the app isn't in the app stores yet; the settings work now, so your show is ready when it is.

### List my show

Tick **List my show in the ShowPilot app** and your show is listed straight away; the line under the switch says **Listed** when the app's directory has it. There's nothing else to press: whenever your show name, town, address, location or Public web address changes, ShowPilot updates the listing by itself. While listed it also tells the directory once a minute whether a song is playing, so the app can show your show as live.

Untick it and your show is removed from the app at once. If the directory can't be reached right then, ShowPilot keeps trying every minute until it's gone, and the line says so.

Listing needs two things, and the page tells you if either is missing:

- a show location: enter your **Show address** on this page, or set it in [Interaction Safeguards](#help-settings-safeguards), and
- a **Public web address** that starts with `https://` in [Settings › General](#help-settings-general). Phones on cellular reach your show through it, so a home network address won't work.

### What people see

| Item | Where it comes from |
|---|---|
| **Name** | Your show name from [Settings › General](#help-settings-general). |
| **Town** | Optional. Shown under your name. Leave it blank and the app shows no town. |
| **Show address** | Optional. Shown on your listing with a **Navigate** button that opens the phone's maps app. |

### Show address

Type your address and press **Save address**. ShowPilot looks it up on the map and also sets your show location from it, the same location the GPS check and the audio distance limit use. If the map can't find the address it's still saved for the Navigate button, but your show location stays as it was.

- **With an address**, the app shows it with a **Navigate** button, and your pin in the app's Directory of Shows is exact. Your address is public then, so there's nothing to hide.
- **Without an address**, there's no Navigate button, and your location is rounded to about a mile everywhere it's public: the app's list, the Directory of Shows and your viewer page.

### Where your show appears

- **Shows near you**, the app's main list, shows your show to phones within about a mile of it. That distance is the same for every show.
- **Directory of Shows** puts shows on a map with a list, and people pick how far to search, in miles or kilometres depending on where they are.

**What gets sent** shows exactly what ShowPilot sends to the directory.

> **Tip:** Without an address and with the audio distance limit on, the phone audio player checks with your server about every 30 seconds instead of comparing positions on the phone, because the page doesn't carry your exact location.

---

<a id="help-settings-safeguards"></a>
## Interaction Safeguards

Controls who can vote, request songs and tap in races. These settings also set your show's location, which the audio distance gate in [Settings › Audio](#help-settings-audio) uses.

The checks on this page apply when a viewer votes, makes a jukebox request, taps in a race or sends you a message. Viewers can still open your page and see what's playing.

### PSAs

PSA settings (automatic PSAs, and sending a PSA right now) are on the [PSAs](#help-psas) page.

### GPS proximity check

Turn on **Require viewers be within radius of show location** so only people near your display can vote, request or tap. When a viewer tries, their phone asks for permission to share its location; if they're too far away, or refuse, they get a message instead.

- **Show latitude** and **Show longitude** are your display's position.
- **Radius (miles)** is how close viewers must be. The default is **0.5**; you can set 0.1 to 50.
- **Signed-in admins skip location checks** (off by default) lets you vote, request and listen from inside the house or away from home. A phone that's signed in to the admin then skips this check and the [audio distance limit](#help-settings-audio). Sign in to the admin in the same browser you open the viewer page in. Everyone else is still checked, and the access code (if it's on) still applies to you.

> **Miles or kilometres:** ShowPilot picks the unit from your show's location: miles in the US and UK, kilometres elsewhere. All radius fields, and the message viewers see when they're too far away, use it. It changes on its own a moment after you set the location.

You don't have to type the coordinates yourself:

- Type your address in the box and press **Find Coordinates**. ShowPilot looks it up and fills in both fields.
- Or, standing at your display with a phone or laptop, press **Detect My Current Location** and allow the browser to use your location.

The **Location preview** map shows the point and the radius, so you can check the circle covers your street and viewing area.

> **Important:** If the check is on but no show location is set, every vote and request is refused. Set the coordinates before you turn it on.

> **Tip:** Phone location indoors or in a car can be off by a few hundred feet. A radius a little bigger than your viewing area avoids turning away people who are really there.

The same coordinates are used by the audio distance gate on [Settings › Audio](#help-settings-audio), even if this check is off.

### Show in the ShowPilot app

Listing your show in the ShowPilot phone app is on its own page now: [Settings › ShowPilot App](#help-settings-showpilot-app). It uses the show location above. Saving a show address on that page also sets this location.

### Location code

Another way to make sure viewers are really at your show: put a code on a sign in your yard, and viewers must enter it before they can vote or request.

- Turn on **Require viewers to enter a code to interact**.
- Type the code in **Access code**, for example `1234`.

Your viewer page needs a place to type the code. Add these to your template:

- `{LOCATION_CODE}` shows the code input box. It shows nothing while the code is off.
- `{location-code-dynamic-container}` goes inside an element's opening tag, so that element (for example, a heading that says "Enter the code from the sign") only shows while the code is on.

See [Viewer page templates](#help-templates) for how placeholders work.

> **Careful:** If the code is turned on but **Access code** is empty, nobody is asked for a code and everything is let through.

> **Tip:** Change the code now and then, so people who saw it once can't keep using it from home.

### IP blocking

**Blocked IPs** stops specific internet addresses from voting, requesting, tapping in races or sending messages. Blocked viewers can still open your page. Separate addresses with commas.

Enter full addresses (`203.0.113.7`) or ranges (`203.0.113.0/24`). These stay blocked until you remove them. To find a spammer and block them for a set time, or by their phone instead of their address, use the [Visitors](#help-visitors) page.

> **Careful:** Many phones on the same mobile network, or everyone on a shared Wi-Fi, can share one address. Blocking it can block innocent viewers too.

### View-source deterrent

Turn on **Enable view-source deterrent on viewer page** to discourage visitors from copying your viewer page, for example a template you bought from a creator. With it on:

- the usual keyboard shortcuts for viewing source and developer tools do nothing,
- right-clicking the page is disabled,
- anyone who views the page source sees a friendly "nothing to see here" note instead of your template.

Viewers see and use your page as normal. The Template Editor's preview isn't affected.

> **Important:** This only stops casual snooping. Someone determined can still open the browser's developer tools from its menu and see the page. Don't rely on it to protect a license.

---

<a id="help-settings-public-access"></a>
## Public Access

Puts your ShowPilot on the internet so viewers can reach it from their phones on cellular data, with no port forwarding and no router changes. It uses a **Cloudflare Tunnel**: you bring your own free Cloudflare account and a domain in it, and ShowPilot runs the tunnel for you.

The page walks you through it in steps. What you see depends on how far you've got.

### Status and Architecture

The badge at the top right sums up the tunnel:

| Badge | Meaning |
|---|---|
| **Not Installed** | The tunnel program isn't on this server yet. |
| **Needs Token** | Installed, but not connected to your Cloudflare account. |
| **Connecting…** | Running and trying to reach Cloudflare. |
| **Tunnel Online** | Connected. Your show is reachable at the address you set up in Cloudflare. |
| **Stopped** | Set up, but switched off. |

**Status** says the same thing in a sentence. **Architecture** shows the kind of processor your server has. The tunnel works on Macs, 64-bit Windows, and Linux servers with a supported processor (64-bit Intel/AMD, 64-bit ARM, or 32-bit ARM such as older Raspberry Pis). On anything else the install button is greyed out and the page says why.

### Step 1: install the tunnel runtime

Press **Install Cloudflare Tunnel**. ShowPilot downloads Cloudflare's tunnel program from its official releases into ShowPilot's own data folder. It takes about 30 seconds on most connections. Nothing else on your server is changed.

The Windows installer already includes it, so there you can go straight to step 2.

### Step 2: connect a Cloudflare tunnel

You need a free Cloudflare account with a domain added to it. Press **Show me how →** on the page for the steps. In short:

1. In your Cloudflare dashboard, go to **Networks → Tunnels** and press **Create a tunnel**. Choose the **Cloudflared** connector and give it any name.
2. On the next screen, copy the **token**: the long string after `--token` in the install command. Don't run the command; you only need the token.
3. Press **Next**. On the **Public Hostname** page, pick a subdomain (for example `show`) and your domain, and set **Service** to `HTTP` with the URL `127.0.0.1:3100`. Use a different port if your ShowPilot runs on one. Save.
4. Back in ShowPilot, paste the token into **Tunnel token** and press **Save Token & Start Tunnel**.

The tunnel starts straight away and the badge should turn to **Tunnel Online** within a few seconds. Your show is then live at the hostname you picked.

> **Careful:** Treat the token like a password. Anyone who has it can connect to your tunnel. ShowPilot stores it only on this server and clears the box once it's saved.

> **Tip:** Cloudflare can also protect the `/admin` part of your address with **Cloudflare Access**, so only you can reach the admin pages. Viewers don't need it. It's free for small numbers of users and well worth setting up.

If you use Listen on Phone, also enter your new address as the **Public web address** in [Settings › General](#help-settings-general), so listeners off your home network can hear the show.

### Controlling the tunnel

Once a token is saved, these buttons appear:

| Button | What it does |
|---|---|
| **Start Tunnel** / **Stop Tunnel** | Turns the tunnel on or off. While it's off, nobody can reach ShowPilot from the internet; it still works on your own network. |
| **Restart** | Stops and starts the tunnel. Try this first if it seems stuck. |
| **Replace Token** | Shows the token box again so you can paste a different token, for example after making a new tunnel in Cloudflare. Saving it restarts the tunnel with the new token. |
| **View Logs** | Shows the tunnel's recent messages. Use **Refresh** to update them and **Hide** to close them. |
| **Uninstall** | Stops the tunnel, deletes the saved token and removes the tunnel program. Your tunnel in Cloudflare isn't touched, so you can reinstall later and paste the same token. |

The tunnel starts by itself whenever ShowPilot starts, as long as a token is saved. If it drops, ShowPilot keeps trying to reconnect, waiting a little longer between tries (up to a minute).

> **Careful:** **Stop Tunnel** lasts only until ShowPilot next restarts, when the tunnel starts again. To keep it off for good, use **Uninstall**.

### Updating the tunnel program

Below the buttons, ShowPilot shows the installed version of the tunnel program and whether a newer one is out. Press **Update to …** (or **Reinstall latest** when you're already up to date) to get the latest version; your token is kept and a running tunnel is restarted. **Check again** looks for a new version now.

> **Tip:** If you're using this page through the tunnel itself, it loses connection for a few seconds while the tunnel restarts. Leave it open and it comes back.

### When the tunnel won't connect

If the badge stays on **Connecting…**, the logs open by themselves so you can see why. The usual causes:

- The token was copied incompletely or with extra spaces. Copy it again and use **Replace Token**.
- No public hostname is set for the tunnel in Cloudflare, or its service address or port is wrong.
- The server can't reach the internet.

> **Important:** The tunnel token isn't included in backups. After restoring a backup on a new server, install the tunnel again and paste your token. You can always get it again from your Cloudflare dashboard.

---

<a id="help-settings-backup"></a>
## Backup & Restore

Saves your whole ShowPilot setup to one file, and loads it back. Use it before big changes, at the end of the season, or to move ShowPilot to a new server.

### Export configuration

Press **Download backup** to save a file named like `showpilot-backup-2025-12-01-1830.json`. It contains:

- your **settings**, including your viewer mode,
- your **sequences**, with their display names, artists, categories, order and visibility,
- your **viewer page templates**,
- your **admin users**, including their passwords (stored scrambled, never as plain text),
- the **secrets** your server uses: the show token your show player connects with, and the key that keeps admins signed in.

Two options add more:

| Option | What it adds |
|---|---|
| **Include cover-art images** | The song artwork stored on this server. Makes the file bigger. Images over 2 MB are left out. |
| **Include play stats** | When each song last played and its play counters. Turn this on when moving servers and you want to keep that history; leave it off for a fresh start. |

Not included: the audio files your show player uploads (it uploads them again on its next sync), and the token for [Public Access](#help-settings-public-access).

> **Careful:** A backup file holds your show token and admin passwords. Keep it somewhere private, like you would a password, and don't post it or send it to people you don't trust.

### Restore from backup

Choose a backup file with the file picker. ShowPilot checks it, then shows **Choose what to restore**: when the backup was made and which ShowPilot version made it, and a panel for each part with counts from the backup and from this server.

Nothing changes until you press **Apply restore**. Press **Cancel** to back out.

#### Settings, Sequences, Templates, Admin users

Pick what to do with each part:

| Choice | What happens |
|---|---|
| **Replace** | Deletes what this server has for that part and puts in exactly what's in the backup. |
| **Merge** | Adds items from the backup and updates ones with the same name (same sequence name, template name or username). Items only on this server are kept. Not offered for Settings, which is one set of values. |
| **Skip** | Leaves that part alone. |

One setting is never changed by a restore: **List my show in the ShowPilot app**. It stays as it was on this server, so a test copy made from your backup doesn't try to list itself in place of your real show.

Settings default to **Replace**; the others default to **Merge**. The counts help you decide: **In both**, **Only in backup** and **Only in destination** (this server).

> **Tip:** If you skip templates and none of the restored ones is active, ShowPilot makes one active so your viewer page still works.

#### Secrets (login key and show token)

**Replace** puts the backup's show token and sign-in key on this server, so your show player keeps working without pasting a new token. The rest of this server's own setup (its port, where the database lives) is left as it is. **Keep current secrets**, the default, leaves them alone.

Some backups made by older versions don't contain them, mostly from Docker and Windows installs. Then this server keeps its own, and you paste its show token into your show player.
Replacing secrets signs out every admin and needs a server restart. If ShowPilot runs under a process manager or in Docker, it restarts by itself a moment after the restore. Otherwise the message tells you the command to restart it. After the restart, sign in with the usernames and passwords from the backup.

#### Cover-art images

Shown when the backup has artwork. **Restore** writes the images to this server, replacing any with the same file name. **Skip** leaves your current images alone.

> **Careful:** A restore can't be undone. If you're not sure, download a backup of the current server first, so you can go back.

### Moving to a new server

1. On the old server, press **Download backup** with **Include cover-art images** (and **Include play stats** if you want the history).
2. Install ShowPilot on the new server.
3. On a brand-new install, the sign-in page offers to restore from a backup before you sign in for the first time. That restores everything, secrets included, and replaces the starting admin account with your own. Or sign in, go to **Backup & Restore**, and choose what to restore.
4. Point your show player at the new server. If you restored the secrets, the show token stays the same.
5. If your show was in the ShowPilot app, turn **List my show in the ShowPilot app** on again in [Settings › ShowPilot App](#help-settings-showpilot-app), and turn it off on the old server if that's still running.

A backup from an older ShowPilot loads into a newer one. A backup from a newer ShowPilot than the one you're restoring onto may be refused; update first.

---

<a id="help-settings-cockpit"></a>
## Cockpit settings

Cockpit is a big-button show remote made for a tablet at your booth or garage. This tab is where you open it and change what it shows. For a full guide to using it, see [Cockpit (tablet remote)](#help-cockpit).

### What Cockpit shows

You choose exactly which controls are on it: switches, viewer modes, actions, song categories, status readouts and live panels. Each control is a tile. You can add tiles, drag them into a different order, make them bigger or smaller, and remove the ones you don't need.

Your layout is saved to your admin account, not to the tablet. Sign in on any tablet and you get the same Cockpit. Each admin user has their own layout.

### Customize Cockpit

Opens Cockpit ready for editing. Add, move, resize and remove tiles; each change is saved as you make it. Press **Done** when you're finished. **Reset to default** puts back the standard layout.

### Open Cockpit

Opens Cockpit to use it as a remote. To change the layout later from Cockpit itself, use its **Edit layout** button.

> **Tip:** On the tablet, add Cockpit to the home screen. It then opens full-screen, like an app, without the browser's address bar.

---

<a id="help-settings-home-assistant"></a>
## Home Assistant

Connects ShowPilot to Home Assistant, so you can see your show there, start automations from it, and change the viewer page from an automation. Home Assistant talks straight to ShowPilot; nothing else has to run in between.

### Setting it up

1. In Home Assistant, install the **ShowPilot** integration. The **ShowPilot integration** link on this page has the steps.
2. On this page, press **Make a key**. ShowPilot shows its address and the new key, each with a **Copy** button.
3. In Home Assistant, go to **Settings → Devices & services → Add integration**, pick **ShowPilot**, and enter both.

> **Important:** The key is shown once. If you lose it, delete it and make a new one.

The address shown is the one you're using right now. If Home Assistant is on the same network as ShowPilot, the local address is the better choice: it keeps working when your internet is down.

### Keys

Each key has the name you gave it and when it was **Last used**. While Home Assistant is connected that says **just now**. You can have up to 10 keys; one for each Home Assistant is enough.

**Delete** stops a key from working straight away. Home Assistant then asks for a new one.

A key can read the show's status and change the live viewer page. It can't open the admin, see anything about individual viewers, or control the show player. Keys aren't included in [backups](#help-settings-backup), so make a new one if you move ShowPilot to another machine.

### What Home Assistant gets

- The song that's playing and the one up next, the viewer mode, how many people are on the page and listening, requests waiting and votes this round.
- Whether a song is playing, and whether the show player is connected.
- Triggers for automations: the show started or stopped, a song started, a viewer requested a song, the show player connected or disconnected, the viewer page changed.

### Changing the viewer page

Home Assistant gets a **Viewer page** list with all your templates. Picking one there does the same as **Set Active** in the [Template Editor](#help-viewer-editor): the template's last saved version goes live and open viewer pages switch to it.

Some ideas: a "show is cancelled" page when it's windy, a "starting soon" page before the show, or a "back shortly" page when the show player goes offline.

> **Careful:** [Scheduled Switches](#help-viewer-schedule) and Home Assistant both change the same page, and whichever ran last wins. The server log under [Settings › Debug](#help-settings-debug) says what made each change.

### Checking that ShowPilot is up

Uptime monitors can open `/health` on your ShowPilot address. It answers while ShowPilot is running. With `/health?player=1` it also checks that the show player is connected, and reports an error (503) when it isn't. Neither needs a key.

---

<a id="help-settings-updates"></a>
## Updates

Updates ShowPilot from inside the admin. ShowPilot downloads the new version, keeps your data and settings, and restarts itself. It also saves a copy of your data first, so you can roll back if something goes wrong.

### Update status

The box at the top shows:

- **Current version**: what this server is running.
- **Latest version**: the newest version on your update channel, with a link to its **release notes**.
- A badge: **Update available** or **Up to date**.
- **What's new**: the changes between your version and the latest one, newest first. Each change is labelled as a bug fix, feature update or feature request. When you're up to date, it shows what's new in your own version instead.
- **Last checked**: when ShowPilot last looked for updates.

ShowPilot checks by itself shortly after it starts and every few hours after that. When an update is out, the Dashboard also shows a notice.

> **Tip:** Update checks go to GitHub, which answers only 60 checks an hour from one network to anyone not signed in, shared by every device on that network. If that's used up, the page says so and when it resets. ShowPilot checks again by itself after that.

### Update channel

Choose which updates this server gets:

| Channel | What you get |
|---|---|
| **Stable** | Only full releases. Fewer, bigger updates, each with release notes. Recommended for most shows. |
| **Master** | Every fix and feature as soon as it's ready. More frequent updates; you get the newest things first. |

Changing the channel doesn't install anything by itself. On **Master**, the status box shows how many updates you're behind and the button reads **Install … Master update(s)**.

To go back from Master to Stable, select **Stable**. If this server is running a Master update newer than the latest release, a **Go to Stable …** button appears to move you onto the latest release.

### Check for updates

**Check for updates** asks for the latest version right now, instead of waiting for the next automatic check.

### Update now

When an update is available, the button reads **Update to …** (or **Install … Master update(s)** on Master). Press it and confirm. Installing usually takes 30 to 60 seconds, then the server restarts and the page reloads by itself. Viewers on your page reconnect automatically.

Before installing, ShowPilot makes some safety checks:

- There must be at least 200 MB of free disk space.
- Your show database must be healthy.
- No voting round with votes in it, and no pending jukebox requests.

If a check fails, the page lists why. The disk-space and database checks must be fixed first. For the show checks you can press **Update anyway**, but viewers in the middle of voting or waiting in the queue will be disrupted. Updating between shows is best.

> **Tip:** Update when your show is off for the night, not while viewers are voting.

### If an update doesn't work

If the new version can't be installed, for example because the internet connection dropped or the disk is full, ShowPilot puts the version you had back and keeps running. The Updates page says what went wrong. Fix that and update again.

If it says **don't restart**, the old version could not be put back completely. Your show keeps running, but follow the repair step on the page before you restart ShowPilot.

### Roll back to previous version

After an update, **Roll back to …** takes you back to the version you had before. It also puts your data back as it was just before that update.

> **Careful:** Rolling back restores the data copy taken before the update. Any changes you made since updating (settings, sequences, templates) are lost. Only one copy is kept: the one from the most recent update.

The copy holds only ShowPilot's own data and settings: the database (songs, settings, stats, templates), its keys, the tunnel settings, the pictures you uploaded, and a few small settings files. Everything else, like the audio cache, the announcement voices, the lyric timing engine and its models, and the Virtual Show's songs and 3D house, isn't copied, so updates stay quick. A roll back leaves those as they are. A bigger copy left by an older version is trimmed down to the same things when ShowPilot starts.

The copy doesn't include the cached song audio, which your show player uploads again on its next sync.

### Beta channel

This section appears only when a beta build newer than your version exists, or when you're already running one. Beta builds are unfinished test versions shared to track down specific problems. They may break your viewer page, audio or show control, and they aren't supported.

Don't install a beta unless you've been asked to test one. To install it, tick the box to confirm you understand, then press **Install beta …**. Your data is copied first, as with any update.

While a beta is running, a notice says so. To leave, use **Return to stable …** or **Roll back to …**.

### Update source

Normally updates come from ShowPilot's own GitHub project. If you keep your own copy of ShowPilot on GitHub (a fork), open **Update source**, enter it as `account/repo` or paste its github.com address, and press **Use this repo**. It must be a copy of ShowPilot.

**Branch** is the branch to follow. ShowPilot looks up the repo's branches and lists them in a dropdown. If it can't (a private repo without a token, for example), type the branch instead, or leave it blank for `main`.

If the repo is private, ShowPilot needs a **GitHub token** to read it, even if it's your own repo:

1. On GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens** and press **Generate new token**.
2. Under **Repository access**, choose **Only select repositories** and pick the repo.
3. Under **Permissions**, add **Contents** and leave it on read-only.
4. Copy the token, paste it into **GitHub token** in ShowPilot, and press **Use this repo**.

If the repo belongs to someone else's personal account, use a classic token with the `repo` scope instead. That kind of token can also change your repos, so take extra care of it.

The token stays on this server, along with the repo and branch, also after **Back to ShowPilot**. To switch to your repo again, open **Update source** and press **Use this repo**; it's all still filled in. ShowPilot remembers the last five repos that have a token. It's never shown again, and it isn't in ShowPilot backups. **Remove token** deletes it. When a token expires, the page says so; paste a new one and press **Use this repo**.

While a custom source is set, the page shows a warning, and the server follows that copy's branch; there's no Stable, Master or beta choice. Press **Back to ShowPilot** to return to normal updates; your saved channel comes back, and the token and branch stay saved for next time.

> **Warning:** Only use a copy you trust. An update runs its code on your server.

### Running in Docker

In Docker, the in-app updater is switched off; the container gets updates when you pull a new image. The channel is the image tag you run: `:latest` for Stable, `:master` for Master, and `:beta` to test a beta. The Updates page still shows whether a newer version is out.

---

<a id="help-settings-debug"></a>
## Debug

Tools for finding out what went wrong: ShowPilot's own log, and switches that help you measure and fix Listen on Phone timing. You won't need this page day to day.

### Listeners' sync

Every phone playing the show reports its timing here every 10 seconds while it plays: the web player, and the ShowPilot app from version 1.0.6. Each listener gets a block:

- **vs show**: how far that phone's position is from where ShowPilot says the show is at that moment. Positive means the phone is ahead. It's given for the latest report and as a median and range over the last few minutes, so you can tell a steady gap from one that's growing.
- **drift** and **speed**: what the phone itself thinks its error is, and how much it's speeding up or slowing down to fix it.
- **output delay**: the delay the phone reports between playing a sound and it coming out of the speaker, and whether it came from the hardware's clock or an estimate. A phone whose output delay looks far too large or small is the usual reason one phone is ahead or behind while the others agree.
- **path** and **buffer**: how the phone is playing the audio.
- **timing**: the listener's own timing setting for that speaker. **show offset** is your Audio sync offset.

Reports are kept for 30 minutes in memory only, with no IP addresses or phone IDs. They're also included in Send to support.

### Viewer problems

Problems listeners' phones reported from the ShowPilot app (audio that wouldn't load, stopped by itself or stayed out of sync), counted by problem and phone type, plus requests and votes that were turned down, by the reason the viewer was shown. Pick **Last 3 hours**, **Last 24 hours** or **Last 7 days**. No IP addresses or viewer details are kept, and entries are deleted after 7 days.

### Send to support

Sends one report to ShowPilot support: your message, ShowPilot's version and settings, the viewer problems above and the server log. It's cleaned on your server before anything leaves: tokens, passwords, IP addresses, web addresses, email addresses, your show's name and its location are taken out.

1. Describe what's going wrong and when it started. Add your email if you'd like a reply.
2. Press **See what will be sent** to read the whole report first.
3. Press **Send**. You get a reference to mention if you also open a GitHub issue.

Nothing is sent until you press **Send**.

### Server log

A running record of what ShowPilot has been doing: what the show player was told to play, what it reported playing, requests, votes and errors. The latest lines load when you open this page.

- **Show latest** reloads the newest lines (up to the last 400).
- Type a word in the box (for example `queue`, `playing` or `error`) and press **Show latest** or Enter to see only lines containing it. Capitals don't matter.
- **Download log** saves the whole log as a text file, with a short summary at the top (ShowPilot version, viewer mode, show player details).

Times in the log are UTC, not your local time.

> **Tip:** When you report a problem, download the log soon after it happens and attach it. Say roughly when it happened, so the right lines can be found.

> **Careful:** The show token and passwords are hidden in the log, but viewers' IP addresses can appear in it. Share it only with people helping you.

### Listen on Phone diagnostics

The switches below help you troubleshoot audio sync. They're all off by default.

> **Important:** These switches affect your live viewer page, and most of them show extra readouts or buttons to **every** visitor. Turn them on while you're testing and off again when you're done.

#### Show sync debug overlay on viewer page

Pins a live readout to the top of the viewer page: drift, player position, clock offset and calibration. It's the same as adding `?debug=1` to the end of your viewer page address, except that this switch shows it to everyone.

> **Tip:** To check timing on your own phone without showing the overlay to viewers, leave this off and add `?debug=1` to the address on your phone.

#### Compensate hidden output delay (experimental)

Some phones, often Android, say their audio has no delay but quietly hold it back a little, so the music lags the lights like an echo. The overlay's `outDelay` line shows the delay ShowPilot measured. With this on, the player corrects for it too. It takes effect when the viewer page is reloaded.

#### Microphone sync measurement

Adds a **Measure sync** button to the viewer page while someone is listening. Stand near your show speakers with the phone playing the show and press it. The phone records a few seconds with its own sound on and a few with it muted, then tells you how many milliseconds the speakers are behind or ahead of the phone, and which [Audio sync offset](#help-settings-audio) to try.

Browsers only allow the microphone on a secure page, so open your viewer page by its normal `https://` address.

#### Sync probe: compare relayed timing with the show player directly

For measuring audio sync in detail. The phone player also connects straight to the audio helper on your show player, and reports how far ShowPilot's relayed position is from the show player's own, in the debug overlay and the browser console.

Browsers block this on an `https://` page. Open the viewer page by this server's local `http://` address, on the same network as your show player.

#### Show audio stats in player bar

Shows the drift and calibration readout in the small status line inside the Listen on Phone player bar. Handy for tuning sync phone by phone.

For the bigger picture on keeping phones in time with the lights, see [Phone audio, start to finish](#help-phone-audio).

---

<a id="help-plugin"></a>
## Plugin

This tab shows whether the ShowPilot plugin on your show player (Falcon Player, FPP) is talking to ShowPilot, and gives you the token that pairs the two. For installing the plugin and pairing it step by step, see [Connecting your show player](#help-fpp-plugin).

### Plugin Status

| Item | What it tells you |
|---|---|
| **Connection** | **Online** if the plugin has checked in within the last minute, **Offline** if it has been quiet longer, **Never seen** if it has never connected. |
| **Last seen** | How long ago the plugin last checked in. |
| **Plugin version** | The plugin version your show player reported. |
| **Last sync** | When the plugin last sent your playlist, and how many sequences it contained. |

The status refreshes on its own every few seconds. The same online/offline state is shown at the top of every admin page.

> **Tip:** If it says **Offline**, check that the show player is powered on and on the network, and that the plugin is running. If it says **Never seen**, the plugin hasn't been paired yet: start with the token below. More help in [Troubleshooting](#help-troubleshooting).

A sync is what fills your [Sequences](#help-sequences) list. If **Last sync** is old or shows the wrong number of sequences, see [Connecting your show player](#help-fpp-plugin) for how syncing works.

### Connect FPP

The easy way to connect: press **Find ShowPilot** on the plugin's page in FPP, then approve it here. The pop-up shows the same number as FPP, so you know it's yours. If you didn't just do that, press **Not mine**.

**Make a setup code** is for when FPP can't find ShowPilot, or ShowPilot runs somewhere else. Type the code into the plugin in FPP. It works once, for 10 minutes, and five wrong tries cancel it.

### Show Token (for ShowPilot Plugin)

The token is the key that lets the plugin control your show. You only need it to connect by hand:

1. Click **Copy**. If copying doesn't work in your browser, select the token text and copy it by hand.
2. On your show player, open the ShowPilot plugin's settings.
3. Paste it into the plugin's **Show Token** field and save.

Once the plugin connects, **Connection** here changes to **Online**.

> **Careful:** Treat the token like a password. Anyone who has it can control your show. Don't post it in screenshots or forums.

### Audio Cache

When your show player syncs, it uploads each song's audio file to ShowPilot. Phone listeners then stream from ShowPilot instead of from the show player, which is faster and copes with many listeners at once. If a file isn't cached, listeners fall back to streaming through the show player.

- **Cached files** and **Total size** show what's stored.
- **Show file list** lists each cached file with its sequence, file name, size, type and when it was cached. Files no longer linked to any sequence are marked **(orphaned)**. **Delete** removes one file; the next sync uploads it again if the song is still in use.
- **Prune Orphans** removes cached files for sequences that no longer exist or were replaced. Files for your current songs are kept.
- **Clear All** removes every cached file. The next sync uploads everything again, so it takes longer than usual.
- **Refresh** updates the numbers and the list.

> **Tip:** Use **Prune Orphans** to free up disk space after a season changeover. **Clear All** is rarely needed, and the re-upload after it can take a while with a big playlist.

For how phone audio works as a whole, see [Phone audio, start to finish](#help-phone-audio). Whether songs are uploaded at all is controlled by **Audio enabled** in [Settings › Audio](#help-settings-audio).

---

<a id="help-tools-normalizer"></a>
## Audio Normalizer

**Tools › Audio Normalizer** makes every song in your show equally loud, so nobody reaches for the volume knob when the playlist moves from a quiet ballad to a loud pop track.

It measures how loud each song actually sounds and turns the whole song up or down by a fixed amount. The mix itself isn't changed. The fixed files keep their names, length and tags, so you can put them straight back on your show player and your sequences keep working.

> **Tip:** This is different from peak normalizers and gain tags (MP3Gain or ReplayGain). Those don't match how loud songs *sound*, and FPP ignores gain tags anyway.

### FPP's own Normalize (FPP 10.3 and newer)

FPP 10.3 has its own **Normalize** in the File Manager. It measures songs the same way, but instead of changing the files it stores a volume change for each song and applies it as the song plays. ShowPilot passes that change on to phone listeners when the plugin syncs, so phones match the speakers.

Use one or the other for a song, not both:

- **FPP's Normalize** leaves your files alone. It never turns a song up past the point where it would clip, so a few quiet songs with sharp peaks may stay a little quieter.
- **This tool** rewrites the files and can use a gentle limiter, so those songs match too. It also works on older FPP.

Songs FPP has already normalized are marked **normalized on FPP** in the song list. If you send a fixed file for one of them, FPP stops applying its own setting to that song (the fixed file already has the change), so it isn't changed twice. **Restore original** brings FPP's setting back.

If the page says **ffmpeg is needed for this tool**, ShowPilot can't find the audio program it uses. The message lists what's missing and how to install it for your system. Install it, restart ShowPilot, and open the page again.

### Match songs by

How "equally loud" is judged.

- **How they sound on show speakers (recommended)** measures songs the way outdoor speakers and FM radios play them. Deep bass they can't reproduce is left out, and a typical moment of the song counts rather than a few loud bursts. Songs that get their loudness from big bass hits stop sounding quieter than the rest.
- **Standard loudness (LUFS)** puts every song exactly on the target LUFS, the standard used by streaming services and broadcasters. Bass-heavy songs can still sound quieter than the others on show speakers.

Your choice is remembered for next time. If the speaker option is greyed out, your copy of ffmpeg is missing a filter it needs, and the tool uses LUFS.

### Target loudness

The overall level the show ends up at.

| Choice | When to use it |
|---|---|
| **-18 LUFS (recommended)** | Right for most shows. The same level FPP's own Normalize uses, so songs done either way match. |
| **-14 LUFS — loud** or **-16 LUFS** | Louder; more quiet songs need the limiter to keep up. |
| **-20 LUFS** or **-23 LUFS** | Quieter; almost no song needs the limiter. |
| **Custom…** | Any value from -30 to -5 LUFS. |

Most commercial songs are mastered around -8 to -11 LUFS, so at -18 your show gets quieter overall. Raise your FPP or transmitter level once afterwards to make up for it.

With show-speaker matching, this is the level a typical song lands on. Bass-heavy songs end up slightly above it and bright ones slightly below, which is what makes them *sound* the same.

### Peak ceiling (dBTP)

No song will peak above this level. The default, **-1.5**, leaves room for MP3 encoding so nothing clips. You can set anything from -9 to 0.

### Let quiet songs reach the target with a gentle limiter

Some quiet songs have a few sharp peaks, so turning them up would push past the ceiling.

- **On** (default): a limiter tames just those peaks, and the song matches the others.
- **Off**: the song is turned up only as far as its peaks allow, and may end up a little quieter.

### Choosing songs

Pick where the songs come from:

- **Songs on FPP** lists the audio files in your show player's music folder. Use the filter box to find songs, tick the ones you want or use **Select all**, and **Refresh** to re-read the folder. This list only appears once your show player has connected to ShowPilot, because that's how ShowPilot learns its address. See [Connecting your show player](#help-fpp-plugin).
- **Files from this computer** lets you upload MP3, M4A, AAC, WAV, FLAC or OGG files. Each fixed file comes back in the same format with the same name.

Press **Normalize** to start. A batch can hold up to 300 songs, and each uploaded file can be up to 300 MB.

### Results

Each song gets a row showing its loudness **Before**, the **Change** applied, the loudness **After**, whether its **Length** is the same, and its **Status**:

| Status | Meaning |
|---|---|
| **Fixed** | A new version is ready. |
| **Already right** | The song was within 0.5 of the target and is left untouched. No need to replace it. |
| **Failed** | Something went wrong; the reason is shown under it. |

Notes under a song explain anything unusual, such as a song that couldn't get closer to the target without sounding squashed, or one that was too short to judge on speakers and was matched by LUFS instead. With speaker matching, a song that sounds very different on speakers than its LUFS reading suggests is capped at 4 dB away from standard loudness.

> **Careful:** If a row shows **Length changed — check it against the sequence before using it**, don't send that file until you've checked the sequence still lines up.

#### Adjust

Turns one song up or down by hand, on top of the automatic match, between -6 and +6 dB. The song is fixed again from the original. If you'd already sent it, send it again afterwards.

### Getting the fixed files onto your show player

- **Send to FPP** replaces one song in FPP's music folder with the fixed version. **Send all fixed to FPP** does every fixed song at once. Same names, so playlists and sequences keep working.
- **Restore original** puts the original file back after you've sent a fixed one.
- **Download** (per song), **Download fixed files (.zip)** and **Download originals (.zip)** save copies to your computer. To do it by hand, upload the fixed files in FPP's **File Manager › Audio**, replacing the old ones.

> **Careful:** Replacing a song while it's playing can cause a glitch. ShowPilot warns you if the show is playing. Do this with the show stopped.

> **Tip:** Download the originals first if you want your own backup.

Phone listeners hear the new versions after the plugin next syncs. See [Phone audio, start to finish](#help-phone-audio).

### Start over and how long files are kept

**Start over** clears the batch so you can begin a new one. If you leave the page and come back in the same browser tab, your batch picks up where it was. Files are kept on the server for 3 hours after you last open the page, then deleted.

---

<a id="help-tools-announcer"></a>
## Announcements

**Tools › Announcements** makes spoken announcements without you having to record yourself. Use it for a clip of its own ("Tune your radio to…", donation asks, "the show starts soon") to drop into a playlist, or for a voice-over on a song's intro with the music turned down underneath.

Songs keep their exact length, so their sequences stay in sync. This tool is marked **Beta**.

> **Tip:** This tool needs ffmpeg, the same as the [Audio Normalizer](#help-tools-normalizer). If the page says ffmpeg is needed, follow the install hint on the Audio Normalizer page.

### Speak live

The **Speak live** card at the top of the page has the show speakers say something within a few seconds, over whatever is playing. The song dips while the voice talks, then comes back to exactly the level it was; no volume setting on your show player changes, so an FM transmitter's level stays where you set it.

It needs a show player that supports live announcements. If yours doesn't, the card says so and stays off.

- **Live announcements on** turns it on. Off, nothing is sent and the show player doesn't ask for announcements.
- The voice is the one picked in **1. The voice** below (engine, voice and speed); picking an engine there sets it straight away. The card shows which one. If the free voices aren't installed but you've saved an ElevenLabs or OpenAI key, that voice is used instead.
- Type in the box and press **Speak now** (or Ctrl+Enter). **{song}**, **{next}** and **{show}** are replaced with the song playing, the next song and your show name; the line under the box shows what they are right now.
- **Stop** stops the announcement that's playing and drops any that are waiting.
- **Saved phrases** are buttons that say a phrase with one tap. **Edit phrases** adds, removes and reorders them (up to 24; drag a phrase by its dots); press **Save phrases**. Saved phrases are made ahead of time and kept on the server (also after a restart or update), so they play at once; the line under them says when they're ready. If you change the voice or the voice level, they're made again by themselves. Phrases with {song} or {next} change every song, so those are made when you tap them. The free voices take a few seconds to make a new sentence; anything said before plays straight away for a day.
- **Recent** lists the last announcements and what happened to each: **Making the voice…**, **Sending to the show…**, **Speaking now**, **Done**, **Stopped** (with why), **Failed** or **Not picked up** (the show player didn't take it within a minute). **Again** says one again.

**How it sounds:**

- **Song level while talking (%)**: how loud the song is while the voice talks. 25% is a clear dip; 100% means no dip.
- **Dip time (ms)** and **Come-back time (ms)**: how long the song takes to dip before the voice starts, and to come back after it ends.
- **Voice level (dB over the songs)**: how much louder than your songs the voice is made. It applies to voices made after you change it.
- **When one is already playing**: **Wait for it to finish** plays announcements one after another; **Newest cuts it off** stops the one playing and plays the new one.
- **Phones listening hear it too** (on by default): people using Listen on Phone hear the same voice, at the same point in the song as the speakers, and their song dips the same way. A phone that isn't listening right then doesn't hear it. The ShowPilot app (1.0.5 and later) plays it too; in the app the first word can occasionally start a moment late.

If a song would end in the middle of an announcement, the show player waits and says it over the start of the next song, so it's never cut off or repeated. With nothing playing, it's said on its own.

> **Tip:** Add the **Speak** tile to the [Cockpit](#help-cockpit) to type or tap saved phrases from a tablet during the show.

### 1. The voice

Pick where the voice comes from.

#### Free voices (on this server)

Natural-sounding voices that run on your ShowPilot server, with no account and no internet needed once installed. The first time, choose a size and press **Install free voices**:

- **Best quality (about 350 MB download)** sounds a little smoother.
- **Standard (about 130 MB download)** is smaller and quicker.

Both have the same voices. Then pick a **Voice** (★ marks the best ones for announcements; try "Santa" for Christmas) and a **Speed** between 0.7× and 1.3×. **Remove free voices** deletes the engine and voices from the server.

If this option isn't shown, the server's host doesn't allow it. Use one of the others.

#### OpenAI and ElevenLabs

Paid voice services. Each needs your own **API key**: paste it and press **Save key**. The key is stored only on this server, is never shown again and isn't included in backups. **Remove** deletes it.

- **OpenAI**: choose a **Model** and **Voice**, and a **Speed**. With the model that follows style instructions, **How it should sound** lets you describe the delivery, for example "Excited holiday radio DJ, warm and upbeat". A whole season of announcements typically costs a few cents.
- **ElevenLabs**: choose a **Model**, then press **Load my voices** and pick a **Voice**. Voices you add in your ElevenLabs Voice Library show up after you reload them. The free plan covers a handful of announcements. Paste the key itself (it starts with `sk_`), not the key's ID; ElevenLabs only shows it once, when you create or rotate the key. The key needs **Text to Speech** access and **Voices** read. If ElevenLabs refuses a key, its reason is shown.

#### My own recording

Upload a recording from a friend, a voice actor or another app (MP3, M4A, AAC, WAV, FLAC or OGG). It's level-matched automatically.

#### Script

Type what the voice should say in **Script** (up to 2,000 characters), then press **Generate voice**. **Start from:** fills in a ready-made script (**Tune in**, **Headlights**, **Donations**, **Starting soon**, **Thanks**). Replace anything in [brackets] with your own details. **Recent scripts…** brings back one you used before.

> **Tip:** If a word comes out wrong, spell it the way it sounds, for example "eighty-eight point one".

When it's done you'll see **Voice ready** with a player so you can listen. Not happy? Change the script or voice and press **Generate again**.

### 2. Use it

#### Save as its own clip

Makes a standalone MP3.

| Setting | What it does |
|---|---|
| **File name** | The name the clip is saved under. It always ends in .mp3. |
| **Silence before (s)** | Quiet time before the voice starts (0 to 10 seconds). |
| **Silence after (s)** | Quiet time after it ends (0 to 30 seconds). |
| **Loudness (LUFS)** | How loud the clip is. Use the same level as your normalized songs (-18 by default) so it isn't louder or quieter than the music. |

Press **Make clip**, listen, then **Download** it or press **Send to FPP** to save it in FPP's music folder. A file with the same name there is replaced. Add the clip to a playlist in FPP as a media-only entry; it doesn't need a sequence.

#### Talk over a song's intro

Mixes the voice over the start of a song, turning the music down while the voice speaks and back up after.

1. Pick a song from FPP's music folder and press **Load**, or upload one.
2. Set **Voice starts at (s)**: how far into the song the voice begins.
3. Set **Turn the music down by (dB)**. 12 is a good start; use more if the song is busy.
4. Set **Voice level (dB, relative to the song)** if the voice needs to be louder or softer than the song (-10 to +10).
5. Press **Preview** to hear just the part around the voice, then **Make the full song**.

The result shows whether it's the same length as the original. If it says the length differs, don't use it with the sequence.

When you're happy:

- **Replace the song on FPP** swaps the original for this version. The name and length stay the same, so its sequence keeps working. **Put the original back** undoes it.
- **Save as new file** saves it under a new name (the original gets " (intro)" added by default) and keeps the original. Point the sequence at the new file in xLights or FPP to use it.
- **Download** saves a copy to your computer.

> **Careful:** Replacing a file while the show is playing can cause a glitch. ShowPilot warns you if the show is playing.

If you replace a song that phone listeners hear, they get the new version after the plugin next syncs. See [Phone audio, start to finish](#help-phone-audio).

### How long things are kept

Generated voices, loaded songs and finished files are kept on the server for 3 hours after you last use them, then deleted. Download anything you want to keep. Your recent scripts and voice choices are remembered.

---

<a id="help-users"></a>
## Users

The people who can sign in to this admin panel. Add an account for each person who helps run your show, so nobody has to share a password.

> **Important:** Every user has full access. There are no roles or limited accounts: anyone in this list can change any setting, edit the viewer page and add or delete other users. Only add people you trust with the whole show.

### The user list

Each account shows its username, when it last signed in, and **30-day session** if it chose to stay signed in. Tags next to the name:

- **YOU**: the account you're signed in with.
- **DISABLED**: the account exists but can't sign in.
- **MUST CHANGE PW**: they'll have to pick a new password the next time they sign in.

### + Add User

Opens a form with:

- **Username**: 2 to 32 characters, using letters, digits, `_`, `.` and `-`. Each username must be unique.
- **Initial password**: at least 4 characters.
- **Force password change on first login**: on by default. Leave it on so the new user replaces the password you gave them with one only they know.

### Editing an account

Each user has these buttons:

| Button | What it does |
|---|---|
| **Edit** | Change the **Username**, or tick **Force password change on next login**. |
| **Reset PW** | Set a new password for someone who has forgotten theirs. They must change it the next time they sign in. |
| **Disable** / **Enable** | A disabled user keeps their account but can't sign in, and is signed out on their next action if they're signed in now. Good for a helper who only works during the season. |
| **Delete** | Removes the account for good. Asks first and can't be undone. |

ShowPilot stops you locking everyone out: you can't disable or delete your own account, and if there's only one account, it can't be deleted or disabled.

> **Tip:** Prefer **Disable** over **Delete** for people who help every year. Next season, click **Enable** and they're back, with the same username.

### Change My Password

Changes the password of the account you're signed in with. Enter your **Current password**, then the **New password** (at least 4 characters) twice and click **Change Password**.

> **Tip:** Use a longer password than the minimum, especially if your admin panel can be reached from the internet. For signing in and forgotten passwords, see [Signing in](#help-signing-in).

---

<a id="help-phone-audio"></a>
## Phone audio, start to finish

_How listeners hear your show on their phones, and keeping it in sync._

**Listen on Phone** lets viewers hear your show through their own phones, in time with the lights, without an FM radio. This guide follows the audio from your show player to a viewer's phone, and explains how to fix timing and the usual problems. Each setting is described in full on [Settings › Audio](#help-settings-audio).

### 1. How songs get to ShowPilot

Your audio files live on your show player (FPP). When the plugin syncs, it also uploads each song's audio file to ShowPilot, which keeps its own copy and plays it to phones from there. That's much faster for viewers and lets many people listen at once without slowing your show player.

- The plugin only uploads files ShowPilot doesn't already have, so the first sync takes longest and later ones are quick.
- If you replace a song on FPP (for example after the [Audio Normalizer](#help-tools-normalizer)), sync again so phones get the new version.
- Songs normalized with FPP's own **Normalize** (File Manager, FPP 10.3 and newer) play on phones with the same volume change, so phones match the speakers. FPP doesn't change the files, so nothing is uploaded again: the change travels with the sync. Sync again after normalizing (or turn on automatic sync in the plugin, which notices it by itself).
- The **Plugin** tab's **Audio Cache** card shows how many files ShowPilot holds and their total size. **Show file list** lists them. **Prune Orphans** removes files no current song uses; **Clear All** wipes everything so the next sync uploads it all again.
- If a song isn't in ShowPilot's copy, phones fall back to streaming it through your show player, as long as ShowPilot can reach it on your network.

Phone audio needs **Audio enabled** switched on in [Settings › Audio](#help-settings-audio). With it off, the plugin doesn't upload audio at all.

See [Connecting your show player](#help-fpp-plugin) for setting up the plugin and syncing.

### 2. How a viewer starts listening

1. The viewer opens your viewer page and taps the floating **Listen on phone** button. You can change how that button and the player look on [Viewer Page › Listen-on-Phone](#help-viewer-phone).
2. If you use the [distance gate](#help-settings-audio), the phone asks for their location first.
3. The player opens, shows the song's title, artist and cover, and joins the song at the right point, like tuning into a radio mid-song.

The player can be hidden while the audio keeps playing (a small pill stays on screen), paused, muted, or closed.

The Listen button is hidden when:

- **Audio enabled** is off,
- viewer control is **Off** (the player says **Show is offline**). Viewers need to reload the page after you turn the show back on. In **Listen only** mode, phone audio works while voting and requests are closed.

When nothing is playing, the player shows **Show is not playing** and waits for the next song. A song with no audio file shows **No audio for this sequence**.

### 3. How sync works, in plain words

Every phone downloads the song from ShowPilot and plays it itself. To keep all the phones lined up with the lights:

- An audio helper that the plugin runs on your show player reports exactly where the song is, several times a second.
- ShowPilot passes that position on to every listening phone.
- Each phone compares where it is with where the show is, and gently speeds up or slows down by a tiny amount until they match.

ShowPilot reaches the helper on the **Daemon port** (8090 unless you changed it in the plugin). The next song is downloaded ahead of time, so song changes are quick.

### 4. Fixing timing

There are two different fixes. Use the right one.

#### Everyone is off by the same amount: Audio sync offset

If every phone is ahead of or behind the lights, the cause is your setup (speaker delays, how your show player outputs audio). Fix it once for everyone with [Audio sync offset](#help-settings-audio):

- phones sound **ahead** of the lights: enter a **positive** value,
- phones sound **behind**: enter a **negative** value.

Change it in steps of 50 to 100 ms and listen to the next song; it applies from the next song.

#### Only some listeners are off: listener timing

Bluetooth headphones, Bluetooth speakers and car stereos add their own delay, which the phone can't measure. That's different for every listener, so the fix belongs on their phone.

Turn on [Let listeners adjust audio timing](#help-settings-audio). Listeners then get an **Audio timing** button in the player. It opens a sheet where they can:

- tap **Music is early** or **Music is late** to nudge the sound in small steps,
- drag the slider for fine control,
- pick a preset (**Phone speaker**, **Bluetooth headphones**, **Car Bluetooth**),
- on phones that support it, tap **Detect my delay**, which listens through the microphone for a few seconds and sets the timing for them,
- **Reset** back to zero.

The adjustment is saved on that phone only. You choose how far the slider goes with **Slider range**.

> **Tip:** Turn on **Show a tip in the timing sheet** and add the **Audio Sync Help** block to your viewer page in the Visual Designer to give listeners step-by-step help.

> **Careful:** Don't use the global offset to fix one listener's car stereo. It moves everyone else out of sync.

#### Measuring precisely

[Settings › Debug](#help-settings-debug) has tools for tuning sync yourself, such as **Microphone sync measurement**, which adds a **Measure sync** button that reports how far your speakers are behind or ahead of a phone and suggests an offset to try. These are visible to every visitor while on, so turn them off when you're done.

### 5. Distance gate

If you play music you don't have streaming rights for, the [Audio distance gate](#help-settings-audio) limits listening to people near your show. A viewer who isn't close enough sees **Audio is only available to listeners present at the show**. One who doesn't share their location is asked to allow it and refresh.

The location is checked when they tap the Listen button and again while they listen, so someone who drives away is cut off. If they come back within range, the Listen button reappears and they tap it to carry on.

> **Important:** The gate measures from your show's location in [Interaction Safeguards](#help-settings-safeguards). If that location isn't set, the gate lets everyone listen.

### 6. Listener limits

ShowPilot sets no limit on how many phones can listen at once. The header shows how many phones are **listening** right now, and the [Stats](#help-stats) page keeps a daily record of the most at once and how many different phones listened. The live count is a close estimate: a phone with its screen locked may stop checking in.

### 7. Listeners away from your home network

People on cellular data can't reach ShowPilot by its local address. Make ShowPilot reachable from the internet and enter that address as the [Public web address](#help-settings-general). See [Public Access](#help-settings-public-access).

### Common problems

| Problem | What to check |
|---|---|
| No Listen button | **Audio enabled** is on, and viewer control isn't **Off**. Ask viewers to reload the page. |
| **Audio is only available to listeners present at the show** | The distance gate is on and the viewer is outside the **Audio radius**. Check your show location and radius. |
| Viewer at the show is still turned away | Their phone may be sharing only an approximate location (on iPhone, **Precise Location** for Safari Websites is off), or they opened the page inside an app such as Facebook or Instagram, whose built-in browser won't share location. The message on their phone explains what to do; opening the page in Safari or Chrome usually fixes it. |
| Player says **No audio for this sequence** | The song has no audio file in FPP, or hasn't synced yet. Sync the plugin. |
| Silent, or **Tap to resume audio** | The phone paused the audio (a call, the screen locking). Tapping the player resumes it. |
| Plays on Wi-Fi but not on cellular | Set the **Public web address** (Settings › General). |
| Old version of a song plays | Sync the plugin after replacing files on FPP. |
| A song is missing from the **Audio Cache** | Very large files (over 50 MB) aren't stored by ShowPilot and stream through your show player instead. |
| Everyone out of sync | Adjust **Audio sync offset**. Check the plugin is online. |
| One person out of sync | Their Bluetooth or car audio. Point them to the **Audio timing** button. |

More in [Troubleshooting](#help-troubleshooting).

---

<a id="help-fpp-plugin"></a>
## Connecting your show player

_Installing the FPP plugin, pairing it, and syncing songs._

ShowPilot doesn't play your show itself. Falcon Player (FPP) does, and a small ShowPilot plugin inside FPP keeps the two talking. This guide covers installing the plugin, pairing it with ShowPilot, syncing your songs and checking that everything is connected.

For what each part of the **Plugin** tab shows, see [Plugin](#help-plugin).

> **Tip:** If someone else runs your ShowPilot server for you, set the plugin's **Connection** to **Hosted ShowPilot** and enter the **ShowPilot Server URL** and **Show Token** your host gives you. The plugin then connects out to ShowPilot, so nothing needs opening on your home network.

### What the plugin does

Once paired, the plugin:

- sends ShowPilot the songs in your chosen FPP playlist, so they appear on the **Sequences** page and your viewer page,
- tells ShowPilot what's playing, how far into the song it is, and what's next,
- picks up the songs viewers vote for or request, and plays them,
- uploads your audio files to ShowPilot and runs the audio helper that keeps phones in sync, if you use phone audio.

### Before you start

- FPP **10.0 or newer**. The plugin doesn't support older versions.
- FPP must be able to reach your ShowPilot server's address over the network.
### 1. Install the plugin in FPP

1. In FPP, go to **Content Setup › Plugin Manager**.
2. Type **ShowPilot** in **Find a Plugin**.
3. Press **Install** on **ShowPilot Blackbox**. The plugin is called **ShowPilot Blackbox** in the Plugin Manager; its settings page is called **ShowPilot**.

The setup wizard can take you there: open **Plugin**, press **Open the setup wizard** and go to **Connect FPP**. It looks for FPP on your home network and gives you a button that opens FPP right at the plugin.

### 2. Pair it with ShowPilot

Open the plugin's settings in FPP under **Content Setup › ShowPilot** (plugin 0.14.48 and newer):

1. Press **Find ShowPilot**. FPP looks for it on your home network.
2. Press **Connect** next to your show. FPP shows a 4-digit number.
3. ShowPilot's admin page shows the same number. Press **Approve** there.
4. Back in FPP, pick the playlist visitors can choose from and press **Send songs to ShowPilot**.

**FPP can't find it?** In ShowPilot, open **Plugin** and press **Make a setup code**. Type ShowPilot's address and the code into the plugin. This also works when ShowPilot runs somewhere else.

#### By hand

Under **Enter the address and show token yourself**, or with an older plugin, fill in the settings below. Get the token in ShowPilot: open **Plugin** and press **Copy** next to **Show Token (for ShowPilot Plugin)**.

> **Careful:** Treat the Show Token like a password. Anyone who has it can control your show.

| Plugin setting | What to enter |
|---|---|
| **ShowPilot Server URL** | (Called **Server URL** before plugin 0.14.24.) The address you use to open ShowPilot, without the `/admin` part and without a slash at the end. On your home network that's usually the server's local address and port (ShowPilot uses port 3100 unless you changed it). |
| **Show Token** | The token you copied from ShowPilot's **Plugin** tab. |
| **Remote Playlist** | The FPP playlist holding the songs viewers can pick. |
| **Interrupt schedule** | Turn on if viewer picks should play right away instead of after the current song. |

Save the settings.

### 3. Sync your songs

Press **Sync Now** in the plugin. Within a few seconds your songs appear on ShowPilot's **Sequences** page.

How syncing treats your song list:

- New songs in the playlist are added. Their display names start as the file name with underscores and dashes turned into spaces. You can rename them in ShowPilot and a later sync won't overwrite your names, artists or covers.
- Songs you remove from the playlist become **Inactive**. They keep everything you set up but disappear from the viewer page, voting and the jukebox, and any pending votes or requests for them are cleared. Add them back to the playlist and the next sync makes them active again. Use the **Inactive** filter or **Delete Inactive** on the Sequences page to review or tidy them.
- A song listed more than once in the playlist still counts as one song. ShowPilot keeps its first position and shows a note on the Sequences page.
- ShowPilot looks up cover art for new songs without one, in the background.
- If phone audio is on, the plugin also uploads your audio files. It only sends files ShowPilot doesn't already have, so the first sync takes longest. See [Phone audio, start to finish](#help-phone-audio).

> **Tip:** Sync again whenever you change the playlist or replace audio files, for example after using the [Audio Normalizer](#help-tools-normalizer).

### 4. Check the connection

ShowPilot shows the connection in several places:

- The admin header reads **plugin online**, **plugin offline** or **plugin never connected**.
- The **Plugin** tab's **Plugin Status** card shows **Connection** (**Online**, **Offline** or **Never seen**), **Last seen**, **Plugin version** and **Last sync** (with how many sequences came across).
- The Cockpit header shows **Player online** or **Player offline**.

The plugin checks in regularly. The admin shows **Online** while ShowPilot has heard from it in the last minute.

If a newer plugin version is available, a banner at the top of the **Dashboard** says so. It turns red when your plugin is too old for this version of ShowPilot; update it from FPP's **Plugin Manager**, then restart FPPD if FPP asks.

### FPP commands

The plugin adds commands to FPP, all starting with **ShowPilot -**. Use them in playlists, the scheduler and command presets, for example to open requests at showtime and close them before the end.

| Command | What it does |
|---|---|
| **Set Viewer Mode** | Voting, Jukebox, Race, Listen Only or Off. **When viewer control is off**: **Turn it on** (the default) switches to that mode now; **Keep it off** gets the mode ready, so the next **Turn Viewer Control On/Off** (On) opens it, and an intro can play first without requests jumping in. (Keep it off needs ShowPilot v0.33.291-beta.24 or newer.) |
| **Turn Viewer Control On/Off** | On brings back the last mode (or the one got ready); Off closes the page's voting and requests. |
| **Turn Interrupt Schedule On/Off** | Whether requests may interrupt the FPP schedule. |
| **Turn Category On/Off** | Switches a category on or off. |
| **Turn Show Display On/Off**, **Set Show Display Mode**, **Set Show Display Layout** | The show display: see [Show Display](#help-settings-show-display). |
| **Play Song Next / Now**, **Play Random From Category Next / Now** | Plays a song, or a random one from a category. |
| **Clear Queue**, **Clear Cooldowns** | Empties the request queue, or lets every song be picked again. |
| **Set Viewer Page** | Switches the viewer page to one of your templates. |
| **Restart Listener**, **Stop Listener** | Restarts or stops the plugin's connection to ShowPilot. |

Older commands still work but are being retired in a later plugin update: **Switch to Voting / Jukebox / Race / Listen Only Mode**, the separate **Turn … On** and **Turn … Off** commands, and **Enable / Disable Category**. Switch your presets to the commands above.

### If it won't connect

- **Never seen** or **Offline**: check the **ShowPilot Server URL** in the plugin. Open that exact address in a browser on the same network as FPP; you should see ShowPilot.
- Check the **Show Token** in the plugin matches the one on ShowPilot's **Plugin** tab exactly, with no spaces at either end. A wrong token is refused.
- Check FPP is version 10.0 or newer.
- Look at the plugin's log in FPP under **Status/Control › Logs**, or the plugin's **Diagnostics** tab.
- **Online but no songs**: make sure **Remote Playlist** names the right playlist, then press **Sync Now**. An empty playlist is ignored, so it never wipes your song list.

More fixes are in [Troubleshooting](#help-troubleshooting).

### When FPP and ShowPilot are on different networks

The plugin can reach ShowPilot over the internet, but some features need ShowPilot to reach FPP on your local network too. ShowPilot learns FPP's address from the plugin's check-ins, and only accepts a private home-network address. If ShowPilot can't reach FPP:

- songs on FPP don't appear in the [Audio Normalizer](#help-tools-normalizer) or [Announcements](#help-tools-announcer) (you can still upload files from your computer),
- phone audio still plays from ShowPilot's own copy of each song, but the live position feed that keeps phones tightly in sync isn't available.

---

<a id="help-templates"></a>
## Viewer page templates

_How templates work and where to find every placeholder._

Your viewer page, the page people open on their phones at your show, is built from a template. This guide explains how templates work, how ShowPilot fills them with live show info, and where to find every placeholder. To actually edit one, use **Viewer Page › Template Editor** (see [Template Editor](#help-viewer-editor)).

### What a template is

A template is one complete web page. You can keep as many as you like, for example one per season, but only the **active** one is shown to viewers. You switch between them with **Set Active** in the Template Editor, or automatically on a date with [Scheduled Switches](#help-viewer-schedule).

Every template is edited as a draft. Your changes show in the editor's **Live Preview** right away, but viewers only see them after you click **Save Changes**.

Some things apply to every template, so you set them once instead of in each page:

- seasonal animations and the song progress bar, on [Page Effects](#help-viewer-effects),
- the look of the Listen-on-Phone player and button, on [Listen-on-Phone](#help-viewer-phone),
- shared styles, on [Global CSS](#help-viewer-globalcss),
- automatic translation, on [Translation](#help-viewer-translation).

### Three ways to build one

- **Settings**: fill in a short form (show name, hours, colors, social links) and ShowPilot builds the whole page. The quickest start.
- **Blocks**: stack ready-made blocks such as Hero, Now Playing, Song List, Queue, Countdown and FAQ, then reorder them and change each one's settings. No code needed.
- **Code**: write or paste the page's HTML yourself, with placeholders where the live show info goes. This is how you use a template someone else made, including Remote Falcon templates, which work as they are.

A page you've edited in Code is "hand-built". For those, the **Sections** tab lets you move, hide and reword the parts of the page, and add ready-made blocks, without touching the code.

### Placeholders

A placeholder is a name in curly braces that ShowPilot replaces with live show info when the page loads. It keeps it up to date while visitors are on the page, with no refresh needed. Names are case-sensitive.

Some of the most used:

| Placeholder | Shows |
|---|---|
| `{NOW_PLAYING}` | The song playing now. |
| `{NOW_PLAYING_ARTIST}`, `{NOW_PLAYING_IMAGE}` | Its artist and cover art. |
| `{NOW_PLAYING_TIMER}` | Time left in the song. |
| `{COUNTDOWN 18:00-22:00}` | Counts down to the show every day at the first time, and says "The show is on!" until the second (leave it off for no end). `{COUNTDOWN 2026-12-24T18:00}` counts to one date. Show time zone. Style it with `.sp-countdown`, `.sp-countdown-title`, `.sp-countdown-time` and `.sp-countdown-live`. |
| `{NOW_PLAYING_PROGRESS}` | A progress bar with the time left. |
| `{NEXT_PLAYLIST}` | The song up next. |
| `{PLAYLISTS}` | The song list, with vote or request buttons depending on the mode. |
| `{JUKEBOX_QUEUE}` | The songs waiting to play. |
| `{LISTEN_BUTTON}` | A small Listen-on-Phone button inside your text. |
| `{SHOW_BUTTONS}` | Buttons visitors press to run an effect on your show. See [Show Buttons](#help-settings-show-buttons). |
| `{HELP}` | Your questions and answers, each opening to show its answer. See [Help & FAQ](#help-viewer-help-faq). |
| `{HELP_BUTTON}` | A **Help & FAQ** button that opens the same questions in a pop-up. |

#### Show / hide sections

Some placeholders go *inside an opening tag* and make that part of the page appear only when it applies, switching live when you change modes:

```
<div {jukebox-dynamic-container}>
  <h2>Pick a song:</h2>
  {PLAYLISTS}
</div>
<div {after-hours-message}>The show starts at 6 PM!</div>
<div {after-hours-message}>{COUNTDOWN 18:00-22:00}</div>
```

There are ones for Voting, Jukebox, Race, the access code, visitor messages, show buttons and "show is off".

#### Pop-up messages

Add hidden elements with special IDs, such as `requestSuccessful` and `requestFailed`, and ShowPilot shows them for a few seconds when a request or vote succeeds or fails.

#### Trigger pop-up

When someone opens one of your [Triggers](#help-triggers) (a QR code address such as `/Santa`), your normal viewer page loads and a small pop-up at the top says whether it worked. It works on every template with nothing to add. You can restyle it with CSS, show your own pop-up instead, or set off a trigger from your own button with `ShowPilotTrigger('Santa')`. The class names, colors and script calls are in the [Template reference](/admin/template-reference.html#triggers).

#### The full list

Every placeholder, show/hide section, pop-up message ID, song-list class, CSS variable and script call is on the [Template reference](/admin/template-reference.html) page. It also opens from the **📖 Template reference** link in the Template Editor, and has a search box.

### Tips

- **Duplicate before big changes.** Work on the copy, preview it, then **Set Active** when you're happy.
- **Lock finished templates.** The **Lock** button stops accidental edits, which is handy for a template you bought or spent hours on.
- **Preview with real data.** The preview uses your real songs and settings, so badges, cooldowns and the current mode look the way they will live. It shows the parts for the mode the show is in right now.
- **Placeholders work inside comments too.** ShowPilot replaces them everywhere, even in HTML comments. To mention one in a comment, leave off the braces.
- **Leave the braces alone in Sections.** When editing text in the Sections tab, words in curly brackets are live info; leave them exactly as they are.
- **Use Global CSS for shared looks.** Colors and fonts you want on every template belong in [Global CSS](#help-viewer-globalcss), not copied into each page.
- **Check it on a phone.** Most visitors use one. Open the viewer page on your own phone after saving.

---

<a id="help-cockpit"></a>
## Cockpit (tablet remote)

_A big-button show remote for a tablet._

Cockpit is a big-button show remote for a tablet at your booth or garage. It puts the controls you use during a show on one screen, with large tiles that are easy to tap, and leaves the rest of the admin out of the way.

### Opening Cockpit

Go to **Settings › Cockpit** and press **Open Cockpit**, or open `/admin/cockpit.html` on your ShowPilot address in the tablet's browser. **Customize Cockpit** opens it ready to edit. See [Cockpit settings](#help-settings-cockpit).

You sign in with your normal admin account. If you aren't signed in, Cockpit sends you to the sign-in page first. If your account has to change its password, you're taken to the full admin to do that.

> **Tip:** On the tablet, add Cockpit to the home screen. It then opens full screen like an app.

### The header

- **Player online** or **Player offline**: whether your show player's plugin has checked in during the last 30 seconds.
- **watching**: how many people have your viewer page open.
- **Theme**: the color theme for Cockpit.
- **Edit layout**: rearrange the tiles (see below).
- **Full admin**: back to the normal admin pages.

Cockpit refreshes itself every few seconds and updates straight away when something changes, so you don't need to reload it.

### The tiles

Tiles come in a few kinds:

- **On/off switches** show **On** or **Off**. Tap to flip.
- **Choices** show a row of buttons; the lit one is active.
- **Numbers** have **−** and **+** buttons.
- **Buttons that change something big** ask first: tap once and the tile turns to **Tap again to confirm**. If you don't tap again within a few seconds, nothing happens.
- **Status** tiles just show a value.
- **Panels** show live information.

Every change a tile makes is the same change you'd make in the full admin, and it takes effect straight away.

#### Show control

| Tile | What it does |
|---|---|
| **Now playing** | The current song, a ring counting down the time left, and what's **Next** (labelled *vote leader*, *from the queue* or *scheduled*). Shows **OFF AIR** when nothing is playing. |
| **Viewer control** | Turns viewer control on or off. Turning it on returns to the last mode you used, or Voting if there isn't one. |
| **Mode** | **Off**, **Voting**, **Jukebox**, **Race** or **Listen only**. See [How ShowPilot works](#help-how-it-works). |
| **Live standings** | Vote counts in Voting, tap counts in Race, or the upcoming requests in Jukebox. |
| **Request queue** | Pending requests, each with **Remove** (asks to confirm). See [Queue](#help-queue). |
| **Reset votes** | Clears the votes for the current round. |
| **Purge queue** | Empties the request queue. |
| **Reset race** | Resets the current race. |

#### Speak

Type something and press **Speak now**, or tap one of your saved phrases, and the show speakers say it over whatever is playing. **Stop** stops it. The last few announcements and what happened to them are listed under the buttons. Live announcements are turned on, and phrases are edited, under [Announcements](#help-tools-announcer).

Each saved phrase can also be its own tile (in the **Speak live** group of **Add tiles**). **Say it** says that phrase with one tap; the line under it shows what's happening (**Making the voice…**, **Speaking now**, **Done**), **Getting it ready…** while a new phrase is being made, or why it can't play.

#### PSAs

One tile per PSA, plus **Any PSA** (whichever PSA has gone the longest without playing). Each has **Play now**, which cuts in and lets the interrupted song carry on afterwards, and **Play next**, which plays it when the current song ends. Both ask you to tap again to confirm. The line under the buttons says when the PSA was sent and when it started, or why it didn't play. They work in every viewer mode while a song is playing. See [PSAs](#help-psas).

New PSAs appear in the **Add tiles** list within a minute of marking them.

#### Safeguards

Switches for **Location check**, **Location code**, **One vote per round**, **Viewers can change vote**, **Tiebreak rounds**, **One request at a time**, **Block requests for the playing song** and **Block requests for the next song**, plus number tiles for **Queue depth** (1 to 50) and **Requests per viewer** (1 to 20). These are the same settings as [Interaction Safeguards](#help-settings-safeguards), [Voting](#help-settings-voting) and [Jukebox](#help-settings-jukebox).

#### Songs & categories

- **Songs**: every song with a switch to show or hide it on the viewer page.
- **Skip cooled-down songs in playlist**: also skips songs on cooldown in your show player's normal playlist.
- One switch per song category you've created, to turn that category on or off on the viewer page.

#### Viewer page

- **Viewer page template**: switch which template is live (up to your first four templates).
- **Page effect**: pick a falling effect such as **Snow**, **Leaves** or **Fireworks**, or **None**.
- **Song progress bar** and **Translation**: on/off switches.

#### Status

Read-only tiles: **Watching now**, **Votes this round**, **Requests waiting**, **Time left in song** and **Player** (**Online** or **Offline**).

#### FPP

The cards from the [FPP Monitor](#help-fpp-monitor) page, as tiles. They need the ShowPilot plugin on FPP (0.14.26 or newer).

- **FPP status**: playing or idle, colored green, amber or red, with any problems listed.
- **Now playing on FPP**: the sequence and playlist, and what FPP's scheduler starts next.
- **FPP health**: CPU temperature, CPU, memory and disk bars, and uptime.
- **FPP system**: mode, version, hardware, host name, IP address and plugin version.
- **FPP controls**: start a playlist, run a command preset, **Stop gracefully**, **Stop now** and **Restart FPPD**. Each button asks you to tap again to confirm.
- **MultiSync**: every remote with its status, CPU temperature, CPU, memory and uptime (plugin 0.14.27 or newer). Systems you hid on the FPP Monitor page stay hidden here.
- Single numbers: **FPP CPU temperature**, **FPP CPU**, **FPP memory**, **FPP disk free** and **FPP uptime**.

#### Layout

**Spacer** adds empty space to arrange the other tiles. You can add as many as you like. They're only visible while editing.

### Changing the layout

1. Press **Edit layout**. The **Add tiles** list opens beside the tiles.
2. Add a tile by dragging it onto Cockpit or tapping **+ Add**. Tiles already on Cockpit show **Added**.
3. Each tile gets a small strip of buttons:
   - **‹** and **›** move it earlier or later,
   - **S**, **W** or **L** cycles its width (one tile, half width, full width),
   - **↕** sets a spacer's height (1 to 4 rows),
   - **×** removes it.
   With a mouse you can also drag tiles to a new place.
4. Press **Done** (or **Done editing**) when finished.

Changes save automatically. Your layout belongs to your user account, so it follows you to any tablet you sign in on, and other users keep their own. **Reset to default** puts back the standard layout.

If you delete a song category that had a tile, or a PSA tile's sequence is no longer a PSA, the tile is hidden and shows **No longer available** while you're editing, so you can remove it.

---

<a id="help-troubleshooting"></a>
## Troubleshooting

_Common problems and what to check._

Common problems and what to check, quickest fixes first. Each section links to the page with the full details.

### Viewers can't vote or request

Viewers usually see a message saying why. Match it to the list below.

- **Viewer control is off, or in the wrong mode.** Votes only work in **Voting** mode, requests only in **Jukebox** mode, and race taps only in **Race** mode. In **Listen only**, viewers see "Requests and voting are closed for now". Check **Viewer Control** and **Mode** on the [Dashboard](#help-dashboard).
- **"Location required…" or "You must be within … miles of the show".** **Require viewers be within radius of show location** is on in [Interaction Safeguards](#help-settings-safeguards). The viewer must allow location and be inside the radius.
  - If viewers see "Show location not configured on server", the location check is on but your show's latitude and longitude are empty. Set them, or turn the check off.
  - Browsers only share location on an `https://` page. If your viewer page is plain `http://`, the location check can't work. See [Public Access](#help-settings-public-access).
  - Pages opened inside apps such as Facebook or Instagram often can't share location. Viewers should open the page in Safari or Chrome.
- **"Invalid or missing access code."** **Require viewers to enter a code to interact** is on. Make sure the code you post at the show matches the one in Interaction Safeguards.
- **"The queue is full."** The jukebox queue has reached its depth. Raise **Jukebox queue depth** in [Jukebox](#help-settings-jukebox) or wait for songs to play.
- **"You already have … in the queue."** The per-viewer request limit is working as intended.
- **"That sequence has been requested the maximum number of times."** **Max copies of the same song in queue** has been reached for that song.
- **"That song is playing right now" or "That song is already up next".** The repeat blockers are on.
- **"That sequence was recently played"** or a cooldown message. The song is resting after it played. See [Sequences](#help-sequences).
- **A song is missing from the list.** Check its **Visible**, **Vote** and **Jukebox** switches on [Sequences](#help-sequences), whether its category is switched off, and whether it's **Inactive** (no longer in your show player's playlist).
- **One viewer is refused everywhere** with "Your IP has been blocked": their address is in **Blocked IPs** in Interaction Safeguards.

### The show player isn't connected

The admin header says **plugin offline** or **plugin never connected**, and the **Plugin** tab shows **Offline** or **Never seen**. ShowPilot counts the plugin as online while it has checked in during the last minute.

1. Make sure FPP is running and the ShowPilot plugin is installed. FPP must be version 10.0 or newer.
2. Check the plugin's **ShowPilot Server URL**: open that exact address in a browser on FPP's network and you should see ShowPilot.
3. Check the plugin's **Show Token** matches the one on ShowPilot's **Plugin** tab exactly. A wrong token is refused.
4. Look at the plugin's log in FPP under **Status/Control › Logs**, or its **Diagnostics** tab.
5. If the Dashboard shows a red banner saying the plugin needs updating, update it in FPP's **Plugin Manager**.

Full steps: [Connecting your show player](#help-fpp-plugin).

### Start, stop or restart ShowPilot

ShowPilot runs in the background, so closing the browser doesn't stop it. If you installed it with the Windows or Mac installer, use the **ShowPilot icon**: next to the clock on Windows (it may be behind the small **^** arrow), or in the menu bar at the top of the screen on a Mac.

- It shows whether ShowPilot is **running**, **starting** or **stopped**, what's playing, and whether the Cloudflare tunnel is connected.
- **Start**, **Stop** and **Restart** do what they say. If a song is playing it asks first, because visitors lose your page and the music on their phones while ShowPilot is off.
- **Start with this computer**: turn this off if you only want ShowPilot running when you start it yourself.
- **Address for other devices** is what to type on a phone or your show player at home.
- **Show the log** helps when something goes wrong.

Quitting the icon doesn't stop ShowPilot. To get the icon back, open **ShowPilot** from the Start menu or your Applications folder.

> **Tip:** No icon? It comes with the installer, not with updates from the admin page. Run the newest installer over your copy; your show and settings stay.

On Linux and Docker, restart ShowPilot the way you set it up (for example `systemctl restart showpilot` or `docker restart showpilot`).

### Songs are missing or out of date

- **No songs at all:** the plugin hasn't synced yet. Check its **Remote Playlist** setting, then press **Sync Now** in the plugin. The **Plugin** tab's **Last sync** shows when it last synced and how many songs came across.
- **A song you added in FPP isn't there:** it must be in the playlist the plugin syncs. Add it, then sync.
- **A song you removed still shows in the admin:** it's now **Inactive**. It's hidden from viewers but kept with its details. Use **Delete Inactive** on [Sequences](#help-sequences) if you want it gone.
- **A song appears once even though it's in the playlist twice:** that's expected. ShowPilot keeps its first position and notes the duplicate on the Sequences page.
- **Wrong or missing cover art:** use **Fetch Covers** on Sequences, or click a cover to pick another.
- **Your own display names were replaced:** they aren't. Syncing only fills in names, artists and covers that are still empty or unchanged.

### Phone audio is silent

- **No Listen button on the viewer page:** check **Audio enabled** in [Settings › Audio](#help-settings-audio). The button is also hidden while viewer control is **Off**; viewers need to reload the page after you turn it back on.
- **The player says "Show is not playing"** or **"No audio for this sequence":** nothing is playing, or the current song has no audio file. Sync the plugin so ShowPilot has the file.
- **"Audio is only available to listeners present at the show":** the distance gate is on and the viewer is outside the **Audio radius**. See [Phone audio, start to finish](#help-phone-audio).
- **Works on home Wi-Fi but not on cellular:** set the **Public web address** in [Settings › General](#help-settings-general), and make sure ShowPilot is reachable from the internet.
- **"Tap to resume audio":** the phone paused audio (a call, the screen locking). Tapping the player resumes it.
- **Check the Audio Cache:** on the **Plugin** tab, **Cached files** should roughly match your songs. If it's empty, check **Audio enabled** and sync the plugin. **Clear All** forces a full re-upload on the next sync.

### Phone audio is out of sync

- **Every phone is off by the same amount:** adjust **Audio sync offset** in [Settings › Audio](#help-settings-audio). Positive if phones are ahead of the lights, negative if behind. It applies from the next song.
- **Only some listeners are off:** it's their Bluetooth, headphones or car stereo. Turn on **Let listeners adjust audio timing** so they can fix it on their own phone.
- **FPP isn't sending MultiSync packets:** with FPP in Player mode, open **Status/Control → MultiSync** in FPP, turn on **Send MultiSync Packets**, then restart FPPD. FPP only hands the plugin the exact song position while that's on; without it, phones still play but follow a rougher position. The FPP Monitor and the Dashboard warn when it's off.
- **Sync drifts or is loose for everyone:** check the plugin is online, and the **Daemon port** in Settings › Audio matches the plugin (8090 unless you changed it). ShowPilot must be able to reach your show player on your local network for the live position feed.

Full guide: [Phone audio, start to finish](#help-phone-audio).

### You can't sign in

- **"Invalid credentials":** the username or password is wrong, or the account has been disabled. Another admin can re-enable it or set a new password with **Reset PW** on [Users](#help-users).
- **"Too many login attempts. Please wait a few minutes and try again.":** after 8 failed attempts in 15 minutes from the same place, sign-in pauses. Wait, then try again carefully.
- **Signed out every time you close the browser:** tick **Remember me on this device (30 days)** when you sign in.
- **Asked to change your password:** this happens the first time you sign in with the default password, or when another admin set your password and asked for it to be changed. Choose your own to continue.

More in [Signing in](#help-signing-in).

### The tools can't find your songs

**Audio Normalizer** or **Announcements** says ShowPilot doesn't know your show player's address yet, or doesn't list your FPP songs:

- the plugin must have connected at least once, and
- FPP and ShowPilot must be on the same home network.

If the plugin's **ShowPilot Server URL** is your public web address, ShowPilot only sees your tunnel or proxy. Update the plugin to 0.14.51 or newer and ShowPilot finds FPP by itself, or put ShowPilot's home network address there, like `http://192.168.1.50:3100`. The same goes for **Virtual Show** and the live song position for phone audio.

You can still use **Files from this computer** or upload a song instead. If either tool says **ffmpeg is needed**, follow the install hint it shows, then restart ShowPilot. See [Audio Normalizer](#help-tools-normalizer).
