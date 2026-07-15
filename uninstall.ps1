$ErrorActionPreference = 'SilentlyContinue'
$Root     = Split-Path -Parent $MyInvocation.MyCommand.Definition
$TaskName = 'ClaudeChatsVisualizer'
$StartupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'ClaudeChatsVisualizer.lnk'
$VbsPath = Join-Path $Root 'launch_hidden.vbs'

Write-Host "==> Removing scheduled task '$TaskName'..." -ForegroundColor Cyan
try { Stop-ScheduledTask -TaskName $TaskName } catch {}
try {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "    task removed." -ForegroundColor Green
} catch {
  Write-Host "    task was not registered." -ForegroundColor Yellow
}

if (Test-Path -LiteralPath $StartupLink) {
  Remove-Item -LiteralPath $StartupLink -Force
  Write-Host "    startup shortcut removed." -ForegroundColor Green
}

Write-Host "==> Stopping running processes..." -ForegroundColor Cyan
$killed = 0
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object {
  $cl = $_.CommandLine
  if ($cl -and ($cl -like "*$Root\watchdog.js*" -or $cl -like "*$Root\server.js*")) {
    try { Stop-Process -Id $_.ProcessId -Force; $killed++ } catch {}
  }
}
Get-CimInstance Win32_Process -Filter "Name='wscript.exe'" | ForEach-Object {
  if ($_.CommandLine -like "*$Root\launch_hidden.vbs*") {
    try { Stop-Process -Id $_.ProcessId -Force; $killed++ } catch {}
  }
}
if (Test-Path -LiteralPath $VbsPath) {
  Remove-Item -LiteralPath $VbsPath -Force
}
Write-Host "    stopped $killed process(es)."
Write-Host "==> Done. (Files in $Root were left in place.)" -ForegroundColor Green
