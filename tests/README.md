# ShowPilot scenario tests

Plain-English tests for ShowPilot. Each scenario is a short story about a
show night ("3 phones vote for Charlie, a PSA plays, Charlie still plays
next"). The test system acts it out against a throwaway ShowPilot, with a
fake show player standing in for FPP (or any show player) and headless phones
and admin pages where needed, then reports what passed and what didn't, with
a screenshot after every step that involves a page.

Nothing here touches a real show: every scenario gets its own copy of
ShowPilot, its own database and its own port, deleted afterwards.

## Running them

```
npm test                  # every scenario
npm test -- listen        # only scenarios whose file or title contains "listen"
npm test -- --steps       # list every sentence you can use
```

Results: `tests/out/report.html` (open in a browser) and
`tests/out/results.json`. On GitHub, every push to `main`, `beta` and
`claude/*` runs them on the self-hosted Mac runner (workflow "Scenario
tests"); the run page shows a summary and the full report is attached as the
**scenario-report** artifact.

## Writing a scenario

Scenarios live in `tests/scenarios/*.feature`, grouped by feature:

```
Feature: Voting

Scenario: A PSA in the middle of a voting round keeps the votes
  Given the show has songs "Alpha", "Bravo", "Charlie" and "PSA Thanks"
  And "PSA Thanks" is a PSA
  And the mode is Voting
  And the show player plays "Alpha"
  When 2 phones vote for "Charlie"
  And the show player plays "PSA Thanks"
  Then "Charlie" has 2 votes
  And "Charlie" plays next as a vote
```

- **Given** sets the scene, **When** is what happens, **Then** is what should
  be true. **And** / **But** continue the previous one. Lines starting with
  `#` are notes.
- Song names, messages and other values go in "double quotes".
- "Then" checks keep trying for a few seconds, because phones and the admin
  update on a short delay, like on a real night.
- **Up next counts.** While "Alpha" plays, the next song in the playlist
  ("Bravo" above) is "up next", and ShowPilot doesn't take votes or requests
  for the song that's already up next. Request or vote for a later song
  unless that's what you're testing.
- If you use a sentence the system doesn't know, it stops before running
  anything and suggests the closest ones it does know.

### Asking for a test instead of writing it

Describe the behaviour in a sentence (to Claude in chat, or in a GitHub issue
labelled `test`), for example: "if someone requests a song that's already in
the queue, they should get a message and it shouldn't be added twice".
Claude turns it into a scenario, adds any new sentence the system needs, runs
it and reports back. The scenario then stays in the suite.

## Every sentence the system knows

```
  the show has songs "A", "B" and "C"
  the show has the lead-in song "Intro" with audio   (sent by the show player as audio-only: phones get it, viewers don't; a song already in the playlist moves there)
  the show player has normalized "A" by -4.5 dB   (its own Normalize, sent with the playlist sync; "A" gets audio)
  the show player syncs again without Normalize settings   (e.g. a song was replaced, or an older plugin)
  the phone player plays "A" -4.5 dB changed | the phone player plays "A" unchanged   (the volume change in the stream URL)
  the show player syncs its playlist again   (the same songs, no lead-in)
  "A" is offered to viewers | "A" is not offered to viewers   (the viewer page's song list)
  the Sequences page marks "A" as lead-in or lead-out   (blue status dot)
  the phone player is sent the audio of "A"   (Listen on Phone)
  "A" is a PSA
  a PSA plays after every N songs
  "A" has the artist "Name"
  "A" has the badge "New"
  "A" has a cover
  "A" has a cooldown of N minutes
  the category "Kids" has "A" and "B"
  the viewer page is the built-in Default template
  the viewer page uses the test template (Remote Falcon style)
  there is also a viewer page "Name"   (a copy of the test template with that name in its title)
  the template's draft is the file "name.html"   (from tests/templates)
  the live viewer page is the file "name.html"   (from tests/templates)
  the global CSS is "css"
  the global CSS is turned off | on
  the admin restores the previous global CSS
  the viewer page is built from the Now Playing and Up Next blocks | the Settings designer   (saved like the admin does)
  phones must be within N miles to vote or request
  the setting "name" is on / off (any admin setting by its database name)
  the mode is Voting | Jukebox | Race | Listen only | Off   (set by the show player, like an FPP command)
  the show player switches to Voting | Jukebox | Race | Listen only | Off | On
  the show player plays "A"
  the song ends   (the show player plays whatever ShowPilot asks for, else the next song)
  the show player takes every waiting request   (into its own queue, like the FPP plugin near the end of a song)
  the show player checks the mode [with peek]   (the plugin's once-a-minute check; without peek it ignores everything but the mode)
  the mode check tells the show player requests come one at a time   (peek: true; plugin 0.14.21+ relies on it)
  nothing has been handed to the show player
  "A" is N seconds long   (its length, as the show player syncs it)
  "A" has been playing for N seconds   (moves its start time back)
  the show player reports "A" at N seconds   (its playback position)
  the show player carries on with "A" at N seconds   (a song resuming part-way, e.g. after a PSA cut in)
  the song shows N seconds played   (within 2 s, from the viewer state)
  the show player's own queue is "A" and "B"
  the show player clears the queue   (the "Clear Queue" FPP command)
  the show player sets the viewer page to "Name"   (the "Set Viewer Page" command)
  the show player is the FPP plugin version "0.14.18"   (its heartbeat)
  the show player is version "player-0.13.6" and says "0.13.7" is the newest   (a non-FPP show player's heartbeat)
  the show player is told "0.14.21" is the newest plugin | is told nothing about updates
  ShowPilot "9.9.9" is out   (the newest release the update check finds)
  the show player switches the category "Kids" off | on
  phone 1 is at the show | is N miles away [with a rough location]
  phone 1 is signed in to the admin   (its browser also has the admin session cookie)
  phone 1 can listen | can't listen   (the check the Listen button makes, with the phone's location if it has one)
  phone 1 votes for "A"
  N phones vote for "A"
  N phones tap "A" in the race
  phone 1 requests "A"
  phone 1 removes its request for "A"   (no browser)
  phone 1 requests and removes "A" N times   (no browser; the last removal is checked with "it is …")
  phone 2 tries to remove phone 1's request for "A"
  phone 1 removes its request for "A" just as the show player takes it   (both at the same moment)
  the request for "A" was either removed or handed to the show player, never both or neither
  N phones are listening   (Listen on Phone open)
  the show has a button "Fog" that runs the effect | command preset | script "Fog.eseq" [with a wait of N seconds]
  show buttons are on [any time]   (Settings → Show Buttons)
  show buttons are off
  phone 1 presses the "Fog" button   (no browser)
  the admin tests the "Fog" button   (Settings → Show Buttons → Test)
  the heartbeat tells the show player to check for button presses | not to check
  the show player checks for button presses
  the show player runs "Effect Start" with "Fog.eseq"   (from the last check)
  the show player is given N button presses | no button presses   (from the last check)
  we wait N seconds
  the admin sends the PSA "A" | any PSA to play now | next   (PSAs page or Cockpit; "it is accepted" / "it is refused" check it)
  the admin cancels the PSA
  the show player is told to play "A" now | next | is told to play no PSA   (from its last position report)
  the PSAs page says "text"   (status from /api/admin/psas, any field)
  the show player reports FPP playing "A.fseq" from "Christmas" | idle [, the CPU at N°C] [, N% disk free] [, with the remote "Name" online | offline] [, with MultiSync packets on | off]
  the heartbeat asks the show player for FPP status
  the admin asks FPP to start the playlist "A" [on repeat] | run the preset "A" | stop gracefully | stop now | restart FPPD
  the show player is told to startPlaylist "A" [on repeat | once] | preset "A" | stopNow | stopGracefully | restartFppd   (from its last report)
  the show player is told nothing   (from its last report)
  the show player is asked to report every N seconds
  the FPP page shows "text"   (from /api/admin/fpp, any field)
  the last FPP control worked | is waiting   (Recent controls on the FPP page)
  phone audio is turned off in Settings
  the FPP health is ok | warn | bad
  phone 1 opens the viewer page [as an iPhone | in Facebook's browser | with ?calibrate=1]
  phone 1 opens Listen on Phone   (taps the headphones button)
  phone 1's player shows "Title" with the cover of "A" | with the no-cover picture
  phone 1 opens Audio timing   (the timing button on the player)
  phone 1 nudges the timing "later" | "earlier"   (one tap in the Audio timing sheet)
  phone 1 saves the timing as "My car"   (My speakers in the Audio timing sheet)
  phone 1 reloads the page
  phone 1's player has the "christmas" decoration
  phone 1 taps "A"
  phone 1 taps the "Fog" button   (a show button on the page)
  on phone 1, the "Fog" button can be pressed | is greyed out | is not shown
  the admin opens the Dashboard | Sequences | PSAs | Viewer Page | Queue | Stats | Users page
  the admin logs out [in the classic layout]
  the admin sees only the login page   (no menu, no admin pages)
  the admin ticks "Hide PSAs"
  the admin switches to Voting | Jukebox | Race | Listen only | Off
  the admin clears the queue
  the template's draft has a script that never finishes
  "A" has N votes
  the queue is "A" and "B" | the queue is empty
  Up Next is "A"   (what the viewer page shows as up next)
  the PSA count is N   (votes and requests counted toward the next PSA)
  "A" plays next | "A" plays next as a vote | request | PSA | race winner
  the race winner waits for the song to end | cuts the song off   (the interrupt flag the show player was given)
  the show player is not given a song   (it follows its own schedule)
  no PSA is handed out
  it is refused with "text"   (the last vote or request)
  it is accepted
  the mode is now Voting | Jukebox | … 
  the admin shows N listening
  the Top Sequences list is "A" and "B" [with PSAs hidden]
  phone 1 sees "text"
  phone 1 does not see "text"
  phone 1 gets the message "text"   (the pop-up after a tap)
  on phone 1, the request for "A" has a Remove button | has no Remove button   (in the queue list)
  phone 1 taps Remove on "A"   (the Remove button in the queue list)
  on phone 1, "A" is marked as queued [#N] | is not marked as queued
  on phone 1, "A" shows the badge "New" fully
  phone 1 shows the cover of "A" for Now Playing | Up Next
  phone 1 shows no cover for Up Next | Now Playing
  phone 1 shows "Name" as the Now Playing | Up Next artist | shows no Now Playing | Up Next artist
  the phone player is sent the cover of "A" with no audio   (Listen on Phone, for a song without an audio file)
  phone 1 is in Listen Only   (body class + notice)
  phone 1's page says the mode is "listen-only"   (data-showpilot-mode on <html> and <body>)
  the viewer page as first sent says the mode is "listen-only"   (before any script runs)
  on phone 1, the "color" of "selector" is [not] "rgb(1, 2, 3)"
  phone 1's page still responds
  phone 1's page is frozen
  the live viewer page is "Name"
  it fails with "text"   (the last show player command)
  the admin sees "text"
  the admin does not see "text"
  the server log says "text"   (Settings → Debug → Server log)
  the downloaded server log has "text"
  the admin does not see "text" in Top sequences
  the admin page still responds
  the preview is paused
  the admin's preview froze earlier   (simulates a freeze on the last visit)
  the admin clicks "Button text"
  the admin loads the file "name.html" into the template   (Load from file…, from tests/templates)
  the draft contains "text"
  the admin's code editor shows "text"
  the admin switches the editor to Code
  the admin opens the "Announcements" tab   (a sub-tab, by its label)
  the admin's cockpit has the tiles "cat:Kids" and "spacer1" (spacer1 2 rows tall)
  the admin opens the Cockpit [in edit mode]
  the admin taps the "Kids" tile on the cockpit
  the "Kids" tile on the cockpit says "Off"
  on the PSAs page, the admin taps Play now | Play next for "A" | for any PSA   (taps twice: the first tap asks to confirm)
  on the PSAs page, the admin marks "A" as a PSA   (Mark a sequence as a PSA → Add)
  the PSAs page shows "text"   (on screen)
  "A" is a PSA in the saved settings | is not a PSA
  the admin taps Play now | Play next on the "A" tile on the cockpit   (twice: the first tap asks to confirm)
  the "A" tile on the cockpit shows "text"
  the category "Kids" is off | on   (in the saved settings)
  the cockpit spacer is N rows tall and hidden | and visible
  the admin adds a Spacer on the cockpit   (edit mode, + Add)
  the saved cockpit has N spacers
  visitors left the messages "Love the lights" and "Play Bravo please"   (oldest first, all unread)
  the cockpit messages tile lists "Play Bravo please" first
  the cockpit messages tile shows N new   (unread messages with the "New" pill)
  the admin marks the message "X" read on the cockpit
  the admin deletes the message "X" on the cockpit   (accepts the confirm)
  the message "X" is read | unread   (in the database)
  there is no message "X"   (in the database)
  the admin goes to the Dashboard and back to the Viewer Page   (without reloading)
  the draft is gone
  N seconds pass
  the viewer problems count N of "text"   (a line of Settings → Debug → Viewer problems)
  the Stats page counts N of M request(s) | vote(s) as gone through
  the Stats page gives "Queue was full" as the reason for N request(s) | vote(s)
  phone 1 [on the iOS app] listens and hears sound after 1.5 seconds   (no browser: what the player sends)
  phone 1 opens the player and gets no sound   (no browser)
  the show player plays "A" with a real tone   (30 seconds a browser can really play)
  on the night 364 night(s) ago, N phones listened from "19:00" to "19:30"   (already over)
  N of those phones left at "19:10"   (from the step above)
  "A" played on the night 1 night(s) ago at "19:05" for 10 minutes
  for "A" on the night 1 night(s) ago, 4 phones were there, 0 joined and 1 left
  tonight's listeners compared with last year show N phones then
  the Listeners tab counts N phone(s) tapping Listen and M hearing the show
  the Listeners tab shows N phone(s) there now, the first a "iPhone, Safari" with 1 song
  the admin points at "A" in the listeners chart
  the admin clicks the number of phones listening on the Dashboard
  the admin picks the night N night(s) ago on the Listeners tab
  phone 1 is a "SM-S928U" on Android "16.0.0" in Chrome   (what the page finds out; then it listens and hears sound)
  a phone whose browser says "Mozilla/5.0 (...)" is listed as "iPhone 16 Pro, iOS 26.1, Facebook app"
```

(Generated by `npm test -- --steps`. New sentences are added in
`tests/lib/steps.js`; each needs a `doc` line, which is what appears here.)

## How it works

- `tests/lib/harness.js` copies the app to a temp folder (packages are
  linked, not copied), starts it on a free port with fixed secrets and a fresh
  database, and signs in the admin with a token.
- `tests/lib/showplayer.js` is the fake show player. It speaks the same plugin
  API as the FPP plugin and other show players: sync the playlist, ask what to
  play next, report what's playing. It never decides whether a song was a
  vote, a request or a PSA; ShowPilot works that out from what it handed out,
  as on a real night.
- `tests/lib/steps.js` is the list of sentences and what each one does.
- `tests/templates/rf-test.html` is a plain Remote Falcon style viewer page
  with every placeholder, used by the browser scenarios. The other files there
  are pages for specific scenarios (an uploaded file, a script that freezes).
- To use a Chromium that's already installed instead of Playwright's own
  download, set `SP_TEST_CHROMIUM=/path/to/chrome` before `npm test`.
- `tests/run.js` reads the scenarios, runs them one by one and writes the
  report (`tests/lib/report.js`).

Not covered: the FPP plugin running inside a real FPP install, and real
phones' audio. Those are covered by testers on real shows.
