@echo off
rem Back-up van Grace and Glow maken op Windows (dubbelklikken)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup.ps1"
pause
