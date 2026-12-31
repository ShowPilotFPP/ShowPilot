# Dashboard

The Dashboard is your show at a glance: what's playing, how many people are watching, and the controls you need during a show night. It refreshes itself every few seconds.

ShowPilot has two admin layouts. The new look is the standard one and comes first; the [classic layout](help:dashboard#classic-layout) is covered at the end.

## Notices at the top

Banners appear above the Dashboard only when there's something to act on:

- **An update for the ShowPilot plugin in FPP is available.** Shows the installed and newest plugin versions, with a link to FPP's Plugin Manager. Click **Dismiss** to hide it until the next version comes out. If your plugin is too old to work properly with this ShowPilot, the banner turns red, says why, and can't be dismissed: update the plugin.
- **A new ShowPilot version is available.** Click **What's new & update** (or **What's new**) to open [Settings › Updates](help:settings-updates), or **Dismiss** to hide it until the next one.
- **News from ShowPilot.** A short message from the people who make ShowPilot. **Dismiss** hides it for good, on every device. ShowPilot reads the messages from installs.showpilot.dev while the admin is open; nothing about your show is sent, and your visitors never see them.
- **Unread visitor messages.** Shows how many messages are waiting, and how many are waiting for the message wall. Click **Read them** to open [Messages](help:messages).

## Now playing

The card at the top shows the song that's playing, its artist, an **ON AIR** light and the mode you're in. When nothing is playing it says **Nothing playing** and **OFF AIR**. If ShowPilot knows the song's length, a progress bar shows time played and time left.

**Up next** shows the song that plays next, and where it comes from: the **vote leader**, **from the queue**, or **scheduled** by your show player. While requests are waiting in Jukebox or Listen only, it lists the first four under **Still to play from the queue** instead.

## Viewer control and modes

Both are in the top bar, on every admin page.

### Viewer control

Turns audience interaction on or off. While it's off, viewers can still watch your page but can't vote, request or race, and ShowPilot doesn't tell your show player what to play. Turning it on brings back the mode you used last (Voting, the first time).

### Mode

Choose **Off**, **Voting**, **Jukebox**, **Race** or **Listen only**. Picking a mode while viewer control is off turns it on. Choosing **Off** is the same as switching viewer control off. What each mode does is explained in [How ShowPilot works](help:how-it-works#viewer-control-and-modes).

## Show numbers

| Number | What it counts |
| --- | --- |
| **Watching now** | People with your viewer page open right now. |
| **Listening on phones** | Phones playing your show's audio right now. Click it to see them. |
| **Requests waiting** | Jukebox requests that haven't played yet. |
| **Votes this round** | Votes cast for the next song. In Race it's **Taps this race**. |
| **Time left in song** | How long the song that's playing still has. |
| **Show player** | Whether the plugin on your show player is **Online** or **Offline**. |

## Show control

Each button asks you to confirm first.

| Button | What it does |
| --- | --- |
| **Reset votes** | Clears every vote in the current round, so voting starts again from zero. |
| **Purge queue** | Deletes every request that hasn't played yet. Played requests stay in the history. |
| **Reset race** | Clears all taps and starts a new race straight away. |

## Live panel

This panel follows the mode:

- **Live vote** (Voting): the top songs this round with vote bars. The round closes when the current song ends.
- **Tap race** (Race): the songs with the most taps.
- **Request queue** (Jukebox, Listen only and Off): every request that hasn't played, in the order it will play. Click **Remove** to take one out. Requests marked **sent to the show player** are already handed over and can't be removed here.

## Top sequences

The six songs played most often because of viewers, all time, with play counts. Tick **Hide PSAs** to leave announcements out of the list. ShowPilot remembers your choice. The full numbers are on the [Stats](help:stats) page.

## Viewer QR Code

A scannable code that opens your viewer page, to print on a sign or show on a screen at your display.

- **Copy URL** copies the viewer page address.
- **Download SVG** saves the code as an image that stays sharp at any size.

The code only appears once you've entered a **Public web address** in [Settings › General](help:settings-general#public-web-address). Until then this card tells you to set it.

## Top bar and menu

The top bar is on every admin page. It has:

- the **Viewers on/off** switch and the **Off / Voting / Jukebox / Race / Listen only** buttons,
- the viewer count (and phones listening),
- **Show**, which opens your viewer page in a new tab.

The menu on the left is grouped into **Show**, **Audience**, **Look** and **System**. **Cockpit (tablet)** opens a big-button remote; see [Cockpit](help:cockpit). At the bottom you see whether the plugin on your show player is online, and your name.

**Click your name** to:

- pick a color **theme** (the menu stays open, so you can try a few),
- **Switch to classic view**,
- **Log out** (see [Signing in](help:signing-in)).

Theme and layout are saved for you only; nobody else's admin changes.

## Customize menu

Make the menu your own: click **Customize menu** at the bottom of it.

- **Move** something by dragging it, also into another group. Groups move the same way, by their heading. On a phone, drag by the dots. From the keyboard, Alt+↑ and Alt+↓ move the page or group you're on.
- **Take something out** with its **X**. The page itself keeps working, and stays in the list on the right so you can add it back.
- **Rename** an item or a group by clicking its name and typing. Clear an item's name to get the original back.
- **Groups** can be added, moved and removed. A group with an empty name has no heading.
- **Add to your menu** lists everything that can go in: every page, single parts of a page (such as **Voting** in Settings), a few controls (**Viewer control**, **Reset votes**, **Reset race**, **Purge queue**) and **Your own link**, such as the address of your show player. Click one to add it, or drag it where you want it.

Changes are saved as you go, for you only. **Undo** takes back the last change, and **Standard menu** puts everything back the way it came. New pages in an update are added to your menu by themselves.

> **Note:** the classic layout has its own fixed row of pages; your menu shows in the standard layout.

## Classic layout

Click your name at the bottom of the menu, then **Switch to classic view**. The classic layout has a **New look** button at the top to switch back. Its Dashboard has the same information, arranged differently:

- a **Now playing** / **Up next** card,
- number cards: **Active viewers**, **Listening on phones** (with today's total phones and the most at once), **Votes (round)**, **Queue depth**, **Sequences played** and **Total sequences**,
- a **Show Control** card with the **Viewer Control** switch, the **Mode** menu, **Reset Votes**, **Purge Queue**, and **Reset Race** in Race mode,
- **Top Sequences (all time)**, showing the top ten, with **Hide PSAs**,
- the **Viewer QR Code**.

A status strip under the header shows now playing, up next, the queue count and round votes on every page.
