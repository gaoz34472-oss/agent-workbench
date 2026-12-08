import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {createApp,ROOT} from '../server.mjs';import {validateProject} from '../lib/workflow.mjs';

test('health identifies this installation and demo browsing never invokes providers',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wb-demo-http-'));let calls=0;
 const app=createApp({dataDir:dir,providerService:{cache:new Map(),generate:()=>{calls++;throw new Error('unexpected generation');},discover:()=>{calls++;throw new Error('unexpected discovery');}}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.server.address().port}`;
 const health=await(await fetch(base+'/api/health')).json();assert.equal(health.instanceId,createHash('sha256').update(path.resolve(ROOT)).digest('hex').slice(0,16));assert.equal(health.version,JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url))).version);
 const bootstrap=await(await fetch(base+'/api/bootstrap')).json();assert.equal(bootstrap.demos.length,1);
 const demo=bootstrap.demos[0];assert.equal(demo.id,'procurement');assert.equal(demo.inputFiles[0].bytes,Buffer.byteLength(demo.inputFiles[0].content));assert.equal(demo.inputFiles[0].id,'file-1');const p=validateProject({...demo,agents:[{name:'Writer',role:'propose',provider:'codex',model:'fixture'}]});
 assert.equal(p.inputFiles[0].name,'procurement.json');assert.ok(p.executionTools.some(x=>x.type==='assert'&&x.checks.some(c=>c.path==='total'&&c.expected===4854)));
 const page=await fetch(base+'/demo.html');assert.equal(page.status,200);assert.match(await page.text(),/recorded|已录制/i);
 assert.equal((await fetch(base+'/.data/credentials.json')).status,404);assert.equal(calls,0);assert.equal(app.store.list('projects').length,0);assert.equal(app.store.list('runs').length,0);
});
