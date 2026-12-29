Feature: What the ShowPilot icon on Windows and Mac can see

Scenario: It sees what's playing, and nobody else can ask
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  Then the ShowPilot icon sees nothing playing, and only programs on this computer can ask
  When the show player plays "Alpha"
  Then the ShowPilot icon sees "Alpha" playing, and only programs on this computer can ask
