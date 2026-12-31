Feature: The play button on Listen on Phone

Scenario: Tapping play while the music loads doesn't start it over
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And phones are on a cell connection: 300 ms away, 3 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 taps the play button 3 times while the music loads, and it isn't started over
