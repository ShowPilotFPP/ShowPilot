Feature: Other websites can read the public viewer API, never with the visitor's cookies

Scenario: The web player on listen.showpilot.dev can read a show's state
  Given the show has songs "Alpha" and "Bravo"
  When another website "https://listen.showpilot.dev" reads the show state
  Then that website may read the answer, without the visitor's cookies

Scenario: Any other website gets the same public answer and no cookies
  Given the show has songs "Alpha" and "Bravo"
  When another website "https://evil.example" reads the show state
  Then that website may read the answer, without the visitor's cookies
