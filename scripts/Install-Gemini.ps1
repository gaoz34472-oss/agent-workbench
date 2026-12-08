param([Parameter(Mandatory=$true)][string]$DataDirectory)
$ErrorActionPreference='Stop'
$version='0.72.1'
$expectedHash='e63faaa417d43660f58202e9c298ad86c25bb221e38fbb90f208e1dedb131361'
$installDirectory=Join-Path ([IO.Path]::GetFullPath($DataDirectory)) "tools\gemini-cli\$version"
New-Item -ItemType Directory -Path $installDirectory -Force | Out-Null
$archive=Join-Path $installDirectory 'gemini-cli-bundle.zip'
if (!(Test-Path -LiteralPath $archive -PathType Leaf) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
  $staged = Join-Path $installDirectory ("gemini-cli-bundle-" + [Guid]::NewGuid() + ".partial")
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/google-gemini/gemini-cli/releases/download/v$version/gemini-cli-bundle.zip" -OutFile $staged -TimeoutSec 120
    if ((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ne $expectedHash) {
      throw 'Official Gemini CLI SHA-256 mismatch; package was not executed.'
    }
    if (Test-Path -LiteralPath $archive -PathType Leaf) {
      [IO.File]::Replace($staged, $archive, [NullString]::Value)
    } else {
      [IO.File]::Move($staged, $archive)
    }
  } finally {
    if (Test-Path -LiteralPath $staged -PathType Leaf) { Remove-Item -LiteralPath $staged -Force }
  }
}
$bundleDirectory=Join-Path $installDirectory 'bundle'
Expand-Archive -LiteralPath $archive -DestinationPath $bundleDirectory -Force
if(-not(Test-Path -LiteralPath (Join-Path $bundleDirectory 'gemini.js'))){throw 'Official CLI entry missing'}
$manifest=@{version=$version;sha256=$expectedHash;source="https://github.com/google-gemini/gemini-cli/releases/tag/v$version"} | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $installDirectory 'install.json'),$manifest,[Text.UTF8Encoding]::new($false))
Write-Output "Official Gemini CLI $version installed and verified."
