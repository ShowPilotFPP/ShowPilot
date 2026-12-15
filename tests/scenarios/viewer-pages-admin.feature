Feature: Viewer page tools for the admin (GitHub #127)

Scenario: Admin preview has its own address, and the normal page stays live for everyone
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the viewer page uses the test template
  And there is also a viewer page "New Look"
  And the viewer page "New Look" is the admin preview
  And phone 1 is signed in to the admin
  When phone 1 opens the address "/admin-preview"
  Then phone 1 sees "New Look"
  And phone 1 sees "Admin preview"
  When phone 1 opens the viewer page
  Then phone 1 does not see "New Look"
  And phone 1 does not see "Admin preview"
  When phone 2 opens the viewer page
  Then phone 2 does not see "New Look"
  When phone 2 opens the address "/admin-preview"
  Then phone 2 does not see "New Look"
  And phone 2 does not see "Admin preview"

Scenario: Admin preview ends when that page goes live, or when turned off
  Given the show has songs "Alpha", "Bravo" and "Charlie"
  And the viewer page uses the test template
  And there is also a viewer page "New Look"
  And there is also a viewer page "Other"
  And the viewer page "New Look" is the admin preview
  And the viewer page "New Look" goes live
  And phone 1 is signed in to the admin
  When phone 1 opens the address "/admin-preview"
  Then phone 1 sees "New Look"
  And phone 1 sees "No page is set for admin preview"
  When the viewer page "Other" is the admin preview
  And the viewer page "Other" is not the admin preview
  And phone 1 opens the address "/admin-preview"
  Then phone 1 sees "No page is set for admin preview"
