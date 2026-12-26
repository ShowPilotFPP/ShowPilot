Feature: Requests and votes that went through

# Stats counts how many requests and votes went through, and why the others
# didn't. A phone that won't give its location never sends its request, so
# the page reports that itself.

Scenario: Refused requests are counted by reason
  Given the show has songs "Alpha", "Bravo", "Charlie" and "Delta"
  And the setting "jukebox_queue_depth" is "2"
  And the setting "jukebox_sequence_request_limit" is "1"
  And the mode is Jukebox
  And the show player plays "Alpha"
  When phone 1 requests "Charlie"
  And phone 2 requests "Charlie"
  And phone 2 requests "Delta"
  And phone 3 requests "Bravo"
  And phone 4 requests "Bravo"
  Then the Stats page counts 2 of 5 requests as gone through
  When the admin opens the Stats page
  Then the admin sees "2 of 5 requests"

Scenario: A refused vote is counted once
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the setting "block_vote_next_up" is off
  And the mode is Voting
  And the show player plays "Alpha"
  When 2 phones vote for "Charlie"
  And phone 1 votes for "Alpha"
  Then it is refused with "playing right now"
  And the Stats page counts 2 of 3 votes as gone through
  And the Stats page gives "Song was playing right then" as the reason for 1 vote
  And the viewer problems count 1 of "That song is playing right now"

Scenario: Phones that don't share their location are counted
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And phones must be within 1 mile to vote or request
  And the viewer page uses the test template
  And the mode is Jukebox
  And phone 3 is 5 miles away
  When phone 1 opens the viewer page as an iPhone
  And phone 1 taps "Charlie"
  And phone 2 opens the viewer page in Facebook's browser
  And phone 2 taps "Charlie"
  And phone 3 requests "Charlie"
  Then the Stats page gives "Phone didn’t share its location" as the reason for 1 request
  And the Stats page gives "Opened in Facebook, Instagram or another app" as the reason for 1 request
  And the Stats page gives "Too far from the show" as the reason for 1 request
  And the Stats page counts 0 of 3 requests as gone through
