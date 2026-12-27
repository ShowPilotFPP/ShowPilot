# Stats

Two tabs. **Overview**: how many people visited your viewer page, and which songs got played, voted for and requested. **Listeners**: who listened on their phone, night by night.

> **Note:** A browser signed in to this admin never counts in Stats, and neither does anything it did in the 12 hours after. Your own test requests and votes still work and still play, but they aren't added to visits, listeners, requests, votes or tries that didn't go through. A song your request played still shows under **Plays** and **From requests**, because it did play. Requests and votes you made before v0.33.290-beta.81 stay in the numbers.

## Overview

Everything on this tab follows the same date range.

## Choosing a date range

Pick **From** and **To** dates, or use a shortcut:

| Button | Range |
|---|---|
| **Today** | Today only. |
| **Yesterday** | Yesterday only (with show hours on, last night's show). |
| **7 days** | Today and the 6 days before. |
| **30 days** | Today and the 29 days before. |
| **This season** | October 1 through January 1, covering Halloween and Christmas. Before October 1, it shows the season that ended last January. |
| **All time** | Clears both dates. |

When the page first opens, both dates are empty, which means all time. Days are counted in your show's time zone.

## Visitor Analytics

Three summary boxes, **Today**, **Range** (the dates you picked) and **All time**, each with:

- **Unique**: different visitors.
- **Visits**: page visits, including repeat visits by the same person.
- **Requests**: song requests. While your show is in Voting mode this reads **Votes** instead.

Below them, charts show **Unique Visitors**, **Total Visits** and **Total Requests** (or **Total Votes**) across the range.

A page load only counts once the viewer page's own script checks in, so bots, link previews and scanners that just fetch the page are left out. If any page loads in the range were left out this way, the note under the charts says how many.

Visitors are recognized with a cookie and a shortened version of their network address. The data stays on your ShowPilot server.

### Seeing the busy times of a night

Three rows of buttons above the charts choose what they cover. One click each, and ShowPilot remembers your choices for your admin user. The line under the buttons says in plain words what the charts are showing, for example "Showing Nov 27, 6:30pm to 11:30pm, every 15 minutes."

- **Show**: **Night by night** shows every night in your dates one after another. **Typical night** adds all those nights together into one evening, so you can see when your show is usually busiest. With Typical night, pick **Total** (all nights added up) or **Average** (per night; nights with no visitors don't count, so nights you were dark don't pull it down).
- **Hours**: **All day** counts the whole day. **Show hours** only counts your show's hours each night, and the **Range** box counts only those hours too. The first time, pick when your show starts and ends and click **Use these hours**; after that it's one click, and **change** sets new times. An end time earlier than the start, like 6:00 PM to 12:30 AM, runs past midnight.
- **Detail**: how much time each point on the chart covers, from **5 min** to **1 day**. **Auto** picks for you. With show hours on, Auto shows one night every 15 minutes, up to 3 nights every 30 minutes, up to 2 weeks hour by hour, and longer ranges night by night. With all day, it's hours for one or two days, days up to 120 days, and months beyond.

With show hours or Typical night, a night runs from 4 AM to 4 AM, so visits after midnight stay with the evening they belong to, and **From** and **To** pick whole nights.

If you pick more detail than the chart can show (more than 2,000 points, for example 5 minutes over a whole season), the charts stay empty and the line under the buttons says so. Pick **Auto**, a bigger **Detail** or **Show hours**.

> **Tip:** To see last night's show in detail, click **Yesterday**, then **Show hours**. To find your busiest half hour of the season, click **This season**, then **Typical night**, **Show hours** and **30 min**.

## Requests and votes that went through

How many of the requests people tried to make got into the queue, and why the others didn't. In Voting mode it counts votes instead; if your dates have both, both are shown.

Reasons are listed most common first, each with how often it happened and, where there's something you can do, what to change. Some worth knowing:

| Reason | What it means |
|---|---|
| **Opened in Facebook, Instagram or another app** | The page was opened inside an app whose built-in browser won't share the phone's location, and your location check is on. |
| **Phone didn't share its location** | The visitor said no, location is off, or it took too long to find. |
| **Too far from the show** | The phone shared its location, and it's outside your distance. |
| **Queue was full** | Your queue limit was reached. See [Settings › Jukebox](help:settings-jukebox). |
| **Your show's location isn't set** | The location check is on without a location, so everyone is turned away. See [Settings › Interaction Safeguards](help:settings-safeguards). |

Every try counts, so one person tapping three times counts three times. Moving a vote to another song, tiebreak votes and race taps aren't counted, and neither are taps the page answers by itself, such as a song marked as just played.

Counting starts when you update to a version that has this; the line at the bottom shows the date. Only totals are kept, nothing about who tried.

## Requests by song

The 10 most requested songs in the date range, most requested at the top. **Show all** lists every requested song; songs nobody requested are left out. Hover over (or tap) a bar to see how many of those requests played. It counts the same requests as the **Requests received** column in the song table below.

## Song table

One row per sequence, sorted so the songs viewers chose most are at the top.

To sort by something else, click a column heading. Click it again to reverse the order. The arrow shows which column is in use, and the table remembers your choice next time.

- **Sequence** and **Artist** sort A to Z first.
- The number columns sort most first.
- **Last played** sorts newest first. Songs that haven't played in the range always go at the end.

**Back to the usual order**, above the table, puts the songs viewers chose most back at the top. **Export PDF** uses the order you picked; **Export CSV** always uses the usual order.

| Column | What it counts in the range |
|---|---|
| **Plays** | Every time the song played, including your show player's own schedule and PSAs. |
| **From votes** | Plays because it won a vote. |
| **From requests** | Plays because a viewer requested it. |
| **Votes received** | Votes cast for it. |
| **Requests received** | Requests made for it. |
| **Last played** | When it last played. |

> **Tip:** Compare **Requests received** with **From requests**. A popular song that rarely gets to play may have a long cooldown; see [Settings › Jukebox](help:settings-jukebox).

## Exporting

- **Export CSV** downloads the song table for the current range as a spreadsheet file.
- **Export PDF** downloads a report: the song table, and a second page with the visitor summary and the three charts.
- **Export all stats** downloads a `.zip` with all the stats for your dates, as spreadsheet (CSV) files that open in Excel, Numbers or Google Sheets. It's named after the dates, like `showpilot-stats-2026-11-01_to_2026-11-30.zip`.

| File | What's in it |
|---|---|
| `songs.csv` | The song table. |
| `viewers.csv` | One row per viewer who requested or voted: requests, votes, how many played, nights and favourite song. Viewers are shown by the first 8 characters of their ID only. |
| `nights.csv` | One row per night: visitors, requests, votes, songs played and the average wait from request to play. |
| `audience.csv` | The visitor charts, set up as they are on the page (night by night or typical night, detail and show hours). |
| `summary.csv` | The Today, range and All time boxes. |
| `phone-listeners.csv` | Phones that opened the player and the most at once, per day. |
| `listening.csv` | Every time a phone listened: when it started and stopped, the phone, its system and browser, and how long sound took. |
| `went-through.csv` | How many requests and votes went through, and why the others didn't. |
| `requests.csv`, `votes.csv`, `plays.csv` | Every request, vote and song played, one per line. |
| `README.txt` | The dates, the time zone and what each file holds. |

Times in the files are in your show's time zone. A night runs from 4 AM to 4 AM, so requests after midnight count toward the evening before.

## Reset stats

These take effect immediately and can't be undone, so export first if you want a record.

| Button | What it clears |
|---|---|
| **Reset Play History** | All play counts and last-played dates, and with them the songs on past nights in **Listeners**. |
| **Reset Votes** | All votes, current and past, and starts a fresh voting round. Also clears the votes in **Requests and votes that went through**. |
| **Clear Queue** | Every viewer request ShowPilot has kept, waiting or already played. Because **Requests received** is counted from these, it also sets those counts back to zero, along with the requests in **Requests and votes that went through**. |
| **Reset Everything** | All of the above. |

None of these touch Visitor Analytics or the listening history. **Reset Play History** does take the song bars away from past nights on the Listeners tab, since they're drawn from what played; the phones and totals stay. To start a new season with clean song stats while keeping a copy of the old one, export first, then reset.

> **Careful:** **Clear Queue** here is stronger than the one on the [Queue](help:queue) tab, which only removes requests that haven't played yet.

## Listeners

Who used **Listen on Phone**. The number of phones listening on the Dashboard and at the top of the admin opens this tab too.

Pick a night at the top right, or step through them with the arrows. A night runs from 4 AM to 4 AM in your show's time zone. Tonight updates by itself every 10 seconds.

### With you right now

One line per phone with the player open: its make and model, system and browser, since when, a block for each song it has heard, and how its sound is doing. Click a phone to see its visit, with the songs and times.

| It says | It means |
|---|---|
| **With the lights** | Its sound is in time with your show. |
| **Catching up** | Its sound is a little off, and the player is easing it back. |
| **Loading the song** | The player is open and a song is playing, but there's no sound yet. |
| **Waiting for a song** | No song with sound has played since it opened the player. |
| **Paused, or just quiet** | It played, but hasn't reported its timing for a bit: paused, screen locked, or between songs. |
| **Too far away** | The audio distance limit turned it away. |

### The night, song by song

Each bar is one song, as wide as the song is long and as tall as the number of phones that were there for it. Green stayed to the end; amber left during it. Point at a bar for its details, or tap it on a phone.

**Next to** lays another night over the bars as a soft shape: the same weekday last year, or a week earlier.

### From your page to sound

How many phones opened your page that night, tapped Listen on Phone, and heard the show, and why some never got sound. **How long they waited** is measured from the player opening to the first sound.

### Phones and browsers

**What phones they have** counts the phones that heard the show that night by make and model. **What they opened your page in** counts browsers and apps; the amber part tapped Listen on Phone and never got sound, so a browser that has trouble stands out.

How much a phone tells depends on the phone:

| Phone | What you see |
|---|---|
| Android in Chrome, Samsung Internet or Edge | Make and model, when your page is opened over https. |
| Android in Firefox | Usually just **Android phone**. |
| iPhone | Just **iPhone**: Apple doesn't tell websites the model. Facebook and Instagram often do. |
| The ShowPilot app | **iPhone** or **Android phone**. |

A model without a name ShowPilot knows is shown by its code. Visits from before v0.33.290-beta.84 only know the kind of phone and the browser.

### Songs that hold a crowd

Of the phones that were there for a song, how many stayed to the end, for this night, the last 30 nights or every night. Leaving in the last 5 seconds counts as staying.

> **Note:** A phone whose screen locks can stop checking in and look like it left, so read these numbers as close, not exact.

### Every night

Phones and the most at once, for every night. Click one to see it above.

Listening history is kept for good, so you can compare seasons. Nights from before v0.33.290-beta.81 have only the day's totals, and only as far back as they were still kept (90 days). What's stored is the phone's make and model, its system and browser, and when it listened: no name, address, network or location.

For more on phone audio, see [Phone audio, start to finish](help:phone-audio).
