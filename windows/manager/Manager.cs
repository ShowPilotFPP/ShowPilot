// The ShowPilot icon next to the clock, and its window: shows whether
// ShowPilot is running and starts, stops and restarts its Windows service.
// Built by windows/build.ps1 with the C# compiler that comes with Windows
// (.NET Framework 4, C# 5). Quitting it never stops ShowPilot.
//
//   ShowPilotManager.exe              opens the window (and the icon)
//   ShowPilotManager.exe --signin     only the icon (when someone signs in)
//   ShowPilotManager.exe --do <verb>  start | stop | restart | auto-on | auto-off | status
//   ShowPilotManager.exe --grant [SID]  run by the installer, as administrator
//   ShowPilotManager.exe --shot <png> a picture of the window (tests)
//
// Starting and stopping a service normally takes an administrator. The
// installer lets the person who installs ShowPilot do just that, without a
// prompt (Grant below). Anyone else, and changing whether ShowPilot starts
// with Windows, goes through Windows' own "allow changes" prompt. The right
// to change the service itself is never given out: with it, a program could
// make Windows run anything as administrator.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("ShowPilot")]
[assembly: System.Reflection.AssemblyProduct("ShowPilot")]

static class Service {
  public const string Name = "ShowPilot";
  static readonly string Me = Application.ExecutablePath;
  public static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "ShowPilot");

  // null when ShowPilot isn't installed as a service.
  public static ServiceControllerStatus? State() {
    try { using (var s = new ServiceController(Name)) return s.Status; } catch (InvalidOperationException) { return null; }
  }

  public static bool Auto() {
    try {
      using (var k = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\" + Name)) return k != null && Convert.ToInt32(k.GetValue("Start", 3)) == 2;
    } catch (Exception) { return false; }
  }

  static void Stop() {
    using (var s = new ServiceController(Name)) {
      if (s.Status == ServiceControllerStatus.Stopped) return;
      if (s.Status != ServiceControllerStatus.StopPending) s.Stop();
      s.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(60));
    }
  }
  static void Start() {
    using (var s = new ServiceController(Name)) {
      if (s.Status == ServiceControllerStatus.Running) return;
      if (s.Status == ServiceControllerStatus.StopPending) s.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(60));
      if (s.Status != ServiceControllerStatus.StartPending) s.Start();
      s.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(60));
    }
  }
  static void SetAuto(bool on) {
    if (Tool("sc.exe", "config " + Name + " start= " + (on ? "auto" : "demand")) != 0) throw new Win32Exception(5);
  }
  public static int Tool(string exe, string args) {
    var p = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, exe), args) { UseShellExecute = false, CreateNoWindow = true });
    p.WaitForExit();
    return p.ExitCode;
  }

  static bool Denied(Exception e) {
    for (; e != null; e = e.InnerException) { var w = e as Win32Exception; if (w != null && w.NativeErrorCode == 5) return true; }
    return false;
  }

  // Does it, asking Windows for permission when it's needed. Returns what
  // went wrong in words, "" when it worked, null when the person said no.
  public static string Do(string verb, bool mayAsk) {
    try {
      if (verb == "stop" || verb == "restart") Stop();
      if (verb == "start" || verb == "restart") Start();
      if (verb == "auto-on" || verb == "auto-off") SetAuto(verb == "auto-on");
      return "";
    } catch (Exception e) {
      if (!Denied(e)) return e is System.ServiceProcess.TimeoutException ? "Windows is taking too long. Try again in a minute." : e.GetBaseException().Message;
      if (!mayAsk) return "This needs an administrator.";
    }
    try {
      var p = Process.Start(new ProcessStartInfo(Me, "--do " + verb) { UseShellExecute = true, Verb = "runas" });
      p.WaitForExit();
      return p.ExitCode == 0 ? "" : "It didn't work. The log may say why.";
    } catch (Win32Exception e) { return e.NativeErrorCode == 1223 ? null : e.Message; }
  }

  // ---- Run once by the installer -------------------------------------
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenSCManager(string machine, string db, uint access);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr OpenService(IntPtr scm, string name, uint access);
  [DllImport("advapi32.dll")] static extern bool CloseServiceHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool QueryServiceObjectSecurity(IntPtr h, uint info, byte[] sd, uint size, out uint needed);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetServiceObjectSecurity(IntPtr h, uint info, byte[] sd);
  const uint DACL = 4;
  // query config + status, list dependents, start, stop, interrogate, read permissions
  const int StartStop = 0x1 | 0x4 | 0x8 | 0x10 | 0x20 | 0x80 | 0x20000;

  public static void Grant(string sidText) {
    var sid = sidText != null ? new SecurityIdentifier(sidText) : WindowsIdentity.GetCurrent().User;
    if (sid == null || sid.IsWellKnown(WellKnownSidType.LocalSystemSid)) return;   // installed by a management tool: no one person to allow
    IntPtr scm = OpenSCManager(null, null, 1), h = IntPtr.Zero;
    if (scm == IntPtr.Zero) throw new Win32Exception();
    try {
      h = OpenService(scm, Name, 0x20000 | 0x40000);   // read and write its permissions
      if (h == IntPtr.Zero) throw new Win32Exception();
      uint size;
      QueryServiceObjectSecurity(h, DACL, new byte[0], 0, out size);
      var raw = new byte[size];
      if (!QueryServiceObjectSecurity(h, DACL, raw, size, out size)) throw new Win32Exception();
      var sd = new RawSecurityDescriptor(raw, 0);
      var acl = sd.DiscretionaryAcl;
      for (int i = acl.Count - 1; i >= 0; i--) { var a = acl[i] as CommonAce; if (a != null && a.SecurityIdentifier == sid) acl.RemoveAce(i); }
      acl.InsertAce(acl.Count, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, StartStop, sid, false, null));
      var set = new byte[sd.BinaryLength];
      sd.GetBinaryForm(set, 0);
      if (!SetServiceObjectSecurity(h, DACL, set)) throw new Win32Exception();
    } finally { if (h != IntPtr.Zero) CloseServiceHandle(h); CloseServiceHandle(scm); }
    // They may also read the logs; the rest of the data stays closed.
    if (Tool("icacls.exe", "\"" + Path.Combine(Data, "logs") + "\" /grant *" + sid.Value + ":(OI)(CI)RX /Q") != 0) throw new Exception("icacls failed");
  }
}

// What ShowPilot says about itself (lib/local-status.js), or null.
class Health {
  public string version { get; set; }
  public string playing { get; set; }
  public string tunnel { get; set; }
  public string[] addresses { get; set; }
  public const string Url = "http://127.0.0.1:3100";

  public static Health Ask() {
    try {
      var q = (HttpWebRequest)WebRequest.Create(Url + "/api/local-status");
      q.Proxy = null; q.Timeout = 4000; q.ReadWriteTimeout = 4000; q.AllowAutoRedirect = false; q.KeepAlive = false;
      using (var r = q.GetResponse()) using (var s = new StreamReader(r.GetResponseStream())) return new JavaScriptSerializer().Deserialize<Health>(s.ReadToEnd());
    } catch (WebException e) {
      // A version from before this icon answers, but has nothing to say here.
      var r = e.Response as HttpWebResponse;
      if (r == null) return null;
      var old = (int)r.StatusCode == 404; r.Close();
      return old ? new Health() : null;
    } catch (Exception) { return null; }
  }
}

// Running, stopped… in one word, with the words people see.
class Now {
  public ServiceControllerStatus? Service; public Health Health; public bool Auto; public string Kind, Title, Detail = "";
  static DateTime silentSince = DateTime.MinValue;

  public static Now Look(string busy) {
    var n = new Now { Service = global::Service.State() };
    n.Auto = global::Service.Auto();
    if (n.Service == ServiceControllerStatus.Running) n.Health = Health.Ask();
    if (n.Service != ServiceControllerStatus.Running || n.Health != null) silentSince = DateTime.MinValue;
    else if (silentSince == DateTime.MinValue) silentSince = DateTime.UtcNow;
    var h = n.Health;
    if (n.Service == null) n.Set("bad", "ShowPilot isn't installed", "Run the ShowPilot installer again.");
    else if (busy != null) n.Set("wait", busy, "");
    else if (n.Service == ServiceControllerStatus.Stopped) n.Set("off", "ShowPilot is stopped", "Your visitor page and phone audio are off.");
    else if (n.Service == ServiceControllerStatus.StopPending) n.Set("wait", "ShowPilot is stopping...", "");
    else if (h == null && n.Service == ServiceControllerStatus.Running && (DateTime.UtcNow - silentSince).TotalSeconds > 150) n.Set("bad", "ShowPilot isn't answering", "Try Restart. If it stays like this, look in the log.");
    else if (h == null) n.Set("wait", "ShowPilot is starting...", "This can take a minute, longer right after an update.");
    else {
      var about = new List<string>();
      if (!string.IsNullOrEmpty(h.version)) about.Add("Version " + h.version);
      if (!string.IsNullOrEmpty(h.playing)) about.Add("Playing " + h.playing);
      if (h.tunnel == "connected") about.Add("Tunnel connected");
      if (h.tunnel == "connecting") about.Add("Tunnel connecting");
      n.Set("on", "ShowPilot is running", string.Join("  \u00b7  ", about));
    }
    return n;
  }
  void Set(string kind, string title, string detail) { Kind = kind; Title = title; Detail = detail; }
}

class Manager : Form {
  const string RunKey = @"Software\ShowPilot\Manager";
  readonly NotifyIcon tray = new NotifyIcon();
  readonly Label title = new Label(), detail = new Label(), address = new Label();
  readonly Panel dot = new Panel();
  readonly Button open = new Button(), start = new Button(), stop = new Button(), restart = new Button(), copy = new Button();
  readonly CheckBox auto = new CheckBox(), signin = new CheckBox();
  readonly Dictionary<string, Icon> icons = new Dictionary<string, Icon>();
  ToolStripMenuItem mTitle, mOpen, mStart, mStop, mRestart, mAuto, mCopy;
  Now now; string busy; bool quitting, drawing; readonly bool quiet;
  System.Threading.Timer timer; int looking;

  public Manager(bool quiet) {
    this.quiet = quiet;
    Text = "ShowPilot"; Font = new Font("Segoe UI", 9.75f); AutoScaleMode = AutoScaleMode.Font;
    FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen;
    BackColor = Color.White; ForeColor = Color.FromArgb(28, 34, 48); Padding = new Padding(22, 18, 22, 16);
    AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink;
    try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
    Build();
    CreateHandle();
    Draw(Now.Look(null));
    timer = new System.Threading.Timer(delegate { Look(); }, null, 0, 3000);
  }

  static Button Shape(Button b, string text, bool main) {
    b.Text = text; b.AutoSize = true; b.AutoSizeMode = AutoSizeMode.GrowAndShrink; b.Padding = new Padding(10, 5, 10, 5); b.Margin = new Padding(0, 0, 8, 0);
    b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderColor = main ? Color.FromArgb(200, 35, 35) : Color.FromArgb(190, 198, 212);
    if (main) { b.BackColor = Color.FromArgb(200, 35, 35); b.ForeColor = Color.White; } else b.BackColor = Color.White;
    return b;
  }
  static FlowLayoutPanel Row(int below, params Control[] all) {
    var p = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, Margin = new Padding(0, 0, 0, below) };
    p.Controls.AddRange(all);
    return p;
  }
  void Build() {
    dot.Size = new Size(14, 14); dot.Margin = new Padding(2, 9, 10, 0);
    dot.Paint += delegate(object o, PaintEventArgs e) {
      e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
      using (var b = new SolidBrush(ColorOf(now == null ? "wait" : now.Kind))) e.Graphics.FillEllipse(b, 0, 0, dot.Width - 1, dot.Height - 1);
    };
    title.AutoSize = true; title.Font = new Font("Segoe UI Semibold", 14f); title.Margin = new Padding(0);
    detail.AutoSize = true; detail.MaximumSize = new Size(430, 0); detail.MinimumSize = new Size(430, 0); detail.ForeColor = Color.FromArgb(84, 94, 114); detail.Margin = new Padding(26, 2, 0, 16);
    Shape(open, "Open ShowPilot", true); Shape(start, "Start", false); Shape(stop, "Stop", false); Shape(restart, "Restart", false);
    open.Click += delegate { OpenAdmin(); };
    start.Click += delegate { Act("start"); }; stop.Click += delegate { Act("stop"); }; restart.Click += delegate { Act("restart"); };
    address.AutoSize = true; address.Margin = new Padding(0, 8, 10, 0);
    Shape(copy, "Copy", false); copy.Click += delegate { CopyAddress(); };
    auto.Text = "Start ShowPilot with this computer"; auto.AutoSize = true; auto.Margin = new Padding(0, 0, 0, 4);
    auto.CheckedChanged += delegate { if (!drawing) Act(auto.Checked ? "auto-on" : "auto-off"); };
    signin.Text = "Show the icon next to the clock when I sign in"; signin.AutoSize = true; signin.Margin = new Padding(0, 0, 0, 14); signin.Checked = !Hidden();
    signin.CheckedChanged += delegate { using (var k = Registry.CurrentUser.CreateSubKey(RunKey)) k.SetValue("HideAtSignIn", signin.Checked ? 0 : 1); };
    var log = new LinkLabel { Text = "Show the log", AutoSize = true, Margin = new Padding(0, 0, 0, 12), LinkColor = Color.FromArgb(24, 86, 190) };
    log.LinkClicked += delegate { ShowLog(); };
    var foot = new Label { Text = "ShowPilot keeps running when you close this window.", AutoSize = true, ForeColor = Color.FromArgb(84, 94, 114), Margin = new Padding(0) };
    var all = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, Location = new Point(22, 18) };
    all.Controls.AddRange(new Control[] { Row(0, dot, title), detail, Row(18, open, start, stop, restart), Row(14, address, copy), auto, signin, log, foot });
    Controls.Add(all);

    var m = new ContextMenuStrip();
    mTitle = new ToolStripMenuItem("ShowPilot") { Enabled = false };
    mOpen = Item("Open ShowPilot", delegate { OpenAdmin(); }); mOpen.Font = new Font(m.Font, FontStyle.Bold);
    mStart = Item("Start", delegate { Act("start"); }); mStop = Item("Stop", delegate { Act("stop"); }); mRestart = Item("Restart", delegate { Act("restart"); });
    mAuto = Item("Start with this computer", delegate { Act(now.Auto ? "auto-off" : "auto-on"); });
    mCopy = Item("", delegate { CopyAddress(); });
    m.Items.AddRange(new ToolStripItem[] { mTitle, new ToolStripSeparator(), mOpen, new ToolStripSeparator(), mStart, mStop, mRestart, new ToolStripSeparator(), mAuto, mCopy,
      Item("Show the log", delegate { ShowLog(); }), Item("More...", delegate { Appear(); }), new ToolStripSeparator(), Item("Quit this icon (ShowPilot keeps running)", delegate { quitting = true; Close(); }) });
    tray.ContextMenuStrip = m;
    tray.MouseClick += delegate(object o, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Appear(); };
  }
  static ToolStripMenuItem Item(string text, EventHandler click) { return new ToolStripMenuItem(text, null, click); }

  static Color ColorOf(string kind) { return kind == "on" ? Color.FromArgb(34, 160, 80) : kind == "wait" ? Color.FromArgb(235, 160, 20) : kind == "bad" ? Color.FromArgb(214, 40, 40) : Color.FromArgb(130, 138, 152); }
  // The ShowPilot logo, a play triangle in a ring of lights, with bolder lights
  // than the big one so it can be read this small. Gray while it's stopped, a
  // dot in the corner while it's starting or in trouble. Same as icon() in
  // mac/manager/main.swift; the numbers are on a 32 x 32 square.
  static void DrawLogo(Graphics g, float px, string kind) {
    bool off = kind == "off";
    g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
    g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
    g.ScaleTransform(px / 32, px / 32);
    using (var amber = new SolidBrush(off ? Color.FromArgb(213, 217, 224) : Color.FromArgb(245, 158, 11)))
    using (var red = new SolidBrush(off ? Color.FromArgb(162, 169, 181) : Color.FromArgb(239, 68, 68)))
    using (var back = new SolidBrush(off ? Color.FromArgb(91, 99, 112) : Color.FromArgb(17, 21, 31)))
    using (var tile = new System.Drawing.Drawing2D.GraphicsPath()) {
      tile.AddArc(0, 0, 14, 14, 180, 90); tile.AddArc(18, 0, 14, 14, 270, 90); tile.AddArc(18, 18, 14, 14, 0, 90); tile.AddArc(0, 18, 14, 14, 90, 90); tile.CloseFigure();
      g.FillPath(back, tile);
      foreach (var p in new[] { new PointF(16, 4.4f), new PointF(27.6f, 16), new PointF(16, 27.6f), new PointF(4.4f, 16) }) g.FillRectangle(amber, p.X - 2.1f, p.Y - 2.1f, 4.2f, 4.2f);
      foreach (var x in new[] { 7.6f, 24.4f }) foreach (var y in new[] { 7.6f, 24.4f }) g.FillRectangle(red, x - 1.8f, y - 1.8f, 3.6f, 3.6f);
      g.FillPolygon(amber, new[] { new PointF(11.4f, 9.4f), new PointF(11.4f, 22.6f), new PointF(23, 16) });
    }
    if (kind == "wait" || kind == "bad") {
      g.FillEllipse(Brushes.White, 16, 16, 16, 16);
      using (var c = new SolidBrush(ColorOf(kind))) g.FillEllipse(c, 17.8f, 17.8f, 12.4f, 12.4f);
    }
  }
  Icon IconFor(string kind) {
    Icon got;
    if (icons.TryGetValue(kind, out got)) return got;
    int px = Math.Max(16, SystemInformation.SmallIconSize.Width);
    using (var b = new Bitmap(px, px)) {
      using (var g = Graphics.FromImage(b)) DrawLogo(g, px, kind);
      return icons[kind] = Icon.FromHandle(b.GetHicon());   // four at most, kept until the program ends
    }
  }

  void Look() {
    if (Interlocked.Exchange(ref looking, 1) == 1) return;
    try { var n = Now.Look(busy); if (!IsDisposed && IsHandleCreated) BeginInvoke((Action)delegate { Draw(n); }); }
    catch (Exception) { /* closing, or next time */ } finally { looking = 0; }
  }
  void Draw(Now n) {
    now = n; drawing = true;
    if (busy != null && n.Kind != "wait") { n.Kind = "wait"; n.Title = busy; n.Detail = ""; }
    title.Text = n.Title; detail.Text = n.Detail; dot.Invalidate();
    bool there = n.Service != null && busy == null, stopped = n.Service == ServiceControllerStatus.Stopped;
    mOpen.Enabled = open.Enabled = n.Kind == "on";
    open.BackColor = open.Enabled ? Color.FromArgb(200, 35, 35) : Color.FromArgb(226, 229, 235); open.FlatAppearance.BorderColor = open.BackColor;
    bool offer = stopped || n.Service == null;   // not start.Visible: that's false whenever the window is closed
    start.Visible = mStart.Visible = offer; stop.Visible = mStop.Visible = !offer; restart.Visible = mRestart.Visible = !offer;
    start.Enabled = mStart.Enabled = stop.Enabled = mStop.Enabled = restart.Enabled = mRestart.Enabled = there;
    auto.Checked = mAuto.Checked = n.Auto; auto.Enabled = mAuto.Enabled = there;
    var url = Address();
    address.Text = url == "" ? "Address for other devices: shown while ShowPilot is running" : "Address for other devices: " + url;
    copy.Visible = mCopy.Visible = url != ""; mCopy.Text = "Copy the address for other devices (" + url + ")";
    mTitle.Text = n.Title;
    tray.Icon = IconFor(n.Kind); tray.Text = n.Title;
    drawing = false;
  }
  string Address() { return now.Health != null && now.Health.addresses != null && now.Health.addresses.Length > 0 ? now.Health.addresses[0] : ""; }

  void Act(string verb) {
    if (busy != null) return;
    if (verb == "stop" || verb == "restart") {
      var h = Health.Ask();
      if (h != null && !string.IsNullOrEmpty(h.playing) && MessageBox.Show(this,
        h.playing + " is playing right now. " + (verb == "stop" ? "If you stop ShowPilot, visitors lose your page and the music on their phones until you start it again." : "While ShowPilot restarts, visitors lose your page and the music on their phones for a moment.") + "\n\n" + (verb == "stop" ? "Stop it anyway?" : "Restart it now?"),
        "ShowPilot", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
    }
    busy = verb == "stop" ? "Stopping ShowPilot..." : verb == "start" ? "Starting ShowPilot..." : verb == "restart" ? "Restarting ShowPilot..." : "Saving...";
    Draw(now);
    ThreadPool.QueueUserWorkItem(delegate {
      var said = Service.Do(verb, true);
      busy = null;
      var n = Now.Look(null);
      try { BeginInvoke((Action)delegate { Draw(n); if (!string.IsNullOrEmpty(said)) MessageBox.Show(this, said, "ShowPilot", MessageBoxButtons.OK, MessageBoxIcon.Error); }); } catch (Exception) { /* closing */ }
    });
  }

  static void Shell(string file, string args, string verb) {
    try { Process.Start(new ProcessStartInfo(file, args) { UseShellExecute = true, Verb = verb }); }
    catch (Win32Exception e) { if (e.NativeErrorCode != 1223) MessageBox.Show(e.Message, "ShowPilot"); }
  }
  static void OpenAdmin() { Shell("http://localhost:3100/admin/", "", ""); }
  void CopyAddress() { var a = Address(); if (a != "") try { Clipboard.SetText(a); copy.Text = "Copied"; var t = new System.Windows.Forms.Timer { Interval = 1500 }; t.Tick += delegate { t.Dispose(); copy.Text = "Copy"; }; t.Start(); } catch (ExternalException) { /* another program has the clipboard */ } }
  static void ShowLog() {
    var f = Path.Combine(Service.Data, "logs", "ShowPilotService.out.log");
    bool mine; try { using (new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) mine = true; } catch (UnauthorizedAccessException) { mine = false; } catch (IOException) { mine = true; }
    Shell(Path.Combine(Environment.SystemDirectory, "notepad.exe"), "\"" + f + "\"", mine ? "" : "runas");
  }
  static bool Hidden() { try { using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && Convert.ToInt32(k.GetValue("HideAtSignIn", 0)) == 1; } catch (Exception) { return false; } }

  void Appear() { Show(); if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal; Activate(); BringToFront(); }
  protected override void SetVisibleCore(bool value) { base.SetVisibleCore(value && (!quiet || shown)); }
  bool shown;
  public new void Show() { shown = true; base.Show(); Visible = true; }
  protected override void OnFormClosing(FormClosingEventArgs e) {
    if (e.CloseReason == CloseReason.UserClosing && !quitting) { e.Cancel = true; Hide(); return; }
    timer.Dispose(); tray.Visible = false; tray.Dispose();
    base.OnFormClosing(e);
  }

  [STAThread]
  static int Main(string[] args) {
    var verb = args.Length > 0 ? args[0] : "";
    var arg = args.Length > 1 ? args[1] : null;
    if (verb == "--grant") { try { Service.Grant(arg); return 0; } catch (Exception e) { Console.WriteLine(e.Message); return 1; } }
    // For the installer: wait until the admin page opens, or give up.
    if (verb == "--wait") {
      int most; if (!int.TryParse(arg, out most)) most = 120;
      for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < most; Thread.Sleep(500)) if (Health.Ask() != null) return 0;
      return 1;
    }
    if (verb == "--do" && arg == "status") {
      var n = Now.Look(null);
      Console.WriteLine(n.Kind + " | " + n.Title + " | " + n.Detail + " | auto=" + (n.Auto ? "on" : "off"));
      return 0;
    }
    if (verb == "--do" && Array.IndexOf(new[] { "start", "stop", "restart", "auto-on", "auto-off" }, arg) >= 0) {
      var said = Service.Do(arg, false);
      Console.WriteLine(said == "" ? "done" : said);
      return said == "" ? 0 : 1;
    }
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    if (verb == "--shot") {
      var f = new Manager(false) { StartPosition = FormStartPosition.Manual, Location = new Point(0, 0) };
      f.Show(); Application.DoEvents(); Thread.Sleep(500); Application.DoEvents();
      using (var b = new Bitmap(f.Width, f.Height)) { f.DrawToBitmap(b, new Rectangle(0, 0, f.Width, f.Height)); b.Save(arg, System.Drawing.Imaging.ImageFormat.Png); }
      f.quitting = true; f.Close();
      return 0;
    }
    if (verb == "--signin" && Hidden()) return 0;
    // One icon per person signed in; opening it again shows the window.
    bool first;
    using (var again = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\ShowPilotManager", out first)) {
      if (!first) { if (verb != "--signin") again.Set(); return 0; }
      var f = new Manager(verb == "--signin");
      f.tray.Visible = true;
      ThreadPool.RegisterWaitForSingleObject(again, delegate { try { f.BeginInvoke((Action)f.Appear); } catch (Exception) { /* closing */ } }, null, -1, false);
      Application.Run(f);
    }
    return 0;
  }
}
