@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 or newer first.
  pause
  exit /b 1
)
echo WebThueSo - free temporary HTTPS link
echo Keep this window and the GSM computer running. Ctrl+C to stop.
node scripts/share-free.mjs
pause
