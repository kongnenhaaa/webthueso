@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 or newer, then run this file again.
  pause
  exit /b 1
)
echo Open http://localhost:3980/admin after the server is ready.
echo On first start, use the setup code printed below to create your admin.
echo Ctrl+C to stop.
node server.mjs
pause
