Feature: Viewer page

Scenario: Songs already in the queue are marked on every phone
  Given the show has songs "Alpha", "Bravo", "Charlie", "Delta" and "Echo"
  And the viewer page uses the test template
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  And phone 2 requests "Charlie"
  Then on phone 1, "Charlie" is marked as queued #1
  When phone 1 taps "Delta"
  Then on phone 1, "Delta" is marked as queued #2
  And on phone 1, "Echo" is not marked as queued
  When the song ends
  Then on phone 1, "Charlie" is not marked as queued
  And on phone 1, "Delta" is marked as queued #1

Scenario: Badges show in full in the corner of each song
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the badge "Fan Favorite"
  And "Bravo" has the badge "New"
  And "Alpha" has a cover
  And the viewer page uses the test template
  And the mode is Jukebox
  When phone 1 opens the viewer page
  Then on phone 1, "Alpha" shows the badge "Fan Favorite" fully
  And on phone 1, "Bravo" shows the badge "New" fully

Scenario: A song with several badges shows them side by side, also after a live change
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the badges "New" and "Funny"
  And "Alpha" has a cover
  And the viewer page uses the test template
  And the mode is Jukebox
  When phone 1 opens the viewer page
  Then on phone 1, "Alpha" shows the badges "New" and "Funny" side by side
  When "Alpha" has the badges "Fan Favorite", "Funny" and "Classic"
  Then on phone 1, "Alpha" shows the badges "Fan Favorite", "Funny" and "Classic" side by side

Scenario: Now Playing shows the artist and covers for the playing and next song
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And "Alpha" has the artist "Sir Mix"
  And "Alpha" has a cover
  And "Charlie" has the artist "Eartha"
  And "Charlie" has a cover
  And the viewer page uses the test template
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 requests "Charlie"
  And phone 2 opens the viewer page
  Then phone 2 shows "Sir Mix" as the Now Playing artist
  And phone 2 shows "Eartha" as the Up Next artist
  And phone 2 shows the cover of "Alpha" for Now Playing
  And phone 2 shows the cover of "Charlie" for Up Next
  When "Charlie" plays next as a request
  Then phone 2 shows the cover of "Charlie" for Now Playing
  And phone 2 shows no cover for Up Next
  And phone 2 shows "Eartha" as the Now Playing artist
  And phone 2 shows no Up Next artist
  And the phone player is sent the cover of "Charlie" with no audio

Scenario: The Now Playing and Up Next blocks show each song's artist
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the artist "Sir Mix"
  And "Bravo" has the artist "Eartha"
  And the viewer page is built from the Now Playing and Up Next blocks
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  Then phone 1 shows "Sir Mix" as the Now Playing artist
  And phone 1 shows "Eartha" as the Up Next artist

Scenario: The Settings designer's page shows each song's artist
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the artist "Sir Mix"
  And "Bravo" has the artist "Eartha"
  And the viewer page is built with the Settings designer
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  Then phone 1 shows "Sir Mix" as the Now Playing artist
  And phone 1 shows "Eartha" as the Up Next artist

Scenario: The built-in Default page shows each song's artist
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the artist "Sir Mix"
  And "Bravo" has the artist "Eartha"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  Then phone 1 shows "Sir Mix" as the Now Playing artist
  And phone 1 shows "Eartha" as the Up Next artist
  When the show player plays "Bravo"
  Then phone 1 shows "Eartha" as the Now Playing artist

Scenario: Listen on Phone shows the song and its cover when the song has no audio
  Given the show has songs "Halloween Lights", "Alpha" and "Bravo"
  And "Alpha" has the artist "Sir Mix"
  And "Alpha" has a cover
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1's player shows "Alpha" with the cover of "Alpha"
  When the show player plays "Halloween Lights"
  Then phone 1's player shows "Halloween Lights" with the no-cover picture

Scenario: The phone player's decoration shows even when the song has no audio
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "player_decoration" is "christmas"
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1's player has the "christmas" decoration

Scenario: The Live player decorations are available and draw without errors
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "player_decoration" is "christmas-live"
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1's player has the "christmas-live" decoration
  When the setting "player_decoration" is "newyear-live"
  And 6 seconds pass
  Then phone 1's player has the "newyear-live" decoration

Scenario: Audio timing no longer has Detect my delay (turned off in v0.33.282)
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 does not see "Detect my delay"

Scenario: Beep calibration is off by default, but ?calibrate=1 turns it on for one phone
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page with ?calibrate=1
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 sees "Calibrate with beeps"
  When phone 2 opens the viewer page
  And phone 2 opens Listen on Phone
  And phone 2 opens Audio timing
  Then phone 2 does not see "Calibrate with beeps"

Scenario: The show owner's switch offers beep calibration to every phone
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "listener_beep_calibration" is on
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 sees "Calibrate with beeps"
  And phone 1 does not see "Copy report"

Scenario: A listener saves a timing as "My car" and it is still there after a reload
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  And phone 1 nudges the timing "later"
  And phone 1 saves the timing as "My car"
  Then phone 1 sees "Using My car"
  When phone 1 reloads the page
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 sees "My car +50 ms"

Scenario: Beep calibration isn't offered on iPhone, even with the owner's switch on
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "listener_beep_calibration" is on
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page as an iPhone
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 does not see "Calibrate with beeps"
  And phone 1 sees "My speakers"

Scenario: An iPhone in beep test mode still only gets the app, not the page's beep test
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "listener_beep_calibration" is on
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page as an iPhone with ?calibrate=1
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 does not see "Calibrate with beeps"
  And phone 1 sees "Measure with the ShowPilot app"

Scenario: iPhone listeners can measure with the ShowPilot app when the owner's switch is on
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "listener_beep_calibration" is on
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page as an iPhone
  And phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 sees "Measure with the ShowPilot app"
  When phone 1 taps Measure with the ShowPilot app and lands on the sync page for this show
  And phone 2 opens the viewer page
  And phone 2 opens Listen on Phone
  And phone 2 opens Audio timing
  Then phone 2 does not see "Measure with the ShowPilot app"

Scenario: Coming back from the ShowPilot app sets the timing and saves the speaker
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "listener_beep_calibration" is on
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page as an iPhone
  And phone 1 comes back from the ShowPilot app with "Android Auto" measured at 446 ms
  Then phone 1 sees "plays 450 ms late"
  When phone 1 opens Listen on Phone
  And phone 1 opens Audio timing
  Then phone 1 sees "Android Auto +450 ms"

Scenario: On a phone the player opens big, then shrinks after 8 seconds, and opens again with a tap (#139)
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  And phone 2 requests "Alpha"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1's player is big
  And phone 1's player shows "Sound out of time? Adjust"
  And phone 1's player shows "Up next: Alpha"
  When 9 seconds pass
  Then phone 1's player is small
  When the show player plays "Halloween Lights"
  And 2 seconds pass
  And phone 1 taps the small player
  Then phone 1's player is big
  When phone 1 scrolls the page
  Then phone 1's player is small

Scenario: The owner can keep the phone player big
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the setting "player_auto_shrink" is off
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  And 9 seconds pass
  Then phone 1's player is big
  When phone 1 shrinks the player
  Then phone 1's player is small
  When phone 1 swipes the player up
  Then phone 1's player is big
  When phone 1 swipes the player down
  Then phone 1's player is small

Scenario: A change to the audio timing is heard at once, without reloading
  Given the show has songs "Halloween Lights" and "Alpha"
  And the setting "audio_gate_enabled" is off
  And the show player shares 90 seconds of audio for "Halloween Lights"
  And the mode is Jukebox
  And the show player plays "Halloween Lights"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  And 4 seconds pass
  And phone 1 opens Audio timing
  And phone 1 nudges the timing "earlier"
  Then phone 1's player logs "listener timing applied now: moved"

Scenario: A countdown can go in the after-hours part of a code template
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the viewer page uses the test template
  And the live viewer page is the file "countdown.html"
  And the mode is Off
  When phone 1 opens the viewer page
  Then phone 1 sees "We're dark right now."
  And phone 1 sees "Show starts in"
  And phone 1 sees the countdown counting down
  When the mode is Voting
  Then phone 1 does not see the countdown
  And phone 1 does not see "We're dark right now."

Scenario: The Visual Designer's Countdown block can show only after hours
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the viewer page is built from a Countdown block shown only after hours
  And the mode is Voting
  When phone 1 opens the viewer page
  Then phone 1 does not see the countdown
  When the mode is Off
  Then phone 1 sees the countdown counting down
