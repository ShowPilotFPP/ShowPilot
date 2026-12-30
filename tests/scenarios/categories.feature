Feature: Categories

Scenario: Switching a category off from the show player hides its songs
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the category "Late Night" has "Charlie"
  And the mode is Jukebox
  And the show player plays "Alpha"
  When the show player switches the category "Late Night" off
  And phone 1 requests "Charlie"
  Then it is refused
  When the show player switches the category "late night" on
  And phone 2 requests "Charlie"
  Then it is accepted

Scenario: A song in two categories follows its main one, and plays for either
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And "Charlie" is in the categories "Classic" and "Movies"
  And the show player is the FPP plugin version "0.14.39"
  And the mode is Jukebox
  And the show player plays "Alpha"
  And the show player reports "Alpha" at 10 seconds
  When the show player asks to play a random song from "movies" next by command
  Then it is accepted
  When the show player reports "Alpha" at 11 seconds
  Then the show player is told to play "Charlie" next
  # Switching off an extra category doesn't hide the song; its main one does.
  When the show player switches the category "Movies" off
  Then "Charlie" is offered to viewers
  When the show player switches the category "Classic" off
  Then "Charlie" is not offered to viewers

Scenario: Renaming and deleting a category keeps a song's other ones
  Given the show has songs "Alpha" and "Bravo"
  And "Alpha" is in the categories "Classic" and "Movies"
  When the admin renames the category "Movies" to "Films"
  Then the saved categories of "Alpha" are "Classic" and "Films"
  When the admin deletes the category "Classic"
  Then the saved categories of "Alpha" are "Films"

Scenario: Several badges and categories survive a CSV file and a snapshot
  Given the show has songs "Alpha" and "Bravo"
  And "Alpha" has the badges "New", "Funny" and "Rock | Roll"
  And "Alpha" is in the categories "Classic" and "Movies"
  When the song list goes out as a CSV file, "Alpha" loses its badges and categories, and the file is imported again
  Then the saved badges of "Alpha" are "New", "Funny" and "Rock | Roll"
  And the saved categories of "Alpha" are "Classic" and "Movies"
  When the song list goes out as a snapshot, "Alpha" loses its badges and categories, and the snapshot is restored
  Then the saved badges of "Alpha" are "New", "Funny" and "Rock | Roll"
  And the saved categories of "Alpha" are "Classic" and "Movies"

Scenario: Adding a badge or category to several songs keeps what they have
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the badge "New"
  And "Charlie" has the badges "New", "Classic" and "Pretty"
  And the category "Kids" has "Alpha"
  When the admin adds the badge "Funny" to "Alpha", "Bravo" and "Charlie" at once
  And the admin also puts "Alpha" and "Bravo" in the category "Movies" at once
  Then the saved badges of "Alpha" are "New" and "Funny"
  And the saved badges of "Bravo" are "Funny"
  And the saved badges of "Charlie" are "New", "Classic" and "Pretty"
  And the saved categories of "Alpha" are "Kids" and "Movies"
  And the saved categories of "Bravo" are "Movies"
  # The single-badge menu changes the first one only.
  When "Alpha" has the badge "Pretty"
  Then the saved badges of "Alpha" are "Pretty" and "Funny"

Scenario: The + button gives a song more badges and categories
  Given the show has songs "Alpha" and "Bravo"
  And "Alpha" has the badge "New"
  And the category "Classic" has "Alpha"
  When the admin opens the Sequences page
  And the admin clicks + on the badge of "Alpha", picks "Funny", types the badge "2026 Debut", adds the category "Movies" and saves
  Then the saved badges of "Alpha" are "New", "Funny" and "2026 Debut"
  And the saved categories of "Alpha" are "Classic" and "Movies"
  And the badge and category menus on the Sequences page are wide enough to read
