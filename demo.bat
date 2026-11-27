@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 or newer, then run this file again.
  pause
  exit /b 1
)
echo Open http://localhost:3981 after the server is ready.
echo Admin: admin / DemoAdmin@2026
echo Customer: khach / DemoKhach@2026
echo This mode uses simulated SIMs only. Ctrl+C to stop.
node server.mjs --demo
pause
