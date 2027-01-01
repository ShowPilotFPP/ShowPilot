Feature: Phones don't ask for more than they need

# With the live position coming in, song changes reach phones by themselves and
# the regular check is only a safety net (rf-compat.js routineSync, v0.33.291-beta.4).

Scenario: A listening phone asks less often while all is well, and still changes songs at once
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the show player plays "Alpha" live, with "Bravo" after it
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And phone 1 asks what's playing between 2 and 4 times in 12 seconds
  And the Listeners tab shows 1 phone there now
  When the show player moves on to "Bravo" live
  Then phone 1 is hearing "Bravo" within 3 seconds
  When the live position stops coming
  Then phone 1 asks what's playing between 8 and 13 times in 12 seconds

Scenario: The song list is only sent again when it changes
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  Then phone 1 gets the song list again at most 1 time in 10 seconds
  When phone 2 votes for "Bravo"
  Then phone 1 gets the song list again at most 2 times in 10 seconds
