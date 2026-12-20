Feature: Lyrics (karaoke words from xLights lyric tracks)

Scenario: An uploaded sequence is matched to its song and its lyric track picked
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  When the admin uploads the lyrics file "lyrics-test.xsq"
  Then it is accepted
  And "Lyrics Test" has 3 lines of lyrics from the track "Lyrics"
  When the admin shows the tracks "Lyrics" and "Backup Vocals" for "Lyrics Test"
  Then "Lyrics Test" has 4 lines of lyrics from the tracks "Lyrics" and "Backup Vocals"

Scenario: A file that matches no song is refused, and can be given a song
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin uploads the lyrics file "lyrics-test.xsq"
  Then it is refused with "No song matches"
  When the admin uploads the lyrics file "lyrics-test.xsq" for "Bravo"
  Then it is accepted
  And "Bravo" has 3 lines of lyrics

Scenario: Visitors follow the lyrics of the song playing, word by word
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And lyrics are on
  And the mode is Jukebox
  And the show player plays "Lyrics Test"
  And "Lyrics Test" has been playing for 25 seconds
  When phone 1 opens the viewer page
  And phone 1 opens the lyrics
  Then phone 1 sees "Jingle bells & snow"
  And phone 1 has the lyrics line "Here comes the big finish" lit up

Scenario: While listening, the lyrics button is in the phone player
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And lyrics are on
  And the mode is Jukebox
  And the show player plays "Lyrics Test"
  And "Lyrics Test" has been playing for 25 seconds
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  And phone 1 opens the lyrics from the player
  Then phone 1 sees "Here comes the big finish"

Scenario: No lyrics button while lyrics are off or the song has none
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And the mode is Jukebox
  And the show player plays "Lyrics Test"
  When phone 1 opens the viewer page
  Then phone 1 has no lyrics button
  When lyrics are on
  And the show player plays "Bravo"
  And phone 2 opens the viewer page
  Then phone 2 has no lyrics button

Scenario: The Lyrics page lists songs and the lyrics found
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  When the admin opens the Lyrics page
  Then the admin sees "1 of 3 songs have lyrics"
  And the admin sees "Jingle bells & snow"
  When the admin opens Tracks & preview for "Lyrics Test"
  Then the admin sees "Backup Vocals"
  And the admin sees "What viewers see"
  And the admin sees "Here comes the big finish"
