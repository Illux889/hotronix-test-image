@echo off
rem Double-click to start the Hotronix API tester. Close this window to stop it.
cd /d "%~dp0"
set "NODE=node"
where node >nul 2>nul || set "NODE=%ProgramFiles%\nodejs\node.exe"
if not "%NODE%"=="node" if not exist "%NODE%" (echo Node.js is not installed. Get it from https://nodejs.org and try again. & pause & exit /b 1)
if not exist hotronix-key.txt if not exist "%USERPROFILE%\Documents\hotronix api.txt" (
  echo Put your Hotronix API key in a file named hotronix-key.txt in this folder, then start again.
  pause
  exit /b 1
)
start "" http://localhost:8787
"%NODE%" server.mjs
pause
