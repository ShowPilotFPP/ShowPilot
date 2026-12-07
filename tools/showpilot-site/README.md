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
      | tar -xz -C /var/www/showpilot-marketing --strip-components=3 --wildcards '*/tools/showpilot-site/app/*'

`index.html` and `convert.html` live only on the LXC for now. To add the app
link (nav and footer), the app section and the trademark lines to the home
page, run `patch-home.js` (section text is in `app-section.html`). It's safe to
run again and keeps `index.html.before-app` as a backup the first time:

    mkdir -p /opt/showpilot-site && curl -fsSL https://codeload.github.com/ShowPilotFPP/ShowPilot/tar.gz/refs/heads/claude/sync-handoff \
      | tar -xz -C /opt/showpilot-site --strip-components=3 --wildcards '*/tools/showpilot-site/*' \
      && node /opt/showpilot-site/patch-home.js
