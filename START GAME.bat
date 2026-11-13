@echo off
setlocal
title Survey Showdown - Game Server
cd /d "%~dp0"
echo.
echo    =====================================================
echo        SURVEY SHOWDOWN  -  starting the game...
echo    =====================================================
echo.

rem 1) Node.js (best)
node --version >nul 2>nul
if not errorlevel 1 (
  node server.js --open
  goto end
)

rem 2) Python 3
python --version >nul 2>nul
if not errorlevel 1 (
  python server.py --open
  goto end
)
py -3 --version >nul 2>nul
if not errorlevel 1 (
  py -3 server.py --open
  goto end
)

rem 3) Built-in Windows PowerShell (works on every Windows laptop, no install)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Open

:end
echo.
echo    The game server has stopped. You can close this window.
pause >nul
