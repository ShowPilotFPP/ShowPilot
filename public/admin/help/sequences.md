# Sequences

Your song list. Here you choose what viewers see for each sequence (name, artist, cover art, category, badge), what they can vote for or request, and how long a song rests after it plays. The list itself comes from your show player: see [Connecting your show player](help:fpp-plugin).

## Where the list comes from

There is no sync button on this page. Each time the FPP plugin syncs, ShowPilot updates the list from your show player's playlist:

- New sequences are added, visible and switched on for voting and the jukebox.
- Your own display names, artists and cover art are kept. A sync only fills in a name, artist or cover that is still blank (or still the raw file name).
- A sequence that is no longer in the playlist becomes **Inactive**: it keeps all its details but is hidden from viewers, and its pending requests and votes are cleared. It becomes active again, details intact, when the playlist lists it again.

The count next to the title shows how many are active and inactive.

> **Tip:** If a yellow note says a song is listed more than once in your playlist, ShowPilot still shows it once, and requests and vote winners play the first copy. Remove the extra copy on your show player if that's not what you want.

## The table

| Column | What it does |
|---|---|
| **Status** | Green dot: in your show player's playlist. Red: inactive. |
| **Art** | Click to add or change the cover (see below). |
| **Display Name** | The title viewers see. Click and type to edit; it saves when you click away. |
| **Sequence Name** | The name on your show player. Read-only. |
| **Playlist #** | Position in the playlist from the last sync. Hidden by default. If the wrong song plays, check this matches your playlist and sync again. |
| **Artist** | Click and type to edit. |
| **Category** | Groups the song on the viewer page. Pick **+ New category…** to create one on the spot. The funnel button next to it filters the list to that category; **+** puts the song in more categories (see below). |
| **Badge** | A short label such as New or Fan Favorite. Pick **Custom…** for your own text (up to 24 characters). **+** gives the song more badges, up to 3. Badges only show if you turn them on (see Song badges below). |
| **Visible** | Listed on the viewer page. |
| **Vote** | Can be voted for in Voting mode. |
| **Jukebox** | Can be requested in Jukebox mode. |
| **PSA** | Played as an announcement between songs and never listed for viewers. The [PSAs](help:psas) page lists them and can send one to the show right now. |
| **Cooldown** | How long after this song plays before viewers can pick it again (minutes, or songs, depending on [Settings › Jukebox](help:settings-jukebox)). Leave it empty to use the category's or the show's cooldown; the faded number shows what applies. **0** means it never cools down. |

Drag the **⋮⋮** handle to change the order songs appear in here and on the viewer page. This never changes what your show player plays: picks are always matched to the playlist by name.

### More than one badge or category

The **+** next to a song's badge or category opens all of them for that song. When a song has more, the button shows how many (**+2**); hover it to see which.

- **Badges:** pick up to 3, for example New and Funny. They show in the order you pick them.
- **Categories:** the **Main** category sets the song's heading on the viewer page, whether it's hidden when a category is off or outside its schedule, and its category cooldown. The ones under **Also in** count when a trigger or show player command plays a random song from that category, and in the category filter on this page. Viewers see each song once, under its main category, unless you turn on **List songs under every category they're in** (see Categories below).

If you clear a song's first badge or main category, its next one takes that place.

### Row buttons

- **Play** previews the song's audio in your browser (not on the show speakers). Click again to stop. Hover to see whether it's playing from ShowPilot's audio cache or through the show player.
- **Search** looks the song up online and lets you pick the right match. Clicking a result sets the display name, artist and cover in one go. If the first results are wrong, add or remove the artist and search again.
- **Languages** (only for songs with an audio file) lets you upload an alternate-language audio track. Phone listeners then get a language choice. The file must be exactly as long as the original, or it won't stay in sync.
- **Delete** removes the sequence from ShowPilot. The file on your show player isn't touched, so if the song is still in the playlist it comes back, with default details, at the next sync.

### Cover art

Clicking the art opens a cover picker. It searches automatically using the title and artist; click a cover to use it. You can also **Use URL** to download an image from a web address, **Choose image…** to upload one (JPEG, PNG, GIF or WebP, up to 10 MB, square works best), or **Remove** the cover.

## Search, filters and view options

- **Search sequences…** matches display name, sequence name, artist, categories and badges.
- **All**, **Active**, **Inactive** and **Hidden** (Visible switched off) filter the list, with counts.
- A row of category pills appears once songs have categories. Categories that are off, or outside their schedule right now, are marked; hover a pill to see why.
- **Compact rows** fits more songs on screen. **Icon switches** shows Visible, Vote, Jukebox and PSA as small icons (lit = on).
- **Columns ▾** shows, hides and reorders columns and the row buttons. **Reset columns** goes back to the default. Hidden columns keep their values.

These view choices are remembered in your browser.

## Changing many songs at once

Tick the boxes on the left (the header box selects every row the current filter shows). A toolbar appears with **Show**, **Hide**, **Category…**, **Badge…**, **Cooldown…**, **Re-scrape titles**, **Delete selected** and **Clear** (deselect).

- **Category…**: **Also put in** adds a category to what each song has, **Set main category** changes the main one, and **Remove all categories** clears them.
- **Badge…**: **Add badge** adds one to what each song has (songs that already have 3 are left alone), **Set as the only badge** replaces them, and **Remove all badges** clears them.

## Buttons at the top

| Button | What it does |
|---|---|
| **Fetch Covers** | Looks up covers for every song that has none. Runs in the background, about a second per song. |
| **Auto-Fill Song Info** | Looks up a clean title and artist for every song from its file name. |
| **Sort A→Z** | Orders the list alphabetically by display name. Only the display order changes. |
| **Import CSV** | Updates songs from a ShowPilot or Remote Falcon sequence CSV. |
| **Export CSV ▾** | **ShowPilot (all fields)** is a full copy of the list including switches and cooldowns. **Remote Falcon format** has the six columns Remote Falcon uses. |
| **Delete Inactive** | Deletes inactive songs, plus any switched off everywhere (not visible, votable, jukebox or PSA). |
| **Delete All** | Deletes every sequence, with its play history, votes and queue. You must type DELETE ALL to confirm. Sync again afterwards to start fresh. |

> **Careful:** **Auto-Fill Song Info** and **Re-scrape titles** overwrite display names and artists you typed yourself. For one song, use the row's **Search** button instead.

**Importing:** rows are matched to your songs by sequence name. ShowPilot first tells you how many match. Blank cells in the file never overwrite anything. In the ShowPilot format, a song's other categories and badges are in the **moreCategories** and **moreBadges** columns, separated by `|`. If the file has songs you don't have yet, you can choose to add them as Inactive; they become active, with the imported details, once your playlist includes them.

Below the table, **Add Sequence** adds a song by hand. The sequence name must match the name on your show player exactly.

## Categories

Categories group songs under headings on the viewer page. Each category row has:

- an on/off switch: off hides all its songs from viewers and blocks votes and requests for them (your show player's own schedule is not affected),
- a **Cooldown** for its songs (empty = the show's cooldown; a song's own cooldown wins),
- **Add schedule** / **Schedule**: show the category only on chosen days and times, in the show's time zone. Outside the schedule it behaves as if switched off. A time range can run past midnight,
- **Rename** and **Delete** (its songs aren't deleted: they become uncategorized, or move to their next category if they have one),
- a drag handle to set the order of headings on the viewer page.

Songs with no category are always shown. Display options:

- **Show category headings on the viewer page**. With headings off, categories still control visibility but the list keeps its normal order.
- **List songs under every category they're in** (off by default) shows a song under its main category and its extra ones. Every copy is the same song: votes, requests and "In queue" match on all of them. Turning a category off (or its schedule ending) only takes the song off that heading; it's hidden, and votes and requests for it are refused, once all its categories are off. The cooldown still comes from the main category. It needs category headings on.
- **Heading for uncategorized sequences** is the heading those songs get.
- **Dim songs that are already in the request queue** makes requested songs stand back in the list.

## Song badges

- **Show badges on the viewer page** switches them all on or off.
- Without the designer, **Badge position**, **Badge color** and **Text color** give every badge the same look; the preview updates as you change them.

### Badge designer

Tick **Use the badge designer** to give each badge its own style, placement and colors. It's only on computer-sized screens. Your designs show on every phone, and your template's own badge styling (if it has any) isn't used while the designer is on. Changes save by themselves.

- **Ready-made looks** set all your badges at once: Holiday mix, Flags, Glow only, Side tags, Stickers or Matching pills. **Undo look** brings back what you had.
- **By badge name** (the default): each badge looks the same on every song. **All others** is for badges you haven't designed. **By order**: a song's first badge gets the 1st design, its second the 2nd, and its third the 3rd.
- **Style:** Pill, Angled flag, Side tag, Outline, Sticker or None (no label).
- **Placement:** click a spot on the small song. **Left / right** and **Up / down** nudge the badge from there. Each style remembers its own placement. **On the cover** uses the top right corner for songs, or pages, without a cover.
- **Glow:** a glowing outline around the whole song, with any style. With the style **None**, the glow is all that marks the song. If two of a song's badges glow, the first one's glow is used.
- **Preview:** sample songs as a list or as cards, at phone or wide size, on a light or dark page.

On your viewer page, badges measure your template's layout and fit themselves to it, and titles and artists make room so a badge doesn't cover them.

The **CSS** tab is for finer changes. **Generated CSS** shows what the designer made. **Your CSS** is yours to write, and always wins over the generated CSS. **Copy to my CSS** puts the current badge's rules there as a start. A badge's label is `.showpilot-chip-<name>`, for example `.showpilot-chip-fan-favorite`, and its glow is `.showpilot-glow-<name>`.
- **Dim songs that are already in the request queue** helps viewers spot what's already coming up.

## Sequence Snapshots

A snapshot saves your whole list (display names, artists, order, visibility and so on) so you can bring it back later, for example a Halloween setup you restore next year. Enter a name and optional description, then **Save Snapshot**.

**Restore** updates your songs to the snapshot's values, adds back songs that no longer exist, and hides songs that aren't in it. Play history, votes and the queue are kept. **Rename** and **Delete** only affect the snapshot, never your current list.

> **Tip:** Save a snapshot before big changes like **Auto-Fill Song Info** or an import. For a backup of everything, see [Backup & Restore](help:settings-backup).
