param(
  [switch]$NoOpenBrowser
)

$ErrorActionPreference = 'Stop'
$Root      = Split-Path -Parent $MyInvocation.MyCommand.Definition
$TaskName  = 'ClaudeChatsVisualizer'
$ShortcutName = 'ClaudeChatsVisualizer.lnk'
$Watchdog  = Join-Path $Root 'watchdog.js'
$VbsPath   = Join-Path $Root 'launch_hidden.vbs'
$StartupDir = [Environment]::GetFolderPath('Startup')
$ShortcutPath = Join-Path $StartupDir $ShortcutName
$WscriptPath = Join-Path $env:WINDIR 'System32\wscript.exe'

Write-Host "==> Claude Chats Visualizer - installer" -ForegroundColor Cyan

$NodeExe = $null
$cmd = Get-Command node.exe -ErrorAction SilentlyContinue
if ($cmd) { $NodeExe = $cmd.Source }
if (-not $NodeExe -and (Test-Path 'C:\Program Files\nodejs\node.exe')) { $NodeExe = 'C:\Program Files\nodejs\node.exe' }
if (-not $NodeExe) { throw "Could not find node.exe. Install Node.js or add it to PATH." }
Write-Host "    node:     $NodeExe"
Write-Host "    watchdog: $Watchdog"

$Port = 8788
try { $Port = (Get-Content (Join-Path $Root 'config.json') -Raw | ConvertFrom-Json).port } catch {}

$vbs = @"
Dim sh, cmd, rc
Set sh = CreateObject("WScript.Shell")
cmd = """$NodeExe"" ""$Watchdog"""
Do
  rc = sh.Run(cmd, 0, True)
  WScript.Sleep 1000
Loop
"@
Set-Content -Path $VbsPath -Value $vbs -Encoding ASCII
Write-Host "    wrote:    $VbsPath"

try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue } catch {}

if (-not (Test-Path -LiteralPath $StartupDir)) {
  New-Item -ItemType Directory -Path $StartupDir -Force | Out-Null
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = $WscriptPath
$shortcut.Arguments = ('"{0}"' -f $VbsPath)
$shortcut.WorkingDirectory = $Root
$shortcut.WindowStyle = 7
$shortcut.Description = 'Starts Claude Chats Visualizer'
$shortcut.Save()
Write-Host "    startup: $ShortcutPath" -ForegroundColor Green

Get-CimInstance Win32_Process -Filter "Name='wscript.exe'" | ForEach-Object {
  if ($_.CommandLine -like "*$Root\launch_hidden.vbs*") {
    try { Stop-Process -Id $_.ProcessId -Force } catch {}
  }
}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object {
  $cl = $_.CommandLine
  if ($cl -and ($cl -like "*$Root\watchdog.js*" -or $cl -like "*$Root\server.js*")) {
    try { Stop-Process -Id $_.ProcessId -Force } catch {}
  }
}

Start-Process -FilePath $WscriptPath -ArgumentList ('"{0}"' -f $VbsPath) -WindowStyle Hidden
Write-Host "==> Started. Waiting for the server to come up..." -ForegroundColor Cyan

$Url = "http://127.0.0.1:$Port"
$ok = $false
foreach ($i in 1..20) {
  Start-Sleep -Milliseconds 600
  try {
    $r = Invoke-WebRequest -Uri "$Url/api/health" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $ok = $true; break }
  } catch {}
}

if ($ok) {
  Write-Host "==> Online at $Url" -ForegroundColor Green
  if (-not $NoOpenBrowser) {
    try {
      $openBrowser = (Get-Content (Join-Path $Root 'config.json') -Raw | ConvertFrom-Json).openBrowserOnInstall
      if ($openBrowser -ne $false) { Start-Process $Url }
    } catch { Start-Process $Url }
  }
} else {
  Write-Host "!!  Server did not answer yet. Check $Root\logs\watchdog.log and server.log" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Bookmark this:  $Url"
Write-Host "Uninstall with: powershell -ExecutionPolicy Bypass -File `"$Root\uninstall.ps1`""
