@echo off
setlocal
rem ============================================================
rem  Local Web Player - Quick Start (Windows)
rem  Double-click this file to start. Close the window to stop.
rem  Default binds 0.0.0.0 for LAN access; use --local for localhost.
rem  Requires Node.js 22.12+; auto-installs dependencies on first run.
rem ============================================================

cd /d "%~dp0"

echo.
echo  ==========================================
echo    Local Web Player - Quick Start
echo  ==========================================
echo.

rem ---- Host: default 0.0.0.0 (LAN), --local = localhost only ----
set "HOST=0.0.0.0"
if /I "%~1"=="--local" set "HOST=127.0.0.1"

rem ---- Check Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo  [ERROR] Node.js not found.
  echo          Install Node.js 22.12 or later: https://nodejs.org/
  echo.
  pause
  exit /b 1
)

for /f %%v in ('node -p "parseInt(process.versions.node)"') do set "NODE_MAJOR=%%v"
if not defined NODE_MAJOR set "NODE_MAJOR=0"
if %NODE_MAJOR% LSS 22 (
  echo  [ERROR] Node.js version too old ^(%NODE_MAJOR%.x^), need 22.12+.
  echo          Please upgrade: https://nodejs.org/
  echo.
  pause
  exit /b 1
)
echo  [INFO] Node.js version %NODE_MAJOR%.x OK

rem ---- Auto-install dependencies if missing ----
if not exist "node_modules\" (
  echo  [INFO] First run: installing dependencies...
  call npm install
  if errorlevel 1 (
    echo.
    echo  [ERROR] Dependency install failed. Run "npm install" manually.
    echo.
    pause
    exit /b 1
  )
  echo  [INFO] Dependencies installed.
)

rem ---- Resolve port from config ----
for /f %%p in ('node scripts/get-port.mjs') do set "PORT=%%p"
if not defined PORT set "PORT=3001"

echo.
echo  [INFO] Starting Local Web Player...
echo.
if "%HOST%"=="0.0.0.0" (
  echo         Local: http://127.0.0.1:%PORT%
  echo         LAN:
  for /f %%i in ('node scripts/lan-ip.mjs') do echo            http://%%i:%PORT%
  echo.
  echo         NOTE: if LAN devices cannot connect, allow Node.js
  echo               through Windows firewall for port %PORT%.
) else (
  echo         Local: http://127.0.0.1:%PORT%
)
echo.
echo         Close this window or press Ctrl+C to stop.
echo.

rem ---- Open browser after a short delay ----
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://127.0.0.1:%PORT%'"

rem ---- Start dev server ----
call npm run dev -- --host %HOST%

echo.
echo  Server stopped.
pause
endlocal
