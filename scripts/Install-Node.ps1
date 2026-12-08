param([Parameter(Mandatory=$true)][string]$AppRoot)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Workbench.Runtime.ps1')
$version = '24.23.0'
# Source: https://nodejs.org/dist/v24.23.0/SHASUMS256.txt
$checksums = @{
    x64='7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772'
    arm64='aae1d7736df4a9ba8d29aa4e15690b067f3444d19c1988ffddc9edfa7e9fc348'
}
$architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
$platform = switch ($architecture) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { throw 'Portable Node installation supports Windows x64 and ARM64 only.' } }
$bundle = "node-v$version-win-$platform"
$installRoot = Join-Path ([IO.Path]::GetFullPath($AppRoot)) '.data\tools\node'
$destination = Join-Path $installRoot $bundle
$executable = Join-Path $destination 'node.exe'
if (Get-WorkbenchNodeVersion -Path $executable) { Write-Output "Local Node.js $version is already available."; return }
if (Test-Path -LiteralPath $destination) { throw 'The local Node runtime is incomplete. Rename its folder under .data\tools\node, then run Setup.cmd -InstallRuntime again.' }
New-Item -ItemType Directory -Path $installRoot -Force | Out-Null
$stage = Join-Path $installRoot ('.stage-' + [Guid]::NewGuid().ToString('N'))
$archive = Join-Path $stage ($bundle + '.zip.partial')
New-Item -ItemType Directory -Path $stage | Out-Null
$oldProtocol = [Net.ServicePointManager]::SecurityProtocol
try {
    [Net.ServicePointManager]::SecurityProtocol = $oldProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$version/$bundle.zip" -OutFile $archive -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $checksums[$platform]) { throw 'Official Node.js SHA-256 mismatch; the download was not extracted or executed. Run Setup.cmd -InstallRuntime to retry.' }
    $verifiedArchive = Join-Path $stage ($bundle + '.zip')
    Move-Item -LiteralPath $archive -Destination $verifiedArchive
    $stagedBundle = Join-Path $stage $bundle
    New-Item -ItemType Directory -Path $stagedBundle | Out-Null
    # The app has no npm dependencies. Extract only its runtime and license;
    # unpacking npm's deep tree can exceed Windows PowerShell 5.1 path limits.
    Add-Type -AssemblyName System.IO.Compression.FileSystem, System.IO.Compression
    $zip = [IO.Compression.ZipFile]::OpenRead($verifiedArchive)
    try {
        foreach ($fileName in @('node.exe','LICENSE')) {
            $entry = $zip.GetEntry("$bundle/$fileName")
            if (-not $entry -or $entry.Length -eq 0) { throw "The verified Node.js archive is missing $fileName." }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $stagedBundle $fileName))
        }
    } finally { $zip.Dispose() }
    $stagedExecutable = Join-Path $stagedBundle 'node.exe'
    if ((Get-WorkbenchNodeVersion -Path $stagedExecutable) -ne $version) { throw 'The verified Node.js runtime could not run on this Windows installation.' }
    $resolvedStagePrefix = [IO.Path]::GetFullPath($stage).TrimEnd('\') + '\'
    if (-not [IO.Path]::GetFullPath($stagedBundle).StartsWith($resolvedStagePrefix, [StringComparison]::OrdinalIgnoreCase) -or
        -not [IO.Path]::GetFullPath($destination).StartsWith(([IO.Path]::GetFullPath($installRoot).TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Refusing installation outside the local runtime directory.'
    }
    Move-Item -LiteralPath $stagedBundle -Destination $destination
    Write-Output "Official Node.js $version installed locally (node.exe and LICENSE; npm not included); system PATH was not changed."
} finally {
    [Net.ServicePointManager]::SecurityProtocol = $oldProtocol
    # Both paths are resolved before recursive cleanup; never remove outside the installation root.
    $resolvedStage = [IO.Path]::GetFullPath($stage)
    $resolvedInstallRoot = [IO.Path]::GetFullPath($installRoot).TrimEnd('\') + '\'
    if (-not $resolvedStage.StartsWith($resolvedInstallRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Refusing cleanup outside the local runtime directory.' }
    if (Test-Path -LiteralPath $resolvedStage) { Remove-Item -LiteralPath $resolvedStage -Recurse -Force }
}
