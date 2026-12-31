Feature: The play button on Listen on Phone

Scenario: Tapping play while the music loads doesn't start it over
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player plays "Alpha" with a real tone
  When phone 1 opens the viewer page on a slow connection
  And phone 1 opens Listen on Phone
  Then phone 1 taps the play button 3 times while the music loads, and it isn't started over
