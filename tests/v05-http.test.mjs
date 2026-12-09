import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createApp} from '../server.mjs';
test('experiment API previews queue, locks other calls, and pauses whole experiment on run stop',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'awb-v05-'));let release;
  const providers={cache:new Map([['deepseek',{models:[{id:'fixture'}]}]]),generate:async(a,{signal})=>{await new Promise(r=>{release=r;signal.addEventListener('abort',r,{once:true});});if(signal.aborted)throw new Error('abort');return {text:'{}'};}};
  const app=createApp({dataDir:dir,providerService:providers});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  t.after(async()=>{if(app.experiments?.activeId)app.experiments.pause(app.experiments.activeId);release?.();await app.experiments?.promise;await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${app.server.address().port}`,boot=await(await fetch(base+'/api/bootstrap')).json();
  const post=async(url,body={})=>{const r=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':boot.token},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
  const p=(await post('/api/projects',{title:'测试',goal:'g',criteria:'c',mode:'pipeline',agents:['propose','review'].map(role=>({role,provider:'deepseek',model:'fixture'}))})).data;
  const draft=await post('/api/experiments',{projectId:p.id,caseIds:['materials'],repetitions:1});
  assert.equal(draft.status,200,JSON.stringify(draft.data));assert.equal(draft.data.totalRuns,3);assert.equal(app.store.list('runs').length,0);
  assert.equal((await post(`/api/experiments/${draft.data.id}/start`)).status,200);
  while(!release)await new Promise(r=>setTimeout(r,5));
  assert.equal((await post(`/api/projects/${p.id}/run`)).status,400);
  assert.equal((await post('/api/providers/deepseek/connect')).status,400);
  const runId=[...app.engine.active.keys()][0];assert.equal((await post(`/api/runs/${runId}/stop`)).status,200);
  await app.experiments.promise;assert.equal(app.store.list('runs').length,1);assert.equal(app.store.get('experiments',draft.data.id).status,'paused');
});

test('stopping a historical experiment run leaves the active trial running',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'awb-v05-history-'));
  let activeSecond;
  const providers={cache:new Map([['deepseek',{models:[{id:'fixture'}]}]]),generate:async(a,{signal,workspace})=>{
    if(workspace===activeSecond?.workspace){
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      throw new Error('abort');
    }
    if(!activeSecond){activeSecond={firstWorkspace:workspace};}
    if(workspace!==activeSecond.firstWorkspace){
      activeSecond.workspace=workspace;
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      throw new Error('abort');
    }
    return {text:'{}'};
  }};
  const app=createApp({dataDir:dir,providerService:providers});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{if(app.experiments.activeId)app.experiments.pause(app.experiments.activeId);await app.experiments.promise;await new Promise(resolve=>app.server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${app.server.address().port}`,boot=await(await fetch(base+'/api/bootstrap')).json();
  const post=async(url,body={})=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':boot.token},body:JSON.stringify(body)});
  const p=await(await post('/api/projects',{title:'测试',goal:'g',criteria:'c',mode:'pipeline',agents:['propose','review'].map(role=>({role,provider:'deepseek',model:'fixture'}))})).json();
  const exp=await(await post('/api/experiments',{projectId:p.id,caseIds:['materials']})).json();
  assert.equal((await post(`/api/experiments/${exp.id}/start`)).status,200);
  while(!activeSecond?.workspace)await new Promise(resolve=>setTimeout(resolve,5));
  const current=[...app.engine.active.keys()][0];
  const prior=app.store.list('runs').find(r=>r.id!==current);
  assert.equal((await post(`/api/runs/${prior.id}/stop`)).status,400);
  assert.equal(app.engine.active.has(current),true);
  assert.equal((await post(`/api/experiments/${exp.id}/pause`)).status,200);
  await app.experiments.promise;
  assert.equal(app.store.get('experiments',exp.id).status,'paused');
  assert.equal((await(await fetch(base+'/api/health')).json()).version,JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url))).version);
});
