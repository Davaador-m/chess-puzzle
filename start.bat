@echo off
rem Double-click to start the app and open it in your browser.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is required. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
node server.mjs --open
if errorlevel 1 pause
