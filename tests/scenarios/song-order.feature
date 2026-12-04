Feature: Where new songs go in the song list

# The Sequences page order (drag handles or Sort A–Z) is also the order
# viewers see. When the show player adds new songs to its playlist, they
# should land where the show owner expects (GitHub #112): in A–Z position if
# the list is sorted A–Z, otherwise at the end, leaving a custom order alone.

Scenario: A list sorted A–Z stays A–Z when new songs are added
  Given the show has songs "Charlie", "Alpha" and "Echo"
  And the songs are sorted A-Z on the Sequences page
  When the show player adds "Bravo" and "Delta" to its playlist
  Then the song list is "Alpha", "Bravo", "Charlie", "Delta" and "Echo"

Scenario: A custom order is kept and new songs go at the end
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the songs are dragged into the order "Charlie", "Alpha" and "Bravo"
  When the show player adds "Apple" to its playlist
  Then the song list is "Charlie", "Alpha", "Bravo" and "Apple"
  When the show player syncs its playlist again
  Then the song list is "Charlie", "Alpha", "Bravo" and "Apple"
