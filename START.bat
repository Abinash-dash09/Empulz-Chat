@echo off
title Empulz Chat
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node scripts\dev-local.mjs --open
echo.
echo Empulz Chat has stopped. If there is an error above, send it to Claude.
pause
exit /b

rem Node.js is missing
:nonode
echo Node.js was not found. Install Node.js 24 from https://nodejs.org and run this again.
pause
