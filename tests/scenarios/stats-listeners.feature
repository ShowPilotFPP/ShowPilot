Feature: Stats, who listened on their phone

# Each visit is kept for good (lib/listen-visits.js), so seasons compare. A
# browser signed in to the admin never counts in any of the stats.

Scenario: The owner sees who is listening now, and who never got sound
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the show player has normalized "Alpha" by -1 dB
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 listens and hears sound after 1.5 seconds
  And phone 2 opens the player and gets no sound
  And phone 3 on the iOS app listens and hears sound after 0.4 seconds
  Then the Listeners tab counts 2 phones tapping Listen and 1 hearing the show
  And the Listeners tab shows 3 phones there now, the first an "iPhone, Safari" with 1 song
  When the admin opens the Dashboard page
  And the admin clicks the number of phones listening
  Then the admin sees "With you right now"
  And the admin sees "iPhone, ShowPilot app"

Scenario: A past night shows who stayed for each song
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And on the night 1 night ago, 4 phones listened from "19:00" to "19:30"
  And 1 of those phones left at "19:10"
  And "Alpha" played on the night 1 night ago at "19:05" for 10 minutes
  Then for "Alpha" on the night 1 night ago, 4 phones were there, 0 joined and 1 left
  When the admin opens the Dashboard page
  And the admin clicks the number of phones listening
  And the admin picks the night 1 night ago on the Listeners tab
  And the admin points at "Alpha" in the listeners chart
  Then the admin sees "3 (75%)"

Scenario: This season is compared with the last one
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And on the night 364 nights ago, 5 phones listened from "19:00" to "19:30"
  When phone 1 listens and hears sound after 1 seconds
  Then tonight's listeners compared with last year show 5 phones then

Scenario: A phone signed in to the admin isn't counted anywhere in the stats
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Alpha"
  And phone 1 is signed in to the admin
  When phone 1 requests "Charlie"
  Then it is accepted
  When phone 1 requests "Alpha"
  And phone 1 listens and hears sound after 1 seconds
  And phone 2 requests "Delta"
  Then the visitor charts count 1 request today
  And the Stats page counts 1 of 1 requests as gone through
  And the Listeners tab counts 0 phones tapping Listen and 0 hearing the show
  And the admin shows 0 listening
  And "Charlie" plays next as a request
  When the mode is Voting
  And phone 1 votes for "Delta"
  Then the visitor charts count 0 votes today

Scenario: A real player reports its first sound
  Given the show has songs "Alpha" and "Bravo"
  And the setting "audio_gate_enabled" is off
  And the viewer page uses the test template
  And the show player plays "Alpha" with a real tone
  When phone 1 opens the viewer page
  And phone 1 opens Listen on Phone
  Then the Listeners tab counts 1 phone tapping Listen and 1 hearing the show
