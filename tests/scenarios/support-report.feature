Feature: Send to support

# Settings → Debug → Send to support builds a report on the show's own
# server and cleans it before anything is sent: the show's name, location,
# addresses and tokens never leave the server.

Scenario: The support report leaves out private details
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show is called "Lights on Testing Lane" at 36.123456, -94.654321 with its show player at "10.1.2.3"
  When the support report is made
  Then the support report has "ShowPilot support report"
  And the support report has "viewer_control_mode"
  And the support report has no "Lights on Testing Lane"
  And the support report has no "10.1.2.3"
  And the support report has no "36.123456"
  And the support report has no "-94.654321"
  And the support report has no show token

Scenario: The support report leaves out the show's town, listing spot and location code
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show town is "Testerville", its listing spot is 35.654321, -94.765432 and its location code is "93817"
  When the support report is made
  Then the support report has "viewer_control_mode"
  And the support report has no "Testerville"
  And the support report has no "35.654321"
  And the support report has no "94.765432"
  And the support report has no "93817"

Scenario: The support report has the Virtual Show's setup, without the link keys
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the show player has a layout and sequences for "Alpha"
  And the virtual show has the layout and the songs "Alpha"
  And the virtual show is private
  And the Show Display and the Virtual Show have link keys "ShowDisplayKey77" and "VirtualKey0123456789"
  When the support report is made
  Then the support report has "== Virtual Show =="
  And the support report has "Songs: 1 ready"
  And the support report has no "ShowDisplayKey77"
  And the support report has no "VirtualKey0123456789"
