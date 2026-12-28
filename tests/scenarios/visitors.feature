Feature: Visitors page — blocking spammers and the spam guard

Scenario: A blocked visitor's votes are turned away, and other phones still vote
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When the admin blocks phone 1 for 1 hour
  And phone 1 votes for "Charlie"
  Then it is refused with "isn't available right now"
  When phone 2 votes for "Charlie"
  Then it is accepted
  And "Charlie" has 1 vote

Scenario: An actions-only block keeps the page and audio working
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  When the admin blocks phone 1 tonight
  And phone 1 loads the viewer page
  Then it is accepted
  When phone 1 asks for the show audio
  Then it is accepted

Scenario: A whole-page block also stops the page and the audio
  Given the show has songs "Alpha" and "Bravo"
  And the mode is Voting
  When the admin blocks phone 1 forever from the whole page
  And phone 1 loads the viewer page
  Then it is refused
  When phone 1 asks for the show audio
  Then it is refused
  When phone 2 loads the viewer page
  Then it is accepted

Scenario: Unblocking lets the visitor vote again
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When the admin blocks phone 1 for 1 hour
  And the admin unblocks phone 1
  And phone 1 votes for "Charlie"
  Then it is accepted

Scenario: Blocking an IP range turns away every phone in it
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When the admin blocks the IP "203.0.113.0/24"
  Then it is accepted
  When phone 1 votes for "Charlie" from the IP "203.0.113.9"
  Then it is refused with "isn't available right now"
  When phone 2 votes for "Charlie" from the IP "198.51.100.4"
  Then it is accepted

Scenario: The admin can't block their own IP or a huge range
  Given the show has songs "Alpha" and "Bravo"
  When the admin blocks the IP "127.0.0.1"
  Then it is refused with "block you too"
  When the admin blocks the IP "10.0.0.0/8"
  Then it is refused with "too wide"

Scenario: Ranges in the Settings blocked IP list work
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the setting "blocked_ips" is "198.51.100.0/24"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie" from the IP "198.51.100.77"
  Then it is refused
  When phone 2 votes for "Charlie" from the IP "192.0.2.1"
  Then it is accepted

Scenario: The spam guard blocks a phone that sends far too many actions
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the setting "spam_guard_actions" is "5"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie" 6 times
  Then it is refused with "isn't available right now"
  And the Visitors page shows phone 1 with 6 votes and auto-blocked
  When phone 2 votes for "Delta"
  Then it is accepted

Scenario: The spam guard can be turned off
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the setting "spam_guard_actions" is "5"
  And the setting "spam_guard_enabled" is off
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie" 8 times
  Then it is not turned away by a block

Scenario: The Visitors page lists who did what
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie"
  And the admin blocks phone 1 for 1 hour
  Then the Visitors page shows phone 1 with 1 vote and blocked

Scenario: Clearing cookies doesn't give a phone a new visitor ID
  Given the show has songs "Alpha" and "Bravo"
  When phone 1 clears its cookies and comes back
  Then ShowPilot knows it is phone 1

Scenario: A made-up visitor ID isn't accepted
  Given the show has songs "Alpha" and "Bravo"
  When a phone makes up the visitor ID of phone 1
  Then ShowPilot doesn't think it is phone 1

Scenario: The admin blocks a visitor from the Visitors page
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie"
  And the admin opens the Visitors page
  Then the admin sees "1 vote"
  When the admin clicks "Block…"
  And the admin clicks "Block"
  Then the admin sees "Blocked, until"
  When phone 1 votes for "Delta"
  Then it is refused with "isn't available right now"

Scenario: A page that's open goes dark as soon as the admin blocks it from the whole page
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 opens the viewer page
  And phone 1 votes for "Charlie"
  And the admin blocks phone 1 forever from the whole page
  Then phone 1 sees "This page isn't available right now."
  When the admin unblocks phone 1
  Then phone 1 does not see "This page isn't available right now."

Scenario: The admin can take a visitor off the list
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie"
  And phone 2 votes for "Charlie"
  And the admin removes phone 1 from the Visitors list
  Then the Visitors page doesn't show phone 1
  And the Visitors page shows phone 2 with 1 vote

Scenario: The Visitors page shows which country votes come from
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the mode is Voting
  And the show player plays "Alpha"
  When phone 1 votes for "Charlie" from the IP "8.8.8.8"
  And phone 2 votes for "Charlie" from the IP "2001:4860:4860::8888"
  And phone 3 votes for "Delta" from the IP "81.2.69.142"
  And phone 4 votes for "Delta" from the IP "192.168.1.20"
  Then the Visitors page shows phone 1 in the country "US"
  And the Visitors page shows phone 3 in the country "GB"
  And the Visitors page shows phone 4 in the country ""
  And the Visitors page counts 2 visitors and 2 actions from "US"
  When the admin opens the Visitors page
  Then the admin sees "81.2.69.142"
  When the admin clicks "🇺🇸 United States · 2 visitors, 2 actions"
  Then the admin sees "8.8.8.8"
  And the admin does not see "81.2.69.142"
