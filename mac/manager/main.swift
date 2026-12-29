// ShowPilot.app: the ShowPilot icon in the menu bar. Shows whether ShowPilot
// is running, opens the admin page, and starts, stops and restarts the
// background service (dev.showpilot.server.plist). Quitting it never stops
// ShowPilot. Built by mac/build.sh.
//
//   (opened from Applications)  the icon, and the admin page
//   --signin                    only the icon (LaunchAgent, at sign-in)
//   --do <verb>                 start | stop | restart | auto-on | auto-off | status | menu
//   --show-menu                 opens its own menu (tests)
import AppKit

let label = "dev.showpilot.server"
let helper = "/Library/ShowPilot/manager/service"
let base = "http://127.0.0.1:3100"

@discardableResult
func run(_ path: String, _ args: [String]) -> (code: Int32, out: Data) {
  let p = Process(), pipe = Pipe()
  p.executableURL = URL(fileURLWithPath: path); p.arguments = args
  p.standardOutput = pipe; p.standardError = pipe; p.standardInput = FileHandle.nullDevice
  do { try p.run() } catch { return (127, Data(error.localizedDescription.utf8)) }
  let out = pipe.fileHandleForReading.readDataToEndOfFile()
  p.waitUntilExit()
  return (p.terminationStatus, out)
}
func text(_ d: Data) -> String { String(decoding: d, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines) }

// ---- How ShowPilot is doing ---------------------------------------
struct Health: Decodable { var version: String?; var playing: String?; var tunnel: String?; var addresses: [String]? }   // lib/local-status.js

func askHealth() -> Health? {
  var q = URLRequest(url: URL(string: base + "/api/local-status")!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
  q.httpShouldHandleCookies = false
  var found: Health?
  let wait = DispatchSemaphore(value: 0)
  URLSession.shared.dataTask(with: q) { data, response, _ in
    if let r = response as? HTTPURLResponse {
      if r.statusCode == 200, let d = data { found = try? JSONDecoder().decode(Health.self, from: d) }
      else if r.statusCode == 404 { found = Health() }   // a version from before this icon
    }
    wait.signal()
  }.resume()
  wait.wait()
  return found
}

struct Now { var kind = "wait", title = "", detail: [String] = [], loaded = false, installed = true, auto = true, health: Health? }
var silentSince: Date?   // only used from `work`

func look() -> Now {
  var n = Now()
  n.installed = FileManager.default.fileExists(atPath: "/Library/LaunchDaemons/\(label).plist")
  n.loaded = run("/bin/launchctl", ["print", "system/\(label)"]).code == 0
  n.auto = text(run("/bin/launchctl", ["print-disabled", "system"]).out).range(of: "\"\(label)\" => (disabled|true)", options: .regularExpression) == nil
  if n.loaded { n.health = askHealth() }
  if !n.loaded || n.health != nil { silentSince = nil } else if silentSince == nil { silentSince = Date() }
  if !n.installed { n.kind = "bad"; n.title = "ShowPilot isn’t installed"; n.detail = ["Run the ShowPilot installer again."] }
  else if !n.loaded { n.kind = "off"; n.title = "ShowPilot is stopped"; n.detail = ["Your visitor page and phone audio are off."] }
  else if let h = n.health {
    n.kind = "on"; n.title = "ShowPilot is running"
    if let v = h.version { n.detail.append("Version " + v) }
    if let p = h.playing, !p.isEmpty { n.detail.append("Playing " + p) }
    if h.tunnel == "connected" { n.detail.append("Tunnel connected") } else if h.tunnel == "connecting" { n.detail.append("Tunnel connecting") }
  }
  else if let s = silentSince, Date().timeIntervalSince(s) > 150 { n.kind = "bad"; n.title = "ShowPilot isn’t answering"; n.detail = ["Try Restart. If it stays like this, look in the log."] }
  else { n.title = "ShowPilot is starting…"; n.detail = ["This can take a minute, longer right after an update."] }
  return n
}

// ---- Starting and stopping ----------------------------------------
// "" when it worked, nil when the person said no, else what went wrong.
func act(_ verb: String, mayAsk: Bool) -> String? {
  if getuid() == 0 { let r = run(helper, [verb]); return r.code == 0 ? "" : text(r.out) }
  // Allowed without a password? (scripts/postinstall: the Mac's administrators)
  if run("/usr/bin/sudo", ["-n", "-l", helper, verb]).code == 0 {
    let r = run("/usr/bin/sudo", ["-n", helper, verb])
    return r.code == 0 ? "" : (text(r.out).isEmpty ? "It didn’t work. The log may say why." : text(r.out))
  }
  if !mayAsk { return "This needs an administrator." }
  let r = run("/usr/bin/osascript", ["-e", "do shell script \"\(helper) \(verb)\" with prompt \"ShowPilot needs an administrator’s password for this.\" with administrator privileges"])
  if r.code == 0 { return "" }
  return text(r.out).contains("-128") ? nil : text(r.out)
}

func say(_ title: String, _ info: String, _ buttons: [String] = ["OK"]) -> Bool {
  let a = NSAlert(); a.messageText = title; a.informativeText = info
  buttons.forEach { a.addButton(withTitle: $0) }
  NSApp.activate(ignoringOtherApps: true)
  return a.runModal() == .alertFirstButtonReturn
}

final class Manager: NSObject, NSApplicationDelegate, NSMenuDelegate {
  let quiet: Bool
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  let menu = NSMenu()
  let work = DispatchQueue(label: "showpilot.manager")
  var now = Now(), busy: String?, looking = false
  init(quiet: Bool) { self.quiet = quiet }

  func applicationDidFinishLaunching(_ note: Notification) {
    menu.delegate = self; menu.autoenablesItems = false
    item.menu = menu
    now.title = "ShowPilot"; draw(now)
    let t = Timer(timeInterval: 3, repeats: true) { [weak self] _ in self?.refresh() }
    RunLoop.main.add(t, forMode: .common)
    refresh { if !self.quiet { self.opened() } }
    if CommandLine.arguments.contains("--show-menu") { DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.item.button?.performClick(nil) } }
  }
  // Opened again from Applications, the Dock or Spotlight.
  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool { refresh { self.opened() }; return false }
  func opened() {
    if now.kind == "on" { return openAdmin() }
    if now.kind == "off", busy == nil {
      if say("ShowPilot is stopped", "Start it now?", ["Start ShowPilot", "Not now"]) { perform("start", then: openWhenUp) }
      return
    }
    if now.kind == "wait" { openWhenUp() } else { _ = say(now.title, now.detail.joined(separator: "\n")) }
  }
  func openWhenUp() {
    work.async {
      for _ in 0..<90 { if askHealth() != nil { DispatchQueue.main.async { self.openAdmin() }; return }; Thread.sleep(forTimeInterval: 1) }
    }
  }

  func refresh(_ then: (() -> Void)? = nil) {
    if looking && then == nil { return }
    looking = true
    work.async {
      let n = look()
      DispatchQueue.main.async { self.looking = false; self.draw(n); then?() }
    }
  }
  func draw(_ n: Now) {
    now = n
    let kind = busy != nil ? "wait" : n.kind
    item.button?.image = Self.icon(kind)
    item.button?.toolTip = busy ?? n.title
    item.button?.setAccessibilityLabel(busy ?? n.title)
    fill()
  }
  // ShowPilot’s nine lights, in the menu bar’s own color. Hollow when it’s
  // stopped, half when it’s starting, with a gap and a ! when it’s in trouble.
  static func icon(_ kind: String) -> NSImage {
    let i = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
      NSColor.black.set()
      for k in 0..<9 {
        let r = NSRect(x: 1.5 + Double(k % 3) * 5.5, y: 1.5 + Double(k / 3) * 5.5, width: 4, height: 4)
        if kind == "bad" && k % 3 == 2 { continue }
        if kind == "on" || kind == "bad" || (kind == "wait" && k % 2 == 0) { NSBezierPath(roundedRect: r, xRadius: 1, yRadius: 1).fill() }
        else { let p = NSBezierPath(roundedRect: r.insetBy(dx: 0.5, dy: 0.5), xRadius: 0.8, yRadius: 0.8); p.lineWidth = 1; p.stroke() }
      }
      if kind == "bad" { NSBezierPath(rect: NSRect(x: 13.6, y: 1.5, width: 2.4, height: 9.5)).fill(); NSBezierPath(ovalIn: NSRect(x: 13.3, y: 13, width: 3, height: 3)).fill() }
      return true
    }
    i.isTemplate = true
    return i
  }

  func menuNeedsUpdate(_ menu: NSMenu) { fill(); refresh() }
  func fill() {
    var all: [NSMenuItem] = []
    func add(_ title: String, _ action: Selector? = nil, on: Bool = true, check: Bool = false, key: String = "") {
      let m = NSMenuItem(title: title, action: action, keyEquivalent: key); m.target = self; m.isEnabled = on && action != nil; m.state = check ? .on : .off
      all.append(m)
    }
    let free = busy == nil && now.installed
    add(busy ?? now.title)
    if busy == nil { now.detail.forEach { add($0) } }
    all.append(.separator())
    add("Open ShowPilot", #selector(openAdmin), on: now.kind == "on" && busy == nil, key: "o")
    all.append(.separator())
    if now.loaded { add("Stop", #selector(stop), on: free); add("Restart", #selector(restart), on: free) } else { add("Start", #selector(start), on: free) }
    all.append(.separator())
    add("Start ShowPilot with This Mac", #selector(toggleAuto), on: free, check: now.auto)
    add("Show This Icon When I Sign In", #selector(toggleSignin), check: !UserDefaults.standard.bool(forKey: "HideAtSignIn"))
    if let a = now.health?.addresses?.first { add("Copy the Address for Other Devices (\(a))", #selector(copyAddress)) }
    add("Show the Log", #selector(showLog))
    all.append(.separator())
    add("Quit This Icon (ShowPilot Keeps Running)", #selector(quit), key: "q")
    // Changed in place, so an open menu doesn't jump around every few seconds.
    let same = menu.items.count == all.count && zip(menu.items, all).allSatisfy { $0.isSeparatorItem == $1.isSeparatorItem && $0.action == $1.action }
    if same { for (o, n) in zip(menu.items, all) where !o.isSeparatorItem { o.title = n.title; o.isEnabled = n.isEnabled; o.state = n.state } }
    else { menu.removeAllItems(); all.forEach(menu.addItem) }
  }

  func perform(_ verb: String, then: (() -> Void)? = nil) {
    if busy != nil { return }
    busy = ["start": "Starting ShowPilot…", "stop": "Stopping ShowPilot…", "restart": "Restarting ShowPilot…"][verb] ?? "Saving…"
    draw(now)
    work.async {
      let said = act(verb, mayAsk: true), n = look()
      DispatchQueue.main.async {
        self.busy = nil; self.draw(n)
        if said == "" { then?() } else if let s = said { _ = say("ShowPilot couldn’t do that", s) }
      }
    }
  }
  // A song is playing? Ask first: visitors would lose the page and the music.
  func unlessPlaying(_ verb: String, _ info: String, _ button: String) {
    work.async {
      let song = askHealth()?.playing ?? ""
      DispatchQueue.main.async {
        // Cancel is the first button, the one Return presses.
        if !song.isEmpty, say("“\(song)” is playing right now", info, ["Cancel", button]) { return }
        self.perform(verb)
      }
    }
  }

  @objc func openAdmin() { NSWorkspace.shared.open(URL(string: "http://localhost:3100/admin/")!) }
  @objc func start() { perform("start") }
  @objc func stop() { unlessPlaying("stop", "If you stop ShowPilot, visitors lose your page and the music on their phones until you start it again.", "Stop Anyway") }
  @objc func restart() { unlessPlaying("restart", "While ShowPilot restarts, visitors lose your page and the music on their phones for a moment.", "Restart Now") }
  @objc func toggleAuto() { perform(now.auto ? "auto-off" : "auto-on") }
  @objc func toggleSignin() { let d = UserDefaults.standard; d.set(!d.bool(forKey: "HideAtSignIn"), forKey: "HideAtSignIn"); fill() }
  @objc func copyAddress() { if let a = now.health?.addresses?.first { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(a, forType: .string) } }
  @objc func quit() { NSApp.terminate(nil) }
  // The log is closed to other people on this Mac, so this opens a copy.
  @objc func showLog() {
    work.async {
      let r = run("/usr/bin/sudo", ["-n", helper, "log"])
      DispatchQueue.main.async {
        let f = FileManager.default.temporaryDirectory.appendingPathComponent("ShowPilot log.txt")
        if r.code == 0, (try? r.out.write(to: f, options: .atomic)) != nil { NSWorkspace.shared.open(f) }
        else { _ = say("Only an administrator of this Mac can see the log", "Sign in to the Mac as an administrator and try again.") }
      }
    }
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
if let i = args.firstIndex(of: "--do"), i + 1 < args.count {
  let verb = args[i + 1]
  if verb == "status" { let n = look(); print([n.kind, n.title, n.detail.joined(separator: ", "), "auto=" + (n.auto ? "on" : "off")].joined(separator: " | ")); exit(0) }
  if verb == "menu" { _ = NSApplication.shared; let m = Manager(quiet: true); m.now = look(); m.fill(); m.menu.items.forEach { print($0.isSeparatorItem ? "---" : ($0.state == .on ? "✓ " : "") + $0.title + ($0.isEnabled ? "" : "  (off)")) }; exit(0) }
  guard ["start", "stop", "restart", "auto-on", "auto-off"].contains(verb) else { print("unknown"); exit(2) }
  let said = act(verb, mayAsk: false) ?? "no"
  print(said.isEmpty ? "done" : said); exit(said.isEmpty ? 0 : 1)
}
let quiet = args.contains("--signin")
if quiet && UserDefaults.standard.bool(forKey: "HideAtSignIn") { exit(0) }
// Already here (started at sign-in, then opened from Applications)?
if let id = Bundle.main.bundleIdentifier, NSRunningApplication.runningApplications(withBundleIdentifier: id).contains(where: { $0.processIdentifier != getpid() && !$0.isTerminated }) {
  if !quiet { NSWorkspace.shared.open(URL(string: "http://localhost:3100/admin/")!) }
  exit(0)
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let manager = Manager(quiet: quiet)
app.delegate = manager
app.run()
