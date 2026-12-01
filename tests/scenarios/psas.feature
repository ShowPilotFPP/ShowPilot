Feature: PSAs on demand (PSAs page and Cockpit)

Scenario: Play now cuts in during a voting round, and the votes still win afterwards
  Given the show has songs "Alpha", "Bravo", "Charlie", "Delta" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the setting "block_vote_next_up" is off
  And the mode is Voting
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 30 seconds
  When 2 phones vote for "Charlie"
  And the admin sends the PSA "PSA Radio" to play now
  Then it is accepted
  When the show player reports "Alpha" at 31 seconds
  Then the show player is told to play "PSA Radio" now
  And the show player is not given a song
  When the show player plays "PSA Radio"
  Then the PSAs page says "started"
  When the show player reports "PSA Radio" at 2 seconds
  Then the show player is told to play no PSA
  When the show player carries on with "Alpha" at 31 seconds
  Then "Charlie" has 2 votes
  And "Charlie" plays next as a vote

Scenario: Play next works with viewer control off
  Given the show has songs "Alpha", "Bravo", "Charlie" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the mode is Off
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the admin sends any PSA to play next
  Then it is accepted
  When the show player reports "Alpha" at 11 seconds
  Then the show player is told to play "PSA Radio" next
  When the show player plays "PSA Radio"
  Then the PSAs page says "started"

Scenario: A waiting request plays after the PSA, not instead of it
  Given the show has songs "Alpha", "Bravo", "Charlie" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the mode is Jukebox
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When phone 1 requests "Charlie"
  And the admin sends the PSA "PSA Radio" to play next
  And the show player reports "Alpha" at 11 seconds
  Then the show player is told to play "PSA Radio" next
  And the show player is not given a song
  When the show player plays "PSA Radio"
  Then "Charlie" plays next as a request

Scenario: An older plugin is told to update instead of silently doing nothing
  Given the show has songs "Alpha", "Bravo" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.36"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the admin sends the PSA "PSA Radio" to play now
  Then it is refused with "0.14.37"

Scenario: Nothing to cut into while the show isn't playing
  Given the show has songs "Alpha", "Bravo" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the mode is Voting
  When the admin sends the PSA "PSA Radio" to play now
  Then it is refused with "playing right now"

Scenario: Only PSAs can be sent
  Given the show has songs "Alpha", "Bravo" and "PSA Radio"
  And the show player is the FPP plugin version "0.14.37"
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the admin sends the PSA "Bravo" to play now
  Then it is refused with "marked as a PSA"

Scenario: The PSAs page says so when another song started instead
  Given the show has songs "Alpha", "Bravo", "Charlie" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the mode is Voting
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the admin sends the PSA "PSA Radio" to play next
  And the show player reports "Alpha" at 11 seconds
  And we wait 5 seconds
  And the show player plays "Bravo"
  Then the PSAs page says "started instead"
  And the show player reports "Bravo" at 1 seconds
  And the show player is told to play no PSA

Scenario: A cancelled PSA is no longer sent
  Given the show has songs "Alpha", "Bravo" and "PSA Radio"
  And "PSA Radio" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the mode is Jukebox
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the admin sends the PSA "PSA Radio" to play now
  And the admin cancels the PSA
  And the show player reports "Alpha" at 11 seconds
  Then the show player is told to play no PSA
  And the PSAs page says "Cancelled"

Scenario: Sending a PSA from the PSAs page and from a Cockpit tile
  Given the show has songs "Alpha", "Bravo", "PSA Radio" and "PSA Tips"
  And "PSA Radio" is a PSA
  And "PSA Tips" is a PSA
  And the show player is the FPP plugin version "0.14.37"
  And the mode is Jukebox
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the admin opens the PSAs page
  Then the PSAs page shows "PSA Radio"
  And the PSAs page shows "Any PSA"
  When on the PSAs page, the admin taps Play now for "PSA Tips"
  And the show player reports "Alpha" at 11 seconds
  Then the show player is told to play "PSA Tips" now
  And the PSAs page shows "was sent to your show player"
  When the show player plays "PSA Tips"
  Then the PSAs page shows "started"
  When on the PSAs page, the admin marks "Bravo" as a PSA
  Then "Bravo" is a PSA in the saved settings
  Given the admin's cockpit has the tiles "psa:PSA Radio" and "psaAny"
  When the admin opens the Cockpit
  And the show player reports "PSA Tips" at 3 seconds
  And the admin taps Play next on the "PSA Radio" tile on the cockpit
  And the show player reports "PSA Tips" at 4 seconds
  Then the show player is told to play "PSA Radio" next
  And the "PSA Radio" tile on the cockpit shows "Sent"
