Feature: Virtual show (watching the lights from anywhere)

Scenario: It is off until the owner turns it on, and private needs its link
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When someone far away opens the virtual show
  Then the virtual show says "The virtual show isn’t on"
  Given the virtual show is private
  When someone far away opens the virtual show without its key
  Then the virtual show says "needs its private link"

Scenario: The live song plays with its lights in time with the sound
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is private
  And the show player plays "Alpha"
  When someone far away opens the virtual show
  Then the virtual show says "Playing now: Alpha"
  When they press Watch
  Then the virtual show plays "Alpha" with its sound, live
  And the virtual show's lights stay within 60 ms of its sound
  And the virtual show has no media player, and its sound isn't sent as a playable file
  When the show player plays "Bravo"
  Then the virtual show plays "Bravo" with its sound, live

Scenario: Only the live song is given out, unless people may pick songs
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Delta"
  And the virtual show has the layout and the songs "Alpha" and "Delta"
  And the virtual show is public
  And the show player plays "Alpha"
  Then the virtual show won't give out the lights or sound of "Delta"
  Given the virtual show is public and lets people pick songs
  When someone far away opens the virtual show
  And they press Watch
  And they pick "Delta" from the virtual show's list
  Then the virtual show plays "Delta" with its sound, as a replay

Scenario: The owner's own house is what people see
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the virtual show is private
  Then the virtual show's house is saved with one bad part, and only the good parts are kept
