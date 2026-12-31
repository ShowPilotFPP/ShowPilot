# Virtual Show

The virtual show is a page that draws your props and plays your real sequences on them, in time with the music. It's for people who can't make it out to the show. It's a test version for now.

It's a page of its own. Nothing is added to your viewer page; link to it from there, or from anywhere else, if you want to.

## Setting it up

1. **Get the layout.** ShowPilot asks the show player for the positions of your pixels. The show player has them if you've uploaded from xLights with FPP Connect and **Models** ticked. Under **Which props to draw**, untick what visitors shouldn't see, such as lights inside the house. Each tick shows in the preview right away. To clean up a long list, type part of a name in **Find a prop** or pick a group (props are grouped by their name, such as all the "Candy Cane" ones), then press **Show all listed** or **Hide all listed**. The filters show only the shown, the hidden, or the props drawn lighter.
2. **Add songs.** Add one song to try it, or **Add the rest**. Songs are only added while nothing is playing. Sequences over 20 minutes are left out of **Add the rest**. The buttons above the list show how many songs are ready, not added yet, missing props, out of date or in error; press one to list only those.
3. **Choose who can watch.** Off (only you, while signed in), people with the private link, or anyone.

**Faster: upload your sequences.** Drop .fseq files from your xLights show folder on the Songs card, or press **Choose files**. They're full files, so no props go missing, and they go as fast as your network allows; render a batch in xLights and drop them all at once. Each file is matched to a song by its name (Alpha.fseq is the song Alpha). Big files go up in pieces, so a tunnel doesn't refuse them, and an upload that stops picks up where it stopped when you try again. An uploaded song says **uploaded**; it isn't compared with the show player's copy, so upload it again after you change it. Each file gets a row under the drop zone that says where it is: waiting, uploading (with how far), waiting its turn, being added to the Virtual Show, then **Ready ✓**, or what went wrong. The heading counts how many are done, so a big batch never looks stuck. **Clear the list** tidies it once they're done.

**Copying from the show player** goes as fast as your network allows while nothing plays, and slows to 1 MB a second as soon as a song starts, even halfway through a copy, so the show always comes first.

The show player doesn't need every light in its sequence files. If your FPPs each have only their own lights (one of the **sparse** types in FPP Connect), ShowPilot takes what's missing from the show's other FPPs. Upload a changed sequence to all of them, because an older version isn't used. A song whose props have no lights in any of the files says **Missing props**, and the page tells you how many there are. Controllers that play from their own SD card, such as Falcons, can't give their part back; for those, upload the sequence to the show player as a **full** file (FSEQ v2, not sparse) in FPP Connect, then press **Add again**.

**Big matrices are drawn lighter.** The virtual show sends at most 80,000 colors a picture so phones keep up. When your props have more lights than that, the biggest ones (usually video matrices) are **drawn lighter**: every light is still drawn, but each block of 2×2 or 3×3 lights shares one color, blended between blocks. They're marked **Drawn lighter** in the prop list. Only a single prop with more than 60,000 lights is left out.

**Only the audio port?** If a firewall lets ShowPilot reach your show player only on the plugin's audio port (8090), ShowPilot notices and has the plugin send the files itself. To keep ShowPilot off the show player's web server (port 80) altogether, turn on **Only use the audio port** under **Settings → Audio**. Tools that need that web server, such as Normalize, are off while it's on.

**ShowPilot on a rented server, or anywhere else that isn't your home?** It can't reach your show player there, so your show player connects to it and sends the files itself. You don't have to set anything up: update the ShowPilot plugin to 0.14.51 or newer, and within a minute or two the page says so and **Get the layout** works. It sends slowly on purpose (about 1 MB a second, and a quarter of that while a song plays), so a long song can take a few minutes. A small server needs room for it: keep at least 1 GB of disk space free.

Press **Get the layout again** when you move or add props. ShowPilot also checks the show player every few minutes: when the layout there changed, the page says so, and when a song's sequence changed there, that song says **Out of date**. **Update out of date** adds all of those again. **Add all songs again** does every song in one go: it copies them again one after the other, while nothing is playing, and the copies you have keep working until the new ones are in.

The preview stays in sight while you scroll, so you can see what a setting does as you change it. On a wide screen the page uses the whole width, with a bigger preview.

**Copy link** copies the link to the virtual show. It also works when you opened the admin page over http:// at a network address.

## What people see

With the show on, they see the song that's playing now, live. **Let people pick a song when they like** also lets them play any song that's ready. Drag to look around, pinch or scroll to zoom.

**The starting view:** drag and zoom the preview to how the show should open, then press **Start from this view**. The round target button at the bottom of the show brings people back to it. **Back to straight on** undoes it.

**Walking around:** press an arrow key, or the walking button. Up and down walk, left and right turn, **A** and **D** step sideways, Shift goes faster, and dragging looks around. On a phone, move with the round pad. Esc or the reset button goes back to the normal view. People can go anywhere on the property but not through the house. If your 3D house comes with its yard, the edges of that yard are the property lines; otherwise it's an area around the house. There's no walking with **My photo**, since a photo is flat.

## After the show

Do your lights stay on after the last song, showing one still scene until bedtime? Under **Between shows**, at **After the show**, pick that sequence from the list of files on your show player. It doesn't have to be one of your ShowPilot songs and doesn't need music.

The virtual show keeps following your show player when viewer control goes off, so people see your last song to its end, then this sequence on repeat for as long as the player runs it. When the player stops, the virtual lights go off too, until something plays again (unless you picked a sequence for when nothing is playing). If ShowPilot restarts in the meantime, the props glow softly instead, as they do between songs.

Pick it again with **Add again** after you change the sequence.

## When nothing is playing

While your show player is stopped, the props glow softly. To show one of your own sequences instead, pick it under **When nothing is playing**. It plays on repeat, without sound, day and night until the show starts, also after the after-show sequence has ended. It can be the same sequence as **After the show**. Your real lights aren't affected.

**On a phone:** hold it sideways to see the whole show. The page goes full screen by itself where the browser allows it, and the control bar hides after a few seconds. Tap the picture to bring it back.

## Lyrics

When lyrics are turned on for your show (the **Lyrics** page) and a song has them, an **Aa** button appears in the control bar. They start off; each person turns them on, and their device remembers it. The line being sung is big, each word lights up as it's sung, and the next line waits underneath. During long breaks they fade away.

Under **Lyrics**, choose where they show: **In the sky**, clear of your lights, or **Above the controls**, like subtitles. With a phone held sideways there's room for one line only.

## The music

The lights follow the sound, so they stay in time. There's no download button and the file is sent scrambled, but someone determined can always record what they hear.

The distance limit for phone audio doesn't apply to this page, because its viewers aren't at the show. Make sure your music license covers that before making it public.

## Your house

Under **House**, pick what stands behind your lights:

- **A plain house**, sized to your roof lights. This is what you get to begin with.
- **My 3D model**: your real house. Drop the file in, or choose it. GLB works best; glTF, OBJ, FBX, DAE, USDZ, PLY, STL and ZIP files work too. An OBJ is only the shape: choose its MTL file and pictures along with it, or a ZIP with all of them. If something was missing, **Add the missing files** adds just those. If there's more than one model in a ZIP, you're asked which one is the house.
- **My photo**: a picture of the front of your house. Use the same one as your xLights background and line it up with the sliders.
- **No house**.

### Ground and background

Every show starts with plain ground and a starry sky. Choose what fits yours:

- **Ground**: plain, snow or grass. If your 3D house comes with its own yard, that yard is drawn on top.
- **Background**: a starry sky, a moon and pine trees, or **My picture**. A wide picture works best, with the horizon along its bottom edge. **Brightness** makes a daytime picture dark enough for a night show.

Neither is there with **My photo**: the photo is the whole scene.

### Getting a 3D model of your house

- **From xLights**: if your layout already has a 3D house in it, press **Use the house from xLights**. It comes from the show player, so upload once with FPP Connect and **Models** ticked first. It lands where it is in xLights.
- **With your phone**: a 3D scanning app can build one from photos you take while walking along the front of the house. Do it in daylight, then export it as GLB or glTF.
- **Drawn**: from a 3D drawing program, exported in one of the formats above.

### Lining it up

The house in the model is made as wide as your lights and stood on the ground. A yard or driveway that comes with it is left out of the measuring. If it faces the wrong way, use **Turn a quarter**, then the controls for the rest. If it's lying on its back, there's a button for that.

**Size** has **Overall** and, on top of that, **Width**, **Height** and **Depth**, for a house that comes out the right width but too tall, say. Every control has a number box: type a value, use − and +, or click the control and use the arrow keys or the mouse wheel. Hold Shift for steps ten times as big. **Fit to my lights** puts the size and position back to the automatic fit; **Start over** also undoes the turn and the props you placed.

Roof and wall lights are moved to the edge of the model's roof and onto its walls by themselves. A roof line drawn straight in xLights bends with the roof: along the eave, out around a porch or a garage that sticks out, and back.

### Lights in the wrong place?

Pick the prop, press **Click to place**, and click on the house in the preview. For a roof line, click its left end, every corner, and its right end, then **Done**; the lights follow as you go, and **Undo last** takes back a click. Anything else takes one click. Dragging still turns the view, so you can look from the side first. The prop stays on that spot of the house, even if you move the house later. Press the prop's name under **Placed by you** to put it back.

If lights catch on a tree or bush in front of the house, turn off **Put the house lights on the model's surface**.

Big models are cut down to about 220,000 triangles so phones can draw them. The work is done in your browser and the original file isn't kept.

## Moving heads

The show player knows where your moving heads hang, but not which channels turn them or set their color. Your xLights layout does. Open **Moving heads**, press **Choose file** and pick **xlights_rgbeffects.xml** from your xLights show folder. The file is read in your browser, and only the moving heads' settings are taken from it. Then press **Add all songs again**. Do both again after you change a moving head in xLights.

The beams follow pan, tilt, dimmer, shutter and color. Gobos, prisms, zoom, focus and strobing aren't drawn.

If a song says **No lights for** a moving head, none of your FPPs has its channels. A head without a controller in xLights is one example. Upload that sequence in full to the show player, then add the song again.

## Props the wrong size?

An xLights picture isn't to scale, so a big tree can come out twice its real height next to a candy cane. Under **How tall are they really?**, type the height in feet of the ones that look wrong. Props with the same name and a number (Tree 1, Tree 2) share one box, and a star on top counts with its tree. Empty the box to go back to the xLights size, which is the gray number.

Feet are measured against your house: from the size of your 3D model, or from the edge of the roof when the model has no usable scale. A 3D layout keeps its own sizes, so there are no boxes for it.

## Pixel sizes

Normally each prop is drawn at its **Pixel Size** from xLights, so a flood set to 100 is big and a seed pixel small. Change it in xLights, upload with **Models** ticked and press **Get the layout again**. **Bigger or smaller** changes all of them together; **Automatic** works the size out from the distance between pixels instead.

A flat xLights layout is stood up into a yard: props lower on your xLights picture come nearer. A 3D layout is used as it is.

Matrices over 25,000 pixels aren't drawn, and all props together can have up to 80,000; past that, the largest are left out. A matrix over 20,000 pixels changes a little less often than the rest, because it's a lot to download: two of them can double what each visitor's device loads. If your visitors' connections or your upload speed can't keep up, make the matrix smaller in xLights.
