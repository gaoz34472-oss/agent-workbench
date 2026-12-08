$ErrorActionPreference = 'Stop'
try {
    . (Join-Path $PSScriptRoot 'scripts\Workbench.Runtime.ps1')
    $identity = Get-WorkbenchIdentity -Root $PSScriptRoot
    $statePath = Join-Path $PSScriptRoot '.data\server.json'
    if (-not (Test-Path -LiteralPath $statePath)) { Write-Output 'No server record found.'; exit 0 }
    $serverInfo = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($serverInfo.root -ine $identity.Root) { throw 'The server record belongs to another folder. No process was stopped.' }
    $targetProcessId = 0
    if (-not [int]::TryParse([string]$serverInfo.pid,[ref]$targetProcessId) -or $targetProcessId -le 0) { throw 'Invalid server process record. No process was stopped.' }
    $targetProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $targetProcessId" -ErrorAction Stop
    $expectedScript = [Regex]::Escape((Join-Path $PSScriptRoot 'server.mjs'))
    $scriptArgument = '(?:^|\s)(?:"' + $expectedScript + '"|' + $expectedScript + ')(?=\s|$)'
    # npm start uses a relative entry point. The root record above and health identity
    # below must both match before the graceful shutdown request is allowed.
    $relativeScriptCommand = '^\s*(?:"[^"]*node\.exe"|[^\s"]*node(?:\.exe)?)(?:\s+--use-env-proxy)?\s+(?:"server\.mjs"|server\.mjs)\s*$'
    $matchesScript = $targetProcess -and ($targetProcess.CommandLine -match $scriptArgument -or $targetProcess.CommandLine -match $relativeScriptCommand)
    if (-not $targetProcess -or $targetProcess.Name -ine 'node.exe' -or -not $matchesScript) {
        Write-Output 'No matching Agent Workbench server process found. No process was stopped.'
        exit 0
    }
    $serverPort = 0
    if (-not [int]::TryParse([string]$serverInfo.port,[ref]$serverPort) -or $serverPort -lt 1024 -or $serverPort -gt 65535) { throw 'Invalid server port record. No process was stopped.' }
    $health = Get-WorkbenchHealth -Port $serverPort
    if (-not (Test-WorkbenchHealth -Health $health -Identity $identity -IgnoreVersion)) { throw 'The listener identity does not match this folder. No process was stopped. Use Stop.cmd from the running copy.' }
    $appUrl = "http://127.0.0.1:$serverPort"
    $session = Invoke-WorkbenchLocalRequest -Uri "$appUrl/api/bootstrap" -TimeoutSec 3
    if (-not $session.token) { throw 'The local server did not return a shutdown token. No process was stopped.' }
    Invoke-WorkbenchLocalRequest -Uri "$appUrl/api/shutdown" -Method POST -Token $session.token -TimeoutSec 5 | Out-Null
    Write-Output 'Agent Workbench stopped. Any unfinished run can be resumed after restart.'
    exit 0
} catch {
    [Console]::Error.WriteLine('Stop failed: ' + $_.Exception.Message)
    exit 1
}
