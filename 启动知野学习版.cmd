@echo off
setlocal
node "%~dp0start.mjs" %*
if errorlevel 1 pause
