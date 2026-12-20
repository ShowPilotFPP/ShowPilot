Feature: The new look (an admin layout to try, per user)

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

Scenario: Other people keep the current layout
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the Dashboard page
  Then the admin sees "Try the new look"

Scenario: Sequences show one Song column with the artist under the name
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" is by "The Testers"
  And the admin uses the new look
  When the admin opens the Sequences page
  Then the Sequences list shows "Alpha" with "The Testers" and "Alpha" under it
  And the admin page doesn't scroll sideways
