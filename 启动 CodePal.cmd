@echo off
cd /d "%~dp0"
set "CODEPAL_CONFIG=%~dp0config.json"
start "" "%~dp0CodePal.exe"
