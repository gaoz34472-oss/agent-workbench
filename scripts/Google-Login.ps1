param([switch]$Interactive)
$ErrorActionPreference='Stop'
if(-not $Interactive){
  $shellPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $loginWindow=Start-Process -FilePath $shellPath -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+$PSCommandPath+'"'),'-Interactive') -WindowStyle Normal -PassThru
  $loginWindow.WaitForExit()
  exit $loginWindow.ExitCode
}
$Host.UI.RawUI.WindowTitle='Agent Workbench - Google Login (Official Gemini CLI)'
Write-Host 'Complete Google sign-in in the browser opened by Gemini CLI.'
Write-Host 'After sign-in, return to Agent Workbench and click Finish login and check.'
Write-Host 'This window is only for login; do not submit project tasks here.'
Set-Location -LiteralPath $env:WB_GOOGLE_WORKSPACE
$env:GEMINI_CLI_TRUSTED_FOLDERS_PATH=$env:WB_GOOGLE_TRUST
& $env:WB_GOOGLE_NODE --use-env-proxy $env:WB_GOOGLE_ENTRY --extensions none --allowed-mcp-server-names __workbench_none__ --policy $env:WB_GOOGLE_POLICY --approval-mode default
exit $LASTEXITCODE
