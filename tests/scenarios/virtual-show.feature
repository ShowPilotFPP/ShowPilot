Feature: Virtual show (watching the lights from anywhere)

Scenario: It is off until the owner turns it on, and private needs its link
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When someone far away opens the virtual show
  Then the virtual show says "The virtual show isn’t on"
  Given the virtual show is private
  When someone far away opens the virtual show without its key
  Then the virtual show says "needs its private link"

Scenario: The live song plays with its lights in time with the sound
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is private
  And the show player plays "Alpha"
  When someone far away opens the virtual show
  Then the virtual show says "Playing now: Alpha"
  When they press Watch
  Then the virtual show plays "Alpha" with its sound, live
  And the virtual show's lights stay within 60 ms of its sound
  And the virtual show has no media player, and its sound isn't sent as a playable file
  When the show player plays "Bravo"
  Then the virtual show plays "Bravo" with its sound, live

Scenario: The virtual show's sound follows the show's audio offset, like the viewer page
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is public
  And the show's audio offset is 600 ms
  And the show player plays "Alpha"
  When someone far away opens the virtual show
  And they press Watch
  Then the virtual show plays "Alpha" with its sound, live
  And the virtual show's sound is 600 ms behind the show player

Scenario: Only the live song is given out, unless people may pick songs
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Delta"
  And the virtual show has the layout and the songs "Alpha" and "Delta"
  And the virtual show is public
  And the show player plays "Alpha"
  Then the virtual show won't give out the lights or sound of "Delta"
  Given the virtual show is public and lets people pick songs
  When someone far away opens the virtual show
  And they press Watch
  And they pick "Delta" from the virtual show's list
  Then the virtual show plays "Delta" with its sound, as a replay

Scenario: The scene after the show plays with viewer control off, then the lights go off
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha"
  And the virtual show has the layout and the song "Alpha"
  And the virtual show is public
  And the virtual show plays the player's file "Night Scene" after the show
  When the show player plays "Alpha"
  And the mode is Off
  And someone far away opens the virtual show
  Then the virtual show says "Playing now: Alpha"
  When they press Watch
  And the show player runs "Night Scene" without music, 27 seconds in
  Then the virtual show runs "Night Scene" live, without sound, past its end
  When the show player goes quiet
  Then the virtual show says "The lights are off for the night"

Scenario: A sequence of the owner's choice shows while nothing plays
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha"
  And the virtual show has the layout and the song "Alpha"
  And the virtual show is public
  And the virtual show plays the player's file "Still Scene" when nothing is playing
  When someone far away opens the virtual show
  And they press Watch
  Then the virtual show says "The show isn't playing right now"
  And the virtual show shows its resting sequence
  When the show player plays "Alpha"
  Then the virtual show says "Alpha"
  And the virtual show doesn't show its resting sequence

Scenario: The show opens with the owner's view, and the reset button goes back to it
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player has a layout and sequences for "Alpha"
  And the virtual show has the layout and the song "Alpha"
  And the virtual show is public
  And the virtual show starts from a view of the owner's choice
  When someone far away opens the virtual show
  And they press Watch
  Then the virtual show has the owner's view
  When they look somewhere else in the virtual show
  And they press the virtual show's reset button
  Then the virtual show has the owner's view

Scenario: A new virtual show has plain scenery, and the owner can add a picture
  Then the virtual show starts with plain ground and a starry sky
  When the admin adds a background picture to the virtual show
  Then the virtual show has the owner's background picture

Scenario: The show's FPPs each have only their own lights
  Given the show has songs "Whole", "Split" and "Part"
  And the show player has "Whole" in full, and only pieces of "Split" and "Part" are on the show's other FPPs
  And the virtual show has the layout and the songs "Whole", "Split" and "Part"
  Then the virtual show has the same lights for "Split" as for "Whole"
  And the virtual show says which prop of "Part" no FPP has

Scenario: Lyrics start off, and the Aa button shows them where the owner chose
  Given the show has songs "Lyrics Test", "Bravo" and "Charlie"
  And the show player has a layout and sequences for "Lyrics Test"
  And the virtual show has the layout and the song "Lyrics Test"
  And the virtual show is public and lets people pick songs
  When the admin uploads the lyrics file "lyrics-test.xsq"
  And lyrics are on
  And the virtual show's lyrics go above the controls
  And someone far away opens the virtual show
  And they press Watch
  And they pick "Lyrics Test" from the virtual show's list
  Then the virtual show offers lyrics but doesn't show them
  When they press Aa in the virtual show
  Then the virtual show has the words of "Lyrics Test" above the controls

Scenario: The owner's own house is what people see
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the virtual show is private
  Then the owner adds a 3D house to the virtual show, and a broken one is refused

Scenario: Unticking props counts right away and leaves the list where it is, with the preview in sight
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player has a layout and sequences for "Alpha"
  And the virtual show has the layout and the song "Alpha"
  When the admin unticks "Candy Cane 2" and "Star 3" from the virtual show's props
  And the admin finds "Candy" in the virtual show's props and hides all listed
  Then the virtual show leaves out every prop with "Candy" in its name
  Then the virtual show's preview stays in sight all the way down the page
  When the admin presses + on the virtual show's Glow three times, and the page stays where it is
  And the virtual show's preview stays in sight on a phone, also with something too wide on the page

Scenario: Moving heads get their beams once the owner's xLights file is in and the songs are added again
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is public and lets people pick songs
  When the admin gives the virtual show the xLights file with the moving head in it
  And the admin adds all the virtual show's songs again
  And someone far away opens the virtual show
  And they press Watch
  And they pick "Alpha" from the virtual show's list
  Then the virtual show has 1 moving head beam when the lights flash
  When the admin removes the virtual show's moving heads
  Then the virtual show's songs with moving heads need adding again
  When someone far away opens the virtual show
  And they press Watch
  And they pick "Alpha" from the virtual show's list
  Then nothing is lit where the moving head hangs

Scenario: A matrix too big to send in full is drawn lighter, with all its lights
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the mode is Voting
  And the show player has a layout with a big garage matrix and a sequence for "Alpha"
  And the virtual show has the layout and the songs "Alpha"
  Then the virtual show draws "Garage Matrix" lighter, 3×3, with all its lights
  Given the virtual show is private
  And the show player plays "Alpha"
  When someone far away opens the virtual show
  And they press Watch
  Then the virtual show plays "Alpha" with its sound, live
  And every light of the virtual show lights up, the big matrix's too

Scenario: A sequence or layout that changed on the show player is marked out of date
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  When the show player gets a new version of "Bravo"
  Then the Virtual Show page says "Bravo" is out of date because it changed
  And the Virtual Show page lists only "Bravo" under Out of date
  When the show player gets a new layout
  Then the Virtual Show page says the layout changed
  And adding "Charlie" to the virtual show waits until the layout is got again
  And the admin menu has a dot on Virtual Show
  When the admin gets the virtual show's layout again
  And the admin updates the virtual show's out-of-date songs
  Then the admin menu has no dot on Virtual Show

Scenario: Sequences uploaded straight from the owner's computer, in pieces
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player has a layout and sequences for "Alpha"
  And the virtual show has the layout and the song "Alpha"
  When the admin uploads "Bravo.fseq" to the virtual show in pieces, picking up after a stop
  Then the virtual show has "Bravo" ready, uploaded
  And uploading "Nope.fseq" to the virtual show says "No song called Nope in ShowPilot"
  And uploading "notes.txt" to the virtual show says "a sequence (.fseq) file"
  When the admin drops "Charlie.fseq" on the Virtual Show page
  Then the virtual show has "Charlie" ready, uploaded

Scenario: With quick start, the virtual show plays from the song's first piece and the rest is joined without a sound
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is public
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  When phone tv opens the virtual show, recording what it plays
  And they press Watch
  Then the virtual show made its first sound within 900 ms of the tap, and is in time with the show 4 s later
  And phone tv plays "Alpha" without a gap, bump or click for 35 s
  And phone tv got "Alpha" in pieces, as MP3

Scenario: With smaller songs too, the virtual show gets the smaller copies
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is public
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And smaller songs is on
  Then every song has a smaller copy, and the songs are unchanged
  When phone tv opens the virtual show, recording what it plays
  And they press Watch
  Then phone tv plays "Alpha" without a gap, bump or click for 35 s
  And phone tv got "Alpha" in pieces, as Opus

Scenario: On a cell connection, the virtual show's sound starts quickly too
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  And the show player has a layout and sequences for "Alpha" and "Bravo"
  And the virtual show has the layout and the songs "Alpha" and "Bravo"
  And the virtual show is public
  And the setting "audio_gate_enabled" is off
  And the show player is 20 s into the MP3 "Alpha" live, with "Bravo" after it
  And quick start is on
  And smaller songs is on
  Then every song has a smaller copy, and the songs are unchanged
  Given phones are on a cell connection: 60 ms away, 8 megabits
  When phone tv opens the virtual show, recording what it plays
  And they press Watch
  Then the virtual show made its first sound within 1500 ms of the tap, and is in time with the show 6 s later
