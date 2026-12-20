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
