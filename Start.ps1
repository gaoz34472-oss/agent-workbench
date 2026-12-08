param([switch]$NoBrowser, [switch]$NoErrorDialog)
$ErrorActionPreference = 'Stop'
$appRoot = $PSScriptRoot
$serverProcess = $null
try {
    . (Join-Path $appRoot 'scripts\Workbench.Runtime.ps1')
    $identity = Get-WorkbenchIdentity -Root $appRoot
    $portNumber = Get-WorkbenchPort
    $appUrl = "http://127.0.0.1:$portNumber"
    $existing = Get-WorkbenchHealth -Port $portNumber
    if (Test-WorkbenchHealth -Health $existing -Identity $identity) {
        if (-not $NoBrowser) { Start-Process -FilePath $appUrl }
        Write-Output $appUrl
        exit 0
    }
    if ($existing -or (Test-WorkbenchPortOpen -Port $portNumber)) { throw (Get-WorkbenchPortError -Port $portNumber) }
    $node = Find-WorkbenchNode -Root $appRoot
    if (-not $node) { throw 'Node.js 24.5+ was not found. Run Setup.cmd -InstallRuntime to install a verified local runtime, then open Start.cmd again.' }
    $nodeExecutable = $node.Path
    $codexCommand = Get-Command codex.exe -ErrorAction SilentlyContinue
    if ($codexCommand) { $env:CODEX_BIN = $codexCommand.Source }
    elseif (-not $env:CODEX_BIN) {
        $codexPackage = $null
        try { $codexPackage = Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction Stop | Sort-Object Version -Descending | Select-Object -First 1 } catch { }
        if ($codexPackage) { $env:CODEX_BIN = Join-Path $codexPackage.InstallLocation 'app\resources\codex.exe' }
    }
    if (-not $env:HTTPS_PROXY -and -not $env:HTTP_PROXY) {
        $internetConfig = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
        if ($internetConfig.ProxyEnable -eq 1 -and $internetConfig.ProxyServer) {
            $proxyAddress = $internetConfig.ProxyServer
            if ($proxyAddress -match '(?:^|;)https=([^;]+)') { $proxyAddress = $Matches[1] }
            elseif ($proxyAddress -match '(?:^|;)http=([^;]+)') { $proxyAddress = $Matches[1] }
            if ($proxyAddress -notmatch ';|=') {
                if ($proxyAddress -notmatch '^https?://') { $proxyAddress = "http://$proxyAddress" }
                $env:HTTPS_PROXY = $proxyAddress
                $env:HTTP_PROXY = $proxyAddress
            }
        }
    }
    $env:NO_PROXY = (($env:NO_PROXY, '127.0.0.1', 'localhost') | Where-Object { $_ }) -join ','
    $dataDirectory = Join-Path $appRoot '.data'
    New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
    $serverScript = Join-Path $appRoot 'server.mjs'
    $serverProcess = Start-Process -FilePath $nodeExecutable -ArgumentList @('--use-env-proxy', ('"' + $serverScript + '"')) -WorkingDirectory $appRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dataDirectory 'server.log') -RedirectStandardError (Join-Path $dataDirectory 'server-error.log')
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 300
        $health = Get-WorkbenchHealth -Port $portNumber
        if (Test-WorkbenchHealth -Health $health -Identity $identity) {
            if (-not $NoBrowser) { Start-Process -FilePath $appUrl }
            Write-Output $appUrl
            exit 0
        }
        if ($health) { throw (Get-WorkbenchPortError -Port $portNumber) }
        $serverProcess.Refresh()
        if ($serverProcess.HasExited) { break }
    }
    throw "Server did not start. Check $dataDirectory\server-error.log"
} catch {
    $errorMessage = $_.Exception.Message
    if ($serverProcess) {
        try { if (-not $serverProcess.HasExited) { $serverProcess.Kill() } } catch { }
    }
    if (-not $NoBrowser -and -not $NoErrorDialog) {
        try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($errorMessage, 'Agent Workbench') | Out-Null } catch { }
    }
    [Console]::Error.WriteLine($errorMessage)
    exit 1
}
