# Triggers

A trigger is a short web address for your show, such as `/Santa` or `/RockAndRoll`, that runs something on the show when a phone opens it. Print its QR code on a sign or a prop and visitors set it off by scanning it.

Opening a trigger's address loads your normal show page, sets the trigger off, and shows a small pop-up at the top of the page saying whether it worked. Link previews in messaging apps only ever see your show page, so pasting a link somewhere never sets a trigger off.

A trigger can:

- start an **FPP effect** (an .eseq file) over the show,
- run an **FPP command preset**, which covers anything FPP can do, playlists included,
- run an **FPP script**,
- **play a song** next or right away, or
- **play a random song from a category** next or right away.

You set the effect, preset or playlist up in FPP. On this page you choose the address, what it calls and how often it can be used.

## Settings

**Triggers are on** turns every trigger on or off. Triggers are off until you turn this on.

**Default wait after a trigger (seconds)** is how long everyone waits before the same trigger works again (60 by default). Each trigger can set its own wait instead.

**Each visitor waits (seconds)** is the gap between any two triggers from the same phone (10 by default).

**Triggers work** decides when triggers can be used:

- **Only while the show runs** means viewer control is on and a song is playing.
- **Any time, even off hours** lets triggers work whenever your show player is connected.

Each trigger can choose differently.

> **Important:** Set your show's public web address in **Settings › General**. Trigger addresses and QR codes use it. Until it's set, the page shows addresses using the browser you're on, and QR codes can't be made.

## The trigger list

Each row shows the address, the name, what it runs, its wait, when it works, when it expires and how many times it has been used. The switch turns one trigger on or off.

- **QR** shows the trigger's QR code, with **Download (SVG)** for printing. SVG stays sharp at any size.
- **Copy link** copies the full address.
- **Test** runs it straight away, ignoring waits and show hours, so you can check it from the house.
- **Edit** and **Delete** change or remove it. QR codes that point to a deleted trigger stop working.

## Adding or editing a trigger

**Address** is the part after your show's web address. Use letters, numbers, `-` and `_`. Capitals don't matter when someone opens it, so `/santa` works for `/Santa`. Addresses ShowPilot already uses (such as `admin`) can't be taken.

**Name** and **Icon** show in the pop-up on your show page.

**What it does** and the field under it:

- **FPP effect (.eseq)**, **FPP command preset**, **FPP script**: type the name exactly as it is in FPP.
- **Play a song next / now**: pick the song.
- **Play a random song from a category next / now**: pick a category from the Sequences page. The trigger picks a song from it, but not the one playing and, when there are enough to choose from, not the last two played.

**Wait after it's used (seconds)** overrides the default wait. Leave it empty to use the default.

**Works** overrides the default for when it can be used.

**Expires** stops the trigger after a date and time, for example a QR code for one night. After that, the page tells visitors it has ended. Leave it empty to keep it forever.

**Message after it fires** is what the pop-up says once it worked, like "Ho ho ho! Look at the roof!". Without one it says "Sent! Watch the lights." (or which song is coming up, for song triggers).

## How songs from a trigger play

Song triggers work the same way as **Play now** and **Play next** on the PSAs page. They work in every viewer mode. While the song is on its way, votes and requests wait and play after it: a voting round stays open and the next request plays after the song. **Now** cuts in, and the interrupted song carries on afterwards. If a visitor's request is playing, the song plays right after it instead.

> **Important:** The song has to be in your **Remote Playlist**, and a song is playing at the time, the same as for PSAs. Song triggers need the ShowPilot plugin on FPP **0.14.37** or newer.

## Playlists, and whether a trigger interrupts the show

ShowPilot doesn't decide whether an FPP trigger interrupts the song that's playing; the FPP command does:

- An **effect** plays over the show without stopping it. If it uses the same lights as the song, it takes them over while it runs.
- A command preset with **Insert Playlist Immediate** takes over the player. **Insert Playlist After Current** waits for the song to end.

> **Careful:** FPP has a single "after the current song" slot, which ShowPilot also uses for vote winners and requests. A preset that inserts a playlist after the current song can replace a visitor's request waiting there. To play songs without that risk, use the song trigger types above.

## Why a trigger didn't work

The pop-up tells the visitor why:

- **Isn't active right now**: triggers are off, or that trigger is switched off.
- **Has ended**: its expiry date has passed.
- **Works while the show is running**: it's set to work only while the show runs, and the show isn't running.
- **The show isn't connected**: your show player hasn't checked in during the last minute.
- **Someone just set this one off**: it's still in its wait.

If the show uses the GPS location check, the phone is asked for its location first. The access code isn't asked for, because scanning a QR code at your display already shows the visitor is there.

The plugin on FPP also has commands that play songs the same way: **ShowPilot - Play Song Next / Now** and **ShowPilot - Play Random From Category Next / Now**. They need plugin **0.14.39** or newer.

## Scavenger hunt

Hide QR codes around your display and let visitors hunt for them. Every trigger with **Part of the scavenger hunt** ticked is one thing to find.

1. Turn on **The hunt is on** in the **Scavenger Hunt** card and set its **Title**, **Instructions** and the **Reward** message visitors get when they've found everything.
2. Add a trigger for each hidden code and tick **Part of the scavenger hunt**. For **What it does**, pick **Nothing on the show (scavenger hunt only)**, or let it run an effect too, like an elf that waves when it's found.
3. Add the **Scavenger Hunt** block to your viewer page (or `{SCAVENGER_HUNT}` in a template) so visitors can see their progress.
4. Print each trigger's QR code and hide it.

Visitors scan with their phone's normal camera. The pop-up says "You found Elf 3! 3 of 5 found.", and the last one shows your reward. Each phone keeps its own progress. The block lists what that phone has found and shows "?" for the rest, so names aren't given away.

> **Note:** Finds count whenever triggers and the hunt are on, even outside show hours, and a trigger's wait never stops a find. If the hunt code also runs something on the show, that part still follows the trigger's own rules.

> **Note:** Progress is kept by the phone's browser. A visitor who opens codes in a different browser (for example, inside the Facebook app instead of Safari or Chrome), or in a private window, starts that browser's progress from zero.

The card shows how many codes there are, how many phones are playing and how many found them all. **Start over** clears every phone's progress, for a new night or a new hunt.

## Changing the pop-up

The pop-up works on every template. To restyle it, show your own instead, set off a trigger from a button in your design with `ShowPilotTrigger('Santa')`, or run your own animation when one fires, see **Trigger pop-up** in the [Template reference](/admin/template-reference.html#triggers).
