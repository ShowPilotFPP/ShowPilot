Feature: Most phones listening at once

# Settings: a limit protects the people already listening on a busy night
# (lib/listeners.js hasRoom, v0.33.291-beta.3).

Scenario: A full show keeps its listeners, and a new phone joins by itself when there's room
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the setting "max_listeners" is "1"
  And the mode is Jukebox
  And the show player plays "Alpha" with a real tone
  When phone 1 asks for the music and gets it
  And phone 2 opens the viewer page
  And phone 2 opens Listen on Phone
  Then phone 2's player says "Lots of people are listening right now"
  And phone 1 asks for the music and gets it
  And the Listeners tab shows 1 phone there now
  When the setting "max_listeners" is "2"
  Then phone 2's player says "Alpha"
  And phone 3 asks for the music and is told it's full

Scenario: With no limit everyone gets in
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Alpha" with a real tone
  Then phone 1 asks for the music and gets it
  And phone 2 asks for the music and gets it
  And phone 3 asks for the music and gets it

Scenario: The owner sets the limit on the settings page
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin opens the settings page
  Then typing "150" in the settings box "max_listeners" saves it
