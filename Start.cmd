@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start.ps1" -NoErrorDialog %*
set "workbenchExit=%ERRORLEVEL%"
if not "%workbenchExit%"=="0" (
  echo.
  echo Workbench did not start. The error is shown above.
  echo Run Diagnose.cmd for environment checks.
  pause
)
exit /b %workbenchExit%
