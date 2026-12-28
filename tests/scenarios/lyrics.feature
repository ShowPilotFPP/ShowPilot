Feature: Lyrics (karaoke words from xLights lyric tracks)

Scenario: An uploaded sequence is matched to its song and its lyric track picked
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  When the admin uploads the lyrics file "lyrics-test.xsq"
  Then it is accepted
  And "Lyrics Test" has 3 lines of lyrics from the tracks "Lyrics" and "Backup Vocals"
  And the Sequences page marks "Lyrics Test" as having lyrics
  And the Sequences page marks "Bravo" as having no lyrics
  And the lyrics of "Lyrics Test" show "Ooh ooh" nowhere
  When the admin shows the track "Lyrics" for "Lyrics Test"
  Then "Lyrics Test" has 3 lines of lyrics from the track "Lyrics"

Scenario: Every lyric track is merged; the same words at the same time show once
  Given the show has songs "Chorus Test", "Bravo" and "Charlie"
  When the admin uploads the lyrics file "chorus-test.xsq"
  Then it is accepted
  And "Chorus Test" has 7 lines of lyrics from the tracks "Lead", "Chorus" and "Bells"
  And the lyrics of "Chorus Test" show "Deck the halls today" once
  And the lyrics of "Chorus Test" show "Ding Dong Ding" once
  And the lyrics of "Chorus Test" show "The chorus sings alone" once
  And the lyrics of "Chorus Test" show "dong dong dong" once
  And the lyrics of "Chorus Test" show "Sing it loud and clear" once

Scenario: A file that matches no song is refused, and can be given a song
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When the admin uploads the lyrics file "lyrics-test.xsq"
  Then it is refused with "No song matches"
  When the admin uploads the lyrics file "lyrics-test.xsq" for "Bravo"
  Then it is accepted
  And "Bravo" has 3 lines of lyrics

Scenario: Visitors follow the lyrics of the song playing, word by word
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
  Then phone 1 sees "Jingle bells & snow"
  And phone 1 has the lyrics line "Here comes the big finish" lit up

Scenario: No lyrics button while lyrics are off or the song has none, and never one on the page
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And the mode is Jukebox
  And the show player plays "Lyrics Test"
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1 has no lyrics button
  When lyrics are on
  And the show player plays "Bravo"
  And phone 2 opens the viewer page
  And phone 2 opens Listen on Phone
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

Scenario: Fixing the words keeps their timing
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  When the admin fixes the words of the track "Lyrics" in "Lyrics Test" with "Intro talk. Jingle bells and snow, sing it loud to night. Here comes the big big finish! Goodnight"
  Then the lyrics of "Lyrics Test" show "Jingle bells and snow," once
  And the lyrics of "Lyrics Test" show "Jingle bells & snow" once
  And the lyrics of "Lyrics Test" have the word "snow," from 3000 ms
  And the lyrics of "Lyrics Test" have the word "Here" from 20000 ms
  And the lyrics of "Lyrics Test" show "Here comes the big big finish!" once
  When the admin fixes the words of the track "Lyrics" in "Lyrics Test" with "Sing it LOUD tonight" on the line at 5 seconds
  Then the lyrics of "Lyrics Test" show "Sing it LOUD tonight" once
  And the lyrics of "Lyrics Test" show "Jingle bells and snow," once
  When the admin puts back the original words of the track "Lyrics" in "Lyrics Test"
  Then the lyrics of "Lyrics Test" show "Jingle bells & snow" once
  And the lyrics of "Lyrics Test" show "Sing it loud tonight" once

Scenario: Fixing the words on the Lyrics page
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  When the admin opens the Lyrics page
  And the admin opens Tracks & preview for "Lyrics Test"
  And the admin clicks "Fix words"
  And the admin pastes "Jingle bells and snow sing it LOUD tonight here comes the big finish" into the Fix words box
  And the admin clicks "Line them up"
  Then the admin sees "3 of 3 lines change"
  And the admin sees "sing it LOUD tonight"
  When the admin clicks "Save these words"
  Then the admin sees "words fixed"
  And the admin sees "Put back the original words"
  And the lyrics of "Lyrics Test" show "Jingle bells and snow" once

Scenario: Words pasted line by line become the lines viewers see
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And the admin shows the track "Lyrics" for "Lyrics Test"
  When the admin fixes the words of the track "Lyrics" in "Lyrics Test" with "Jingle bells and snow\nSing it\nloud tonight\nHere comes the big finish"
  Then "Lyrics Test" has 4 lines of lyrics
  And the lyrics of "Lyrics Test" show "Sing it" once
  And the lyrics of "Lyrics Test" show "loud tonight" once
  And the lyrics of "Lyrics Test" have the word "loud" from 6000 ms

Scenario: Two sung lines joined by a comma show as two lines
  Given the show has songs "Comma Test", "Bravo" and "Charlie"
  When the admin uploads the lyrics file "comma-test.xsq"
  Then it is accepted
  And "Comma Test" has 2 lines of lyrics
  And the lyrics of "Comma Test" show "Snow is falling all around," once
  And the lyrics of "Comma Test" show "lights are glowing on the ground" once

Scenario: A short word at the start isn't swallowed by the word after it
  Given the show has songs "Fix Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "fix-test.xsq"
  When the admin fixes the words of the track "Lyrics" in "Fix Test" with "I'll have a red sled without you"
  Then the lyrics of "Fix Test" show "I'll have a red sled without you" once
  And the lyrics of "Fix Test" have the word "I'll" from 1000 ms
  And the lyrics of "Fix Test" have the word "without" from 3500 ms

Scenario: An open Tracks & preview window shows the new lyrics after a new file for that song
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  When the admin opens the Lyrics page
  And the admin opens Tracks & preview for "Lyrics Test"
  Then the admin sees "Here comes the big finish"
  When the admin replaces the lyrics of "Lyrics Test" with "comma-test.xsq" on the Lyrics page
  Then the admin sees "lights are glowing on the ground"
  And the admin does not see "Here comes the big finish"

Scenario: The Lyrics page plays the song and the lyrics follow along
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 60 seconds of audio for "Lyrics Test"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  When the admin opens the Lyrics page
  And the admin opens Tracks & preview for "Lyrics Test"
  And the admin plays the lyrics preview from the line "Here comes the big finish"
  Then the lyrics preview is playing, on the line "Here comes the big finish"

Scenario: Pasted lyrics are timed automatically, a line nobody sings is flagged, and it saves as a track
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 30 seconds of audio for "Lyrics Test"
  And the automatic timing engine has heard "Lyrics Test" as "ooh@400 Jingle@1000 bells@1500 snow@2500 sing@5000 it@5400 loud@6000 tonight@6500"
  When the admin opens the Lyrics page
  And the admin auto-times "Lyrics Test" with the lyrics "Jingle bells and snow / Sing it loud tonight / A line nobody sings"
  Then the admin sees "Heard 7 of your 12 words"
  And the admin sees "Not heard"
  And the automatic timing result for "Lyrics Test" is kept on disk
  And the timing cache for "Lyrics Test" still has its vocals
  When the admin clicks "Save these lyrics"
  Then the lyrics of "Lyrics Test" show "Sing it loud tonight" once
  And the timing cache for "Lyrics Test" is cleared
  And the lyrics of "Lyrics Test" have the word "loud" from 6000 ms
  And the lyrics of "Lyrics Test" have the word "Jingle" from 1000 ms
  And the admin sees "Auto-timed"
  And the admin downloads the lyrics track "Auto-timed" of "Lyrics Test" and it has 3 lines and 12 words
  When the admin uploads the downloaded timing file for "Bravo"
  Then the lyrics of "Bravo" show "Sing it loud tonight" once
  And the lyrics of "Bravo" have the word "loud" from 6000 ms

Scenario: Heard words out of order or twice still give lines in order, and Starts here fixes a line that wasn't heard
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 60 seconds of audio for "Lyrics Test"
  And the automatic timing engine has heard "Lyrics Test" as "sing@5000 it@5400 Jingle@1000 bells@1500 bells@1550 snow@2500 tonight@6500 loud@6000 last@30000 line@30500"
  When the admin opens the Lyrics page
  And the admin auto-times "Lyrics Test" with the lyrics "Jingle bells and snow / Sing it loud tonight / Thunder crashes here / The last line"
  Then the admin sees "Not heard"
  When the admin plays the lyrics preview from the line "Sing it loud tonight"
  And the admin presses Starts here on the line "Thunder crashes here"
  And the admin clicks "Save these lyrics"
  Then the lyrics of "Lyrics Test" are in time order
  And the lyrics of "Lyrics Test" have the line "Thunder crashes here" starting between 4500 and 9000 ms
  And the lyrics of "Lyrics Test" show "Sing it loud tonight" once
  And the lyrics of "Lyrics Test" show "The last line" once

Scenario: Pasted lines a shorter recording skips are left out, and a repeated chorus lands on the one it sings
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 30 seconds of audio for "Lyrics Test"
  And the automatic timing engine has heard "Lyrics Test" as "Jingle@1000 bells@1500 and@1900 snow@2400 Ring@5000 the@5400 bells@5800 tonight@6300 Merry@9000 merry@9400 all@9800"
  When the admin opens the Lyrics page
  And the admin auto-times "Lyrics Test" with the lyrics "Jingle bells and snow / Ring the bells tonight / Run run reindeer / Run run reindeer go / Out in the cold and the snow / Ring the bells tonight / Merry merry all"
  Then the admin sees "Heard 11 of your 29 words. 4 lines"
  And the admin sees "seem to be in this recording"
  And the admin sees "Not in this recording?"
  When the admin clicks "Save these lyrics"
  Then the lyrics of "Lyrics Test" show "Ring the bells tonight" once
  And the lyrics of "Lyrics Test" show "Run run reindeer" nowhere
  And the lyrics of "Lyrics Test" have the line "Ring the bells tonight" starting between 4800 and 5300 ms
  And the lyrics of "Lyrics Test" have the word "Merry" from 9000 ms
  And the lyrics of "Lyrics Test" are in time order

Scenario: Automatic timing checks there's disk space before it starts
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 30 seconds of audio for "Lyrics Test"
  And the automatic timing engine has heard "Lyrics Test" as "Jingle@1000 bells@1500"
  And the server's disk has only 50 MB free
  When the admin opens the Lyrics page
  And the admin opens Auto-time for "Lyrics Test"
  Then the admin sees "Not enough disk space"
  And the "Time these lyrics" button is greyed out

Scenario: A song timed automatically but not saved yet says so in the list
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 30 seconds of audio for "Lyrics Test"
  And the automatic timing engine has heard "Lyrics Test" as "Jingle@1000 bells@1500 snow@2500 sing@5000 it@5400 loud@6000 tonight@6500"
  When the admin opens the Lyrics page
  And the admin auto-times "Lyrics Test" with the lyrics "Jingle bells and snow / Sing it loud tonight"
  And the admin opens the Lyrics page
  Then the admin sees "has been timed automatically"
  And the admin sees "Timed: check and save"
  When the admin clicks "Check and save"
  And the admin clicks "Save these lyrics"
  Then the admin sees "Auto-timed"
  And the admin does not see "has been timed automatically"
  And the Sequences page marks "Lyrics Test" as having lyrics

Scenario: Songs without lyrics can be listed on their own, and a batch's problems stay up until closed
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  When the admin opens the Lyrics page
  And the admin picks the lyrics files "lyrics-test.xsq" and "Nothing Like It.xsq" on the Lyrics page
  Then the admin sees "Nothing Like It.xsq"
  When 17 seconds pass
  Then the admin sees "Nothing Like It.xsq"
  When the admin shows the songs without lyrics on the Lyrics page
  Then the Lyrics page lists "Bravo" and "Charlie"
  When the admin shows the songs with lyrics on the Lyrics page
  Then the Lyrics page lists "Lyrics Test"

Scenario: The words are found online and timed for every song without lyrics, in a batch
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 40 seconds of audio for "Lyrics Test"
  And the show player shares 30 seconds of audio for "Bravo"
  And the automatic timing engine has heard "Lyrics Test" as "Jingle@1000 bells@1500 snow@2500 sing@5000 it@5400 loud@6000 tonight@6500 ring@9000 the@9300 bells@9600"
  And the automatic timing engine has heard "Bravo" as "deck@2000 the@2400 halls@2800 fa@6000 la@6400"
  And the lyrics database has "Lyrics Test" as "Jingle bells and snow / Sing it loud tonight / Ring the bells / A line nobody sings" with line times 900, 4900, 8900 and 12000
  And the lyrics database has "Bravo" as "Deck the halls / Fa la la"
  When the admin opens the Lyrics page
  Then the admin sees "Find and time lyrics for the 3 songs without them"
  When the admin clicks "Start"
  And the admin waits for the lyrics batch to finish
  Then the lyrics batch lists "Lyrics Test" as "Saved"
  And the lyrics batch lists "Bravo" as "Saved"
  And the lyrics batch lists "Charlie" as "Not found"
  And the lyrics of "Lyrics Test" show "Sing it loud tonight" once
  And the lyrics of "Lyrics Test" have the line "A line nobody sings" starting between 11500 and 12500 ms
  And the lyrics of "Bravo" show "Fa la la" once
  And the Sequences page marks "Bravo" as having lyrics

Scenario: The words for one song are found online for the paste box
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 30 seconds of audio for "Bravo"
  And the show player shares 30 seconds of audio for "Charlie"
  And the automatic timing engine has heard "Bravo" as "deck@2000 the@2400 halls@2800 fa@6000 la@6400"
  And the lyrics database has "Bravo" as "Deck the halls / Fa la la"
  When the admin opens the Lyrics page
  And the admin opens Auto-time for "Bravo"
  And the admin clicks "Find the words online"
  Then the auto-time box holds "Deck the halls / Fa la la"
  And the admin sees "Found:"
  When the admin opens Auto-time for "Charlie"
  And the admin clicks "Find the words online"
  Then the admin sees "Not in the lyrics database"

Scenario: Automatic timing says how long it took, and can listen faster
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player shares 30 seconds of audio for "Lyrics Test"
  And the automatic timing engine has heard "Lyrics Test" as "Jingle@1000 bells@1500 snow@2500 sing@5000 it@5400 loud@6000 tonight@6500"
  And the show player shares 20 seconds of audio for "Bravo"
  When the admin opens the Lyrics page
  And the admin opens Auto-time for "Bravo"
  Then the admin sees "to work with"
  When the admin picks Faster listening for automatic timing
  Then automatic timing uses faster listening
  When the admin picks More accurate listening for automatic timing
  Then automatic timing uses more accurate listening
  When the admin opens the Lyrics page
  And the admin auto-times "Lyrics Test" with the lyrics "Jingle bells and snow / Sing it loud tonight"
  Then the admin sees "Took 0:0"

Scenario: Opening the lyrics on a phone shrinks the big player so they fit
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the admin uploads the lyrics file "lyrics-test.xsq"
  And lyrics are on
  And the setting "player_auto_shrink" is off
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Lyrics Test"
  And "Lyrics Test" has been playing for 25 seconds
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then phone 1's player is big
  When phone 1 opens the lyrics from the player
  Then phone 1's player is small
  And the lyrics fit on phone 1's screen above its player
