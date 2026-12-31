# Lyrics

Lyrics shows karaoke-style words on your viewer page, highlighted word by word in time with the song. It helps visitors who are deaf or hard of hearing follow along, and lets everyone else sing along.

The words come from the lyric timing tracks you already made in xLights to sequence singing faces. Nothing has to be typed in again.

## Turning it on

Tick **Show lyrics on the viewer page**. Lyrics are off until you do.

Song lyrics are copyrighted. Showing them on your page is your call, so check you're allowed to where you are.

## Adding lyrics to songs

Drop xLights files on the box, or click it to pick them. You can pick many at once.

- A **sequence** (.xsq) works: ShowPilot finds the timing tracks inside it.
- An **exported timing track** (.xtiming) works too. In xLights, right-click the timing track and export it.

Each file is matched to a song by its file name, or by the audio file named inside the sequence. If a file doesn't match any song, use **Upload** on that song's row instead.

Only the words and their times are kept. The file itself isn't stored, so a big sequence is fine.

When you change the lyrics in xLights, upload the file again (or use **Replace** on the song's row).

## Picking the tracks

A sequence often has several timing tracks: beats, a lead singer, a chorus, maybe backup vocals. ShowPilot picks every lyric track by itself and merges them by time, so a chorus that sings a verse on its own isn't missed. Open **Tracks & preview** on a song to change which tracks show.

- Every ticked track shows, merged in time order, all in the same style.
- Where two tracks sing the same words at the same time, the line shows once.
- Different words at the same time (a lead line and a "ding dong" behind it) both show.
- **What viewers see** lists every line with its start time.

A lyric track in xLights has lines (phrases) and words. If a track only has lines, the words are spread evenly over each line. If a track has the whole song as one line, or one word per line, ShowPilot breaks its words into lines at the pauses instead. A long line with a comma in the middle (two sung lines in one) is split at the comma.

Sound-only lines ("ah ah ah", "Oooh", "E E E", "mm") are left out. They're usually backing vocals timed for singing faces, not words anyone needs to read.

## Fixing the words

Lyric tracks are often spelled by sound so singing faces move right ("thin king" for "thinking"). Those spellings show on the viewer page too. To fix them without touching your sequence:

1. Open **Tracks & preview** on the song and press **Fix words** on the track.
2. Paste the correct lyrics. The whole song is fine, even if the track only sings part of it. Paste it line by line and those lines become the lines viewers see.
3. Press **Line them up**. Each word takes the time of the word it best matches, so the timing doesn't move. You see every line before and after. Lines marked **check this line** didn't match well.
4. Press **Save these words**.

To fix just one line, use **Edit** on it under **Or fix one line**. **Put back the original words** undoes all fixes on that track.

Uploading the file again (or **Replace**) brings back the words from the file.

## What visitors see

While a song with lyrics plays, an **Aa** button shows in the Listen on Phone player, next to the volume button. Tapping it opens the lyrics above the player:

- the whole song, with the line being sung lit up and its words lighting up as they're sung,
- it scrolls along by itself; scrolling with a finger stops that for a few seconds so people can read back,
- **Aa** changes the text size (the phone remembers it),
- it works on iPhones, Android phones and computers.

If the visitor is listening on their phone, the words follow their phone's audio. Otherwise they follow the show (your speakers or FM).

Template authors can also show the lyrics right inside the page, or open them from a button of their own. See **Lyrics** in the template reference.

## Things to know

- The lyrics are only as accurate as the timing track in xLights.
- PSAs aren't listed here.
- Removing a song's lyrics only removes them from ShowPilot, not from your sequence.

## Hear it with the lyrics

Open **Tracks & preview** for a song and press ▶ above **What viewers see**. The song plays and the lyrics follow along: the line being sung is highlighted and its words light up as they're sung, the way phones show them. Click any line to play from just before it, or drag the bar to move around the song.

The sound is ShowPilot's own copy of the song (the one Listen on Phone uses). If ShowPilot doesn't have it yet, it asks the show player for it; a song neither has can't be played here.

## Time pasted lyrics automatically (experimental)

No xLights lyric track for a song? Press **Auto-time** on its row, paste the words (one sung line per line) and press **Time these lyrics**. ShowPilot separates the singing from the music, listens for the words and times every one of them. Where it hears nothing over a stretch that clearly has singing (a whispered or heavily processed bridge, say), it listens to that stretch again on its own, which usually catches it. On a typical home server it takes a few minutes per song, and you can leave the page while it works.

When it's done you see the lines with their times. Press ▶ to play the song and check them:

- Lines marked **Not heard** had few of their words recognised, so their timing is a guess. That often means the song doesn't actually sing that line (say, a chorus you pasted three times that's only sung twice): use **Leave out**. Otherwise nudge them.
- **Starts here** fixes a line that's far off: play the song and press it on that line as the line starts. The line moves there, and lines after it that weren't heard are spread out again up to the next line that was. If you move a line onto the end of the one before, that one is shortened to end where this one starts.
- **−0.1** / **+0.1** move a whole line a tenth of a second earlier or later.
- **Save these lyrics** saves them as the song's **Auto-timed** track, the only one ticked. Your xLights tracks stay; tick them again under **Tracks & preview** any time.
- **Change the words and try again** goes back to the words. Timing the same song again is quick (about a second), because the separated vocals and what was heard are kept, so it's also the way to get fixes in a newer ShowPilot without redoing the slow part.

**Find the words online** (in the Auto-time box) looks the song up on lrclib.net, a free community lyrics database, by its title, artist and length, and fills the box. Check the words, then **Time these lyrics**. When the database has a start time for each line, those go along too (as long as you leave the words as found) and place any line the engine couldn't hear.

**Find and time lyrics for the songs without them** (above the list) does that for every song without lyrics, one after another in the background, and saves each as its Auto-timed track. You can leave the page; it carries on after a restart. The list shows each song's result: saved (with how much was heard; open it to check), not found (paste those yourself), instrumental, or what went wrong. Lyrics found online are community-submitted; showing them is your call, as with any lyrics.

**How long it takes** depends on the server's processors: separating the singing from the music is the slow part, then listening for the words. On two fast processors a 3-minute song takes about 4 to 5 minutes; a small cloud server with shared processors can take two or three times that. The Auto-time box says how many processors ShowPilot has to work with, shows the time so far while it works, and afterwards how long each part took. **Listening: Faster** uses a smaller speech model that listens in under half the time but times fewer words exactly (the first switch downloads it, about 85 MB). Timing the same song again, with changed words, reuses the separated singing and what was heard, so it takes seconds.

**The engine** is an add-on: the first time, **Download the engine** fetches about 650 MB into ShowPilot's data folder (the vocal separator and a speech recogniser). It needs to reach npmjs.org, github.com and huggingface.co once; if a download stops, press it again and it carries on where it left off. It checks the disk first: it needs about 1.2 GB free while it installs (npm's download copies are deleted afterwards), and won't start without it. After that, everything runs on your server with nothing downloaded while a song is timed; songs aren't sent anywhere. **Remove the engine** deletes it and its saved work; lyrics you saved stay.

What it needs:

- The song's audio in ShowPilot (as for Listen on Phone), or reachable on the show player.
- **ffmpeg** on the ShowPilot server. The Windows and Mac installers and the Docker image include it.
- **Memory:** at least 2 GB on the ShowPilot server (separating the vocals takes about 1.5 GB while it runs). With 3 GB or more it uses a more accurate speech model; with 2–3 GB a lighter one (rougher timing). For a Proxmox container, raise its Memory. On Docker Desktop, raise the limit in **Settings → Resources**; on Windows with WSL, put `memory=4GB` under `[wsl2]` in the `.wslconfig` file in your user folder, run `wsl --shutdown` and start Docker Desktop again. Each step runs on its own and hands its memory back when done, and if memory still runs out, the timing stops with a message; ShowPilot keeps running.
- A regular 64-bit Linux, macOS or Windows install. ShowPilot's Docker image works too. An older Docker image, built on Alpine Linux, says it can't: pull the newest one.

How well it does depends on the song: a clear lead voice times well (in tests, most words within a third of a second of hand-made timing); choirs, heavy effects and fast rap are harder. It's English only for now.

## Download a track for xLights

Under **Tracks & preview**, every track has **Download**: it saves that track as an xLights timing file (`.xtiming`), with a layer of lines and a layer of words. Handy for an Auto-timed track: in xLights, import it into the song's sequence (**Import Timing Track**), then right-click the words layer and choose **Breakdown Words** to get the mouth shapes for singing faces.
