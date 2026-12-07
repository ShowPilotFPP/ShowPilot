# showpilot.dev site (on the Demo LXC)

- `server.js`: the static file server for showpilot.dev, under pm2 as
  `showpilot-marketing` on port 8080 (replaced nginx). Serves
  `/var/www/showpilot-marketing`; `/convert` is `convert.html`.
- `app/`: the ShowPilot app's pages (`/app/`, `/app/support/`,
  `/app/privacy/`), the URLs App Store Connect and Google Play use. Source of
  truth is `website/` in the ShowPilot-Mobile-Apps repo; copied here so the
  LXC can pull them.

Update the app pages on the LXC:

    curl -fsSL https://codeload.github.com/ShowPilotFPP/ShowPilot/tar.gz/refs/heads/claude/sync-handoff \
      | tar -xz -C /var/www/showpilot-marketing --strip-components=3 ShowPilot-claude-sync-handoff/tools/showpilot-site/app

`index.html` and `convert.html` live only on the LXC for now.
