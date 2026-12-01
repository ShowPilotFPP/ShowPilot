# PSAs

Everything about public service announcements (PSAs) in one place: short sequences you play between songs, such as your FM frequency, tip-jar reminders, safety messages or sponsor thanks. Here you can send one to the show right now, choose which sequences are PSAs, and set up automatic PSAs.

PSAs never show on the viewer page, and visitors can't vote for them or request them.

## Send a PSA

The box at the top says what's going on: whether the show is playing, a PSA on its way, or how the last one went.

Each PSA has two buttons:

- **Play now** cuts in right away. The song it interrupted carries on from where it stopped once the PSA ends. If a visitor's request is playing at that moment, the PSA plays straight after the request instead of cutting it off.
- **Play next** plays the PSA when the current song ends.

Each button asks for a second tap (**Tap again to play now**) so a stray tap doesn't interrupt the show. If you don't tap again within a few seconds, nothing happens.

**Any PSA** plays whichever PSA has gone the longest without playing, so several PSAs take turns.

This works in every viewer mode, including **Off** and **Listen only**, because you pressed the button yourself. While a PSA is on its way, votes and requests wait and play after it: a voting round stays open (the votes still count), and the next request plays after the PSA.

If you change your mind, **Cancel** stops a PSA that hasn't been sent yet. One that has already gone to your show player may still play.

> **Important:** The PSA has to be in the playlist your show player takes requests from (the **Remote Playlist** in the plugin's settings), the same as for votes and requests. A PSA that isn't there shows **Not in your show player's playlist** and can't be sent.

> **Careful:** You can only send a PSA while a song is playing. When the show is idle there's nothing to cut into, and the page says so.

Sending PSAs needs the ShowPilot plugin on FPP **0.14.37** or newer. With an older plugin the page tells you to update it.

### When a PSA doesn't play

The box shows why, for example:

- **… started instead**: your show player played another song. Check that the PSA is in the Remote Playlist and sync your songs again.
- **Your show player didn't pick it up**: ShowPilot didn't hear from your show player while the PSA was waiting. Check that the show is playing and the plugin is up to date.

## Which sequences are PSAs

Every PSA is listed with its artist, length and when it last played. **Remove** stops treating that sequence as a PSA (the sequence itself stays).

To add one, pick it under **Mark a sequence as a PSA** and press **Add**. You can also use the **PSA** switch on the [Sequences](help:sequences) page; both do the same thing.

A PSA tagged **Automatic PSAs skip it (Visible is off)** has its **Visible** switch turned off on the Sequences page. You can still send it from here, but automatic PSAs leave it out.

## Automatic PSAs

Turn on **Inject PSAs into the show** and ShowPilot slips a PSA in every so often. Each time one is due, ShowPilot picks the PSA that has gone the longest without playing.

### When to fire

Choose how ShowPilot counts toward the next PSA:

| Option | How it counts | Best for |
|---|---|---|
| **After every N viewer interactions (votes / requests)** | Each vote or jukebox request adds one. After N of them, the next viewer-driven play is replaced with a PSA. | Shows where most songs are picked by viewers. |
| **After every N sequences played** | Each song your show player starts adds one. PSAs themselves don't count. | Shows that mostly run their own playlist and want regular reminders whether or not anyone is voting. |

> **Careful:** In interactions mode, if nobody is voting or requesting, PSAs never play. If you want them on a schedule, use sequences mode.

### Frequency

The N in the option above: how many interactions, or how many songs, between PSAs. The default is **5**, and you can set 1 to 100. A viewer changing their vote doesn't count as a new interaction. A PSA you send yourself also starts the count again.

> **Tip:** Automatic PSAs never play while the viewer mode is **Off** or **Listen only**. The count keeps going in the background, so they pick up again when you switch back. PSAs you send yourself work in every mode.

## On the Cockpit

The Cockpit has a tile for each PSA and an **Any PSA** tile, each with **Play now** and **Play next**. See [Cockpit](help:cockpit).
