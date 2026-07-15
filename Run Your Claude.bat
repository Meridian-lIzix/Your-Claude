@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "ROOT=%CD%"
set "PORT=8788"
for /f "usebackq delims=" %%P in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $p = Join-Path (Get-Location) 'config.json'; $v = (Get-Content -Raw -LiteralPath $p | ConvertFrom-Json).port; if ($v) { [string]$v } else { '8788' } } catch { '8788' }"`) do set "PORT=%%P"
set "URL=http://127.0.0.1:%PORT%"

:menu
cls
echo Claude Chats Visualizer
echo.
echo 1. Start this project
echo 2. Add to Windows startup
echo 3. Close
echo.
set "CHOICE="
set /p "CHOICE=Choose 1/2/3: "
if "%CHOICE%"=="1" goto foreground
if "%CHOICE%"=="2" goto autostart
if "%CHOICE%"=="3" exit /b 0
echo Please choose 1, 2, or 3.
timeout /t 2 >nul
goto menu

:find_node
set "NODE="
for /f "delims=" %%I in ('where node.exe 2^>nul') do if "%NODE%"=="" set "NODE=%%I"
if "%NODE%"=="" if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if "%NODE%"=="" if exist "C:\Program Files (x86)\nodejs\node.exe" set "NODE=C:\Program Files (x86)\nodejs\node.exe"
if "%NODE%"=="" goto no_node
exit /b 0

:foreground
call :find_node
cls
echo Starting in this window...
echo URL: %URL%
echo Close this window to stop the service.
echo.
"%NODE%" "%ROOT%\server.js"
echo.
echo Service stopped.
pause
exit /b %ERRORLEVEL%

:autostart
cls
echo Adding startup entry and starting the background service...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\install.ps1" -NoOpenBrowser
if errorlevel 1 goto install_failed
start "" "%URL%"
exit

:install_failed
echo.
echo Failed to add startup entry.
pause
exit /b 1

:no_node
echo node.exe was not found. Install Node.js or add node.exe to PATH.
pause
exit /b 1
