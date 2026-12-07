# Hotronix API tester - one-command installer for Windows.
#
#   irm https://raw.githubusercontent.com/Illux889/hotronix-test-image/main/app/install.ps1 | iex
#
# Installs Node.js if missing, downloads the app to Documents\Hotronix Test, asks for the
# API key once, optionally sets up the GitHub CLI for the "Host it" button, adds a
# desktop shortcut and starts the app.
#
# Optional environment variables (mainly for testing):
#   HX_TARGET       install folder (default: <Documents>\Hotronix Test)
#   HX_KEY          API key, skips the prompt
#   HX_SKIP_GH      1 = do not offer the GitHub CLI
#   HX_NO_SHORTCUT  1 = no desktop shortcut
#   HX_NO_START     1 = do not start the app at the end

$ErrorActionPreference = 'Stop'
$Base = 'https://raw.githubusercontent.com/Illux889/hotronix-test-image/main/app'
$Target = if ($env:HX_TARGET) { $env:HX_TARGET } else { Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Hotronix Test' }

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Find-Node {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $fallback = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path $fallback) { return $fallback }
  return $null
}

# 1. Node.js
Step 'Checking Node.js'
$node = Find-Node
if (-not $node) {
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host 'Installing Node.js LTS with winget (approve the Windows prompt if it appears)...'
    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
  } else {
    Write-Host 'winget not found, downloading the Node.js installer from nodejs.org...'
    $lts = (Invoke-RestMethod 'https://nodejs.org/dist/index.json' | Where-Object { $_.lts } | Select-Object -First 1).version
    $msi = Join-Path $env:TEMP "node-$lts-x64.msi"
    Invoke-WebRequest "https://nodejs.org/dist/$lts/node-$lts-x64.msi" -OutFile $msi -UseBasicParsing
    Start-Process msiexec.exe -ArgumentList '/i', "`"$msi`"", '/passive' -Wait
  }
  Update-SessionPath
  $node = Find-Node
  if (-not $node) { throw 'Node.js could not be installed. Install it from https://nodejs.org and run this again.' }
}
Write-Host "Node.js: $(& $node --version)"

# 2. App files
Step "Downloading the app to $Target"
New-Item -ItemType Directory -Force -Path $Target | Out-Null
foreach ($f in 'index.html', 'server.mjs', 'start.cmd', 'README.md') {
  Invoke-WebRequest "$Base/$f" -OutFile (Join-Path $Target $f) -UseBasicParsing
  Write-Host "  $f"
}
# GitHub serves LF line endings; cmd.exe wants CRLF.
$cmdPath = Join-Path $Target 'start.cmd'
[IO.File]::WriteAllText($cmdPath, (([IO.File]::ReadAllText($cmdPath)) -replace "`r?`n", "`r`n"))

# 3. API key
Step 'API key'
$keyFile = Join-Path $Target 'hotronix-key.txt'
if ($env:HX_KEY) {
  Set-Content -Path $keyFile -Value $env:HX_KEY.Trim() -Encoding ascii -NoNewline
  Write-Host 'Key saved.'
} elseif (Test-Path $keyFile) {
  Write-Host 'Key already saved, keeping it.'
} else {
  $key = Read-Host 'Paste the Hotronix API key and press Enter'
  if (-not $key.Trim()) { throw 'No key entered. Run this again and paste the key.' }
  Set-Content -Path $keyFile -Value $key.Trim() -Encoding ascii -NoNewline
  Write-Host 'Key saved.'
}

# 4. GitHub CLI for "Host it" (optional)
if ($env:HX_SKIP_GH -ne '1') {
  Step 'GitHub CLI (for the "Host it" button)'
  $gh = Get-Command gh -ErrorAction SilentlyContinue
  if (-not $gh) {
    $answer = Read-Host 'Install the GitHub CLI so "Host it" works? Without it you paste image links yourself. (y/n)'
    if ($answer -match '^[yj]') {
      winget install --id GitHub.cli -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
      Update-SessionPath
      $gh = Get-Command gh -ErrorAction SilentlyContinue
    }
  }
  if ($gh) {
    & $gh.Source auth status *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-Host 'Log in with the GitHub account Illux889 (a browser window opens):'
      & $gh.Source auth login --hostname github.com --git-protocol https --web
    } else {
      Write-Host 'GitHub CLI is logged in.'
    }
  }
}

# 5. Shortcut + start
if ($env:HX_NO_SHORTCUT -ne '1') {
  $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Hotronix API tester.lnk'
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $s.TargetPath = Join-Path $Target 'start.cmd'
  $s.WorkingDirectory = $Target
  $s.Save()
  Write-Host "`nDesktop shortcut created: Hotronix API tester"
}

Step 'Done'
if ($env:HX_NO_START -ne '1') {
  Write-Host 'Starting the app. It opens at http://localhost:8787 - close the black window to stop it.'
  Start-Process -FilePath (Join-Path $Target 'start.cmd') -WorkingDirectory $Target
}
