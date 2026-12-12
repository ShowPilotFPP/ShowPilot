Feature: Custom Triggers (QR code addresses)

Scenario: A trigger address runs an effect, and everyone waits before it works again
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Santa" that runs the effect "HoHoHo.eseq" with a wait of 60 seconds
  And triggers are on
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 uses the trigger "santa"
  Then it is accepted
  When the show player checks for button presses
  Then the show player runs "Effect Start" with "HoHoHo.eseq"
  When phone 2 uses the trigger "Santa"
  Then it is refused with "just set this one off"
  And the trigger "Santa" has been used 1 time

Scenario: Triggers are off until the owner turns them on, and the plugin is told to listen
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Fog" that runs the command preset "Fog On"
  And the mode is Jukebox
  And the show player plays "Alpha"
  Then the heartbeat tells the show player not to check for button presses
  When phone 1 uses the trigger "Fog"
  Then it is refused with "active right now"
  When triggers are on
  Then the heartbeat tells the show player to check for button presses
  When phone 1 uses the trigger "Fog"
  Then it is accepted

Scenario: By default a trigger only works while the show runs; "any time" works off hours
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Love" that runs the effect "Pink.eseq"
  And triggers are on
  And the mode is Off
  When phone 1 uses the trigger "Love"
  Then it is refused with "while the show is running"
  When triggers are on any time
  And phone 1 uses the trigger "Love"
  Then it is accepted

Scenario: An ended trigger says so, and an unknown address isn't a trigger
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Tonight" that runs the effect "Snow.eseq"
  And triggers are on any time
  And the trigger "Tonight" has ended
  When phone 1 uses the trigger "Tonight"
  Then it is refused with "has ended"
  And the address "/Tonight" opens the show page with the trigger
  And the address "/NotATrigger" is not a trigger

Scenario: A trigger can't take an address ShowPilot already uses
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin adds a trigger at "admin"
  Then it is refused with "already used"
  When the admin adds a trigger at "has space"
  Then it is refused with "only letters"
  When the admin adds a trigger at "RockAndRoll"
  Then it is accepted

Scenario: A trigger plays a random song from a category next, after which the votes still win
  Given the show has songs "Alpha", "Bravo", "Charlie", "Rock One" and "Rock Two"
  And the category "Rock" has "Rock One" and "Rock Two"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "RockAndRoll" that runs the random song from category next "Rock"
  And triggers are on
  And the setting "block_vote_next_up" is off
  And the mode is Voting
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 30 seconds
  When 2 phones vote for "Charlie"
  And phone 3 uses the trigger "RockAndRoll"
  Then it is accepted
  When the show player reports "Alpha" at 31 seconds
  Then the show player is told to play one of "Rock One" and "Rock Two" next
  And the show player is not given a song

Scenario: The plugin's Play Song command plays a song next
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the mode is Jukebox
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the show player asks to play "Charlie" next by command
  Then it is accepted
  When the show player reports "Alpha" at 11 seconds
  Then the show player is told to play "Charlie" next
  When the show player asks to play a random song from "Nope" next by command
  Then it is refused with "No songs in the category"

Scenario: Scanning a trigger's QR code opens the show page, sets it off and shows a pop-up
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Santa" that runs the effect "HoHoHo.eseq"
  And triggers are on
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 scans the trigger "Santa"
  Then on phone 1, the trigger pop-up says "Sent"
  And on phone 1, the address bar has no trigger
  When the show player checks for button presses
  Then the show player runs "Effect Start" with "HoHoHo.eseq"

Scenario: The Triggers page lists triggers and the admin can add one
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show has a trigger "Santa" that runs the effect "HoHoHo.eseq"
  When the admin opens the Triggers page
  Then the admin sees "Custom Triggers"
  And the admin sees "/Santa"
  And the admin sees "FPP effect (.eseq)"

Scenario: A trigger that's still waiting says so in the pop-up
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Love" that runs the effect "Pink.eseq" with a wait of 300 seconds
  And triggers are on
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 2 uses the trigger "Love"
  Then it is accepted
  When phone 1 scans the trigger "Love"
  Then on phone 1, the trigger pop-up says "just set this one off"
  And on phone 1, the trigger pop-up says "Ready again in"

Scenario: A template can set off a trigger itself and show its own pop-up
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Elf" that runs the effect "Elf.eseq"
  And triggers are on
  And the mode is Jukebox
  And the show player plays "Alpha"
  And phone 1 opens the viewer page
  When on phone 1, the page turns off the trigger pop-up and calls ShowPilotTrigger("Elf")
  Then the page got the trigger events "pending" and "ok", and no pop-up showed
  When the show player checks for button presses
  Then the show player runs "Effect Start" with "Elf.eseq"

Scenario: Scavenger hunt finds count per phone, even while a trigger is waiting
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player is the FPP plugin version "0.14.39"
  And the show has a trigger "Elf1" that runs the effect "Unused.eseq"
  And the show has a trigger "Elf2" that runs the effect "Elf.eseq" with a wait of 300 seconds
  And the trigger "Elf1" is part of the scavenger hunt and runs nothing
  And the trigger "Elf2" is part of the scavenger hunt
  And triggers are on
  And the scavenger hunt is on with the reward "Come get a candy cane!"
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 uses the trigger "Elf1"
  Then it is accepted
  And the answer says "1 of 2 found"
  When phone 2 uses the trigger "Elf2"
  Then it is accepted
  When phone 1 uses the trigger "Elf2"
  Then it is accepted
  And the answer says "Come get a candy cane!"
  And phone 1's scavenger hunt shows 2 of 2 found and is complete
  And phone 2's scavenger hunt shows 1 of 2 found
  When phone 2 uses the trigger "Elf2"
  Then the answer says "already found"
  When the scavenger hunt starts over
  Then phone 1's scavenger hunt shows 0 of 2 found

Scenario: A hunt code works off hours, and the hunt block shows a phone's progress
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the live viewer page is the file "hunt.html"
  And the show has a trigger "Elf1" that runs the effect "Unused.eseq"
  And the show has a trigger "Elf2" that runs the effect "Unused.eseq"
  And the trigger "Elf1" is part of the scavenger hunt and runs nothing
  And the trigger "Elf2" is part of the scavenger hunt and runs nothing
  And triggers are on
  And the scavenger hunt is on
  And the mode is Off
  When phone 1 scans the trigger "Elf1"
  Then on phone 1, the trigger pop-up says "1 of 2 found"
  And on phone 1, the hunt block says "Elf Hunt"
  And on phone 1, the hunt block says "1 of 2 found"
