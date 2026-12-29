Feature: Setup wizard

Scenario: A brand-new ShowPilot walks the owner through everything
  Given a brand-new ShowPilot
  When the owner signs in with the starter password
  Then the setup wizard shows "Make your sign-in"
  When the owner picks the username "will" and the password "short"
  Then the setup wizard says "at least 8 characters"
  When the owner picks the username "will" and the password "lights-2026"
  Then the setup wizard shows "What’s your show called?"
  And the starter password no longer works
  When the owner names the show "Maple Street Lights"
  Then the setup wizard shows "Connect FPP"
  When a show player called "FPP main" asks to connect
  Then the setup wizard shows the show player's number
  When the owner approves the show player
  Then the show player receives the show token, once
  When the show player plays "Alpha"
  And the owner opens step 4 of the setup wizard
  Then the setup wizard shows "Your songs"
  When the owner opens step 7 of the setup wizard
  Then the setup wizard shows "Try it on your phone"
  When the owner finishes the setup wizard
  Then the admin is not in the setup wizard, now or after a reload

Scenario: The wizard finds FPP and opens it where Install is
  Given a brand-new ShowPilot
  And an FPP called "FPP main" is on the network, without the plugin
  When the owner signs in with the starter password
  And the owner picks the username "will" and the password "lights-2026"
  And the owner opens step 3 of the setup wizard
  Then the setup wizard offers "FPP main" with a button to its plugin list
  When the owner presses the button to FPP
  And the plugin is installed in FPP
  Then the setup wizard offers to open ShowPilot in FPP

Scenario: The wizard asks for FPP's address when it can't find it
  Given a brand-new ShowPilot
  When the owner signs in with the starter password
  And the owner picks the username "will" and the password "lights-2026"
  And the owner opens step 3 of the setup wizard
  Then the setup wizard asks for FPP's address, and "192.168.1.60" gives a button to it

Scenario: Leaving the wizard early offers to finish it from the Dashboard
  Given a brand-new ShowPilot
  When the owner signs in with the starter password
  And the owner picks the username "will" and the password "lights-2026"
  And the owner leaves the setup wizard for later
  Then the Dashboard offers to finish the setup

Scenario: A show that's already set up never gets the wizard after an update
  Given the show has songs "Alpha" and "Bravo"
  And ShowPilot was updated from a version without the setup wizard
  When the admin opens the Dashboard page
  Then the admin is not in the setup wizard, now or after a reload

Scenario: A show player asking to connect pops up anywhere in the admin
  Given the show has songs "Alpha" and "Bravo"
  When the admin opens the Queue page
  And a show player called "Backup FPP" asks to connect
  Then a pop-up asks about "Backup FPP" with its number
  When the admin says it isn't theirs
  Then the show player is refused
