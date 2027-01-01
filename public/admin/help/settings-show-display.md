# Show Display

The show display is a full-screen page for a TV or monitor in your window. Its settings have their own page in the menu, **Show Display**, next to Viewer Page (until v0.33.290-beta.50 they were under Settings). People on the sidewalk see the QR code, what's playing, the live votes or requests, and short pop-ups like "Someone just voted for Carol of the Bells".

## The page

The page has three tabs (since v0.33.291-beta.22):

- **Settings**: what every screen shares. Keys, show times, what shows when the show is off or ShowPilot can't be reached, pop-ups, where the QR code goes, and showing the display inside another page.
- **Screens**: one screen at a time. Pick it at the top, then set its shape (landscape, or portrait turned left or right), how far to keep from the edges, what it shows and how it looks. The preview shows that screen. **Pause**, **◀** and **▶** under it stop and step through the panels while you look at one; your screens keep turning. **+ Add screen** and **Remove** are at the top too.
- **Layout editor**: your own layouts in HTML and CSS, with the preview beside them.

## Setting up a screen

1. Tick **Show display on**. Like the rest of the admin, changes on this page save by themselves.
2. Open the screen's address (**Screens** tab, **Address for this screen**) on the screen's browser: a smart TV, a streaming stick, an old laptop or a Raspberry Pi all work. **Show QR** gives you a code to scan with the screen's browser so you don't have to type the address.
3. Make the browser full screen (F11 on a computer) and leave it running.

With **Require a display key** on, only a link with the key opens the display. **Make a new key** stops screens that use the old link.

## More screens

For a second TV or monitor that should show something different, use **+ Add screen** on the **Screens** tab. Every screen opens the same display address with its own key, so each has its own link: **Copy link**, then open it on that screen. Pick what each one shows:

- **Same as the main screen**: whatever the main screen shows, including layout changes made by a show player.
- **Built-in panels**: the panels and sections set on this page.
- One of your own layouts.

A screen can also have **its own look** (under **Look**): its colors and accent color, screen shape, edge margin, text size, and whether the show name, clock and small QR code show. It starts from the main screen's look; changing the shape or edges of a screen that shares the main screen's look gives it its own. Everything else (panels and their parts, pop-ups, show times, the background picture) is shared. **Make a new key** on a screen stops only that screen's old link; **Remove** stops it altogether. A screen's link works even with **Require a display key** off. Up to 10 extra screens.

## What it shows

Under **Panels**, **Take turns, one at a time** shows one big panel at a time; **Everything at once** puts now playing, the live board and the QR code side by side, with messages along the bottom.

- **QR code**: your show page, with a headline that follows the mode and your own line under it (like your FM station).
- **Now playing**: song, artist, cover art, progress and what's next. Tick **Live lyrics** under its Sections to show the line being sung, big, with the next line under it, for songs that have lyrics (Lyrics page) while lyrics are on. Tick **Highlight each word as it's sung** under it to light up each word in the accent color as it's sung, like the phone does. In your own layout, use `{LYRICS_LINE}` and `{LYRICS_NEXT}`.
- **Live board**: the vote standings in Voting, the request queue in Jukebox, the taps in Race.
- **Message wall**: approved public visitor messages, without names.
- **Custom slide**: your own words.
- **Countdown**: between shows only, the time until the next show starts (set **Show times**).

Turn panels on or off and drag them (by the ⋮⋮ handle, or with the arrow keys on it) into the order you like. A panel with nothing to show is skipped.

## Sections

Each panel is made of parts, its **sections**. Under **Sections**, pick a panel, then:

- **Tick or untick** a part to show or hide it (say, hide the artist or the progress bar).
- **Move it** by dragging its ⋮⋮ handle (or focus the handle and use the up and down arrow keys). On the QR code and Now playing panels the code and the cover sit beside the words on a landscape screen when they are first (on the left) or last (on the right); anywhere else, and on a portrait screen, everything is one column in your order.
- **Change the words**: the labels ("Now playing", "Up next: …", "The show starts in") are yours to rewrite. Leave the QR headline or the board heading empty and they follow the mode.
- **+ Add a line**: up to four lines of your own per panel, from Small to Huge (Small, Medium, Large, Extra large, Huge). Handy for "Tune to 98.9 FM", a donation note or a sponsor.
- **Put this panel back** returns that panel to how it came.

**Everything at once** uses the same choices for what's shown and the words, in its own fixed layout. For a layout of your own, see **My own layout** below.

## Placeholders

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

## My own layout

**Save to file…** downloads the layout as one .html file (its CSS in a `<style>` block at the top), for a backup or to share. **Load from file…** adds a .html file as a new layout, or replaces the layout with the same name (so editing it in your own program and loading it again doesn't pile up copies). On the CSS tab, **Save the CSS to a file…** saves the CSS alone, and loading a .css file replaces the CSS of the layout you have open.

On the **Screens** tab, pick **+ A new layout of my own…** under **Layout** to write the display yourself in HTML and CSS, or one of your layouts to show it. A new layout opens in the **Layout editor** tab, with the code on the left and the live preview beside it. ShowPilot starts you off with an example you can change, and keeps doing the live parts: placeholders fill in and update, pop-ups appear, the page fits any screen, and **Look** (colors, background picture, text size, edge margin) still applies.

- **Saved layouts:** keep up to 20 (say, Christmas and Halloween) and pick which one each screen shows. The editor's own picker only chooses what you edit; **Show it on the main screen** puts it there. A layout a screen shows can't be deleted until you pick another one there.
- **How long:** each layout can have 250,000 characters of HTML and 100,000 of CSS (1.5 million for all of them together). The editor counts as you type. A layout over the limit isn't saved, and says so, so your screens keep showing what they did; it's never cut off. **+ New**, **Duplicate**, **Rename** and **Delete** are above the editor. **Start again from the example** puts the example back into the one you're editing.
- **The screen** is 1920 × 1080 (1080 × 1920 for a TV on its side), scaled to fit. Size things in pixels for that.
- **Text starts at** the Look's label size (`--f-label`), so plain text is readable from the street.
- **CSS variables** that follow your settings: `--accent`, `--f-label`, `--f-big`, `--f-huge` (the three text sizes) and `--m` (the edge margin).
- **Scripts are left out**, along with `on…=` attributes, frames and links to other pages. The display runs for weeks on a TV and shows words visitors chose (song requests, messages), so it stays plain HTML.
- Changes save by themselves and show in the preview straight away; screens pick them up within a few seconds.

### Words and numbers

Every placeholder in the table under **Placeholders** works here too, anywhere in the text. One with nothing to show right now (no song playing) shows nothing.

### Pictures and boards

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

### Showing parts only sometimes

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

### Text that fits its box

Put `data-sp-fit-text` on an element with a set width (and height) and the display picks the biggest font size at which its text fits, for long song names and short ones alike. It measures again when the text or the screen changes. Limit it with `data-sp-fit-min` and `data-sp-fit-max` in pixels (12 and 200 if you leave them out). It stays on one line; write `data-sp-fit-text="wrap"` to let it wrap and fit the height too.

```html
<h1 style="width:1600px" data-sp-fit-text data-sp-fit-max="160">{NOW_PLAYING}</h1>
```

### Screens that take turns

Give elements `data-sp-screen` and they take turns, one at a time, for **Seconds on each screen**. Anything without it stays on screen all the time (a header with the clock, say).

```html
<section data-sp-screen>…now playing…</section>
<section data-sp-screen>{QR_CODE} Scan to vote</section>
```

### Switching layouts from a schedule

The FPP plugin (0.14.47+) has a command, **ShowPilot - Set Show Display Layout**: pick one of your layouts, or **Built-in panels**, and the display switches within a couple of seconds. Put it in a playlist or a scheduled command preset to show, say, an intermission layout between shows and your main one while the show runs. With its **Screen** left empty (or **Main screen**) it changes the main screen, and any screen set to **Same as the main screen**; other screens keep their own layout. Pick a screen by name to change only that one, or **All screens** for every screen (plugin 0.14.54 and ShowPilot v0.33.291-beta.23 or later).

### Where the QR code goes

**QR code goes to** sends the QR code somewhere other than your viewer page, like a short link. **Address shown as** changes what `{VIEWER_LINK}` and the address under the QR code say. Leave them empty for the viewer page.

## Pop-ups

Pick what gets a pop-up: votes, requests, race taps (every 25), show buttons and triggers, new messages on the wall, and a new song. **Group busy moments** turns three votes in a row into "3 people just voted". Pop-ups never say who did something.

## Look and screen

On the **Screens** tab, pick colors, an accent color, an optional background picture (shared by every screen) and the text size. The shape buttons at the top handle a TV turned on its side, and **Away from edges** helps TVs that cut off the edge of the picture. A screen showing your own layout only offers the colors behind it: the layout's CSS does the rest.

## Show times

Set the times for each day of the week: tick the days there's a show and give each a start and an end. **Same times every day** copies one day's times to the rest. Times are in the show's time zone (Settings → General).

**Special dates** override their weekday: a later show on Christmas Eve, an early one, or no show at all (untick **Show**). Tick **Every year** for a date that repeats; leave it unticked for this year only.

The countdown counts down to the next show from these, and `{SHOW_HOURS}` and `{SHOW_START}` show the hours of the show that's on or coming next.

## When the show is off

**The show counts as on** decides when the display shows the show (now playing, the live board) and when it shows the "off" screen:

- **While songs play** (the default): while the mode isn't Off and a song has played in the last 10 minutes. A sequence that plays before the show, like a static look at dusk, counts too.
- **During show times**: only between the start and end of **Show times**, and never while the mode is Off. A sequence before the show still gets the countdown. With no show times set, it works like **While songs play**.
- **Always on** / **Always off**: whatever plays.

The FPP plugin's commands **ShowPilot - Turn Show Display On**, **ShowPilot - Turn Show Display Off** and **ShowPilot - Set Show Display Mode** turn the display on or off and change this setting from a playlist or a schedule (plugin 0.14.54 and later).

When the show is off, the display shows what you pick: a countdown, the QR code, the custom slide, the display dimmed, or a black screen. **Protect the screen** moves everything a few pixels now and then, and **Reload the page every night** keeps a screen that runs for weeks fresh.

If the screen can't reach ShowPilot (the network drops, or ShowPilot restarts), it keeps what it had with **Reconnecting…** on top. After a minute it shows your **If ShowPilot can't be reached** message instead, with the QR code if you want it, so nobody reads numbers that are out of date. It goes back to normal on its own.

## Show it inside another page

Some kiosk, sign and dashboard pages show web pages in a frame, like a kiosk plugin on your show player. Browsers only let a site show ShowPilot in a frame when ShowPilot allows it. Turn on **Allow other sites to show it** and list the sites, one per line, as each address starts: `http://` or `https://`, the name, and a port if it has one. For a page on the show player itself, that's `http://localhost`. A site you write some other way (a path after the name, or `*` for every site) is left out, and the page says so.

**Tell that page how the display is doing** sends the framing page a short message when the display starts, connects, loses ShowPilot, comes back or goes out of date, and one every 30 seconds. They go to the sites in the list only, and hold no keys or show details:

```js
window.addEventListener('message', (e) => {
  if (e.data && e.data.source === 'showpilot-display') console.log(e.data.type);   // initialized, connected, lost, restored, stale, error, heartbeat
});
```

Only the show display can be framed. Every other ShowPilot page, the viewer page and admin included, stays blocked.

## Things to know

- The preview uses pretend votes and pop-ups. Changes show there straight away and reach your screens within a few seconds.
- The display isn't counted as a viewer and can't vote or request.
