# Show Display

The show display is a full-screen page for a TV or monitor in your window. People on the sidewalk see the QR code, what's playing, the live votes or requests, and short pop-ups like "Someone just voted for Carol of the Bells".

## Setting up a screen

1. Tick **Show display on**. Like the rest of the admin, changes on this page save by themselves.
2. Open the **Display address** on the screen's browser: a smart TV, a streaming stick, an old laptop or a Raspberry Pi all work. **Show QR** gives you a code to scan with the screen's browser so you don't have to type the address.
3. Make the browser full screen (F11 on a computer) and leave it running.

With **Require a display key** on, only a link with the key opens the display. **Make a new key** stops screens that use the old link.

## What it shows

**Panels take turns** shows one big panel at a time; **Everything at once** puts now playing, the live board and the QR code side by side, with messages along the bottom.

- **QR code**: your show page, with a headline that follows the mode and your own line under it (like your FM station).
- **Now playing**: song, artist, cover art, progress and what's next.
- **Live board**: the vote standings in Voting, the request queue in Jukebox, the taps in Race.
- **Message wall**: approved public visitor messages, without names.
- **Custom slide**: your own words.
- **Countdown**: between shows only, the time until the show starts (set **Show starts at**).

Turn panels on or off and put them in the order you like. A panel with nothing to show is skipped.

## Sections

Each panel is made of parts, its **sections**. Under **Sections**, pick a panel, then:

- **Tick or untick** a part to show or hide it (say, hide the artist or the progress bar).
- **Move it** with the arrows. On the QR code and Now playing panels the code and the cover sit beside the words: put them first to have them on the left, last to have them on the right.
- **Change the words**: the labels ("Now playing", "Up next: …", "The show starts in") are yours to rewrite. Leave the QR headline or the board heading empty and they follow the mode.
- **+ Add a line**: up to four lines of your own per panel, small, medium or big. Handy for "Tune to 98.9 FM", a donation note or a sponsor.
- **Put this panel back** returns that panel to how it came.

**Everything at once** uses the same choices for what's shown and the words, in its own fixed layout.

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
| `{VOTES_TOTAL}` | Votes this round (taps in a race) |
| `{QUEUE_SIZE}` | Songs waiting in the request queue |
| `{SHOW_HOURS}` | Like "Nightly 5:30 PM – 10 PM", from Show starts / ends at |
| `{SHOW_START}` | Like "5:30 PM" |
| `{COUNTDOWN}` | Time until the next show starts, like 42:15 |
| `{CLOCK}` | The time now |

A line whose placeholder has nothing to show right now is hidden instead of showing a gap: "Up next: {NEXT_PLAYLIST}" disappears when nothing is up next, and a line with `{COUNTDOWN}` only shows when **Show starts at** is set. Counts are only numbers: the display never shows who is watching or listening.

Some ideas:

- `{WATCHING} people are watching right now`
- `Tune to 98.9 FM · {NOW_PLAYING_TIMER} left`
- `Scan to vote at {VIEWER_LINK}`
- `Next show at {SHOW_START}`

## Pop-ups

Pick what gets a pop-up: votes, requests, race taps (every 25), show buttons and triggers, new messages on the wall, and a new song. **Group busy moments** turns three votes in a row into "3 people just voted". Pop-ups never say who did something.

## Look and screen

Pick colors, an accent color, an optional background picture and the text size. **Screen shape** handles a TV turned on its side, and **Keep away from the edges** helps TVs that cut off the edge of the picture.

## When the show is off

The show counts as off while the mode is Off, or when no song has played for 10 minutes. Then the display shows what you pick: a countdown, the QR code, the custom slide, the display dimmed, or a black screen. **Protect the screen** moves everything a few pixels now and then, and **Reload the page every night** keeps a screen that runs for weeks fresh.

## Things to know

- The preview uses pretend votes and pop-ups. Changes show there straight away and reach your screens within a few seconds.
- The display isn't counted as a viewer and can't vote or request.
