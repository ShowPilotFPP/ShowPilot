# Settings › Home Assistant

Connects ShowPilot to Home Assistant, so you can see your show there, start automations from it, and change the viewer page from an automation. Home Assistant talks straight to ShowPilot; nothing else has to run in between.

## Setting it up

1. In Home Assistant, install the **ShowPilot** integration. The **ShowPilot integration** link on this page has the steps.
2. On this page, press **Make a key**. ShowPilot shows its address and the new key, each with a **Copy** button.
3. In Home Assistant, go to **Settings → Devices & services → Add integration**, pick **ShowPilot**, and enter both.

> **Important:** The key is shown once. If you lose it, delete it and make a new one.

The address shown is the one you're using right now. If Home Assistant is on the same network as ShowPilot, the local address is the better choice: it keeps working when your internet is down.

## Keys

Each key has the name you gave it and when it was **Last used**. While Home Assistant is connected that says **just now**. You can have up to 10 keys; one for each Home Assistant is enough.

**Delete** stops a key from working straight away. Home Assistant then asks for a new one.

A key can read the show's status and change the live viewer page. It can't open the admin, see anything about individual viewers, or control the show player. Keys aren't included in [backups](help:settings-backup), so make a new one if you move ShowPilot to another machine.

## What Home Assistant gets

- The song that's playing and the one up next, the viewer mode, how many people are on the page and listening, requests waiting and votes this round.
- Whether a song is playing, and whether the show player is connected.
- Triggers for automations: the show started or stopped, a song started, a viewer requested a song, the show player connected or disconnected, the viewer page changed.

## Changing the viewer page

Home Assistant gets a **Viewer page** list with all your templates. Picking one there does the same as **Set Active** in the [Template Editor](help:viewer-editor): the template's last saved version goes live and open viewer pages switch to it.

Some ideas: a "show is cancelled" page when it's windy, a "starting soon" page before the show, or a "back shortly" page when the show player goes offline.

> **Careful:** [Scheduled Switches](help:viewer-schedule) and Home Assistant both change the same page, and whichever ran last wins. The server log under [Settings › Debug](help:settings-debug) says what made each change.

## Checking that ShowPilot is up

Uptime monitors can open `/health` on your ShowPilot address. It answers while ShowPilot is running. With `/health?player=1` it also checks that the show player is connected, and reports an error (503) when it isn't. Neither needs a key.
