import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const windows = { skip: process.platform !== 'win32' };
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const helper = path.join(root, 'scripts', 'Workbench.Runtime.ps1');

function fixture(t) {
  // Windows CI can expose TEMP through an 8.3 alias. PowerShell and Node's ESM
  // loader expand it, so use the same native path for fixture records and hashes.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workbench install spaces ')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runPS(dir, code) {
  const script = path.join(dir, 'driver.ps1');
  fs.writeFileSync(script, "\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n" + code);
  const env = { ...process.env };
  // Node may inherit PowerShell 7's module directories; let Windows PowerShell use its own defaults.
  delete env.PSModulePath;
  return spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', env, windowsHide: true, timeout: 30000 });
}
function success(result) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout.trim();
}

test('runtime selection skips an old PATH Node and validates the Codex fallback in a spaced path', windows, t => {
  const dir = fixture(t);
  const old = path.join(dir, 'old node.ps1');
  const good = path.join(dir, 'good node.ps1');
  fs.writeFileSync(old, "'v22.9.0'");
  fs.writeFileSync(good, "'v24.23.0'");
  success(runPS(dir, `
. ${quote(helper)}
function Get-WorkbenchNodeCandidates { param($Root) @(
  [pscustomobject]@{Path=${quote(old)};Source='PATH'},
  [pscustomobject]@{Path=${quote(good)};Source='Codex'}
) }
$node = Find-WorkbenchNode -Root ${quote(dir)}
if ($node.Path -ne ${quote(good)} -or $node.Version -ne '24.23.0' -or $node.Source -ne 'Codex') { throw 'Compatible fallback was not selected' }
`));
});

test('runtime selection retains a compatible PATH Node and rejects malformed or failing executables', windows, t => {
  const dir = fixture(t);
  const good = path.join(dir, 'good.ps1'), bad = path.join(dir, 'bad.ps1'), failed = path.join(dir, 'failed.ps1');
  fs.writeFileSync(good, "'v24.5.0'");
  fs.writeFileSync(bad, "'not-node 99.0.0'");
  fs.writeFileSync(failed, "throw 'fixture version failure'");
  success(runPS(dir, `
. ${quote(helper)}
function Get-WorkbenchNodeCandidates { param($Root) @(
  [pscustomobject]@{Path=${quote(failed)};Source='PATH'},
  [pscustomobject]@{Path=${quote(bad)};Source='PATH'},
  [pscustomobject]@{Path=${quote(good)};Source='PATH'},
  [pscustomobject]@{Path='missing.exe';Source='Codex'}
) }
$node = Find-WorkbenchNode -Root ${quote(dir)}
if ($node.Path -ne ${quote(good)} -or $node.Source -ne 'PATH') { throw 'Compatible PATH priority lost' }
function Get-WorkbenchNodeCandidates { param($Root) @() }
if ($null -ne (Find-WorkbenchNode -Root ${quote(dir)})) { throw 'Missing runtime was accepted' }
`));
});

test('instance identity matches the server UTF-8 absolute-path hash and rejects other roots or versions', windows, t => {
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '0.6.0-test' }));
  const id = createHash('sha256').update(path.resolve(dir)).digest('hex').slice(0, 16);
  success(runPS(dir, `
. ${quote(helper)}
$identity = Get-WorkbenchIdentity -Root ${quote(dir)}
if ($identity.InstanceId -ne '${id}') { throw 'Root hash does not match server contract' }
$health = @{app='agent-workbench';ok=$true;instanceId='${id}';version='0.6.0-test'}
if (-not (Test-WorkbenchHealth -Health $health -Identity $identity)) { throw 'Matching server rejected' }
$health.instanceId='different-root'
if (Test-WorkbenchHealth -Health $health -Identity $identity) { throw 'Other root accepted' }
$health.instanceId='${id}'; $health.version='0.5.1'
if (Test-WorkbenchHealth -Health $health -Identity $identity) { throw 'Other version accepted' }
if (Test-WorkbenchHealth -Health @{app='agent-workbench';version='0.6.0-test'} -Identity $identity) { throw 'Legacy health accepted without identity' }
`));
});

test('setup diagnostics cannot download or call a model when runtime is missing', windows, t => {
  const dir = fixture(t);
  const output = runPS(dir, `
function Get-Command { param($Name,$ErrorAction,[switch]$All) @() }
function Get-AppxPackage { param($Name,$ErrorAction) @() }
function Invoke-WebRequest { throw 'UNEXPECTED_DOWNLOAD' }
function Start-Process { throw 'UNEXPECTED_PROCESS' }
& ${quote(path.join(root, 'Setup.ps1'))}
exit $LASTEXITCODE
`);
  assert.equal(output.status, 1, output.stdout + output.stderr);
  assert.match(output.stdout + output.stderr, /InstallRuntime/);
  assert.doesNotMatch(output.stdout + output.stderr, /UNEXPECTED_/);
});

test('portable installer rejects corrupt downloads before extraction and cleans staging', windows, t => {
  const dir = fixture(t);
  success(runPS(dir, `
function Invoke-WebRequest {
  param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
  if ($Uri -notmatch '^https://nodejs[.]org/dist/v24[.]23[.]0/node-v24[.]23[.]0-win-(x64|arm64)[.]zip$') { throw 'Unexpected download origin' }
  [IO.File]::WriteAllText($OutFile,'corrupt fixture')
}
function Expand-Archive { throw 'UNVERIFIED_EXTRACTION' }
$rejected=$false
try { & ${quote(path.join(root, 'scripts', 'Install-Node.ps1'))} -AppRoot ${quote(dir)} } catch {
  if ($_.Exception.Message -notmatch 'SHA-256') { throw }
  $rejected=$true
}
if (-not $rejected) { throw 'Corrupt download accepted' }
if (Get-ChildItem -LiteralPath ${quote(dir)} -Recurse -Force | Where-Object { $_.Name -like '*.partial' -or $_.Name -like '.stage-*' -or $_.Name -eq 'node.exe' }) { throw 'Unverified install or staging remains' }
`));
});

test('portable installer extracts only verified node.exe and LICENSE, ignores long npm paths, and reuses its runtime', windows, t => {
  const dir = fixture(t);
  success(runPS(dir, `
$fixtureExe = Join-Path ${quote(dir)} 'version-fixture.exe'
Add-Type -TypeDefinition 'public class NodeVersionFixture { public static void Main() { System.Console.WriteLine("v24.23.0"); } }' -OutputAssembly $fixtureExe -OutputType ConsoleApplication
Add-Type -AssemblyName System.IO.Compression.FileSystem, System.IO.Compression
$fixtureArchive = Join-Path ${quote(dir)} 'fixture.zip'
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
$bundle = 'node-v24.23.0-win-' + $arch
$zip = [IO.Compression.ZipFile]::Open($fixtureArchive,[IO.Compression.ZipArchiveMode]::Create)
try {
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$fixtureExe,"$bundle/node.exe") | Out-Null
  $license = $zip.CreateEntry("$bundle/LICENSE")
  $writer = [IO.StreamWriter]::new($license.Open())
  try { $writer.Write('fixture license') } finally { $writer.Dispose() }
  $zip.CreateEntry("$bundle/node_modules/npm/" + ('deep/' * 45) + 'npm-marker.txt') | Out-Null
} finally { $zip.Dispose() }
$attempt = @{Downloads=0;Verified=$false}
$previousPath = $env:PATH
function Invoke-WebRequest {
  param($Uri,$OutFile,$TimeoutSec,[switch]$UseBasicParsing)
  $attempt.Downloads++
  Copy-Item -LiteralPath $fixtureArchive -Destination $OutFile
}
function Get-FileHash {
  param($LiteralPath,$Algorithm)
  if ((Get-Item -LiteralPath $LiteralPath).Length -ne (Get-Item -LiteralPath $fixtureArchive).Length -or $Algorithm -ne 'SHA256') { throw 'Wrong verification input' }
  $attempt.Verified=$true
  $value = if ($LiteralPath -like '*win-arm64*') { 'aae1d7736df4a9ba8d29aa4e15690b067f3444d19c1988ffddc9edfa7e9fc348' } else { '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772' }
  return @{Hash=$value}
}
& ${quote(path.join(root, 'scripts', 'Install-Node.ps1'))} -AppRoot ${quote(dir)}
& ${quote(path.join(root, 'scripts', 'Install-Node.ps1'))} -AppRoot ${quote(dir)}
if ($attempt.Downloads -ne 1) { throw 'Installed runtime was downloaded again' }
if ($env:PATH -ne $previousPath) { throw 'Installer modified PATH' }
. ${quote(helper)}
function Get-Command { param($Name,$ErrorAction,[switch]$All) @() }
function Get-AppxPackage { param($Name,$ErrorAction) @() }
$local = Find-WorkbenchNode -Root ${quote(dir)}
if ($local.Source -ne 'local portable' -or $local.Version -ne '24.23.0') { throw 'Installed runtime is not discoverable' }
$installed = Get-ChildItem -LiteralPath (Split-Path -Parent $local.Path) -Recurse
if ($installed.Count -ne 2 -or -not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $local.Path) 'LICENSE'))) { throw 'Runtime did not retain exactly node.exe and LICENSE' }
if (Get-ChildItem -LiteralPath ${quote(dir)} -Recurse -Force | Where-Object { $_.Name -like '*.partial' -or $_.Name -like '.stage-*' }) { throw 'Installer staging remains' }
`));
});

test('start CMD preserves a failing exit code and a visible actionable error', windows, t => {
  const dir = fixture(t);
  const output = runPS(dir, `
$env:PORT='invalid'
& ${quote(path.join(root, 'Start.cmd'))} -NoBrowser
exit $LASTEXITCODE
`);
  assert.equal(output.status, 1, output.stdout + output.stderr);
  assert.match(output.stdout + output.stderr, /PORT must be an integer/);
  assert.match(output.stdout, /Run Diagnose.cmd/);
});

test('stop refuses a stale process record pointing to another script', windows, t => {
  const dir = fixture(t);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, '.data'));
  fs.copyFileSync(helper, path.join(dir, 'scripts', 'Workbench.Runtime.ps1'));
  fs.copyFileSync(path.join(root, 'Stop.ps1'), path.join(dir, 'Stop.ps1'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({version:'0.6.0-test'}));
  fs.writeFileSync(path.join(dir, '.data', 'server.json'), JSON.stringify({pid:1234,root:dir,port:4317}));
  const output = runPS(dir, `
function Get-CimInstance { param($ClassName,$Filter,$ErrorAction) @{Name='node.exe';CommandLine='node.exe "C:\\other\\server.mjs"';ProcessId=1234} }
& ${quote(path.join(dir, 'Stop.ps1'))}
exit $LASTEXITCODE
`);
  assert.equal(output.status, 0, output.stdout + output.stderr);
  assert.match(output.stdout, /No matching.*No process was stopped/);
});

async function launch(script, port, args = [], appRoot = root) {
  const env = { ...process.env, PORT: String(port) };
  const originalPath = Object.entries(env).find(([name]) => name.toLowerCase() === 'path')?.[1] ?? '';
  for (const name of Object.keys(env)) if (name.toLowerCase() === 'path' || name.toLowerCase() === 'psmodulepath') delete env[name];
  env.Path = path.dirname(process.execPath) + ';' + originalPath;
  const child = spawn(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(appRoot, script), ...args], {
    windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  // Start-Process can leave inherited pipe handles open in the detached server.
  // Completion here means the launcher exited, not that its background server exited.
  const status = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  child.stdout.destroy();
  child.stderr.destroy();
  return { status, stdout, stderr };
}

test('start rejects a healthy Workbench from another root without opening it', windows, async t => {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
  const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({app:'agent-workbench',ok:true,version,instanceId:'wrong-copy'})); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const result = await launch('Start.ps1', server.address().port, ['-NoBrowser']);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /another|different|occupied/i);
  assert.match(result.stdout + result.stderr, /PORT|Stop\.cmd/);
});

test('start recognizes the same root and version without launching another process', windows, async t => {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
  const instanceId = createHash('sha256').update(path.resolve(root)).digest('hex').slice(0,16);
  const server = http.createServer((_req, res) => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({app:'agent-workbench',ok:true,version,instanceId})); });
  await new Promise(resolve => server.listen(0,'127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const result = await launch('Start.ps1', server.address().port, ['-NoBrowser']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /http:\/\/127\.0\.0\.1:/);
});

test('setup start and safe stop work from a spaced folder while retaining existing data', windows, async t => {
  const dir = fixture(t);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, '.data'));
  for (const file of ['Start.ps1','Stop.ps1','Setup.ps1','Diagnose.ps1']) fs.copyFileSync(path.join(root,file), path.join(dir,file));
  fs.copyFileSync(helper,path.join(dir,'scripts','Workbench.Runtime.ps1'));
  fs.writeFileSync(path.join(dir,'package.json'), JSON.stringify({type:'module',version:'0.6.0-fixture'}));
  fs.writeFileSync(path.join(dir,'.data','keep.txt'), 'existing user data');
  fs.writeFileSync(path.join(dir,'server.mjs'), `
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url'; import {createHash} from 'node:crypto';
const root=path.dirname(fileURLToPath(import.meta.url));
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');
  if(req.url==='/api/health')res.end(JSON.stringify({app:'agent-workbench',ok:true,version:'0.6.0-fixture',instanceId:createHash('sha256').update(root).digest('hex').slice(0,16)}));
  else if(req.url==='/api/bootstrap')res.end(JSON.stringify({token:'fixture-token'}));
  else if(req.url==='/api/shutdown'&&req.method==='POST'&&req.headers['x-workbench-token']==='fixture-token'){res.end('{}');server.close();}
  else {res.writeHead(404);res.end('{}');}
});
server.listen(Number(process.env.PORT),'127.0.0.1',()=>fs.writeFileSync(path.join(root,'.data','server.json'),JSON.stringify({pid:process.pid,port:Number(process.env.PORT),root})));
`);
  const reservation = http.createServer();
  await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));
  const port=reservation.address().port;
  await new Promise(resolve=>reservation.close(resolve));
  t.after(async()=> {
    const record=path.join(dir,'.data','server.json');
    if(fs.existsSync(record)) {
      try { await fetch(`http://127.0.0.1:${port}/api/shutdown`,{method:'POST',headers:{'X-Workbench-Token':'fixture-token'}}); } catch {}
    }
  });
  assert.equal((await launch('Setup.ps1',port,[],dir)).status,0);
  const started=await launch('Start.ps1',port,['-NoBrowser'],dir);
  assert.equal(started.status,0,started.stdout+started.stderr);
  const response=await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal((await response.json()).version,'0.6.0-fixture');
  const stopped=await launch('Stop.ps1',port,[],dir);
  assert.equal(stopped.status,0,stopped.stdout+stopped.stderr);
  assert.match(stopped.stdout,/Workbench stopped/);
  assert.equal(fs.readFileSync(path.join(dir,'.data','keep.txt'),'utf8'),'existing user data');
});

test('stop supports the relative server.mjs command used by npm start while checking root and health identity', windows, async t => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workbench relative stop spaces ')));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, '.data'));
  fs.copyFileSync(helper,path.join(dir,'scripts','Workbench.Runtime.ps1'));
  fs.copyFileSync(path.join(root,'Stop.ps1'),path.join(dir,'Stop.ps1'));
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({type:'module',version:'0.6.0-fixture'}));
  fs.writeFileSync(path.join(dir,'server.mjs'), `
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import {createHash} from 'node:crypto';
const root=process.cwd(),record=path.join(root,'.data','server.json');
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');
  if(req.url==='/api/health')res.end(JSON.stringify({app:'agent-workbench',ok:true,version:'0.6.0-fixture',instanceId:fs.existsSync(path.join(root,'.data','wrong-identity'))?'another-copy':createHash('sha256').update(root).digest('hex').slice(0,16)}));
  else if(req.url==='/api/bootstrap')res.end(JSON.stringify({token:'fixture-token'}));
  else if(req.url==='/api/shutdown'&&req.method==='POST'&&req.headers['x-workbench-token']==='fixture-token'){res.end('{}');server.close();}
  else {res.writeHead(404);res.end('{}');}
});
server.listen(0,'127.0.0.1',()=>{fs.writeFileSync(record,JSON.stringify({pid:process.pid,port:server.address().port,root}));console.log('ready');});
`);
  const child = spawn(process.execPath,['--use-env-proxy','server.mjs'],{cwd:dir,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const childExit = new Promise(resolve=>child.once('exit',resolve));
  t.after(async()=> {
    if(child.exitCode===null) child.kill();
    await childExit;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  await new Promise((resolve,reject)=> {
    child.once('error',reject);
    child.stdout.once('data',resolve);
    child.once('exit',code=>reject(new Error('Fixture exited before readiness: '+code)));
  });
  const recordPath=path.join(dir,'.data','server.json');
  const record=JSON.parse(fs.readFileSync(recordPath));
  fs.writeFileSync(recordPath,JSON.stringify({...record,root:dir+'-other'}));
  const wrongRoot=await launch('Stop.ps1',record.port,[],dir);
  assert.equal(wrongRoot.status,1,wrongRoot.stdout+wrongRoot.stderr);
  assert.match(wrongRoot.stderr,/record belongs to another folder/);
  fs.writeFileSync(recordPath,JSON.stringify(record));
  const marker=path.join(dir,'.data','wrong-identity');
  fs.writeFileSync(marker,'fixture');
  const wrongIdentity=await launch('Stop.ps1',record.port,[],dir);
  assert.equal(wrongIdentity.status,1,wrongIdentity.stdout+wrongIdentity.stderr);
  assert.match(wrongIdentity.stderr,/listener identity does not match/);
  fs.unlinkSync(marker);
  const stopped=await launch('Stop.ps1',record.port,[],dir);
  assert.equal(stopped.status,0,stopped.stdout+stopped.stderr);
  assert.match(stopped.stdout,/Workbench stopped/);
  assert.equal(await childExit,0);
});
