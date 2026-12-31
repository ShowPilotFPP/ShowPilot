Feature: Lighter viewer pages

Scenario: The song list gets small covers, and a page with big ones gets sharp ones
  Given the show has songs "Alpha" and "Bravo"
  And "Alpha" has a real 600 pixel cover
  And the mode is Voting
  And the viewer page uses the test template
  When phone 1 opens the viewer page
  Then phone 1 has a cover 240 pixels wide for "Alpha" in the list
  When the list on phone 1 shows its covers 340 pixels wide
  Then phone 1 has a cover 600 pixels wide for "Alpha" in the list

Scenario: With the view-source deterrent on, the page still works and voting too
  Given the show has songs "Alpha" and "Bravo"
  And "Alpha" has a real 600 pixel cover
  And the setting "viewer_source_obfuscate" is on
  And the mode is Voting
  And the viewer page uses the test template
  When phone 1 opens the viewer page
  Then phone 1 has a cover 240 pixels wide for "Alpha" in the list
  And phone 1 never saw the loading dot, and the page source hides the songs
  And the live connection's script reaches phone 1 late, and the page still connects
