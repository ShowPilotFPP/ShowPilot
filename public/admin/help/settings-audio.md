# Settings › Audio

Everything about **Listen on Phone**, ShowPilot's built-in way for viewers to hear your show through their phones. For the whole picture, from syncing songs to fixing timing, see [Phone audio, start to finish](help:phone-audio).

> **Tip:** If this page only shows **Phone audio is off for this show**, the server's host has switched phone audio off for your show. Viewers won't see a Listen button. Everything else in ShowPilot works as usual.

## Audio enabled

The master switch for ShowPilot's phone audio. Leave it on to let viewers listen on their phones.

Turn it off if you send audio another way (an FM transmitter, a separate phone-audio service, Icecast) and don't want ShowPilot involved at all. With it off:

- the Listen button disappears from your viewer page,
- ShowPilot stops serving audio,
- your show player stops uploading songs to ShowPilot, which saves disk space and makes syncing faster.

The other settings on this page have no effect while it's off.

## Listen-on-Phone player

### Let listeners adjust audio timing

Adds a small timing button to the phone player. Phones can't measure the delay of Bluetooth speakers or car stereos, so a listener using one can shift the sound earlier or later until it lines up with the lights. Each listener's adjustment is saved on their own phone and applies after the page reloads.

### Slider range

How far listeners can move the timing slider, in milliseconds. Negative values play the audio later (for "the music is early"); positive values play it earlier (for "the music is late"). The default is **−500 to +1000**. You can allow from −2000 up to +3000.

> **Tip:** Car stereos and Bluetooth speakers usually make audio late, so most listeners need the positive side. Keep the range tight enough that the slider is easy to use.

### Show a tip in the timing sheet

Adds a hint in the timing sheet: play the show on a second phone's speaker and adjust until the two sound together. For step-by-step help right on the viewer page, add the **Audio Sync Help** block to your template in the Visual Designer.

## Most phones listening at once

Sets how many phones can listen at the same time. **0** means no limit, which is the default.

Every server has a point where too many phones slow it down for everyone. With a limit, the people already listening are protected. New listeners see "Lots of people are listening right now" and the music starts by itself as soon as there's room. A phone that was listening in the last 2 minutes always gets back in, so a locked screen or a lost signal doesn't cost anyone their place. Signed-in admins aren't counted or turned away.

## Faster music on phones

Two ways to get music to phones sooner and with less data. The Virtual Show uses them too. Both are off until you turn them on, and turning one off takes phones back to how it was within seconds.

- **Quick start:** someone who starts listening mid-song normally waits until the whole rest of the song is there. With this on, they hear it as soon as the first few seconds of music are there, and the rest downloads while it plays. The sound is the same. The page also gets its timing ready before anyone taps Listen, so the music starts sooner after the tap. On some Bluetooth speakers you may hear it shift slightly in the first few seconds, while it lines up with the show.
- **Smaller songs:** makes a copy of each song in a newer format (Opus, 128 kbps), usually about a third smaller, and sends that to phones that can play it. ShowPilot works through the songs you already have in the background, and does new ones as they come in. A little detail is lost, which is usually hard to hear. Phones that can't play the copies, and songs without one (because they're small already, for example), get the song as it is.

With **Quick start** on, a phone also keeps the songs it has heard, so one that comes around again isn't downloaded again (for up to 30 days, or until the phone needs the space).

**If your show is behind Cloudflare:** with Quick start on, every phone asks for the same pieces of a song, so Cloudflare can keep them and hand them out itself. Your internet connection then sends each piece about once, not once per phone. It normally does this by itself. If you have a rule that bypasses the cache for your whole site, add one for the songs:

1. In Cloudflare, open your domain, then **Caching → Cache Rules → Create rule**.
2. Choose **Edit expression** and paste this, with your own address in place of `show.example.com`:
   `(http.host eq "show.example.com" and starts_with(http.request.uri.path, "/api/audio-stream/") and http.request.uri.query contains "fix=1")`
3. Set it to **Eligible for cache**, leave the rest as it is, and put the rule last in the list.

Cloudflare's terms let them limit sites that send a lot of audio through their cache without a paid media plan. If you'd rather not have songs kept there, make a rule with the same expression set to **Bypass cache**. Everything works the same without it.

To see what a phone gets, open your viewer page with `?debug=1` at the end of the address and start listening. The **song file** line at the top says Opus (smaller) or MP3, how much was downloaded, and how long the first part took.

**Your songs are never changed.** The copies are kept apart from them, and need about two thirds as much disk space as the songs do. **Turn off and delete the copies** removes them all. Copies aren't in the backup made before an update, because they can always be made again.

## Audio distance gate

Only lets people listen if they're near your show. Recommended if you play licensed or copyrighted music without streaming rights. You can leave it off for original music, or music you have rights to stream.

- **Restrict audio playback to listeners within radius** turns it on.
- **Audio radius (miles)** is how close a listener has to be. It's usually smaller than the radius used for voting and requests.

When a viewer taps the Listen button, their phone does a fresh location check, so an old or faked location doesn't get through. Location is checked again every 15 minutes while they listen, so someone who drives away is cut off.

> **Admins:** with **Signed-in admins skip location checks** on in [Interaction Safeguards](help:settings-safeguards#gps-proximity-check), a phone that's signed in to the admin skips this limit, so you can listen from anywhere. Everyone else is still checked.

> **Important:** The gate measures distance from your show's location, which you set in [Interaction Safeguards](help:settings-safeguards). Set that first, or the gate can't work.

## Audio sync offset

Moves the audio for **every** listener, in milliseconds, so you can match it to your speakers and lights. The change applies from the next song.

- Phones sound **ahead** of the lights: use a **positive** value (delays the audio).
- Phones sound **behind** the lights: use a **negative** value.
- The **−/+** button flips the sign.

> **Careful:** This affects everyone. If only one person is off, it's usually their own Bluetooth or car audio, and the listener timing button above is the right fix.

## Audio daemon

The **Daemon port** is where ShowPilot reaches the audio helper the FPP plugin runs on your show player. That helper reports exactly where each song is, many times a second, which is what keeps phones in sync. The default is **8090**. Only change it if you changed the port in the plugin too; the two must match.

**Only use the audio port** keeps ShowPilot off your show player's web server (port 80), for a show player behind a firewall that only lets ShowPilot through on the audio port. The music then comes from the audio port, and the plugin (0.14.51 or newer) sends the Virtual Show's files itself. Tools that need the web server, such as Normalize, are off while it's on.

## External audio access

Listeners on cellular data, or anywhere off your home network, can't reach your ShowPilot by its local address. Their players get the music from your **Public web address**, set in [Settings › General](help:settings-general#public-web-address), while people on your own network still use the faster direct path.
