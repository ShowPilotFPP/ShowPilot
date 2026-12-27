Feature: Show display (a full-screen page for a TV in the window)

Scenario: The display is off until the owner turns it on
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the screen opens the show display
  Then the screen shows "The show display is off"

Scenario: With a key, only the link with the key opens it
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show display is on
  Then the show display's state is refused without the key
  When the screen opens the show display without the key
  Then the screen shows "needs the display link with its key"

Scenario: The screen shows the QR code and pops up votes without saying who
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on with panels "qr"
  When the screen opens the show display with its key
  Then the screen shows "Scan to vote for the next song"
  When phone 1 votes for "Charlie"
  Then it is accepted
  And the screen pops up "Someone just voted for Charlie"
  And a photo of the screen is saved as "qr"

Scenario: Busy moments are grouped
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on without a key with panels "board"
  When the screen opens the show display
  Then the screen shows "Live vote"
  When phones vote for "Charlie" and "Delta" at once
  Then the screen pops up "2 people just voted"
  And the screen shows "Charlie"
  And a photo of the screen is saved as "board"

Scenario: Requests show in Jukebox
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Jukebox
  And the show player plays "Alpha"
  And the show display is on without a key with panels "board"
  When the screen opens the show display
  Then the screen shows "Coming up"
  When phone 1 requests "Charlie"
  Then the screen pops up "Someone just requested Charlie"

Scenario: Between shows it counts down to the next show
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Off
  And the show display is on without a key
  And the show display shows countdown when the show is off, and the show starts at "17:30"
  When the screen opens the show display
  Then the screen shows "The show starts in"
  And a photo of the screen is saved as "countdown"

Scenario: The owner sets it up on the Show Display settings page
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Show Display page
  Then the admin sees "Display address"
  And the admin sees "Live pop-ups"
  And the admin sees "Panels take turns"
  And the admin sees "The show display is off, so this address shows a note"
  When the admin ticks "Show display on"
  Then the show display is on now
  And the admin does not see "The show display is off, so this address shows a note"

Scenario: Photo of everything at once
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on without a key
  And the admin saves the show display layout "combined"
  When the screen opens the show display
  And phone 1 votes for "Charlie"
  Then the screen shows "Up next: Charlie"
  And a photo of the screen is saved as "combined"

Scenario: The owner's sections: a part hidden and a line of their own with placeholders
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on without a key with panels "now"
  And the show display's "now" panel hides "kicker"
  And the show display's "now" panel gets the line "{WATCHING} watching · {MODE} on {VIEWER_LINK}"
  And the show display's "now" panel gets the line "Next show at {SHOW_START}"
  When the screen opens the show display
  Then the screen shows "watching · Voting on"
  And the screen does not show "Now playing"
  And the screen does not show "Next show at"
  And a photo of the screen is saved as "sections"

Scenario: The owner edits sections on the Show Display settings page
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Show Display page
  Then the admin sees "Sections"
  And the admin sees "+ Add a line"
  And the admin sees "{NEXT_PLAYLIST}"
  When the admin clicks "+ Add a line"
  And the admin clicks "{WATCHING}"
  Then the show display's "now" panel has a line "{WATCHING}"

Scenario: The owner's own layout: placeholders, parts shown only sometimes, the QR code, and no scripts
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on without a key
  And the show display uses its own layout "<h2>{NOW_PLAYING} in {MODE}</h2><p data-sp-when='off'>Closed for tonight</p><p data-sp-when='playing'>Playing now</p><img src=x onerror=window.__h=1><script>document.title='hacked'</script>{QR_CODE}"
  When the screen opens the show display
  Then the screen shows "Alpha in Voting"
  And the screen shows "Playing now"
  And the screen does not show "Closed for tonight"
  And the screen has a QR code in the layout
  And the screen's layout has no scripts or on…= handlers
  When phone 1 votes for "Charlie"
  Then the screen pops up "Someone just voted for Charlie"
  And a photo of the screen is saved as "own-layout"

Scenario: The owner starts a layout of their own on the settings page
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Show Display page
  And the admin picks the show display design "code"
  Then the admin sees "Start again from the example"
  And the admin sees "{LIVE_BOARD}"
  And the admin does not see "Panels take turns"

Scenario: A show player command switches the display between a layout and the built-in panels
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on without a key with panels "qr"
  And the show display uses its own layout "<h2>Our own layout: {NOW_PLAYING}</h2>"
  Then the show player's list of show display layouts is "Built-in panels" and "Test"
  When the screen opens the show display
  Then the screen shows "Our own layout: Alpha"
  When the show player switches the show display to "built-in panels"
  Then the screen shows "Scan to vote for the next song"
  When the show player switches the show display to "test"
  Then the screen shows "Our own layout: Alpha"

Scenario: Show times differ by day: the countdown and the hours follow the next show
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Off
  And the show display is on without a key
  And the show display has a show only tomorrow, from "17:30" to "23:00"
  When the screen opens the show display
  Then the screen shows "The show starts in"
  And the screen shows "Tomorrow 5:30 PM – 11 PM"

Scenario: The owner sets show times for each day and a special date
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Show Display page
  Then the admin sees "Show times"
  And the admin sees "Same times every day"
  When the admin clicks "+ Add a date"
  Then the admin sees "Every year"

Scenario: Panels keep taking turns while votes come in
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on without a key with panels "qr" and "board" showing each panel for 4 seconds
  When the screen opens the show display
  And the screen notes which panels it shows
  And 1 second passes
  And phone 1 votes for "Charlie"
  And 1 second passes
  And phone 2 votes for "Delta"
  And 1 second passes
  And phone 3 votes for "Bravo"
  And 1 second passes
  And phone 4 votes for "Charlie"
  And 1 second passes
  And phone 5 votes for "Delta"
  And 1 second passes
  And phone 6 votes for "Bravo"
  And 1 second passes
  And phone 7 votes for "Charlie"
  And 1 second passes
  And phone 8 votes for "Delta"
  And 1 second passes
  And phone 9 votes for "Bravo"
  And 1 second passes
  And phone 10 votes for "Charlie"
  Then the screen has changed panel at least 2 times

Scenario: More screens share the address, each with its own key and layout
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show display is on with panels "qr"
  And the show display uses its own layout "<h2>Our own layout: {NOW_PLAYING}</h2>"
  And the show display has a screen "Garage" showing "Built-in panels"
  And the show display has a screen "Porch" showing the main screen's layout
  When the screen opens the show display with its key
  And the "Garage" screen opens the show display
  And the "Porch" screen opens the show display
  Then the screen shows "Our own layout: Alpha"
  And the "Garage" screen shows "Scan to vote for the next song"
  And the "Porch" screen shows "Our own layout: Alpha"
  When the show player switches the show display to "built-in panels"
  Then the screen shows "Scan to vote for the next song"
  And the "Porch" screen shows "Scan to vote for the next song"
  When the show player switches the show display to "test"
  Then the screen shows "Our own layout: Alpha"
  And the "Garage" screen shows "Scan to vote for the next song"

Scenario: The owner adds a screen on the settings page
  Given the show display is on
  When the admin opens the Show Display page
  Then the admin sees "More screens"
  Then the admin adds a screen on the Show Display page and it gets its own link

Scenario: Live lyrics on the screen follow the show
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And lyrics are on
  And the mode is Voting
  And the show player plays "Lyrics Test"
  And the show display is on without a key with panels "now"
  And the show display's "now" panel shows its "lyrics" part
  And the show display uses its own layout "<h2>Sung: {LYRICS_LINE}</h2>"
  And the show display has a screen "Garage" showing "Test"
  And the show player switches the show display to "built-in panels"
  When the screen opens the show display
  And the "Garage" screen opens the show display
  And the show player reports "Lyrics Test" at 1 seconds
  Then the screen shows the lyric line "Jingle bells & snow" with "Sing it loud tonight" under it
  And the "Garage" screen shows "Sung: Jingle bells & snow"
  When the show player reports "Lyrics Test" at 5.5 seconds
  Then the screen shows the lyric line "Sing it loud tonight" with "Here comes the big finish" under it
  And the "Garage" screen shows "Sung: Sing it loud tonight"

Scenario: The live lyrics on the screen can light up each word as it's sung
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And lyrics are on
  And the mode is Voting
  And the show player plays "Lyrics Test"
  And the show display is on without a key with panels "now"
  And the show display's "now" panel shows its "lyrics" part
  When the screen opens the show display
  And the show player reports "Lyrics Test" at 31 seconds
  Then the screen shows the lyric line "Here comes the big finish" as plain text
  When the admin opens the Show Display page
  And the admin ticks the word highlight on the Live lyrics part
  And the show player reports "Lyrics Test" at 31 seconds
  Then the screen lights up "Here" as sung and "comes" as being sung
  And a photo of the screen is saved as "lyrics-highlight"

Scenario: The QR panel's parts stay in the owner's order, and a part turned off stays off
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show display is on without a key with panels "qr"
  And the show display's "qr" panel shows only "headline", "code" and "address"
  When the screen opens the show display
  Then the screen shows, top to bottom, "Scan to vote for the next song", the QR code, "127.0.0.1"
  When the show display's "qr" panel shows only "code" and "headline"
  Then the screen shows "Scan to vote for the next song"
  And the screen does not show "127.0.0.1"

Scenario: On a portrait screen the QR code stays in its place too
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show display is on without a key with panels "qr"
  And the show display's "qr" panel shows only "headline", "code" and "address"
  And the show display is turned for a portrait screen
  When the screen opens the show display
  Then the screen shows, top to bottom, "Scan to vote for the next song", the QR code, "127.0.0.1"

Scenario: Placeholders for when the show ends and the time left
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show display is on without a key
  And the show display has a show every night that's on now and ends in 2 hours
  And the show display uses its own layout "<p>Left {COUNTDOWN_END}</p><p>Ends at {SHOW_END}</p>"
  When the screen opens the show display
  Then the screen shows "Left 2:0"
  And the screen shows "Ends at "
  When the show display has a show only tomorrow, from "17:30" to "23:00"
  Then the screen shows "Ends at 11"
  And the screen does not show "Left 2:0"

Scenario: Own lines come in five sizes
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show display is on without a key with panels "qr"
  And the show display's "qr" panel gets the line "Medium words" in Medium
  And the show display's "qr" panel gets the line "Large words" in Large
  And the show display's "qr" panel gets the line "Extra large words" in Extra large
  And the show display's "qr" panel gets the line "Huge words" in Huge
  When the screen opens the show display
  Then the screen shows "Large words" bigger than "Medium words"
  And the screen shows "Extra large words" bigger than "Large words"
  And the screen shows "Huge words" bigger than "Extra large words"

Scenario: A layout is saved to a file and loaded back as a new layout
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show display is on without a key
  And the show display uses its own layout "<h2 class='t'>{NOW_PLAYING}</h2>"
  When the admin opens the Show Display page
  And the admin opens the show display's Layout editor
  And the admin saves the layout to a file
  Then the layout file is named like "Test " and holds "<h2 class='t'>{NOW_PLAYING}</h2>"
  When the admin loads the layout file "Garage TV.html" holding "<style>.big { color: red; }</style>\n<p class='big'>{CLOCK}</p>"
  Then the show display has a layout "Garage TV" with the HTML "<p class='big'>{CLOCK}</p>" and the CSS ".big { color: red; }"
  When the admin loads the layout file "Test 2026-12-20 2100.html"
  Then the show display has a layout "Test" with the HTML "<h2 class='t'>{NOW_PLAYING}</h2>" and the CSS ".sp-custom h2 { font-size: 90px; margin: 120px; }"

Scenario: A layout file is loaded while the display uses the built-in panels
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show display is on without a key
  When the admin opens the Show Display page
  And the admin opens the show display's Layout editor
  And the admin loads the layout file "Porch.html" holding "<p>{CLOCK}</p>"
  Then the show display uses the layout "Porch"

Scenario: Sections parts are moved by dragging their handle, or with the arrow keys
  Given the show display is on
  When the admin opens the Show Display page
  And the admin drags the "Song title" part above "Cover art" in Sections
  Then the show display's "now" panel parts are in the order "title", "cover", "kicker", "artist", "progress", "lyrics" and "upnext"
  When the admin moves the "Artist" part up with the keyboard
  Then the show display's "now" panel parts are in the order "title", "cover", "artist", "kicker", "progress", "lyrics" and "upnext"
  When the admin drags the "Now playing" panel above "QR code" in Panels
  Then the show display's panels are in the order "now" and "qr"

Scenario: A screen can have its own look
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show display is on without a key with panels "qr"
  And the show display has a screen "Garage" showing the main screen's layout
  When the admin opens the Show Display page
  And the "Garage" screen gets its own look on the Show Display page, turned for a portrait screen
  And the "Garage" screen opens the show display
  And the screen opens the show display
  Then the "Garage" screen is portrait
  And the screen is landscape

Scenario: The preview shows a portrait screen upright
  Given the show display is on without a key with panels "qr"
  And the show display is turned for a portrait screen
  When the admin opens the Show Display page
  Then the show display preview is upright and portrait
  When the admin opens the show display's Layout editor
  Then the show display preview is upright and portrait

Scenario: Show Display has its own page in the menu, and the old Settings link goes there
  Given the show display is on
  When the admin opens the Show Display page
  Then the Show Display page is showing
  And the show display preview doesn't cover the cards under it when the page scrolls
  When the admin opens the old Show Display link
  Then the Show Display page is showing

Scenario: The owner can let a kiosk page show the display in a frame, and only that page
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show display is on without a key
  Then the display page may not be framed by other sites
  And a page on localhost can't show the display in a frame
  When the admin opens the Show Display page
  And the admin lets "http://localhost:PORT, *, ftp://x" show the display in a frame
  Then the admin sees "Left out *, ftp://x"
  And the display page may be framed by "http://localhost:PORT" only
  And a page on localhost shows the display in a frame
  And the viewer page still may not be framed by other sites
