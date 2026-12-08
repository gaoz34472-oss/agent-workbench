param([Parameter(Mandatory=$true)][string]$DataDirectory)
$ErrorActionPreference='Stop'
$version='1.5.26'
$expectedHash='9cfbf2253b0f7dd4d9bf8b9e8cef9f7d3b62726a567bc7af151baa85616130b8c8673dbe8a3e45119eecd69978ba2ef98a4bec84d1286b088b9ac3f72cc99745'
$source='https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.26-5842117080252416/windows-x64/cli_windows_x64.exe'
if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'This verified package supports Windows x64 only.' }
$installDirectory=Join-Path ([IO.Path]::GetFullPath($DataDirectory)) "tools\antigravity-cli\$version"
[IO.Directory]::CreateDirectory($installDirectory) | Out-Null
$binary=Join-Path $installDirectory 'agy.exe'
if (!(Test-Path -LiteralPath $binary -PathType Leaf) -or (Get-FileHash -LiteralPath $binary -Algorithm SHA512).Hash -ne $expectedHash) {
 $staged=Join-Path $installDirectory ('agy-'+[Guid]::NewGuid()+'.exe')
 try {
  Invoke-WebRequest -UseBasicParsing -Uri $source -OutFile $staged -TimeoutSec 180
  if ((Get-FileHash -LiteralPath $staged -Algorithm SHA512).Hash -ne $expectedHash) {throw 'Official Antigravity SHA512 mismatch; package not executed.'}
  $signature=Get-AuthenticodeSignature -LiteralPath $staged
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Google LLC') {throw 'Official Google signature validation failed.'}
  if (Test-Path -LiteralPath $binary) {[IO.File]::Replace($staged,$binary,[NullString]::Value)} else {[IO.File]::Move($staged,$binary)}
 } finally {if(Test-Path -LiteralPath $staged){Remove-Item -LiteralPath $staged -Force}}
}
$signature=Get-AuthenticodeSignature -LiteralPath $binary
if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Google LLC'){throw 'Installed Google signature is invalid.'}
[IO.File]::WriteAllText((Join-Path $installDirectory 'install.json'),(@{version=$version;sha512=$expectedHash;source=$source} | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
Write-Output "Official Antigravity CLI $version verified. PATH and shell profiles unchanged."
