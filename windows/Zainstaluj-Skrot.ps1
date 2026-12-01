$ErrorActionPreference = "Stop"
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $dir "Kajet.exe"
$ico = Join-Path $dir "kajet.ico"

$shell = New-Object -ComObject WScript.Shell

# Skrot na Pulpicie
$desktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "Kajet.lnk"
$sc1 = $shell.CreateShortcut($desktopLnk)
$sc1.TargetPath = $exe
$sc1.WorkingDirectory = $dir
$sc1.IconLocation = $ico
$sc1.Description = "Kajet — Twoj prywatny sejf wiedzy (WireGuard)"
$sc1.Save()

# Skrot w Menu Start
$startDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$startLnk = Join-Path $startDir "Kajet.lnk"
$sc2 = $shell.CreateShortcut($startLnk)
$sc2.TargetPath = $exe
$sc2.WorkingDirectory = $dir
$sc2.IconLocation = $ico
$sc2.Description = "Kajet — Twoj prywatny sejf wiedzy (WireGuard)"
$sc2.Save()

Write-Host "Gotowe! Utworzono skroty Kajet na Pulpicie oraz w Menu Start." -ForegroundColor Green
Start-Sleep -Seconds 2
