@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Diagnose.ps1" %*
set "workbenchExit=%ERRORLEVEL%"
echo.
pause
exit /b %workbenchExit%
