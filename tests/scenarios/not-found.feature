Feature: Addresses that don't exist

Scenario: People get a page with a way back to the show
  Then a browser that opens "/no-such-page" gets the page-not-found page
  And a browser that opens "/deep/er/<b>x" gets the page-not-found page

Scenario: The API and missing files stay plain, and real pages still work
  Then the API answers "/api/no-such-thing" with a JSON 404
  And a missing picture "/no-such.png" gets a short 404
  And a browser that opens "/" doesn't get the page-not-found page
  And a browser that opens "/health" doesn't get the page-not-found page
