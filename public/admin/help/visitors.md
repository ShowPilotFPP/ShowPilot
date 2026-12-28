# Visitors

See who has been using your viewer page and stop anyone who spams it. You can block a phone, an internet address (IP), or both, and an automatic spam guard catches the worst of it for you.

## The visitor list

Each phone gets a **visitor ID** (like `74FDD43E`) the first time it opens your page. It stays the same when the page is reloaded, and clearing cookies doesn't change it either, because the page keeps its own copy.

For each visitor you see its IP address, when it was last seen, and what it did: votes, requests, messages, button presses and so on, with the last song or message. Pick a time range at the top, or type an ID, IP, song or message in the search box. **Only visitors who did something** hides phones that only looked at the page.

- **The flag** next to an IP address is the country it's in. Point at it for the name. Home network addresses have no flag.
- **N visitors share this IP** means several phones used the same address lately. That's normal on a phone carrier, a school or a business network.
- **N turned away** counts actions that were refused because the visitor is blocked.
- **Activity** lists that visitor's last 100 actions, with times.
- **Remove** takes a visitor off the list. A block on it stays, and if it comes back it shows up again.

## Where visitors come from

Above the list there's a button for each country, busiest first, with how many visitors and actions (votes, requests, messages and so on) came from it. Press one to list only that country's visitors, and press it again to list everyone. **Unknown** is home network addresses and any address without a known country. You can also type a country in the search box.

The country is looked up in a list that comes with ShowPilot, so your visitors' addresses aren't sent anywhere. It's a good guess, not proof: someone using a VPN shows the VPN's country, and now and then a network is listed under the wrong one.

## Blocking someone

Press **Block…** next to a visitor, then choose:

- **Block:** this visitor ID, this IP, or both. A visitor ID only stops that phone. An IP stops every phone on that address.
- **How long:** **1 hour**, **Until 6 AM** (the rest of tonight), or **Forever**.
- **What it blocks:** **Actions only** keeps the page and the audio working but turns away votes, requests, messages and button presses. **Whole page** also stops the page and its audio.

A blocked visitor just sees your page's usual "that didn't work" message (or **That isn't available right now.**). They aren't told they're blocked. With **Whole page** their page goes dark within a few seconds, even if it's already open, and shows a plain page saying it isn't available.

> **Tip:** The browser you're signed in to the admin with is never blocked. To try a block on yourself, use another browser or a private window.

> **Careful:** Blocking an IP can block innocent viewers who share it. Start with the visitor ID; use the IP only if the person keeps coming back with new IDs.

## Blocked

Everyone blocked right now, how long for, and how many times they were turned away. **Unblock** lifts a block straight away; a page that went dark comes back on its own within a few seconds. Blocks that ended in the last day stay listed, greyed out.

**Block an IP address or range** blocks an address you already know, like `203.0.113.7`, or a range like `203.0.113.0/24`. Ranges wider than `/16` aren't allowed, and you can't block your own address.

## Spam guard

When a visitor sends far more actions than a person would, the spam guard blocks its actions for a while. By default that's **more than 30 actions in 120 seconds**, blocked for **30 minutes**. Tap races don't count, since tapping fast is the point, and neither do removed requests (they have their own limit). Auto-blocks show in the lists above as **Auto-blocked**, and you can unblock them there.

**Also block an IP that shows up as many different visitors** catches someone clearing their phone or running a script to look like many phones. It's off by default, because a whole school or phone carrier can put many real people behind one address. If you turn it on, keep the number generous.

> **Tip:** If the page warns that every visitor shows the same or a local IP, the real addresses aren't reaching ShowPilot (usually a reverse proxy). IP blocks would then block everyone, so use visitor ID blocks.
