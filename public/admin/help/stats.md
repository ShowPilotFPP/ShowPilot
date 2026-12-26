# Stats

How many people visited your viewer page, how many listened on their phones, and which songs got played, voted for and requested. Everything on this page follows the same date range.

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

## Phone Listeners

How many phones used **Listen on Phone**. The line at the top shows how many are listening **Now**, how many different phones listened today, and the most at once today. The table shows, per day in your range:

- **Most at once**: the peak number of phones listening at the same time.
- **Phones**: different phones that listened that day.

A phone with its screen locked may drop out of the live count for a while. Listener stats are kept for 90 days. For more on phone audio, see [Phone audio, start to finish](help:phone-audio).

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
| `phone-listeners.csv` | The Phone Listeners table. |
| `went-through.csv` | How many requests and votes went through, and why the others didn't. |
| `requests.csv`, `votes.csv`, `plays.csv` | Every request, vote and song played, one per line. |
| `README.txt` | The dates, the time zone and what each file holds. |

Times in the files are in your show's time zone. A night runs from 4 AM to 4 AM, so requests after midnight count toward the evening before.

## Reset stats

These take effect immediately and can't be undone, so export first if you want a record.

| Button | What it clears |
|---|---|
| **Reset Play History** | All play counts and last-played dates. |
| **Reset Votes** | All votes, current and past, and starts a fresh voting round. Also clears the votes in **Requests and votes that went through**. |
| **Clear Queue** | Every viewer request ShowPilot has kept, waiting or already played. Because **Requests received** is counted from these, it also sets those counts back to zero, along with the requests in **Requests and votes that went through**. |
| **Reset Everything** | All of the above. |

None of these touch Visitor Analytics or Phone Listeners. To start a new season with clean song stats while keeping a copy of the old one, export first, then reset.

> **Careful:** **Clear Queue** here is stronger than the one on the [Queue](help:queue) tab, which only removes requests that haven't played yet.
