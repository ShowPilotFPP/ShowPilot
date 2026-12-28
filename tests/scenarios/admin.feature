Feature: Admin

Scenario: Listening phones are counted, and drop off when they stop
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Jukebox
  And the show player plays "Alpha"
  When 3 phones are listening
  Then the admin shows 3 listening
  When 22 seconds pass
  Then the admin shows 0 listening

Scenario: Top sequences can hide PSAs
  Given the show has songs "Alpha", "Bravo", "Charlie" and "PSA Thanks"
  And "PSA Thanks" is a PSA
  And a PSA plays after every 1 song
  And the setting "block_vote_next_up" is off
  And the mode is Voting
  And the show player plays "Alpha"
  When "PSA Thanks" plays next as a PSA
  And 2 phones vote for "Charlie"
  And "Charlie" plays next as a vote
  Then the top sequences list is "Charlie" with PSAs hidden
  When the admin opens the Dashboard page
  And the admin ticks "Hide PSAs"
  Then the admin does not see "PSA Thanks" in top sequences

Scenario: A template script that never finishes can't lock you out of the admin
  Given the template's draft has a script that never finishes
  When the admin opens the Dashboard page
  Then the admin page responds
  When the admin's preview froze earlier
  And the admin opens the Viewer Page page
  Then the preview is paused
  And the admin page responds
  When the admin clicks "Discard unsaved changes"
  And the admin clicks "Discard"
  Then the draft is gone
  And the preview is loaded

Scenario: Opening the Viewer Page shows the preview (it's only paused after a real freeze)
  Given the viewer page uses the test template
  When the admin opens the Viewer Page page
  And 2 seconds pass
  Then the preview is loaded
  # Reloading the admin straight away isn't mistaken for a freeze either.
  When the admin opens the Viewer Page page
  Then the preview is loaded

Scenario: Tools has the Announcements tool (restored from the old beta)
  When the admin opens the Tools page
  And the admin opens the "Announcements" tab
  Then the admin sees "Install free voices"
  And the admin page responds

Scenario: Settings → Debug has the hidden output delay switch (restored from the old beta)
  When the admin opens the Settings page
  And the admin opens the "Debug" tab
  Then the admin sees "Compensate hidden output delay (experimental)"

Scenario: A category tile on the Cockpit switches the category off and on
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the category "Kids" has "Bravo"
  And the admin's cockpit has the tiles "cat:Kids" and "viewerControl"
  When the admin opens the Cockpit
  Then the "Kids" tile on the cockpit says "On"
  When the admin taps the "Kids" tile on the cockpit
  Then the category "Kids" is off
  And the "Kids" tile on the cockpit says "Off"
  When the admin taps the "Kids" tile on the cockpit
  Then the category "Kids" is on
  And the "Kids" tile on the cockpit says "On"

Scenario: Cockpit spacers take up space, any number of them, and only show while editing
  Given the admin's cockpit has the tiles "viewerControl", "spacer1" and "sWatching"
  When the admin opens the Cockpit
  Then the cockpit spacer is 2 rows tall and hidden
  When the admin opens the Cockpit in edit mode
  Then the cockpit spacer is 2 rows tall and visible
  When the admin adds a Spacer on the cockpit
  And the admin adds a Spacer on the cockpit
  Then the saved cockpit has 3 spacers

Scenario: The Visitor Messages tile on the Cockpit lists messages and marks them read or deletes them
  Given visitors left the messages "Love the lights" and "Play Bravo please"
  And the admin's cockpit has the tiles "messages" and "sWatching"
  When the admin opens the Cockpit
  Then the cockpit messages tile lists "Play Bravo please" first
  And the cockpit messages tile shows 2 new
  When the admin marks the message "Play Bravo please" read on the cockpit
  Then the message "Play Bravo please" is read
  And the cockpit messages tile shows 1 new
  When the admin deletes the message "Love the lights" on the cockpit
  Then there is no message "Love the lights"

Scenario: An old FPP plugin gets an update banner on the Dashboard, and the plugin is told
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.18"
  Then the show player is told "0.14.22" is the newest plugin
  When the admin opens the Dashboard page
  Then the admin sees "Your ShowPilot plugin in FPP needs updating."
  And the admin sees "Installed: v0.14.18 · Newest: v0.14.22"
  And the admin sees "play a requested song twice"

Scenario: An FPP plugin that works but isn't the newest gets a dismissible banner
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.21"
  When the admin opens the Dashboard page
  Then the admin sees "An update for the ShowPilot plugin in FPP is available."
  When the admin clicks "Dismiss"
  Then the admin does not see "An update for the ShowPilot plugin in FPP is available."

Scenario: An up-to-date FPP plugin gets no banner
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.22"
  When the admin opens the Dashboard page
  Then the admin does not see "plugin in FPP"

Scenario: A show player that says it has an update gets a banner, and can be dismissed
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is version "player-0.13.6" and says "0.13.7" is the newest
  Then the show player is told nothing about updates
  When the admin opens the Dashboard page
  Then the admin sees "An update for your show player is available."
  And the admin sees "Installed: v0.13.6 · Newest: v0.13.7"
  When the admin clicks "Dismiss"
  Then the admin does not see "An update for your show player is available."

Scenario: A show player on its newest version gets no banner
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is version "player-0.13.7" and says "0.13.7" is the newest
  When the admin opens the Dashboard page
  Then the admin does not see "An update for your show player"

Scenario: A newer ShowPilot release shows a banner on the Dashboard, and can be dismissed
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And ShowPilot "9.9.9" is out
  When the admin opens the Dashboard page
  Then the admin sees "ShowPilot v9.9.9 is available."
  When the admin clicks "Dismiss"
  Then the admin does not see "ShowPilot v9.9.9 is available."

Scenario: No ShowPilot banner when the newest release isn't newer
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And ShowPilot "0.1.0" is out
  When the admin opens the Dashboard page
  Then the admin does not see "is available."

Scenario: The ShowPilot update banner opens the Updates page
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And ShowPilot "9.9.9" is out
  When the admin opens the Dashboard page
  And the admin clicks "What's new & update"
  Then the admin sees "Pull the latest release of ShowPilot from GitHub"

Scenario: News from ShowPilot shows on the Dashboard, and stays gone once dismissed
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And ShowPilot has news titled "Come say hello"
  When the admin opens the Dashboard page
  Then the admin sees "Come say hello"
  When the admin clicks "Dismiss"
  Then the admin does not see "Come say hello"
  When the admin opens the Dashboard page
  Then the admin does not see "Come say hello"

Scenario: Logging out shows only the login page (new layout)
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Users page
  And the admin logs out
  Then the admin sees only the login page

Scenario: Logging out shows only the login page (classic layout)
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Users page
  And the admin logs out in the classic layout
  Then the admin sees only the login page

Scenario: Votes stay on the Stats page when viewers are turned off
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "block_vote_next_up" is off
  And the mode is Voting
  And the show player plays "Alpha"
  When 2 phones vote for "Charlie"
  Then the visitor charts count 2 votes today
  When the mode is Off
  Then the visitor charts count 2 votes today
  When the admin opens the Stats page
  Then the admin sees "TOTAL VOTES"
  When the mode is Jukebox
  And the mode is Off
  Then the visitor charts count 0 requests today

Scenario: Stats show a night in 15-minute groups, show hours and a typical night
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "show_timezone" is "Australia/Perth"
  And "Bravo" was requested 1 night ago at "19:05", "19:10" and "00:20"
  And "Charlie" was requested 1 night ago at "12:00"
  And "Bravo" was requested 2 nights ago at "19:12" and "21:40"
  # Without show hours a day is a calendar day, so 00:20 belongs to the next one.
  Then the visitor chart for 1 night ago grouped by 15 minutes shows 2 requests at "19:00"
  # With show hours past midnight, 00:20 stays with its evening and noon is left out.
  And the visitor chart for 1 night ago grouped by 15 minutes with show hours "18:00" to "00:30" shows 1 request at "00:15"
  And the visitor chart for 1 night ago with show hours "18:00" to "00:30" counts 3 requests
  And the typical night over the last 2 nights grouped by 30 minutes with show hours "18:00" to "00:30" shows 3 requests at "19:00"

Scenario: A Cockpit layout with every kind of tile saves (Speak live phrase tiles too)
  Given the show has songs "Alpha" and "PSA Thanks"
  And "PSA Thanks" is a PSA
  And the admin's cockpit has the tiles "nowPlaying", "speak", "phrase:Headlights", "psa:PSA Thanks", "cat:Kids" and "spacer1"
  When the admin opens the Cockpit
  Then the admin's cockpit still has the tiles "nowPlaying", "speak", "phrase:Headlights", "psa:PSA Thanks", "cat:Kids" and "spacer1"
