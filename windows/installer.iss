; ShowPilot's Windows installer (Inno Setup 6). Built by windows\build.ps1.
; Program: C:\Program Files\ShowPilot   Data: C:\ProgramData\ShowPilot
; Installing again over an existing copy keeps the data.
#define Numeric Copy(AppVersion, 1, Pos("-", AppVersion + "-") - 1)

[Setup]
AppId={{6D0B7E0F-3C1B-4B53-9C1E-5A1F0C7D2E48}
AppName=ShowPilot
AppVersion={#AppVersion}
AppPublisher=ShowPilot Project
AppPublisherURL=https://github.com/ShowPilotFPP/ShowPilot
VersionInfoVersion={#Numeric}
DefaultDirName={autopf}\ShowPilot
DisableDirPage=yes
DisableProgramGroupPage=yes
DefaultGroupName=ShowPilot
LicenseFile={#Payload}\versions\app\LICENSE
OutputBaseFilename=ShowPilot-Setup
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
PrivilegesRequired=admin
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
UninstallDisplayName=ShowPilot

[Tasks]
Name: firewall; Description: "Let your show player and visitors reach ShowPilot (open port 3100 in Windows Firewall)"

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Setup}\*"; DestDir: "{tmp}"; Flags: deleteafterinstall

[InstallDelete]
Type: filesandordirs; Name: "{app}\tools"

[Registry]
; The icon next to the clock, for everyone who signs in (each can turn it off in its window).
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "ShowPilotManager"; ValueData: """{app}\manager\ShowPilotManager.exe"" --signin"; Flags: uninsdeletevalue

[Icons]
Name: "{group}\ShowPilot"; Filename: "{app}\manager\ShowPilotManager.exe"; Comment: "Start, stop and restart ShowPilot"
Name: "{group}\ShowPilot Admin"; Filename: "http://localhost:3100/admin/"
Name: "{group}\Uninstall ShowPilot"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\manager\ShowPilotManager.exe"; Parameters: "--signin"; Flags: nowait runasoriginaluser skipifsilent
; (Not in a silent install: a script that waits for the installer would wait for the icon too. It comes at the next sign-in.)
Filename: "http://localhost:3100/admin/"; Description: "Open the ShowPilot admin page (first sign-in: admin / admin)"; Flags: postinstall shellexec nowait skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\versions"

[Code]
var Ready: Boolean;

{ Never open a page that isn't there yet: a browser error right after setup
  looks like a failed install. }
procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and not Ready and (WizardForm.RunList.Items.Count > 0) then WizardForm.RunList.Checked[0] := False;
end;

function Run(const FileName, Params: String): Integer;
begin
  if not Exec(FileName, Params, '', SW_HIDE, ewWaitUntilTerminated, Result) then Result := -1;
  Log(Format('%s %s -> %d', [FileName, Params, Result]));
end;

procedure Need(const What, FileName, Params: String);
begin
  if Run(FileName, Params) <> 0 then RaiseException(What + ' failed. The setup log has the details.');
end;

{ Removes the service and the links to the data folder. rmdir without /s only
  removes the link itself, so the show's data can't be deleted with the app. }
procedure Detach;
var V: String;
begin
  V := ExpandConstant('{app}\versions\');
  Run(ExpandConstant('{sys}\taskkill.exe'), '/f /im ShowPilotManager.exe');   { the icon; it can't be replaced while it runs }
  if FileExists(ExpandConstant('{app}\service\ShowPilotService.exe')) then begin
    Run(ExpandConstant('{app}\service\ShowPilotService.exe'), 'stopwait');
    Run(ExpandConstant('{app}\service\ShowPilotService.exe'), 'uninstall');
    Sleep(1000);
  end;
  Run(ExpandConstant('{cmd}'), '/c rmdir "' + V + 'app\data"');
  Run(ExpandConstant('{cmd}'), '/c rmdir "' + V + 'app-previous\data"');
end;

function InstalledVersion: String;
var S: AnsiString; T: String; P: Integer;
begin
  Result := '';
  if not LoadStringFromFile(ExpandConstant('{app}\versions\app\package.json'), S) then exit;
  T := String(S);
  P := Pos('"version": "', T);
  if P = 0 then exit;
  Delete(T, 1, P + 11);
  Result := Copy(T, 1, Pos('"', T) - 1);
  P := Pos('-', Result);
  if P > 0 then Result := Copy(Result, 1, P - 1);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Old, New: Int64;
begin
  Result := '';
  { ShowPilot updates itself, so this installer can be older than what's here. }
  if StrToVersion(InstalledVersion, Old) and StrToVersion('{#Numeric}', New) and (ComparePackedVersion(Old, New) > 0) then begin
    Result := 'A newer ShowPilot (v' + InstalledVersion + ') is already installed. To update it, use Settings > Updates in ShowPilot.';
    exit;
  end;
  Detach;
  DelTree(ExpandConstant('{app}\versions'), True, True, True);
  if DirExists(ExpandConstant('{app}\versions\app')) then Result := 'Some ShowPilot files are still in use. Restart Windows and run this installer again.';
end;

procedure SetUpService;
var App, Data, Svc, Rights: String;
begin
  App := ExpandConstant('{app}');
  Data := ExpandConstant('{commonappdata}\ShowPilot');
  Svc := App + '\service\ShowPilotService.exe';
  ForceDirectories(Data + '\data');
  ForceDirectories(Data + '\logs');
  Need('Creating the ShowPilot service', Svc, 'install');
  { Its own limited account, not the all-powerful SYSTEM one: it faces the
    internet. It may only change its versions folder (to update) and its data. }
  Need('Setting the service account', ExpandConstant('{sys}\sc.exe'), 'config ShowPilot obj= "NT SERVICE\ShowPilot"');
  Rights := '"NT SERVICE\ShowPilot:(OI)(CI)M"';
  Need('Setting folder permissions', ExpandConstant('{sys}\icacls.exe'), '"' + App + '\versions" /grant ' + Rights + ' /Q');
  { The data holds passwords and keys: administrators and ShowPilot only. }
  Need('Setting data permissions', ExpandConstant('{sys}\icacls.exe'), '"' + Data + '" /inheritance:r /grant *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F ' + Rights + ' /Q');
  Run(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="ShowPilot"');
  if WizardIsTaskSelected('firewall') then
    Run(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall add rule name="ShowPilot" dir=in action=allow protocol=TCP localport=3100 program="' + App + '\runtime\node.exe"');
  { Whoever installs ShowPilot can start and stop it from the icon without a
    prompt. Not needed for ShowPilot itself, so a failure is only logged. }
  Run(App + '\manager\ShowPilotManager.exe', '--grant');
  Need('Starting ShowPilot', Svc, 'start');
  { The service runs a while before the page answers: 20-30 seconds the first time. }
  WizardForm.StatusLabel.Caption := 'Starting ShowPilot for the first time. This can take a minute...';
  Ready := Run(App + '\manager\ShowPilotManager.exe', '--wait 120') = 0;
  if not Ready and not WizardSilent then
    MsgBox('ShowPilot is installed, but it is still starting. Give it another minute or two. Then click the ShowPilot icon next to the clock and choose Open ShowPilot.', mbInformation, MB_OK);
end;

{ Microsoft's and Cloudflare's own installers, run silently. ShowPilot works
  without them, so a failure is said but doesn't stop the setup. Both stay
  when ShowPilot is removed: other programs may use them. }
procedure InstallExtras;
var Code: Integer; Failed: String;
begin
  Failed := '';
  WizardForm.StatusLabel.Caption := 'Installing the Visual C++ runtime...';
  Code := Run(ExpandConstant('{tmp}\vc_redist.x64.exe'), '/install /quiet /norestart');
  { 1638: a newer one is already here. 3010 and 1641: done, restart later. }
  if (Code <> 0) and (Code <> 1638) and (Code <> 3010) and (Code <> 1641) then Failed := Failed + #13#10 + '- Visual C++ runtime (automatic lyric timing needs it)';
  { Already there: leave it alone, a tunnel may be running on it. }
  if FileExists(ExpandConstant('{commonpf32}\cloudflared\cloudflared.exe')) or FileExists(ExpandConstant('{commonpf64}\cloudflared\cloudflared.exe')) then
    Log('cloudflared is already installed')
  else begin
    WizardForm.StatusLabel.Caption := 'Installing cloudflared...';
    Code := Run(ExpandConstant('{sys}\msiexec.exe'), '/i "' + ExpandConstant('{tmp}\cloudflared.msi') + '" /qn /norestart');
    if (Code <> 0) and (Code <> 1638) and (Code <> 3010) and (Code <> 1641) then Failed := Failed + #13#10 + '- cloudflared (ShowPilot can still download it: Settings > Public Access)';
  end;
  if Failed <> '' then begin
    Log('Not installed:' + Failed);
    if not WizardSilent then MsgBox('ShowPilot is installed, but Windows could not install:' + #13#10 + Failed + #13#10#13#10 + 'Restart Windows and run this installer again to try once more.', mbError, MB_OK);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    InstallExtras;
    SetUpService;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then begin
    Detach;
    Run(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="ShowPilot"');
  end;
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    MsgBox('ShowPilot was removed. Your show''s data is still in ' + ExpandConstant('{commonappdata}\ShowPilot') + ' in case you install it again; delete that folder if you don''t need it.', mbInformation, MB_OK);
end;
