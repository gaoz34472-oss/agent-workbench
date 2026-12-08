param([switch]$InstallRuntime)
$ErrorActionPreference = 'Stop'
try {
    . (Join-Path $PSScriptRoot 'scripts\Workbench.Runtime.ps1')
    $node = Find-WorkbenchNode -Root $PSScriptRoot
    if (-not $node -and $InstallRuntime) {
        Write-Output 'Installing a verified official Node.js runtime for this folder only...'
        & (Join-Path $PSScriptRoot 'scripts\Install-Node.ps1') -AppRoot $PSScriptRoot
    }
    $report = Get-WorkbenchReport -Root $PSScriptRoot
    Write-WorkbenchReport -Report $report
    if (-not $report.Ready) { exit 1 }
    Write-Output 'Ready. Open Start.cmd to launch the workbench.'
    exit 0
} catch {
    [Console]::Error.WriteLine('Setup failed: ' + $_.Exception.Message)
    exit 1
}
