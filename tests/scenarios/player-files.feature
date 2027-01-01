Feature: A ShowPilot that can't reach the show player (a rented server)

Scenario: The show player sends the layout and the songs itself, its other FPPs' parts too
  Given the show has songs "Whole", "Split" and "Part"
  And the show player has "Whole" in full, and only pieces of "Split" and "Part" are on the show's other FPPs
  And those other FPPs can only be reached through the show player
  When ShowPilot can't reach the show player at "10.1.1.1, 10.1.2.1", so the show player connects to it
  And that connection drops, and comes back
  Then the virtual show has the layout and the songs "Whole", "Split" and "Part"
  And the virtual show has the same lights for "Split" as for "Whole"
  And the virtual show says which prop of "Part" no FPP has

Scenario: A firewall lets ShowPilot reach only the audio port, so the show player sends the files itself
  Given the show has songs "Alpha" and "Bravo"
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  When ShowPilot reaches the show player at "10.9.9.9" only on its audio port, so the show player connects to it
  Then the virtual show has the layout and the songs "Alpha" and "Bravo"

Scenario: Set to use only the audio port, ShowPilot never needs FPP's web server
  Given the show has songs "Alpha" and "Bravo"
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  When ShowPilot reaches the show player at "10.9.9.9" only on its audio port by choice, so the show player connects to it
  Then the virtual show has the layout and the songs "Alpha" and "Bravo"

Scenario: At home nothing changes
  Given the show has songs "Alpha" and "Bravo"
  Then a show player that ShowPilot reaches at "10.9.9.9" isn't asked to connect, and can't
