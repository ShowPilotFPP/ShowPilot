Feature: Songs normalized on the show player

# FPP 10.3+ (File Manager → Normalize) stores a volume change per song and
# applies it while the song plays, without changing the file. The show player
# sends that change with the playlist sync, and Listen on Phone applies it so
# phones match the speakers.

Scenario: Phones get the show player's Normalize change, and only for that song
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player has normalized "Bravo" by -4.5 dB
  When the show player plays "Bravo"
  Then the phone player plays "Bravo" -4.5 dB changed
  When the show player plays "Alpha"
  Then the phone player plays "Alpha" unchanged

Scenario: The change goes away when the show player stops sending it
  Given the show has songs "Alpha" and "Bravo"
  And the show player has normalized "Alpha" by 3.2 dB
  And the show player plays "Alpha"
  Then the phone player plays "Alpha" 3.2 dB changed
  When the show player syncs again without Normalize settings
  Then the phone player plays "Alpha" unchanged
