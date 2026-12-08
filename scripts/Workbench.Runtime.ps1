# Shared Windows PowerShell 5.1+ launcher helpers. Dot-sourcing performs no I/O.
function Get-WorkbenchNodeCandidates {
    param([Parameter(Mandatory=$true)][string]$Root)
    foreach ($command in @(Get-Command node.exe -All -ErrorAction SilentlyContinue)) {
        if ($command.Source) { [pscustomobject]@{ Path=$command.Source; Source='PATH' } }
    }
    try {
        foreach ($package in @(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction Stop | Sort-Object Version -Descending)) {
            [pscustomobject]@{ Path=(Join-Path $package.InstallLocation 'dependencies\node\bin\node.exe'); Source='Codex' }
        }
    } catch { }
    $portableDirectory = Join-Path $Root '.data\tools\node'
    if (Test-Path -LiteralPath $portableDirectory -PathType Container) {
        foreach ($directory in @(Get-ChildItem -LiteralPath $portableDirectory -Directory -Filter 'node-v*-win-*' | Sort-Object Name -Descending)) {
            [pscustomobject]@{ Path=(Join-Path $directory.FullName 'node.exe'); Source='local portable' }
        }
    }
}

function Get-WorkbenchNodeVersion {
    param([Parameter(Mandatory=$true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    try {
        $LASTEXITCODE = 0
        $output = @(& $Path --version 2>$null)
        if ($LASTEXITCODE -ne 0 -or $output.Count -ne 1) { return $null }
        if ([string]$output[0] -match '^v(\d+\.\d+\.\d+)$') {
            $version = [version]$Matches[1]
            if ($version -ge [version]'24.5.0') { return $version.ToString() }
        }
    } catch { }
    return $null
}

function Find-WorkbenchNode {
    param([Parameter(Mandatory=$true)][string]$Root)
    $seen = @{}
    foreach ($candidate in @(Get-WorkbenchNodeCandidates -Root $Root)) {
        if (-not $candidate.Path -or $seen.ContainsKey($candidate.Path)) { continue }
        $seen[$candidate.Path] = $true
        $version = Get-WorkbenchNodeVersion -Path $candidate.Path
        if ($version) { return [pscustomobject]@{ Path=$candidate.Path; Version=$version; Source=$candidate.Source } }
    }
    return $null
}

function Get-WorkbenchIdentity {
    param([Parameter(Mandatory=$true)][string]$Root)
    $absoluteRoot = [IO.Path]::GetFullPath($Root).TrimEnd('\','/')
    $package = Get-Content -LiteralPath (Join-Path $absoluteRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $digest = $hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($absoluteRoot)) } finally { $hash.Dispose() }
    $id = ([BitConverter]::ToString($digest)).Replace('-','').ToLowerInvariant().Substring(0,16)
    return [pscustomobject]@{ Root=$absoluteRoot; InstanceId=$id; Version=[string]$package.version }
}

function Get-WorkbenchPort {
    $portNumber = 4317
    if ($env:PORT -and (-not [int]::TryParse($env:PORT, [ref]$portNumber))) { throw 'PORT must be an integer from 1024 to 65535.' }
    if ($portNumber -lt 1024 -or $portNumber -gt 65535) { throw 'PORT must be an integer from 1024 to 65535.' }
    return $portNumber
}

function Invoke-WorkbenchLocalRequest {
    param([Parameter(Mandatory=$true)][string]$Uri, [string]$Method='GET', [string]$Token, [int]$TimeoutSec=2)
    # Bypass inherited/system proxies only for these loopback requests.
    $parsed = [Uri]$Uri
    if ($parsed.Scheme -ne 'http' -or $parsed.Host -ne '127.0.0.1') { throw 'Workbench control requests must use IPv4 loopback.' }
    $request = [Net.HttpWebRequest]::Create($parsed)
    $request.Proxy = $null
    $request.Method = $Method
    $request.Timeout = $TimeoutSec * 1000
    $request.ReadWriteTimeout = $TimeoutSec * 1000
    if ($Token) { $request.Headers.Add('X-Workbench-Token', $Token) }
    if ($Method -eq 'POST') {
        $request.ContentType = 'application/json'
        $bytes = [Text.Encoding]::UTF8.GetBytes('{}')
        $request.ContentLength = $bytes.Length
        $stream = $request.GetRequestStream()
        try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
    }
    $response = $request.GetResponse()
    try {
        $reader = [IO.StreamReader]::new($response.GetResponseStream(), [Text.Encoding]::UTF8)
        try { return ($reader.ReadToEnd() | ConvertFrom-Json) } finally { $reader.Dispose() }
    } finally { $response.Dispose() }
}

function Get-WorkbenchHealth {
    param([Parameter(Mandatory=$true)][int]$Port)
    try { return Invoke-WorkbenchLocalRequest -Uri "http://127.0.0.1:$Port/api/health" } catch { return $null }
}

function Test-WorkbenchHealth {
    param($Health, [Parameter(Mandatory=$true)]$Identity, [switch]$IgnoreVersion)
    return ($Health -and $Health.app -eq 'agent-workbench' -and $Health.ok -eq $true -and $Health.instanceId -ceq $Identity.InstanceId -and ($IgnoreVersion -or $Health.version -ceq $Identity.Version))
}

function Test-WorkbenchPortOpen {
    param([Parameter(Mandatory=$true)][int]$Port)
    $client = [Net.Sockets.TcpClient]::new()
    try {
        $pending = $client.ConnectAsync('127.0.0.1', $Port)
        return ($pending.Wait(500) -and $client.Connected)
    } catch { return $false } finally { $client.Dispose() }
}

function Get-WorkbenchPortError {
    param([Parameter(Mandatory=$true)][int]$Port)
    return "Port $Port is occupied by another application, Workbench folder, or version. Run Stop.cmd in the running copy, then retry; or set PORT to another port (1024-65535). This copy was not opened."
}

function Get-WorkbenchReport {
    param([Parameter(Mandatory=$true)][string]$Root)
    $identity = Get-WorkbenchIdentity -Root $Root
    $node = Find-WorkbenchNode -Root $Root
    $portNumber = Get-WorkbenchPort
    $health = Get-WorkbenchHealth -Port $portNumber
    $portState = if (Test-WorkbenchHealth -Health $health -Identity $identity) { 'this copy is running' }
        elseif ($health -or (Test-WorkbenchPortOpen -Port $portNumber)) { 'occupied by another copy or application' }
        else { 'available' }
    return [pscustomobject]@{ Identity=$identity; Node=$node; Port=$portNumber; PortState=$portState; Ready=($null -ne $node -and $portState -ne 'occupied by another copy or application') }
}

function Write-WorkbenchReport {
    param([Parameter(Mandatory=$true)]$Report)
    Write-Output "Agent Workbench $($Report.Identity.Version) - Windows diagnostics"
    if ($Report.Node) { Write-Output "Node.js $($Report.Node.Version) [$($Report.Node.Source)]" }
    else { Write-Output 'Node.js 24.5+ not found. Run Setup.cmd -InstallRuntime to install a verified local runtime, or install Node.js 24.5+ yourself.' }
    Write-Output "Port $($Report.Port): $($Report.PortState)"
    if ($Report.PortState -eq 'occupied by another copy or application') { Write-Output (Get-WorkbenchPortError -Port $Report.Port) }
    Write-Output ('Proxy environment: ' + $(if ($env:HTTPS_PROXY -or $env:HTTP_PROXY) { 'configured (values hidden)' } else { 'not set; Start can inherit the Windows proxy' }))
    Write-Output 'Setup and diagnostics do not connect accounts or call AI models.'
}
