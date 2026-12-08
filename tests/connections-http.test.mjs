import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

test('CLI 账号不接收 API Key，自填模型仅对 CLI 开放，续跑也检查模型',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-http-cli-'));
  const providers={cache:new Map(),discover:async id=>{const cat={models:[{id:'sonnet'}],allowCustomModel:true,catalogSource:'configured',message:'模型权限待调用验证'};providers.cache.set(id,cat);return cat;},generate:async()=>{throw new Error('模拟中断');}};
  const app=createApp({dataDir:dir,providerService:providers});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${app.server.address().port}`;const boot=await (await fetch(base+'/api/bootstrap')).json();
  assert.deepEqual(boot.providers.map(p=>p.id),['codex','antigravity-cli','gemini','deepseek','claude-cli','gemini-cli']);assert.equal(boot.providers.find(p=>p.id==='claude-cli').configured,false);
  const post=(url,body={})=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':boot.token},body:JSON.stringify(body)});
  let res=await post('/api/providers/claude-cli/connect',{key:'should-not-save'});assert.equal(res.status,400);assert.match((await res.json()).error,/本机|CLI/);assert.equal(fs.existsSync(path.join(dir,'credentials.json')),false);
  res=await post('/api/providers/claude-cli/connect');assert.equal(res.status,200);assert.equal((await res.json()).catalog.allowCustomModel,true);
  const body={title:'模型选择',goal:'写短文',criteria:'简短',mode:'pipeline',agents:[{role:'propose',provider:'claude-cli',model:'my-exact-model'}]};
  res=await post('/api/projects',body);assert.equal(res.status,200);const project=await res.json();
  res=await post(`/api/projects/${project.id}/run`);assert.equal(res.status,200);const run=await res.json();
  for(let i=0;i<100&&app.engine.active.size;i++)await new Promise(r=>setTimeout(r,5));
  providers.cache.set('claude-cli',{models:[{id:'sonnet'}],allowCustomModel:false});res=await post(`/api/runs/${run.id}/resume`);assert.equal(res.status,400);
  providers.cache.set('gemini',{models:[{id:'real-api-model'}],allowCustomModel:true});body.agents[0].provider='gemini';const p2=await (await post('/api/projects',body)).json();res=await post(`/api/projects/${p2.id}/run`);assert.equal(res.status,400);
});
