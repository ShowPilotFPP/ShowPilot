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
New-Item -ItemType Directory -Force $app, "$pay\service", "$out\tmp" | Out-Null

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
& $iscc /Qp "/DAppVersion=$version" "/DPayload=$pay" "/O$out" windows\installer.iss; Check 'Inno Setup'
Get-Item "$out\ShowPilot-Setup.exe" | Format-List Name, Length
