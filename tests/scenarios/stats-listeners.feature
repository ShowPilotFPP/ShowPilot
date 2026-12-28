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
  And the Listeners tab shows 3 phones there now, the first an "iPhone, iOS 18, Safari 18" with 1 song
  When the admin opens the Dashboard page
  And the admin clicks the number of phones listening
  Then the admin sees "With you right now"
  And the admin sees "iOS 18.1, ShowPilot app"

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

Scenario: Phones are listed by make, model and browser
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Alpha"
  Then a phone whose browser says "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1" is listed as "iPhone, iOS 26.2, Safari 26"
  And a phone whose browser says "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1" is listed as "iPhone, iOS 17.5, Chrome 143"
  And a phone whose browser says "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/540.0;FBDV/iPhone17,1;FBMD/iPhone;FBSN/iOS;FBSV/26.1]" is listed as "iPhone 16 Pro, iOS 26.1, Facebook app"
  And a phone whose browser says "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21A329 Instagram 300.0.0.1 (iPhone14,5; iOS 17_0; en_US; scale=3.00)" is listed as "iPhone 13, iOS 17, Instagram app"
  And a phone whose browser says "Mozilla/5.0 (Linux; Android 15; SM-A156U Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/540.0;]" is listed as "Galaxy A15, Android 15, Facebook app"
  And a phone whose browser says "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0" is listed as "Android phone, Android 15, Firefox 146"
  And a phone whose browser says "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36" is listed as "Android phone, Chrome 143"
  And a phone whose browser says "ShowPilotApp/1.4.0 (Android 34)" is listed as "Android phone, Android 14, ShowPilot app"
  And a phone whose browser says "ShowPilotApp/1.6.0 (iOS 26.2; iPhone18,2)" is listed as "iPhone 17 Pro Max, iOS 26.2, ShowPilot app"
  And a phone whose browser says "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0" is listed as "Windows PC, Edge 143"

Scenario: An Android phone's page tells its model
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "audio_gate_enabled" is off
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 is a "SM-S928U" on Android "16.0.0" in Chrome
  Then the Listeners tab shows 1 phone there now, the first a "Galaxy S24 Ultra, Android 16, Chrome 143" with 1 song
  When the admin opens the Dashboard page
  And the admin clicks the number of phones listening
  Then the admin sees "What phones they have"
  And the admin sees "What they opened your page in"
