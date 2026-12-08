$ErrorActionPreference = 'Stop'
try {
    . (Join-Path $PSScriptRoot 'scripts\Workbench.Runtime.ps1')
    $report = Get-WorkbenchReport -Root $PSScriptRoot
    Write-WorkbenchReport -Report $report
    if (-not $report.Ready) { exit 1 }
    exit 0
} catch {
    [Console]::Error.WriteLine('Diagnostics failed: ' + $_.Exception.Message)
    exit 1
}
