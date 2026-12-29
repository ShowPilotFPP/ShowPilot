#!/bin/bash
# Removes ShowPilot. The show's data stays in
# /Library/Application Support/ShowPilot in case ShowPilot is installed again.
#   sudo "/Library/ShowPilot/Uninstall ShowPilot.command" --yes
if [ "$1" != --yes ]; then
  echo 'This removes ShowPilot from this Mac. Your show and settings are kept.'
  read -r -p 'Remove ShowPilot? (y/n) ' a; [ "$a" = y ] || [ "$a" = Y ] || exit 0
fi
if [ "$(id -u)" != 0 ]; then echo 'Your Mac password is needed (nothing shows as you type).'; exec sudo "$0" --yes; fi
# The icon in the menu bar, for everyone signed in.
for u in $(ps -axo uid,command | awk '/\/Applications\/ShowPilot.app\/Contents\/MacOS\/ShowPilot/ && !/awk/ { print $1 }' | sort -u); do launchctl bootout "gui/$u/dev.showpilot.manager" 2>/dev/null; done
pkill -f '^/Applications/ShowPilot.app/Contents/MacOS/ShowPilot' 2>/dev/null
launchctl bootout system/dev.showpilot.server 2>/dev/null
for _ in $(seq 60); do launchctl print system/dev.showpilot.server >/dev/null 2>&1 || break; sleep 0.5; done
launchctl enable system/dev.showpilot.server 2>/dev/null   # forget "don't start with this Mac"
rm -f /Library/LaunchDaemons/dev.showpilot.server.plist /Library/LaunchAgents/dev.showpilot.manager.plist /etc/sudoers.d/showpilot
/usr/libexec/ApplicationFirewall/socketfilterfw --remove /Library/ShowPilot/runtime/bin/node >/dev/null 2>&1
for d in /Library/ShowPilot/versions/*; do if [ -L "$d/data" ]; then rm "$d/data"; fi; done
rm -rf /Applications/ShowPilot.app
pkgutil --forget dev.showpilot.server >/dev/null 2>&1
echo "ShowPilot was removed. Your show's data is still in /Library/Application Support/ShowPilot; delete that folder if you don't need it."
rm -rf /Library/ShowPilot
exit 0
