Feature: Customize menu (your own menu in the admin)

Scenario: Take things out, add them, and put them in another order
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  And the admin customizes the menu
  And the admin takes "PSAs" out of the menu
  And the admin drags "Users" onto "FPP Monitor" in the menu
  And the admin adds "Voting" to the menu
  And the admin renames "Queue" to "Requests" in the menu
  And the admin renames "Audience" to "People" in the menu
  And the admin finishes the menu
  Then the menu group "Show" is "Dashboard", "Users", "FPP Monitor", "Sequences", "Requests", "Triggers", "Lyrics" and "Cockpit (tablet)"
  And the menu group "People" is "Stats", "Visitors" and "Messages"
  And the menu group "System" is "Settings", "Voting", "FPP plugin" and "Tools"
  When the admin clicks "Voting" in the menu, and it is marked and open on the "settings" page
  And the admin opens the PSAs page
  Then the menu group "Show" is "Dashboard", "Users", "FPP Monitor", "Sequences", "Requests", "Triggers", "Lyrics" and "Cockpit (tablet)"
  And someone else signing in here has the standard menu

Scenario: Drag something new straight into place, undo, and go back to standard
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  And the admin customizes the menu
  And the admin drags "Reset votes" onto "Visitors" in the menu
  And the admin finishes the menu
  Then the menu group "Audience" is "Stats", "Reset votes", "Visitors" and "Messages"
  When the admin customizes the menu
  And the admin takes "Stats" out of the menu
  And the admin presses "Undo" in the menu editor
  And the admin finishes the menu
  Then the menu group "Audience" is "Stats", "Reset votes", "Visitors" and "Messages"
  When the admin customizes the menu
  And the admin presses "Standard menu" in the menu editor
  And the admin finishes the menu
  Then the menu group "Audience" is "Stats", "Visitors" and "Messages"
  And the admin page is in the new look

Scenario: Controls and your own links
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  When the admin opens the Dashboard page
  And the admin customizes the menu
  And the admin adds a menu link "Bad" to "javascript:alert(1)"
  Then the menu editor says "The address needs to start with"
  When the admin adds a menu link "My FPP" to "http://fpp.local"
  And the admin adds "Purge queue" to the menu
  And the admin adds "Viewer control" to the menu
  And the admin finishes the menu
  Then the menu link "My FPP" goes to "http://fpp.local/" in a new tab
  And the admin clicks "Purge queue" in the menu, and ShowPilot asks first
  And the menu's viewer control turns "Off" when clicked
  And the menu's viewer control turns "On" when clicked

Scenario: Groups and pages move by dragging or the keyboard, with no arrow buttons
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  And the admin customizes the menu
  Then the menu editor has no up or down buttons
  When the admin drags the menu group "System" above "Show"
  And the admin moves "Queue" down with the keyboard in the menu
  And the admin finishes the menu
  Then the menu groups are "System", "Show", "Audience" and "Look"
  And the menu group "Show" is "Dashboard", "FPP Monitor", "Sequences", "PSAs", "Queue", "Triggers", "Lyrics" and "Cockpit (tablet)"

Scenario: A page added by an update shows up in a customized menu
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  And the admin customizes the menu
  And the admin takes "PSAs" out of the menu
  And the admin finishes the menu
  And the saved menu is from before the "lyrics" page existed
  And the admin opens the Queue page
  Then the menu group "Show" is "Dashboard", "FPP Monitor", "Sequences", "Queue", "Triggers", "Lyrics" and "Cockpit (tablet)"

Scenario: A broken saved menu still gives a working menu
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the saved menu is broken
  When the admin opens the Dashboard page
  Then the menu has no script links
  And the menu group "Show" is "Dashboard", "FPP Monitor", "Sequences", "Queue", "PSAs", "Triggers", "Lyrics", "Cockpit (tablet)", "Stats", "Visitors", "Messages", "Viewer page", "Show display", "Virtual show", "Settings", "FPP plugin", "Tools" and "Users"

Scenario: The menu fits a small laptop, and a failed save says so
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  Then the whole menu fits in a window 720 pixels high
  When the admin customizes the menu
  Then the menu editor says so when a change can't be saved, and saves it with the next one
  When the admin is on a phone
  Then the menu list is on the page

Scenario: On a phone, with a finger
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  And the admin is on a phone
  And the admin customizes the menu
  And the admin drags "Queue" onto "FPP Monitor" in the menu by touch
  And the admin takes "PSAs" out of the menu
  Then the admin page doesn't scroll sideways
  And the admin drags the menu group "Audience" above "Show" by touch
  When the admin finishes the menu
  Then the menu groups are "Audience", "Show", "Look" and "System"
  And the menu group "Show" is "Dashboard", "Queue", "FPP Monitor", "Sequences", "Triggers", "Lyrics" and "Cockpit (tablet)"
