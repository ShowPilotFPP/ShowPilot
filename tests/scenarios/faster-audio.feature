Feature: Faster music on phones (quick start and smaller songs)

Scenario: Both are off until someone turns them on
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 plays "Alpha" without a gap, bump or click for 5 s
  And phone 1 got "Alpha" as before, as MP3

Scenario: With quick start, the song plays from its first piece and the rest is joined without a sound
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 plays "Alpha" without a gap, bump or click for 35 s
  And phone 1 got "Alpha" in pieces, as MP3

Scenario: With both on, phones get the smaller copies, and it can all be undone
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And smaller songs is on
  And the setting "debug_overlay_enabled" is on
  Then every song has a smaller copy, and the songs are unchanged
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 plays "Alpha" without a gap, bump or click for 35 s
  And phone 1 got "Alpha" in pieces, as Opus
  And phone 1's debug overlay says "Opus (smaller)"
  When the admin turns off smaller songs and deletes the copies
  And quick start is off
  And phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 plays "Alpha" without a gap, bump or click for 5 s
  And phone 1 got "Alpha" as before, as MP3

Scenario: An older Safari gets the smaller copies as WebM
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And smaller songs is on
  And the setting "debug_overlay_enabled" is on
  And phones can't play Ogg
  Then every song has a smaller copy, and the songs are unchanged
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 plays "Alpha" without a gap, bump or click for 35 s
  And phone 1 got "Alpha" in pieces, as Opus
  And phone 1's debug overlay says "Opus (smaller, WebM)"
  And phone 1's debug overlay says "webm yes"

Scenario: An older Safari gets the smaller copies as WebM, and what it should have dropped is dropped
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And smaller songs is on
  And the setting "debug_overlay_enabled" is on
  And phones can't play Ogg and leave in the start of WebM files
  Then every song has a smaller copy, and the songs are unchanged
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 plays "Alpha" without a gap, bump or click for 35 s
  And phone 1 got "Alpha" in pieces, as Opus
  And phone 1's debug overlay says "Opus (smaller, WebM)"
  And phone 1's debug overlay says "start dropped here"

Scenario: With quick start, the timing is ready before the tap
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  When phone 1 opens the viewer page, recording what it plays
  And 4 seconds pass
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 900 ms of the tap, and is in time with the show 3 s later

Scenario: A phone that's wrong about its speaker delay starts just as soon and is put right
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And phones report a speaker delay of 300 ms, whatever it really is
  When phone 1 opens the viewer page, recording what it plays
  And 4 seconds pass
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 900 ms of the tap, and is in time with the show 5 s later

Scenario: On a cell connection, only the music itself is left to fetch after the tap
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And phones are on a cell connection: 150 ms away, 5 megabits
  When phone 1 opens the viewer page, recording what it plays
  And 5 seconds pass
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 800 ms of the tap, and is in time with the show 3 s later


Scenario: Firefox on Android starts from the first piece too, and carries on when the song is complete
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And phones play through an audio element, like Firefox on Android
  And phones are on a cell connection: 150 ms away, 5 megabits
  When phone 1 opens the viewer page, recording what it plays
  And 5 seconds pass
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 1700 ms of the tap, and is in time with the show 25 s later
  And phone 1 got "Alpha" in pieces, as MP3

Scenario: Tapping right after the page loads is just as quick
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And phones are on a cell connection: 150 ms away, 5 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 900 ms of the tap, and is in time with the show 5 s later

Scenario: A request that gets stuck is asked again
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And the first piece of music a phone asks for gets stuck
  When phone 1 opens the viewer page, recording what it plays
  And 3 seconds pass
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 3600 ms of the tap, and is in time with the show 4 s later

Scenario: With a limit on phones the song is asked for after the tap, but nothing else is waited for
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the setting "max_listeners" is "50"
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And phones are on a cell connection: 150 ms away, 5 megabits
  And the live connection of phones takes 2000 ms to come up
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 900 ms of the tap, and is in time with the show 5 s later

Scenario: With the distance limit on, a phone at the show starts quickly too
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is on
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And the setting "debug_overlay_enabled" is on
  And phones are on a cell connection: 150 ms away, 5 megabits
  And the live connection of phones takes 2000 ms to come up
  And phone 1 is at the show
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 made its first sound within 900 ms of the tap, and is in time with the show 5 s later

Scenario: A phone that hears a song again doesn't download it again
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  When phone 1 opens the viewer page
  Then phone 1 listens until it has all of "Bravo", then reloads and listens again: nothing of "Bravo" is downloaded twice, and little of "Alpha"


Scenario: The smaller copies aren't downloaded again either
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And smaller songs is on
  Then every song has a smaller copy, and the songs are unchanged
  When phone 1 opens the viewer page
  Then phone 1 listens until it has all of "Bravo", then reloads and listens again: nothing of "Bravo" is downloaded twice, and little of "Alpha"

Scenario: A song on repeat starts again every time
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And the show player repeats "Alpha" 5 times, 100 ms after it ends, and phone 1 hears it again each time within 3 s

Scenario: A song on repeat with no stop in between starts again every time
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And the show player repeats "Alpha" 5 times, straight away, and phone 1 hears it again each time within 3 s

Scenario: A song on repeat after a pause starts again every time
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And the show player repeats "Alpha" 5 times, 1500 ms after it ends, and phone 1 hears it again each time within 3 s

Scenario: A song whose lights go on after its music starts again on repeat too
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And the show player repeats "Alpha" 3 times, 2500 ms after it ends, saying nothing in between, and phone 1 hears it again each time within 3 s

Scenario: A song on repeat starts again without quick start too
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is off
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And the show player repeats "Alpha" 5 times, 100 ms after it ends, and phone 1 hears it again each time within 3 s

Scenario: In Firefox on Android a song on repeat starts again too
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones play through an audio element, like Firefox on Android
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And 8 seconds pass
  And the show player repeats "Alpha" 4 times, 30 ms after it ends, and phone 1 hears it again each time within 3 s

Scenario: In Firefox on Android a song on repeat starts again with the screen off
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones play through an audio element, like Firefox on Android
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And 8 seconds pass
  And phone 1's screen goes off
  And the show player repeats "Alpha" 4 times, 30 ms after it ends, and phone 1 hears it again each time within 3 s

Scenario: In Firefox on Android a song on repeat starts again with the screen off and no stop
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And phones play through an audio element, like Firefox on Android
  And phones are on a cell connection: 30 ms away, 50 megabits
  When phone 1 opens the viewer page, recording what it plays
  And phone 1 opens Listen on Phone
  Then phone 1 is hearing "Alpha" within 10 seconds
  And 8 seconds pass
  And phone 1's screen goes off
  And the show player repeats "Alpha" 4 times, straight away, and phone 1 hears it again each time within 3 s
