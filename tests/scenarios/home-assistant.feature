Feature: Home Assistant

Scenario: Home Assistant follows the show
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the viewer page uses the test template
  And the mode is Jukebox
  And Home Assistant is connected
  Then Home Assistant sees nothing playing
  And the health check says ShowPilot is up and the show player is not connected
  When the show player is the FPP plugin version "0.14.45"
  And the show player plays "Alpha"
  Then Home Assistant sees "Alpha" playing and "Bravo" up next
  And the health check says ShowPilot is up and the show player is connected
  And Home Assistant waits for a change, and hears within 3 seconds that "Bravo" started
  When phone 1 requests "Delta"
  Then Home Assistant sees the request for "Delta"

Scenario: Home Assistant switches the live viewer page, and open phones follow
  Given the show has songs "Alpha" and "Bravo"
  And the viewer page uses the test template
  And there is also a viewer page "Cancelled Tonight"
  And the viewer page "Cancelled Tonight" is the admin preview
  And Home Assistant is connected
  When phone 1 opens the viewer page
  And Home Assistant sets the viewer page to "Cancelled Tonight"
  Then the live viewer page is "Cancelled Tonight"
  And phone 1 sees "Cancelled Tonight"
  When Home Assistant sets the viewer page to "No Such Page"
  Then it fails with "HTTP 404"
  And the live viewer page is "Cancelled Tonight"

Scenario: A Home Assistant key opens nothing else, and stops working when deleted
  Given the show has songs "Alpha" and "Bravo"
  And Home Assistant is connected
  Then Home Assistant's key can't be used for anything else
  When Home Assistant's key is deleted
  Then Home Assistant's key is refused

Scenario: Keys are made and deleted on the settings page
  Given the show has songs "Alpha" and "Bravo"
  When the admin makes a Home Assistant key called "Porch" on the settings page
  And the admin deletes the Home Assistant key "Porch" on the settings page
  Then Home Assistant's key is refused

Scenario: People on the viewer page are counted, and stay counted
  Given the show has songs "Alpha" and "Bravo"
  And the viewer page uses the test template
  And Home Assistant is connected
  When phone 1 opens the viewer page
  And phone 2 opens the viewer page
  Then Home Assistant and the Dashboard both see 2 viewers
  And a viewer who left 10 minutes ago is cleaned up, and the others stay
  And Home Assistant and the Dashboard both see 2 viewers

Scenario: A vote left over from Voting mode isn't reported in Jukebox mode
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the viewer page uses the test template
  And the mode is Voting
  And Home Assistant is connected
  When phone 1 votes for "Bravo"
  Then Home Assistant sees 1 vote and 0 requests waiting
  When the mode is Jukebox
  And phone 2 requests "Charlie"
  Then Home Assistant sees 0 votes and 1 request waiting
