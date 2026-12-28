Feature: The new look (the standard admin layout; classic is the other one)

Scenario: The new look groups the menu and puts the modes in the top bar
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin uses the new look
  When the admin opens the Dashboard page
  Then the admin page is in the new look
  When the admin clicks the "Jukebox" mode button
  Then the mode is now Jukebox

Scenario: Every page fits without scrolling sideways
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin uses the new look
  When the admin opens the Sequences page
  Then the admin page doesn't scroll sideways
  When the admin opens the Settings page
  Then the admin sees "General"
  And the admin page doesn't scroll sideways
  When the admin opens the Viewer Page page
  Then the admin sees "Template"
  When the admin opens the Show Display page
  Then the Show Display page is showing
  And the admin page doesn't scroll sideways
  When the admin opens the Queue page
  And the admin opens the PSAs page
  And the admin opens the Triggers page
  And the admin opens the Lyrics page
  And the admin opens the Visitors page
  And the admin opens the Stats page
  And the admin opens the Tools page
  And the admin opens the Users page
  And the admin opens the FPP Monitor page
  Then the admin page doesn't scroll sideways

Scenario: Everyone who isn't on the classic layout gets the new look
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  Then the admin page is in the new look

Scenario: The layout that was dropped becomes the new look
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin's saved layout is from before the two layouts
  When the admin opens the Dashboard page
  Then the admin page is in the new look

Scenario: Theme and classic view are in the menu under your name
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  And the admin picks "Christmas" in the account menu
  Then the admin page has the "christmas" theme
  When the admin picks "Switch to classic view" in the account menu
  Then the admin page is in the classic layout

Scenario: Sequences show one Song column with the artist under the name
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" is by "The Testers"
  And the admin uses the new look
  When the admin opens the Sequences page
  Then the Sequences list shows "Alpha" with "The Testers" and "Alpha" under it
  And the admin page doesn't scroll sideways

Scenario: Pages have the redesign's tabs
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin uses the new look
  When the admin opens the Sequences page
  Then the admin page has the tabs "Sequences", "Categories & labels" and "Snapshots"
  And the admin sees the card "Sequences" and not "Categories"
  When the admin opens the "Snapshots" page tab
  Then the admin sees the card "Sequence Snapshots" and not "Add a sequence"
  When the admin opens the Messages page
  Then the admin page has the tabs "Inbox", "Message box" and "Message wall"
  When the admin opens the Visitors page
  Then the admin page has the tabs "Visitors", "Blocked" and "Spam guard"
  When the admin opens the Tools page
  Then the admin page has the tabs "Audio normalizer", "Announcements" and "Speak live"
  When the admin opens the Viewer Page page
  Then the admin page has the tabs "Templates & editor", "Help & FAQ", "Page effects", "Phone player", "Scheduled switches", "Global CSS" and "Translation"
  When the admin opens the Settings page
  Then the admin page has the tabs "General", "Jukebox", "Voting", "Race", "Show buttons", "Phone audio", "Safeguards", "Public access", "Install as app", "ShowPilot app", "Home Assistant", "Cockpit", "Backup & restore", "Updates" and "Debug"

Scenario: The Dashboard, Users and Viewer page are laid out like the redesign
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin uses the new look
  And the mode is Jukebox
  And the show player plays "Alpha"
  And phone 1 requests "Charlie"
  When the admin opens the Dashboard page
  Then the admin sees "ON AIR · JUKEBOX"
  And the admin sees "STILL TO PLAY FROM THE QUEUE"
  And the admin sees "Requests waiting"
  And the admin sees "Show control"
  And the admin sees "1 waiting"
  When the admin opens the Users page
  And the admin clicks "+ Add user"
  Then the admin sees "Last sign-in"
  And the admin sees "Force password change on first login"
  When the admin opens the Viewer Page page
  Then the admin sees "Favicon"
  And the admin sees "Insert"
  And the admin sees "Template reference"
  And the admin sees "Desktop"

Scenario: The template preview can be hidden to give the editor the whole width
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin uses the new look
  When the admin opens the Viewer Page page
  And the admin clicks "Hide preview"
  Then the admin sees "Show preview"
  When the admin opens the Viewer Page page
  Then the admin sees "Show preview"
  When the admin clicks "Show preview"
  Then the admin sees "Hide preview"

Scenario: The Settings side list stays in view while a long settings page scrolls
  Given the admin uses the new look
  When the admin opens the Settings page
  And the admin opens the "Debug" tab
  Then the Settings side list stays in view when the page scrolls down

Scenario: The new look's Sequences page shows which songs have lyrics
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uses the new look
  And the admin uploads the lyrics file "lyrics-test.xsq"
  Then the Sequences page marks "Lyrics Test" as having lyrics
  And the Sequences page marks "Bravo" as having no lyrics

Scenario: The new look works on a phone
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the admin uses the new look
  When the admin opens the Dashboard page
  And the admin is on a phone
  And the admin opens the Dashboard page
  Then the admin page fits a phone: a short top bar, help in it, no floating help button
  When the admin picks "Jukebox" in the phone's mode menu
  Then the mode is now Jukebox
  When the admin opens the Sequences page
  Then the admin page fits a phone: a short top bar, help in it, no floating help button
  And the songs show as cards with tappable switches
  When the admin opens the first song card, and its category shows
  And the admin taps the first song's "Vote" switch, and it is saved off
  When the admin taps "Settings" in the phone menu, and the "General" page shows
  Then the admin page fits a phone: a short top bar, help in it, no floating help button
  And a photo of the admin page is saved as "phone-settings"
  When the admin taps "Sequences" in the phone menu, and the "Sequences" page shows
  And the admin taps "Dashboard" in the phone menu, and the "Dashboard" page shows
