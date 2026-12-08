@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Stop.ps1" %*
set "workbenchExit=%ERRORLEVEL%"
if not "%workbenchExit%"=="0" pause
exit /b %workbenchExit%
