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
  the songs are sorted A-Z on the Sequences page   (the Sort A–Z button)
  the songs are dragged into the order "C", "A" and "B"   (the drag handles on the Sequences page)
  the show player adds "D" to its playlist | the show player adds "D" and "E" to its playlist   (new songs at the end of the FPP playlist)
  the title of "A" is changed to "Zed"   (the Display Name box or a title lookup on the Sequences page)
  the song list is "A", "B" and "C"   (the Sequences page and viewer order, top to bottom)
  songs are listed under every category they are in | songs are listed under their main category only
  on phone 1, the heading "Movies" has "A" and "B" | on phone 1, there is no heading "Movies"
  on phone 1, all 2 copies of "A" show 1 vote | are marked as in the queue | show 3 taps
  "A" is offered to viewers | "A" is not offered to viewers   (the viewer page's song list)
  the Sequences page marks "A" as having lyrics | as having no lyrics   (the Aa mark)
  the Sequences page marks "A" as lead-in or lead-out   (blue status dot)
  the phone player is sent the audio of "A"   (Listen on Phone)
  "A" is a PSA
  a PSA plays after every N songs
  "A" has the artist "Name"
  "A" has the badge "New"
  "A" has the badges "New" and "Funny"   (all of them, in order)
  "A" is in the categories "Classic" and "Movies"   (the first one is its main category)
  the saved badges of "A" are "New" and "Funny" | the saved categories of "A" are "Classic" and "Movies"   (on the Sequences page, in order)
  the admin adds the badge "Funny" to "A" and "B" at once | the admin also puts "A" and "B" in the category "Movies" at once   (the selection toolbar)
  the admin renames the category "Movies" to "Films" | the admin deletes the category "Movies"
  the song list goes out as a CSV file, "A" loses its badges and categories, and the file is imported again | ... a snapshot, ..., and the snapshot is restored
  the badge and category menus on the Sequences page are wide enough to read
  the admin clicks + on the badge of "A", picks "Funny" and "Classic", types the badge "2026 Debut", adds the category "Movies" and saves
  "A" has a cover
  "A" has a cooldown of N minutes
  the category "Kids" has "A" and "B"
  the viewer page is the built-in Default template
  the viewer page uses the test template (Remote Falcon style)
  there is also a viewer page "Name"   (a copy of the test template with that name in its title)
  the viewer page "Name" is the admin preview | is not the admin preview   (Viewer Page → Admin preview)
  phone 1 opens the address "/admin-preview"   (in a browser)
  the viewer page "Name" goes live   (Set Active)
  the template's draft is the file "name.html"   (from tests/templates)
  the live viewer page is the file "name.html"   (from tests/templates)
  the global CSS is "css"
  the global CSS is turned off | on
  the admin restores the previous global CSS
  the viewer page is built from the Now Playing and Up Next blocks | the Settings designer   (saved like the admin does)
  the viewer page is built from a Countdown block shown only after hours   (Visual Designer, counting to a far-off date)
  phone 1 sees the countdown counting down | does not see the countdown
  phones must be within N miles to vote or request
  "A" was requested N night(s) ago at "19:05" and "00:20"   (already played; times before 4 AM are that night's early morning)
  the setting "name" is on / off (any admin setting by its database name)
  typing "150" in the settings box "max_listeners" saves it   (the settings page must be open)
  phone 1 on Android Firefox reports "audio-stopped" during "A"   (what rf-compat.js sends when the phone stops the audio)
  the viewer problems include "text"   (Settings → Debug → Viewer problems)
  the viewer problems count N of "text"   (a line of Settings → Debug → Viewer problems)
  phone 1 [on the iOS app] listens and hears sound after 1.5 seconds   (no browser: what the player sends)
  phone 1 is a "SM-S928U" on Android "16.0.0" in Chrome   (what the page finds out; then it listens and hears sound)
  a phone whose browser says "Mozilla/5.0 (...)" is listed as "iPhone 16 Pro, iOS 26.1, Facebook app"
  phone 1 opens the player and gets no sound   (no browser)
  phone 1 asks for the music and gets it | is told it's full   (no browser)
  the show player plays "A" with a real tone   (30 seconds a browser can really play)
  the show player plays "A" live, with "B" after it   (60 s tones, and the live position phones follow)
  the show player moves on to "B" live   (phones only hear it from the live position at first)
  the live position stops coming   (the connection to the show player is lost)
  phone 1 asks what's playing between N and M times in 12 seconds
  phone 1 gets the song list again at most N time(s) in 10 seconds   (the rest of the answers are short)
  phone 1 is hearing "B" within N seconds   (its sound, not just the title)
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
  the Stats page counts N of M request(s) | vote(s) as gone through
  the Stats page gives "Queue was full" as the reason for N request(s) | vote(s)
  the show is called "Name" at 36.1, -94.1 with its show player at "10.1.2.3"   (private details the support report must leave out)
  the show town is "Town", its listing spot is 36.09, -93.74 and its location code is "4821"
  the Show Display and the Virtual Show have link keys "A" and "B"
  the support report is made   (Settings → Debug → See what will be sent)
  the support report has "text" | the support report has no "text" | the support report has no show token
  the mode is Voting | Jukebox | Race | Listen only | Off   (set by the show player, like an FPP command)
  the show player switches to Voting | Jukebox | Race | Listen only | Off | On
  the show player gets Voting | Jukebox | Race ready without turning viewer control on   (Set Viewer Mode, "Keep it off")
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
  Home Assistant is connected   (a key made in Settings → Home Assistant)
  Home Assistant sees "Alpha" playing and "Bravo" up next
  Home Assistant sees nothing playing
  Home Assistant and the Dashboard both see 2 viewers
  a viewer who left 10 minutes ago is cleaned up, and the others stay
  Home Assistant sees 1 vote and 0 requests waiting
  Home Assistant sees the request for "Charlie"
  Home Assistant waits for a change, and hears within 3 seconds that "Bravo" started
  Home Assistant sets the viewer page to "Name"
  Home Assistant's key is deleted | is refused | can't be used for anything else
  the health check says ShowPilot is up and the show player is connected | is not connected
  the admin makes a Home Assistant key called "Porch" on the settings page
  the admin deletes the Home Assistant key "Porch" on the settings page
  the show player is the FPP plugin version "0.14.18"   (its heartbeat)
  FPP checks in through a proxy and says it is at "10.9.9.9"   (a show player answers at 10.9.9.9 only; "through a proxy": not from its own address)
  ShowPilot reaches the show player at "10.9.9.9" | doesn't know where the show player is
  the show player is version "player-0.13.6" and says "0.13.7" is the newest   (a non-FPP show player's heartbeat)
  the show player is told "0.14.21" is the newest plugin | is told nothing about updates
  ShowPilot "9.9.9" is out   (the newest release the update check finds)
  ShowPilot has news titled "Come say hello"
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
  the admin blocks phone 1 [for 1 hour | tonight | forever] [from the whole page]
  the admin blocks the IP "203.0.113.0/24" [from the whole page]   ("it is accepted" / "it is refused" check it)
  the admin unblocks phone 1
  phone 1 votes for "A" from the IP "203.0.113.7"
  phone 1 loads the viewer page   (no browser; "it is accepted" / "it is refused" check it)
  phone 1 asks for the show audio   (no browser)
  phone 1 votes for "A" N times   (no browser; the last vote is checked with "it is …")
  another website "https://x.example" reads the show state   (GET /api/state with that Origin)
  that website may read the answer, without the visitor's cookies
  phone 1 clears its cookies and comes back   (the page sends its saved copy of the visitor ID)
  a phone makes up the visitor ID of phone 1   (an unsigned or wrongly signed cookie)
  ShowPilot knows it is phone 1 | ShowPilot doesn't think it is phone 1
  the admin removes phone 1 from the Visitors list
  the Visitors page shows phone 1 in the country "US"   ("" = no country known)
  the Visitors page counts N visitors and N actions from "US"
  the Visitors page doesn't show phone 1
  the Visitors page shows phone 1 with N votes [and blocked | auto-blocked]
  the show has a button "Fog" that runs the effect | command preset | script "Fog.eseq" [with a wait of N seconds]
  the admin drags the "Snow" button above "Fog" [by touch]   (Settings → Show Buttons, by its dots; beta.18)
  the admin moves the "Fog" button down with the keyboard   (Alt+↓ on its Edit button)
  the show buttons are in the order "A", "B" and "C" with no up or down buttons
  show buttons are on [any time]   (Settings → Show Buttons)
  show buttons are off
  phone 1 presses the "Fog" button   (no browser)
  the admin tests the "Fog" button   (Settings → Show Buttons → Test)
  the heartbeat tells the show player to check for button presses | not to check
  the show player checks for button presses
  the show player runs "Effect Start" with "Fog.eseq"   (from the last check)
  the show player is given N button presses | no button presses   (from the last check)
  the show has a trigger "Santa" that runs the effect | command preset | script | song next | song now | random song from category next | random song from category now "X" [with a wait of N seconds]
  the admin adds a trigger at "admin"   ("it is accepted" / "it is refused" check it)
  triggers are on [any time]   (Triggers page)
  lyrics are on | off   (Lyrics page)
  the automatic timing engine has heard "Song" as "Jingle@1000 bells@1500 …"   (word@ms; needs the song's audio shared first)
  the server's disk has only N MB free   (automatic timing; after the engine stand-in)
  the admin opens Auto-time for "Song"   (Lyrics page)
  the "Time these lyrics" button is greyed out
  the lyrics database has "Song" as "line one / line two" [with line times 1000 and 5000]   (a stand-in for lrclib.net; after the engine stand-in)
  the admin picks Faster listening for automatic timing   (Lyrics page, the Auto-time box)
  automatic timing uses faster | more accurate listening   (saved on the server)
  the admin waits for the lyrics batch to finish
  the lyrics batch lists "Song" as "Saved" | "Not found" | …
  the auto-time box holds "text"   (the words in the paste box)
  the admin auto-times "Song" with the lyrics "line one / line two"   (Lyrics page: Auto-time, paste, Time these lyrics, wait for the result)
  the timing cache for "Song" still has its vocals | is cleared   (data/auto-lyrics/cache)
  the automatic timing result for "Song" is kept on disk   (survives a restart)
  the admin downloads the lyrics track "Track" of "Song" and it has N lines and M words   (an xLights .xtiming file)
  the admin uploads the downloaded timing file for "Song"
  the admin presses Starts here on the line "words"   (automatic timing panel)
  the lyrics of "Song" have the line "words" starting between A and B ms
  the lyrics of "Song" are in time order
  the show player shares N seconds of audio for "Song"   (a real, silent WAV, so a browser can play it)
  the admin plays the lyrics preview from the line "words"   (clicks that line)
  the lyrics preview is playing, on the line "words"
  the admin replaces the lyrics of "Song" with "comma-test.xsq" on the Lyrics page   (its Replace button, as a person would)
  the admin uploads the lyrics file "lyrics-test.xsq" [for "A"]   (from tests/fixtures; "it is accepted" / "it is refused" check it)
  the admin picks the lyrics files "a.xsq" and "nope.xsq" on the Lyrics page   (the file picker; a name not in tests/fixtures is a made-up broken file)
  the admin shows the songs without lyrics | with lyrics | all songs on the Lyrics page
  the Lyrics page lists "A" and "B"   (exactly, in order)
  "A" has N lines of lyrics [from the track "Lyrics"]
  the lyrics of "A" show "text" once | nowhere
  the admin shows the tracks "Lyrics" and "Backup Vocals" for "A"   (Lyrics page)
  the admin opens Tracks & preview for "A"   (Lyrics page)
  a browser that opens "/x" gets | doesn't get the page-not-found page
  the API answers "/api/x" with a JSON 404
  a missing picture "/x.png" gets a short 404
  the show player has a layout and sequences for "A" and "B"   (30 s songs: lights flash and sound beeps at every second)
  the show player has a layout with a big garage matrix and a sequence for "A"   (160×160 lights, more than is sent per picture)
  the show player gets a new version of "A" | a new layout   (FPP Connect uploaded again)
  the Virtual Show page says "A" is out of date because it changed | the layout changed
  adding "A" to the virtual show waits until the layout is got again
  the admin menu has | has no dot on Virtual Show
  the admin gets the virtual show's layout again
  the admin updates the virtual show's out-of-date songs   (and waits for them)
  the admin uploads "A.fseq" to the virtual show in pieces, picking up after a stop   (the full file from xLights; the show player doesn't have it)
  the virtual show has "A" ready, uploaded
  uploading "X.fseq" to the virtual show says "text"
  the admin drops "A.fseq" on the Virtual Show page   (Choose files…, in the browser)
  the virtual show draws "Garage Matrix" lighter, 3×3, with all its lights
  every light of the virtual show lights up, the big matrix's too   (with the flashes)
  the show player has "A" in full, and only pieces of "B" and "C" are on the show's other FPPs
  those other FPPs can only be reached through the show player   (their own addresses go nowhere)
  ShowPilot can't reach the show player at "10.1.1.1", so the show player connects to it   (a rented server; uses the plugin's own showpilot_carry.js, a copy of which is plugin-carry.js)
  that connection drops, and comes back
  ShowPilot reaches the show player at "10.9.9.9" only on its audio port, so the show player connects to it   (a firewall that lets through 8090 but not FPP's web server)
  a show player that ShowPilot reaches at "10.9.9.9" isn't asked to connect, and can't
  the virtual show has the same lights for "A" as for "B"
  the virtual show says which prop of "A" no FPP has   (Flood 4)
  the virtual show has the layout and the songs "A" and "B"   (fetched from the show player)
  the virtual show is off / private / public [and lets people pick songs]
  the owner adds a 3D house to the virtual show, and a broken one is refused
  the admin unticks "A" and "B" from the virtual show's props   (each counts right away, and the list and the page stay where they are)
  the admin finds "Candy" in the virtual show's props and hides all listed   (search, then Hide all N listed)
  the virtual show leaves out every prop with "Candy" in its name
  the Virtual Show page lists only "A" under Out of date   (its song filter)
  the admin presses + on the virtual show's Glow three times, and the page stays where it is   (a slider's number box)
  the virtual show's preview stays in sight all the way down the page
  the virtual show's preview stays in sight on a phone, also with something too wide on the page   (Chromium's phone mode, swiped with a finger)
  the admin gives the virtual show the xLights file with the moving head in it
  the admin adds all the virtual show's songs again   (and they have the moving heads)
  the virtual show has N moving head beam(s) when the lights flash
  the admin removes the virtual show's moving heads
  the virtual show's songs with moving heads need adding again
  nothing is lit where the moving head hangs   (while the lights flash)
  the virtual show plays the player's file "X" after the show | when nothing is playing   (30 s, no music, not a ShowPilot song)
  the show player runs "X" without music, N seconds in
  the virtual show shows | doesn't show its resting sequence
  the virtual show starts from a view of the owner's choice
  the virtual show has the owner's view   (it sways a little)
  they look somewhere else in the virtual show
  they press the virtual show's reset button
  the virtual show starts with plain ground and a starry sky
  the admin adds a background picture to the virtual show
  the virtual show has the owner's background picture
  the virtual show's lyrics go above the controls
  the virtual show offers lyrics but doesn't show them
  they press Aa in the virtual show
  the virtual show has the words of "Song" above the controls
  the show player goes quiet
  the virtual show runs "X" live, without sound, past its end
  someone far away opens the virtual show [without its key]
  the virtual show says "X"
  they press Watch   (on the virtual show)
  they pick "A" from the virtual show's list
  the virtual show plays "A" with its sound, live   (or: as a replay)
  the show's audio offset is N ms
  the virtual show's sound is N ms behind the show player   (give or take 150 ms)
  the virtual show's lights stay within N ms of its sound
  the virtual show has no media player, and its sound isn't sent as a playable file
  the virtual show won't give out the lights or sound of "A"
  the show display is on [without a key] [with panels "qr" and "board"] [showing each panel for N seconds]
  the show display shows "X" when the show is off, and the show starts at "17:30"
  the show display has a show every night that's on now and ends in N hours
  the show display has a show every night starting in under a minute   (the next whole minute; waits if that's under 20 seconds away)
  the countdown says "N seconds", not "0:N"
  the show display counts the show as on "While songs play" | "During show times" | "Always on" | "Always off"   (saved)
  the show player sets the show display mode to "Always off"   (the FPP command)
  the show player turns the show display off | on   (the FPP command)
  the show display has a show only tomorrow, from "17:30" to "22:00"   (Show times: every other day off; the test server's time zone)
  the screen opens the show display [with its key | without the key]
  the screen shows "text"   (the panel showing now, or a message)
  the screen does not show "text"   (the panel showing now)
  the show display's "now" panel gets the line "text" [in Large]   (a line of the owner's own, at the end; Small | Medium | Large | Extra large | Huge)
  the screen shows "A" bigger than "B"   (text size on the screen)
  the admin drags the "Cover art" part above "Title" in Sections | the "Now playing" panel … in Panels   (by its handle, with the mouse)
  the show display's panels are in the order "now", "qr", …   (saved)
  the admin moves the "Artist" part up with the keyboard   (Sections: focus its handle, press the up arrow)
  the show display's "now" panel parts are in the order "cover", "kicker", …   (saved)
  the show display's "qr" panel shows only "headline", "code" and "line"   (Sections: these parts on, in this order; the rest off)
  the show display is turned for a portrait screen
  the screen shows, top to bottom, "text", the QR code, "text"   (the panel on screen; "the QR code" and "the cover" stand for pictures)
  the show display's "now" panel shows its "lyrics" part   (Sections: tick a built-in part)
  the admin ticks the word highlight on the Live lyrics part   (Show Display → Sections → Now playing; saves by itself)
  the screen lights up "A" as sung and "B" as being sung   (the word highlight on the live lyrics)
  the screen shows the lyric line "text" as plain text   (no word highlight)
  the screen shows the lyric line "text" with "next line" under it
  the show display uses its own layout "HTML"   (saved as the only layout and picked)
  the screen's layout has no scripts or on…= handlers
  the show player switches the show display to "Layout name" (on the "Garage" screen | on all screens)   (the FPP command; "Built-in panels" for the panels)
  the show player's list of show display screens is "Main screen", "Garage", …
  the show display has a screen "Garage" showing "Built-in panels" | "Layout name" | the main screen's layout
  the "Garage" screen gets its own look on the Show Display page, turned for a portrait screen   (admin page: Its own look, then Portrait, turned right)
  the "Garage" screen is portrait | landscape   (the page as that screen sees it)
  the "Garage" screen opens the show display   (with that screen's key)
  the "Garage" screen shows "text"
  the admin lets "http://localhost:PORT, *" show the display in a frame   (Show Display → Show it inside another page; PORT = the test server's port)
  the display page may be framed by "http://localhost:PORT" only | may not be framed by other sites   (its response headers)
  the viewer page still may not be framed by other sites
  a page on localhost shows the display in a frame | can't show the display in a frame   (a real browser, http://localhost framing http://127.0.0.1)
  the screen's fitted text fits its box, at N px or more   (data-sp-fit-text)
  the screen's fitted text got smaller   (than the last check)
  the show display's QR code goes to "https://…" and the address says "text"   (Show Display settings, saved)
  the QR code is saved as "https://…", and the screen's QR code goes there   (state the display page gets)
  the screen loses ShowPilot | gets ShowPilot back   (the display page's requests fail, then work again)
  the screen still shows its last picture with "Reconnecting…" on top
  after a minute the screen says "text" with the QR code, not old numbers
  the screen is back to normal
  the admin turns on status messages for the framing page   (Show Display → Show it inside another page)
  a page on localhost frames the display and hears "initialized", "connected" (and nothing with a key)   (postMessage status)
  the admin adds a screen on the Show Display page and it gets its own link
  the show player's list of show display layouts is "A", "B"   (what the FPP command offers)
  the admin picks the show display design "sections" | "code"   (Settings → Show Display → Layout)
  the screen has a QR code in the layout
  the show display's "now" panel has a line "text"   (saved)
  the show display's "now" panel hides "kicker"   (a built-in part, by its id)
  the screen notes which panels it shows   (from now on, every 200 ms)
  the screen has shown the "board" panel
  the screen has changed panel at least N times
  the screen is on the "board" panel now   (no waiting)
  the screen pops up "text"
  the show display preview is upright and portrait | landscape   (Show Display page: the box's shape, and the screen not turned inside it)
  the show display preview doesn't cover the cards under it when the page scrolls
  the Settings side list stays in view when the page scrolls down   (the new look)
  the admin scrolls to "#sdScreens"   (a CSS selector; for photos)
  a photo of phone 1 is saved as "name"   (tests/out/phone-name.png, to look at)
  the admin points at the menu   (opens the sidebar that opens on hover; for photos)
  the admin opens the Virtual Show page at 1800 by 1000
  a photo of the admin page is saved as "name"   (tests/out/admin-name.png, to look at)
  a full-length photo of the admin page is saved as "name"   (the whole page, scrolled)
  a photo of the screen is saved as "name"   (tests/out/screen-name.png, to look at)
  the admin saves the show display layout "combined" | "cycle"
  the admin ticks "Show display on"   (Settings → Show Display; saves straight away)
  the show display is on now   (its state answers)
  phones vote for "C" and "D" at once   (one phone per song, no browser)
  the show display's state is refused without the key
  the admin fixes the words of the track "T" in "A" with "text" [on the line at N seconds]
  the admin puts back the original words of the track "T" in "A"
  the lyrics of "A" have the word "w" from N ms
  the admin pastes "text" into the Fix words box   (Lyrics page)
  phone 1 opens the lyrics from the player   (the microphone button in Listen on Phone)
  phone 1 has no lyrics button   (none in the player, none on the page)
  phone 1 has the lyrics line "text" lit up   (the line being sung, with a word lit)
  triggers are off
  the trigger "Santa" has ended   (its expiry is in the past)
  phone 1 uses the trigger "Santa"   (no browser; "it is accepted" / "it is refused" check it)
  the address "/Santa" opens the show page with the trigger | is not a trigger
  phone 1 scans the trigger "Santa"   (opens /Santa in a browser)
  on phone 1, the trigger pop-up says "text"
  on phone 1, the page turns off the trigger pop-up and calls ShowPilotTrigger("Santa")   (as a template script would)
  the page got the trigger events "pending" and "ok", and no pop-up showed
  on phone 1, the address bar has no trigger
  the trigger "Santa" has been used N times
  the show player is told to play one of "A" and "B" now | next   (from its last position report)
  the show player asks to play "A" next | now by command   ("it is accepted" / "it is refused" check it)
  we wait N seconds
  the admin sends the PSA "A" | any PSA to play now | next   (PSAs page or Cockpit; "it is accepted" / "it is refused" check it)
  the admin cancels the PSA
  the show player is told to play "A" now | next | is told to play no PSA   (from its last position report)
  the PSAs page says "text"   (status from /api/admin/psas, any field)
  the show player reports FPP playing "A.fseq" from "Christmas" | idle [, the CPU at N°C] [, N% disk free] [, with the remote "Name" online | offline] [, with MultiSync packets on | off]
  the show player calls itself "SPP"   (systemName in its status reports)
  the heartbeat asks the show player for FPP status
  the admin asks FPP to start the playlist "A" [on repeat] | run the preset "A" | stop gracefully | stop now | restart FPPD
  the show player is told to startPlaylist "A" [on repeat | once] | preset "A" | stopNow | stopGracefully | restartFppd   (from its last report)
  the show player is told nothing   (from its last report)
  the show player is asked to report every N seconds
  the FPP page shows "text"   (from /api/admin/fpp, any field)
  the last FPP control worked | is waiting   (Recent controls on the FPP page)
  phone audio is turned off in Settings
  the FPP health is ok | warn | bad
  phone 1 opens the viewer page [as an iPhone | as an iPhone with ?calibrate=1 | in Facebook's browser | with ?calibrate=1]
  phone 1 opens Listen on Phone   (taps the headphones button)
  phone 1's player says "Title"   (the title line)
  phone 1's player shows "Title" with the cover of "A" | with the no-cover picture
  phone 1 opens Audio timing   (the timing button on the player)
  phone 1's player is big | small
  phone 1 swipes the player down | up   (a finger drag on the player; the page mustn't scroll or refresh)
  the lyrics fit on phone 1's screen above its player
  phone 1's player logs "text"   (its console, within a few seconds)
  phone 1 scrolls the page
  phone 1 taps the small player   (its song title: opens it big)
  phone 1 shrinks the player   (the handle at its top)
  phone 1's player shows "text"   (anywhere in it, visible)
  phone 1 nudges the timing "later" | "earlier"   (one tap in the Audio timing sheet)
  phone 1 saves the timing as "My car"   (My speakers in the Audio timing sheet)
  phone 1 comes back from the ShowPilot app with "Android Auto" measured at 446 ms   (app sync handoff; the directory server is answered in the test)
  phone 1 taps Measure with the ShowPilot app and lands on the sync page for this show
  phone 1 reloads the page
  phone 1's player has the "christmas" decoration
  phone 1 taps "A"
  phone 1 taps the "Fog" button   (a show button on the page)
  on phone 1, the "Fog" button can be pressed | is greyed out | is not shown
  the admin opens the Dashboard | Sequences | PSAs | Triggers | Lyrics | Viewer Page | Queue | Stats | Users page
  the admin is on a phone   (the admin page at 390×844)
  the admin taps "Settings" in the phone menu, and the Settings page shows   (the slide-out menu)
  the admin page fits a phone: a short top bar, help in it, no floating help button   (new look, at phone width)
  the admin picks "Jukebox" in the phone's mode menu
  the songs show as cards with tappable switches   (new look, at phone width)
  the admin opens the first song card, and its category shows
  the admin taps the first song's "Vote" switch, and it is saved off
  the admin uses the new look | the classic layout   (their layout choice)
  the admin page is in the new look   (grouped menu, mode buttons)
  the admin picks "Christmas" | "Switch to classic view" in the account menu
  the admin page has the "christmas" theme
  the admin page is in the classic layout
  the admin's saved layout is from before the two layouts   (the one that was dropped)
  "A" is by "Artist"   (sets the song's artist)
  the Sequences list shows "Alpha" with "Artist" and "file" under it   (new look's Song column)
  the admin page's outline is saved as "name"   (tests/out/outline-name.json: each card's heading, for building layouts)
  the admin page has the tabs "A", "B" and "C"   (the page's own tabs, left to right)
  the ShowPilot icon sees "Alpha" playing | nothing playing, and only programs on this computer can ask
  the admin customizes the menu   (opens the menu editor)
  the admin finishes the menu   (Done)
  the admin takes "PSAs" out of the menu | adds "Voting" to the menu   (the X | the card)
  the admin drags "Users" onto "FPP Monitor" in the menu | by touch   (a real drag; lands above it)
  the admin drags the menu group "System" above "Show" | by touch   (by its heading; beta.14)
  the admin moves "Queue" down with the keyboard in the menu   (Alt+↓ on its name)
  the menu editor has no up or down buttons
  the menu groups are "Show", "Audience" and "System"   (in order)
  the admin renames "Queue" to "Requests" in the menu
  the admin adds a menu link "My FPP" to "http://fpp.local"
  the menu editor says "text"
  the admin presses "Undo" | "Standard menu" in the menu editor
  the menu group "Show" is "Dashboard", "Queue" and "Lyrics"   (exactly, in order)
  the admin clicks "Voting" in the menu, and "Voting" is marked and open on the "settings" page
  the menu link "My FPP" goes to "http://fpp.local/" in a new tab
  the admin clicks "Purge queue" in the menu, and ShowPilot asks first
  the menu’s viewer control turns "On" | "Off" when clicked
  someone else signing in here has the standard menu   (same browser, another account)
  the saved menu is from before the "lyrics" page existed
  the menu editor says so when a change can't be saved, and saves it with the next one
  the whole menu fits in a window 720 pixels high   (without scrolling)
  the menu list is on the page   (editing on a phone)
  the saved menu is broken   (nonsense in the account)
  the menu has no "javascript" links
  the admin opens the old Show Display link   (Settings → Show Display, from before it had its own page)
  the Show Display page is showing   (its own page in the menu)
  the admin opens the show display's Layout editor
  the admin opens the show display's Settings | Screens tab
  the show display uses the layout "Name"   (its own layout, picked)
  the layout can't be deleted, because the main screen shows it
  the admin saves the CSS to a file, and it holds ".x"   (Layout editor, CSS tab)
  the admin types N characters of HTML into the layout, and it isn't saved: the editor and the server say why
  the show display uses the built-in panels
  the admin shows the layout on the main screen   (Layout editor: Show it on the main screen)
  the show display has N layout(s)
  the admin saves the layout to a file   (Save to file…; the file is kept for the next steps)
  the layout file is named like "Test …html" and holds "text"
  the admin loads the layout file "name.html" holding "text"   (Load from file…; without "holding", the file saved before)
  the show display has a layout "Name" with the HTML "a" and the CSS "b"   (saved; each part as written, trimmed)
  the admin opens the "Snapshots" page tab   (a tab on the page, by its label)
  the admin sees the card "Heading" and not "Other"   (visible cards on the page)
  the admin page doesn't scroll sideways
  the admin clicks the "Jukebox" mode button   (new look top bar)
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
  it is not turned away by a block   (the last vote or request; it may still be refused for another reason)
  it is accepted
  the mode is now Voting | Jukebox | … 
  the admin shows N listening
  the Top Sequences list is "A" and "B" [with PSAs hidden]
  the visitor chart for N night(s) ago grouped by 15 minutes [with show hours "18:00" to "00:30"] shows N request(s) at "19:00"
  the visitor chart for N night(s) ago with show hours "18:00" to "00:30" counts N request(s)   (the Range box)
  the visitor charts count N vote(s) | request(s) today   (which of the two the Stats page shows, and how many)
  the typical night over the last N nights grouped by 30 minutes [with show hours "18:00" to "00:30"] shows N request(s) at "19:00"
  phone 1 sees "text"
  phone 1 does not see "text"
  phone 1 gets the message "text"   (the pop-up after a tap)
  on phone 1, the request for "A" has a Remove button | has no Remove button   (in the queue list)
  phone 1 taps Remove on "A"   (the Remove button in the queue list)
  on phone 1, "A" is marked as queued [#N] | is not marked as queued
  on phone 1, "A" shows the badge "New" fully
  on phone 1, "A" shows the badges "New" and "Funny" side by side   (all in full, none on top of another)
  the badge designer is on, with "New" as a flag top right and "Funny" as a sticker on the cover with a glow   (style: pill | flag | tag | outline | sticker | no label; place: top right | top left | bottom right | bottom left | after the title | on the cover)
  the badge designer is off | the badge designer's own CSS is "css"
  on phone 1, "A" shows the designed badges "New" and "Funny", clear of its title and artist | on phone 1, "A" glows without a label | on phone 1, no song has a designed badge
  on phone 1, the badge "Funny" is on the cover of "A" | on phone 1, the badge "Funny" has the color "rgb(1, 2, 3)"
  the admin turns on the badge designer, puts "Funny" on the cover as a sticker, tries it as a flag and goes back to a sticker
  the saved design of "Funny" is a sticker on the cover
  the admin page has no badge designer, only a note that the badges are designed   (phone width)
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
  the "Button text" button is disabled   (admin page)
  the admin loads the file "name.html" into the template   (Load from file…, from tests/templates)
  the draft contains "text"
  the admin's code editor shows "text"
  the admin switches the editor to Code
  the admin opens the "Announcements" tab   (a sub-tab, by its label)
  the admin's cockpit has the tiles "cat:Kids" and "spacer1" (spacer1 2 rows tall)
  the admin's cockpit still has the tiles "nowPlaying" and "phrase:Headlights"   (the saved layout, read back)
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
  a brand-new ShowPilot   (starter password, nothing set up)
  ShowPilot was updated from a version without the setup wizard
  the owner signs in with the starter password
  the setup wizard shows "Connect FPP"   (the step's heading)
  the setup wizard says "X"   (what went wrong)
  the owner picks the username "will" and the password "x"
  the starter password no longer works
  the owner names the show "X"
  an FPP called "X" is on the network, without the plugin   (FPP 10.6; also: ", with the plugin")
  the plugin is installed in FPP
  the setup wizard offers "X" with a button to its plugin list   (straight to ShowPilot's card)
  the owner presses the button to FPP
  the setup wizard offers to open ShowPilot in FPP
  the setup wizard asks for FPP's address, and "192.168.1.60" gives a button to it
  a show player called "X" asks to connect
  the setup wizard shows the show player's number
  the owner approves the show player
  the show player receives the show token, once
  the show player is refused
  a pop-up asks about "X" with its number
  the admin says it isn't theirs
  the owner opens step 4 of the setup wizard
  the owner finishes the setup wizard
  the owner leaves the setup wizard for later
  the Dashboard offers to finish the setup
  the admin is not in the setup wizard, now or after a reload
  N seconds pass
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

## Several at once

Scenarios mostly wait, so the runner runs several at the same time (processor cores + 2, at most 8), each with its own ShowPilot, port and data. `npm test -- --jobs=1` runs them one by one. A scenario that fails next to others gets one more try on its own in a fresh browser, because a busy computer can spoil checks that time sound to fractions of a second; the log marks it with ↻. A real bug fails both times.
