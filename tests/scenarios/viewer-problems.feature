Feature: Viewer problems

# The viewer page reports problems it runs into (audio that stopped, wouldn't
# load, page errors), and ShowPilot counts requests and votes it turned down.
# The owner sees both on Settings → Debug and in Send to support, by phone
# type, with no viewer details.

Scenario: A phone's audio problem and a refused vote show up for the owner
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When phone 1 on Android Firefox reports "audio-stopped" during "Alpha"
  And phone 2 votes for "Nope"
  Then the viewer problems include "audio stopped by itself — Android Firefox 133"
  And the viewer problems include "Alpha"
  And the viewer problems include "Refused requests and votes, by reason:"
  When the support report is made
  Then the support report has "== Viewers (last 24 hours) =="
  And the support report has "Android Firefox 133"

Scenario: A problem from the ShowPilot app is labelled as the app
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  When phone 1 on the iOS app reports "out-of-sync" during "Bravo"
  Then the viewer problems include "stayed out of sync — ShowPilot app 1.4.0 (iOS 18.1)"
