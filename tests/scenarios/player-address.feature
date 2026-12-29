Feature: Finding the show player on the home network

# The plugin's ShowPilot Server URL can be the show's public address, so check-ins
# come from a tunnel or proxy. The plugin says where it is, and ShowPilot uses it
# once a show player has answered there (lib/player-address.js, v0.33.291-beta.5).

Scenario: A show player behind a tunnel is found by the address it gives
  When FPP checks in through a proxy and says it is at "10.9.9.9"
  Then ShowPilot reaches the show player at "10.9.9.9"

Scenario: An address where no show player answers isn't used
  When FPP checks in through a proxy and says it is at "10.9.9.8"
  Then ShowPilot doesn't know where the show player is

Scenario: A public address is never used
  When FPP checks in through a proxy and says it is at "8.8.8.8"
  Then ShowPilot doesn't know where the show player is

Scenario: An FPP on two networks is found on the one ShowPilot can reach
  When FPP checks in through a proxy and says it is at "10.9.9.8, 10.9.9.9"
  Then ShowPilot reaches the show player at "10.9.9.9"
