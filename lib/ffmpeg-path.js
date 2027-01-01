// Where ffmpeg is. The Windows and Mac installers put it next to their Node
// (<ShowPilot>\runtime\node.exe and <ShowPilot>\tools\ffmpeg\ffmpeg.exe;
// <ShowPilot>/runtime/bin/node and <ShowPilot>/tools/ffmpeg/ffmpeg) because
// the service has its own account and doesn't see programs installed for one
// person. Everywhere else: the PATH. FFMPEG_PATH / FFPROBE_PATH win.
'use strict';
const fs = require('fs');
const path = require('path');

function find(name, override) {
  if (override) return override;
  if (process.platform === 'win32') {
    const own = path.join(path.dirname(process.execPath), '..', 'tools', 'ffmpeg', name + '.exe');
    if (fs.existsSync(own)) return own;
  }
  if (fromInstaller()) {
    const own = path.join(path.dirname(process.execPath), '..', '..', 'tools', 'ffmpeg', name);
    if (fs.existsSync(own)) return own;
  }
  return name;
}

// Installed by ShowPilot-Setup.exe or ShowPilot.pkg, not by hand.
function fromInstaller() { return ['win32', 'darwin'].includes(process.platform) && process.env.SHOWPILOT_LAUNCHER === '1'; }
const INSTALLER_HINT = 'Download the newest ' + (process.platform === 'darwin' ? 'ShowPilot.pkg' : 'ShowPilot-Setup.exe') + ' and run it over this one: it includes everything ShowPilot needs, and your show and settings stay.';

function installHint() {
  if (process.env.SHOWPILOT_DOCKER || fs.existsSync('/.dockerenv')) return 'Update to the latest ShowPilot Docker image (it includes ffmpeg).';
  if (fromInstaller()) return INSTALLER_HINT;
  if (process.platform === 'win32') return 'Install ffmpeg (for example: winget install ffmpeg) and restart ShowPilot.';
  if (process.platform === 'darwin') return 'Install ffmpeg (brew install ffmpeg) and restart ShowPilot.';
  return 'Install ffmpeg (sudo apt-get install -y ffmpeg) and restart ShowPilot.';
}

module.exports = {
  FFMPEG: find('ffmpeg', process.env.FFMPEG_PATH),
  FFPROBE: find('ffprobe', process.env.FFPROBE_PATH),
  installHint, fromInstaller, INSTALLER_HINT,
};
