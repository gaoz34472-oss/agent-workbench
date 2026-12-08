import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Gemini installer verifies staged downloads and replaces an invalid cached archive', { skip: process.platform !== 'win32' }, t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-install-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const installer = fileURLToPath(new URL('../scripts/Install-Gemini.ps1', import.meta.url));
  const driver = path.join(dataDir, 'verify-retry.ps1');
  fs.writeFileSync(driver, `
param([string]$Installer,[string]$DataDir)
$ErrorActionPreference = 'Stop'
$directory = Join-Path $DataDir 'tools\\gemini-cli\\0.72.1'
$archive = Join-Path $directory 'gemini-cli-bundle.zip'
$attempt = @{ Count = 0 }
function Invoke-WebRequest {
  param([switch]$UseBasicParsing,[string]$Uri,[string]$OutFile,[int]$TimeoutSec)
  $attempt.Count++
  if ($attempt.Count -eq 1) {
    [IO.File]::WriteAllText($OutFile, 'interrupted')
    throw 'Interrupted mock download'
  }
  if ($attempt.Count -eq 2) {
    [IO.File]::WriteAllText($OutFile, 'corrupt')
    return
  }
  [IO.File]::WriteAllText($OutFile, 'verified')
}
function Get-FileHash {
  param([string]$LiteralPath,[string]$Algorithm)
  $value = [IO.File]::ReadAllText($LiteralPath)
  if ($value -eq 'verified') {
    return @{Hash='e63faaa417d43660f58202e9c298ad86c25bb221e38fbb90f208e1dedb131361'}
  }
  return @{Hash='mismatch'}
}
function Expand-Archive {
  param([string]$LiteralPath,[string]$DestinationPath,[switch]$Force)
  if ($LiteralPath -ne $archive -or [IO.File]::ReadAllText($LiteralPath) -ne 'verified') {
    throw 'Extraction did not receive the promoted verified archive'
  }
  New-Item -ItemType Directory -Path $DestinationPath -Force | Out-Null
  [IO.File]::WriteAllText((Join-Path $DestinationPath 'gemini.js'), 'fixture only')
}
try { & $Installer -DataDirectory $DataDir } catch {
  if ($_.Exception.Message -ne 'Interrupted mock download') { throw }
}
if (Test-Path -LiteralPath $archive) { throw 'Interrupted download became the canonical archive' }
[IO.File]::WriteAllText($archive, 'legacy interrupted download')
try { & $Installer -DataDirectory $DataDir } catch {
  if ($_.Exception.Message -notmatch 'SHA-256 mismatch') { throw }
}
if ($attempt.Count -ne 2) { throw 'Invalid canonical archive prevented a retry' }
if ([IO.File]::ReadAllText($archive) -ne 'legacy interrupted download') {
  throw 'Unverified download replaced the canonical archive'
}
& $Installer -DataDirectory $DataDir
& $Installer -DataDirectory $DataDir
if ($attempt.Count -ne 3) { throw 'A verified archive was not reused' }
if (-not (Test-Path -LiteralPath (Join-Path $directory 'install.json'))) { throw 'Manifest missing' }
if (Get-ChildItem -LiteralPath $directory -Filter '*.partial') { throw 'Staging file was not removed' }
`);
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFileSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', driver, installer, dataDir],
    { encoding: 'utf8', stdio: 'pipe', windowsHide: true });
});
