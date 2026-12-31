#!/usr/bin/env node
// The ShowPilot icon (windows/manager, mac/manager) against the installed
// service, on a throwaway Windows or Mac: starting, stopping, restarting, and
// who may do that. Makes two made-up accounts. Started by
// tests/windows-update.js --installed, as administrator / root.
//   node tests/service-manager.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (f, a, o) => { const r = spawnSync(f, a, { encoding: 'utf8', timeout: 200000, ...o }); return { code: r.status, out: ((r.stdout || '') + (r.stderr || '') + (r.error ? r.error.message : '')).trim() }; };
const PW = 'Sp!a1' + require('crypto').randomBytes(4).toString('hex');   // Windows asks a question about more than 14
const exe = WIN ? path.join(process.env.ProgramFiles, 'ShowPilot', 'manager', 'ShowPilotManager.exe') : '/Applications/ShowPilot.app/Contents/MacOS/ShowPilot';
const up = async () => { try { return (await fetch('http://127.0.0.1:3100/api/local-status')).ok; } catch (_) { return false; } };
async function status(kind) {
  let r;
  for (let i = 0; i < 60; i++) { r = sh(exe, ['--do', 'status']); if (r.out.startsWith(kind + ' |')) return r.out; await sleep(1000); }
  throw new Error('expected ' + kind + ', got ' + r.out);
}
function picture(name, file) {
  if (!fs.existsSync(file)) return console.log('(no picture of ' + name + ')');
  console.log('PICTURE ' + name + '\n' + fs.readFileSync(file).toString('base64').replace(/.{1,2000}/g, 'PIC:$&\n') + 'PICTURE END');
}
// Without PowerShell 7's module folders, which Windows' own PowerShell can't use.
const WIN_ENV = (more) => { const e = { ...process.env, ...more }; for (const k of Object.keys(e)) if (/^psmodulepath$/i.test(k)) delete e[k]; return e; };
// Runs the icon's program as one of the made-up people.
function as(user, verb) {
  if (!WIN) return sh('sudo', ['-u', user, '-H', exe, '--do', verb], { cwd: '/tmp' });
  const out = path.join(process.env.PUBLIC, user + '-out.txt');
  const r = sh('powershell.exe', ['-NoProfile', '-Command', `$c = New-Object System.Management.Automation.PSCredential('${user}', (ConvertTo-SecureString $env:SP_PW -AsPlainText -Force)); $p = Start-Process '${exe}' -ArgumentList '--do','${verb}' -Credential $c -WorkingDirectory $env:PUBLIC -RedirectStandardOutput '${out}' -Wait -PassThru; exit $p.ExitCode`], { env: WIN_ENV({ SP_PW: PW }) });
  return { code: r.code, out: ((fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '') + ' ' + r.out).trim() };
}
let failed = 0;   // carries on after a failure, so one run shows them all
const ok = (yes, what, why) => { if (yes) return console.log('✓', what); failed++; console.log('✗', what, why || ''); };
const did = (r, what) => ok(r.code === 0 && r.out.startsWith('done'), what, JSON.stringify(r));
const refused = (r, what) => ok(r.code !== 0 && /This needs an administrator/.test(r.out), what, JSON.stringify(r));

const undo = [];
process.on('exit', () => undo.forEach((f) => f()));

async function main() {
  console.log(await status('on'));
  assert(await up(), 'ShowPilot is not running');
  const yes = 'spowner', no = 'spguest';
  if (WIN) {
    for (const u of [yes, no]) { const r = sh('net.exe', ['user', u, PW, '/add']); assert.equal(r.code, 0, r.out); }
    const sid = (u) => sh('powershell.exe', ['-NoProfile', '-Command', `(New-Object System.Security.Principal.NTAccount('${u}')).Translate([System.Security.Principal.SecurityIdentifier]).Value`], { env: WIN_ENV() }).out;
    const mine = sh('powershell.exe', ['-NoProfile', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value']).out;
    const rights = () => sh('sc.exe', ['sdshow', 'ShowPilot']).out;
    assert(rights().includes(/-500$/.test(mine) ? ';;;LA)' : mine),   // LA: how Windows writes the built-in administrator
       'the installer did not let the person installing start and stop it: ' + rights());
    const g = sh(exe, ['--grant', sid(yes)]); assert.equal(g.code, 0, g.out);
    sh(exe, ['--grant', sid(yes)]);
    console.log(rights());
    assert.equal(rights().split(sid(yes)).length, 2, 'the right was added twice');
    assert(!new RegExp('\\(A;;[A-Z]*(DC|WD|WO|SD)[A-Z]*;;;' + sid(yes) + '\\)').test(rights()), 'too many rights');
    const run = sh('reg.exe', ['query', 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ShowPilotManager']); assert(run.out.includes('--signin'), run.out);
    const icons = () => (sh('tasklist.exe', ['/fi', 'imagename eq ShowPilotManager.exe']).out.match(/ShowPilotManager/g) || []).length;
    const start = () => spawn(exe, ['--signin'], { detached: true, stdio: 'ignore' }).unref();
    start(); await sleep(6000); start(); await sleep(4000);
    assert.equal(icons(), 1, 'icons running: ' + icons()); console.log('✓ one icon, however often it is started');
  } else {
    for (const [u, admin] of [[yes, true], [no, false]]) { const r = sh('sysadminctl', ['-addUser', u, '-password', PW, '-home', '/tmp', ...(admin ? ['-admin'] : [])]); console.log(r.out.split('\n').pop()); }
    // GitHub's Macs let every administrator use sudo without a password. Not
    // here, until the test is over: only the installer's own rule should count.
    if (fs.existsSync('/etc/sudoers.d/runner')) {
      const swap = (f, now) => { const was = fs.readFileSync(f); fs.writeFileSync(f, now); undo.push(() => fs.writeFileSync(f, was)); };
      swap('/etc/sudoers', 'Defaults env_reset\nroot ALL = (ALL) ALL\n%admin ALL = (ALL) ALL\n#includedir /private/etc/sudoers.d\n');
      for (const n of fs.readdirSync('/etc/sudoers.d')) if (n !== 'showpilot') swap('/etc/sudoers.d/' + n, '');
    }
    const free = sh('sudo', ['-u', yes, 'sudo', '-n', '/usr/bin/true']);
    if (free.code === 0) { console.log(sh('sudo', ['-l', '-U', yes]).out); console.log(sh('grep', ['-rnE', 'NOPASSWD|timestamp|authenticate|include', '/etc/sudoers', '/etc/sudoers.d']).out); console.log(sh('cat', ['/etc/pam.d/sudo', '/etc/pam.d/sudo_local']).out); console.log(sh('id', [yes]).out); }
    assert.notEqual(free.code, 0, 'the made-up administrator needs no password for anything, so this proves nothing');
    const f = fs.statSync('/Library/ShowPilot/manager/service'), d = fs.statSync('/Library/ShowPilot/manager'), s = fs.statSync('/etc/sudoers.d/showpilot');
    assert(f.uid === 0 && !(f.mode & 0o022) && d.uid === 0 && !(d.mode & 0o022) && s.uid === 0 && (s.mode & 0o777) === 0o440, 'permissions');
    assert.equal(sh('visudo', ['-c']).code, 0, 'sudo\'s own check');
    assert.notEqual(sh('sudo', ['-u', yes, 'sudo', '-n', '/Library/ShowPilot/manager/service', 'stop', 'x']).code, 0, 'more words were allowed');
    console.log('the icon is ' + (sh('pgrep', ['-fl', 'ShowPilot.app/Contents/MacOS/ShowPilot']).code === 0 ? '' : 'NOT ') + 'running after the install');
    console.log(sh(exe, ['--do', 'menu']).out);
  }
  refused(as(no, 'stop'), 'someone else can\'t stop it');
  ok(await up(), 'and it is still running');
  did(as(yes, 'stop'), 'stop, without a prompt');
  if (await up()) { ok(false, 'stopped'); sh(exe, ['--do', 'stop']); }
  console.log(await status('off'));
  if (WIN) { sh(exe, ['--shot', path.join(process.env.TEMP, 'off.png')]); picture('stopped', path.join(process.env.TEMP, 'off.png')); }
  refused(as(no, 'start'), 'someone else can\'t start it');
  did(as(yes, 'start'), 'start, without a prompt');
  if (failed) sh(exe, ['--do', 'start']);
  console.log(await status('on'));
  did(as(yes, 'restart'), 'restart, without a prompt');
  console.log(await status('on'));
  if (WIN) refused(as(yes, 'auto-off'), 'changing the service itself still takes an administrator');
  did(sh(exe, ['--do', 'auto-off']), 'don\'t start with this computer');
  assert(/auto=off/.test(await status('on')), 'it should keep running');
  did(sh(exe, ['--do', 'stop']), 'stop'); did(sh(exe, ['--do', 'start']), 'start by hand');
  assert(/auto=off/.test(await status('on')), 'starting it by hand turned "start with this computer" back on');
  did(sh(exe, ['--do', 'auto-on']), 'start with this computer again');
  assert(/auto=on/.test(await status('on')));
  if (WIN) {
    sh(exe, ['--shot', path.join(process.env.TEMP, 'on.png')]); picture('running', path.join(process.env.TEMP, 'on.png'));
    for (const u of [yes, no]) sh('net.exe', ['user', u, '/delete']);
  } else {
    const log = sh('sudo', ['-u', yes, 'sudo', '-n', '/Library/ShowPilot/manager/service', 'log']); assert(log.code === 0 && log.out.length > 100, 'the log'); console.log('✓ the log');
    for (const u of [yes, no]) sh('sysadminctl', ['-deleteUser', u]);
    const who = sh('stat', ['-f', '%Su', '/dev/console']).out, uid = sh('id', ['-u', who]).out;
    if (who !== 'root') {
      sh('pkill', ['-f', '^' + exe]); await sleep(1500);
      const me = (...a) => sh('launchctl', ['asuser', uid, 'sudo', '-u', who, ...a]);
      console.log(me('open', '-a', '/Applications/ShowPilot.app', '--args', '--signin', '--show-menu').out); await sleep(9000);
      console.log(me('screencapture', '-x', '/tmp/sp-menu.png').out);
      sh('sips', ['-Z', '1600', '-s', 'format', 'jpeg', '-s', 'formatOptions', '60', '/tmp/sp-menu.png', '--out', '/tmp/sp-menu.jpg']); picture('menu', '/tmp/sp-menu.jpg');
      sh('pkill', ['-f', '^' + exe]);
    }
  }
  if (failed) throw new Error('THE ICON: ' + failed + ' failed');
  console.log('THE ICON: ALL PASSED');
}
main().catch((e) => { console.error(e.stack); process.exit(1); });
