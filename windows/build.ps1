# Builds dist\windows\ShowPilot-Setup.exe from the current commit.
# Needs git, Node (any version, only to read package.json) and Inno Setup 6.
#   powershell -File windows\build.ps1
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# The Node that ships with ShowPilot. Stay on 22: better-sqlite3 11 has no
# ready-made Windows build for 24, and owners don't have a compiler.
$NodeVersion = 'v22.24.0'
$WinSW = 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe'
$WinSWSha = '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da'

function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed ($LASTEXITCODE)" } }
$repo = Split-Path $PSScriptRoot
Set-Location $repo
$out = Join-Path $repo 'dist\windows'
$pay = Join-Path $out 'payload'
$app = Join-Path $pay 'versions\app'
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $app, "$pay\service", "$pay\tools", "$out\setup", "$out\tmp" | Out-Null

# Node, checked against Node's published checksums
$zip = "node-$NodeVersion-win-x64.zip"
Invoke-WebRequest "https://nodejs.org/dist/$NodeVersion/$zip" -OutFile "$out\tmp\$zip"
$sums = (Invoke-WebRequest "https://nodejs.org/dist/$NodeVersion/SHASUMS256.txt" -UseBasicParsing).Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
$want = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($zip) }).Split(' ')[0]
$got = (Get-FileHash "$out\tmp\$zip" -Algorithm SHA256).Hash.ToLower()
if (-not $want -or $got -ne $want) { throw "Node download checksum mismatch: $got, expected $want" }
Expand-Archive "$out\tmp\$zip" "$out\tmp\node"
Move-Item "$out\tmp\node\node-$NodeVersion-win-x64" "$pay\runtime"

Invoke-WebRequest $WinSW -OutFile "$pay\service\ShowPilotService.exe"
$got = (Get-FileHash "$pay\service\ShowPilotService.exe" -Algorithm SHA256).Hash.ToLower()
if ($got -ne $WinSWSha) { throw "WinSW checksum mismatch: $got" }
Copy-Item windows\service.xml "$pay\service\ShowPilotService.xml"

# The icon next to the clock, built with the C# compiler that comes with Windows
$net = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319"
New-Item -ItemType Directory -Force "$pay\manager" | Out-Null
& "$net\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /warnaserror+ "/out:$pay\manager\ShowPilotManager.exe" /win32icon:windows\manager\showpilot.ico /win32manifest:windows\manager\app.manifest /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.ServiceProcess.dll /r:System.Web.Extensions.dll windows\manager\Manager.cs; Check 'The ShowPilot icon'

# What ShowPilot's features need, installed along with it:
#  - ffmpeg (LGPL build, with its license): Audio Normalizer, Announcements, lyrics
#  - Microsoft's Visual C++ runtime: the lyrics speech engine
#  - Cloudflare's own cloudflared installer: Cloudflare Tunnel
$ff = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest'
$sums = (Invoke-WebRequest "$ff/checksums.sha256" -UseBasicParsing).Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
$pick = [regex]::Matches($sums, '(?m)^([0-9a-f]{64})\s+\*?(\S*ffmpeg-n(\d+\.\d+)-latest-win64-lgpl-shared-\S+\.zip)\s*$') | Sort-Object { [version]$_.Groups[3].Value } | Select-Object -Last 1
if (-not $pick) { throw 'No ffmpeg release build found' }
$zip = Split-Path $pick.Groups[2].Value -Leaf
Invoke-WebRequest "$ff/$zip" -OutFile "$out\tmp\$zip"
$got = (Get-FileHash "$out\tmp\$zip" -Algorithm SHA256).Hash.ToLower()
if ($got -ne $pick.Groups[1].Value) { throw "ffmpeg download checksum mismatch: $got" }
Expand-Archive "$out\tmp\$zip" "$out\tmp\ffmpeg"
$src = (Get-ChildItem "$out\tmp\ffmpeg" -Directory | Select-Object -First 1).FullName
New-Item -ItemType Directory -Force "$pay\tools\ffmpeg" | Out-Null
Copy-Item "$src\bin\*" "$pay\tools\ffmpeg" -Exclude 'ffplay.exe'
Copy-Item "$src\LICENSE.txt" "$pay\tools\ffmpeg"
[IO.File]::WriteAllText("$pay\tools\ffmpeg\SOURCE.txt", "ffmpeg $zip, unchanged, from https://github.com/BtbN/FFmpeg-Builds (LGPL build; source: https://ffmpeg.org/download.html and that page).`r`n")
Write-Host "ffmpeg: $zip"

Invoke-WebRequest 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile "$out\setup\vc_redist.x64.exe"
$sig = Get-AuthenticodeSignature "$out\setup\vc_redist.x64.exe"
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw "Visual C++ runtime signature: $($sig.Status)" }

$cf = Invoke-RestMethod 'https://api.github.com/repos/cloudflare/cloudflared/releases/latest' -Headers @{ 'User-Agent' = 'ShowPilot-build' }
$msi = $cf.assets | Where-Object name -eq 'cloudflared-windows-amd64.msi'
Invoke-WebRequest $msi.browser_download_url -OutFile "$out\setup\cloudflared.msi"
$got = 'sha256:' + (Get-FileHash "$out\setup\cloudflared.msi" -Algorithm SHA256).Hash.ToLower()
if ($got -ne $msi.digest) { throw "cloudflared checksum mismatch: $got, expected $($msi.digest)" }
Write-Host "cloudflared: $($cf.tag_name)"

# The app: exactly the committed files, plus its packages
$sha = (git rev-parse HEAD).Trim(); Check 'git rev-parse'
git -c core.autocrlf=false archive --format=tar -o "$out\tmp\app.tar" HEAD; Check 'git archive'
& "$env:SystemRoot\System32\tar.exe" -xf "$out\tmp\app.tar" -C $app; Check 'tar'
[IO.File]::WriteAllText("$app\.showpilot-build.json", "{`"sha`":`"$sha`"}")
Copy-Item "$app\windows\launcher.js" "$pay\versions\launcher.js"
$env:Path = "$pay\runtime;$env:Path"
Push-Location $app
& "$pay\runtime\node.exe" "$pay\runtime\node_modules\npm\bin\npm-cli.js" install --omit=dev --no-audit --no-fund --loglevel=error; Check 'npm install'
& "$pay\runtime\node.exe" -e "new (require('better-sqlite3'))(':memory:').close(); require('bcrypt')"; Check 'package check'
Pop-Location
Remove-Item -Recurse -Force "$out\tmp"

$version = (Get-Content "$app\package.json" -Raw | ConvertFrom-Json).version
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 is not installed' }
& $iscc /Qp "/DAppVersion=$version" "/DPayload=$pay" "/DSetup=$out\setup" "/O$out" windows\installer.iss; Check 'Inno Setup'
Get-Item "$out\ShowPilot-Setup.exe" | Format-List Name, Length
