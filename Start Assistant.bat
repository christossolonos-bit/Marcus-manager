@echo off
cd /d "%~dp0"
rem Close an older copy still holding the port, then start fresh.
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":8790 .*LISTENING"') do taskkill /PID %%p /F >nul 2>&1
rem The window needs a real title: with an empty one (start "") Node stops at once ("Assertion failed: process_title").
start "Marcus server" /min cmd /c "node --env-file=.env src\server.js > data\server.log 2>&1"
timeout /t 2 /nobreak >nul
start "" msedge "http://localhost:8790"
