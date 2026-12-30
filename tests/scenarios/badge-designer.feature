Feature: Badge designer

Scenario: Designed badges stay clear of titles, and changes reach open phones
  Given the show has songs "It is Beginning to Look a Lot Like Christmas Time", "Bravo" and "Charlie"
  And "It is Beginning to Look a Lot Like Christmas Time" has the artist "The Evergreen Trio"
  And "It is Beginning to Look a Lot Like Christmas Time" has the badges "New", "Classic" and "Pretty"
  And "Bravo" has the badge "Funny"
  And "Bravo" has a cover
  And "Charlie" has the badge "Fan Favorite"
  And the viewer page uses the test template
  And the mode is Jukebox
  When phone 1 opens the viewer page
  Then on phone 1, no song has a designed badge
  # The page is already open: the designs arrive without a reload.
  When the badge designer is on, with "New" as a flag top right, "Classic" as a pill top right, "Pretty" as an outline after the title, "Funny" as a sticker on the cover, "Fan Favorite" as no label with a glow
  Then on phone 1, "It is Beginning to Look a Lot Like Christmas Time" shows the designed badges "New", "Classic" and "Pretty", clear of its title and artist
  And on phone 1, the badge "Funny" is on the cover of "Bravo"
  And on phone 1, "Charlie" glows without a label
  When the badge designer's own CSS is ".showpilot-chip-funny { background: rgb(1, 2, 3); }"
  Then on phone 1, the badge "Funny" has the color "rgb(1, 2, 3)"
  When the badge designer is off
  Then on phone 1, no song has a designed badge
  And on phone 1, "Bravo" shows the badge "Funny" fully

Scenario: A page opened with the designer on has the designs from the start, in Voting too
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And "Alpha" has the badges "New" and "Classic"
  And the viewer page uses the test template
  And the mode is Voting
  And the badge designer is on, with "New" as a flag top right, "Classic" as a tag bottom right
  When phone 1 opens the viewer page
  Then on phone 1, "Alpha" shows the designed badges "New" and "Classic", clear of its title and artist

Scenario: The designer remembers each style's placement, and isn't on phones
  Given the show has songs "Alpha" and "Bravo"
  When the admin opens the Sequences page
  And the admin turns on the badge designer, puts "Funny" on the cover as a sticker, tries it as a flag and goes back to a sticker
  Then the saved design of "Funny" is a sticker on the cover
  When the admin is on a phone
  And the admin opens the Sequences page
  Then the admin page has no badge designer, only a note that the badges are designed
