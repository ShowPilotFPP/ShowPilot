# Virtual Show

The virtual show is a page that draws your props and plays your real sequences on them, in time with the music. It's for people who can't make it out to the show. It's a test version for now.

It's a page of its own. Nothing is added to your viewer page; link to it from there, or from anywhere else, if you want to.

## Setting it up

1. **Get the layout.** ShowPilot asks the show player for the positions of your pixels. The show player has them if you've uploaded from xLights with FPP Connect and **Models** ticked. Untick props visitors shouldn't see, such as lights inside the house.
2. **Add songs.** Add one song to try it, or **Add all songs**. All songs are only added while nothing is playing. Sequences over 20 minutes are left out of **Add all songs**.
3. **Choose who can watch.** Off (only you, while signed in), people with the private link, or anyone.

Press **Get the layout again** when you move or add props. If channels changed, the songs need adding again. Also add a song again after you change its sequence.

## What people see

With the show on, they see the song that's playing now, live. **Let people pick a song when they like** also lets them play any song that's ready. Drag to look around, pinch or scroll to zoom.

## The music

The lights follow the sound, so they stay in time. There's no download button and the file is sent scrambled, but someone determined can always record what they hear.

The distance limit for phone audio doesn't apply to this page, because its viewers aren't at the show. Make sure your music license covers that before making it public.

## Your house

Under **House**, pick what stands behind your lights:

- **A plain house**, sized to your roof lights. This is what you get to begin with.
- **My 3D model**: your real house. Drop the file in, or choose it. GLB works best; glTF, OBJ, FBX, DAE, USDZ, PLY, STL and ZIP files work too. An OBJ needs its MTL and picture files chosen along with it, or a ZIP with all of them.
- **My photo**: a picture of the front of your house. Use the same one as your xLights background and line it up with the sliders.
- **No house**.

### Getting a 3D model of your house

- **From xLights**: if your layout already has a 3D house in it, press **Use the house from xLights**. It comes from the show player, so upload once with FPP Connect and **Models** ticked first. It lands where it is in xLights.
- **With your phone**: a 3D scanning app can build one from photos you take while walking along the front of the house. Do it in daylight, then export it as GLB or glTF.
- **Drawn**: from a 3D drawing program, exported in one of the formats above.

### Lining it up

The model is made as wide as your roof lights and stood on the ground. If it faces the wrong way, use **Turn a quarter**, then the sliders for the rest. If it's lying on its back, there's a button for that. A scan that has the yard or driveway in it comes out too small: raise **Size** and bring it **forward**.

Roof and wall lights are moved to the edge of the model's roof and onto its walls. **Height of the roof lights** adjusts that. If the lights catch on a tree or bush in front of the house, turn off **Put the house lights on the model's surface**.

Big models are cut down to about 220,000 triangles so phones can draw them. The work is done in your browser and the original file isn't kept.

## Pixel sizes

Normally each prop is drawn at its **Pixel Size** from xLights, so a flood set to 100 is big and a seed pixel small. Change it in xLights, upload with **Models** ticked and press **Get the layout again**. **Bigger or smaller** changes all of them together; **Automatic** works the size out from the distance between pixels instead.

A flat xLights layout is stood up into a yard: props lower on your xLights picture come nearer. A 3D layout is used as it is.

Very large matrices (over 20,000 pixels) aren't drawn.
