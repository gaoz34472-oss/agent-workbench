import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {parseInWorker} from '../lib/references.mjs';
test('parser deadline and cancellation release resources and a subsequent parse succeeds',async()=>{
 await assert.rejects(parseInWorker(Buffer.from('test'),'.txt',{timeoutMs:1}),/超过/);
 const controller=new AbortController();controller.abort();await assert.rejects(parseInWorker(Buffer.from('test'),'.txt',{signal:controller.signal}),/取消/);
 assert.match((await parseInWorker(Buffer.from('正常资料'),'.txt')).text,/正常资料/);
});
test('Windows parser job limits native allocations beyond the JavaScript heap',{skip:process.platform!=='win32'},t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reference-memory-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const entry=path.join(dir,'allocation-fixture.mjs'),input=path.join(dir,'input'),output=path.join(dir,'output');
 fs.writeFileSync(input,'fixture');
 fs.writeFileSync(entry,`import fs from 'node:fs';const [input,output]=process.argv.slice(2);await new Promise(r=>{process.stdin.once('data',r);process.stdin.resume();});process.stdin.pause();fs.writeFileSync(input+'.started','ready');const buffers=[];for(let i=0;i<8;i++)buffers.push(Buffer.alloc(64*1024*1024,1));fs.writeFileSync(output,String(buffers.length));`);
 const env={...process.env};delete env.PSModulePath;delete env.NODE_OPTIONS;
 const script=fileURLToPath(new URL('../scripts/Run-ReferenceParser.ps1',import.meta.url));
 const result=spawnSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-NodePath',process.execPath,'-EntryPath',entry,'-InputPath',input,'-OutputPath',output,'-Extension','.txt'],{env,windowsHide:true,timeout:15000,stdio:'ignore'});
 assert.equal(result.error,undefined);assert(fs.existsSync(input+'.started'),'fixture must start inside the assigned job');assert.notEqual(result.status,0);assert(!fs.existsSync(output),'the 512 MiB native allocation must be stopped by the 384 MiB job cap');
});
