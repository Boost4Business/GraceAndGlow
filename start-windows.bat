@echo off
rem Grace and Glow starten op Windows (dubbelklikken)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1"
pause
