import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
import { Providers } from '../lib/providers.mjs';

async function setup(t,providers){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-health-http-'));
  const app=createApp({dataDir:dir,providerService:providers});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  t.after(async()=>{await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const boot=await(await fetch(base+'/api/bootstrap')).json();
  const post=async(route,body={})=>{const res=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':boot.token},body:JSON.stringify(body)});return {status:res.status,body:await res.json()};};
  return {app,base,post};
}
const project={title:'HTTP测试',goal:'输出OK',criteria:'OK',mode:'pipeline',agents:[{provider:'gemini',model:'gemini-test',role:'propose'}]};
test('model probe validates model, exposes live billing state and catalog refresh does not erase it',async t=>{
  let generations=0;
  const providers=new Providers({get:async()=>'TEST_SECRET'}, {fetcher:async(url,opt)=>new Response(JSON.stringify(opt.method==='GET'?{models:[{name:'models/gemini-test',supportedGenerationMethods:['generateContent']}]}:(generations++,{error:{message:'TEST_SECRET depleted'}})),{status:opt.method==='GET'?200:402})});
  await providers.discover('gemini');const {base,post}=await setup(t,providers);
  let r=await post('/api/providers/gemini/probe',{model:'not-present'});assert.equal(r.status,400);assert.equal(generations,0);
  r=await post('/api/providers/gemini/probe',{model:'gemini-test'});assert.equal(r.status,400);assert.equal(r.body.failure.code,'billing');assert.equal(generations,1);assert(!JSON.stringify(r.body).includes('TEST_SECRET'));
  assert.equal(r.body.health.state,'blocked');
  await post('/api/providers/gemini/connect');
  const boot=await(await fetch(base+'/api/bootstrap')).json();assert.equal(boot.providers.find(p=>p.id==='gemini').health.state,'blocked');assert.equal(boot.activeProbe,null);
});
test('probe is exclusive with another probe, project start, and credential mutation',{timeout:5000},async t=>{
  let release,entered;const started=new Promise(r=>entered=r);
  const providers={cache:new Map([['gemini',{models:[{id:'gemini-test'}]}]]),getHealth:()=>({state:'catalog_ready',models:{}}),probe:async()=>{entered();await new Promise(r=>release=r);return {text:'OK',model:'resolved',usage:{totalTokens:2}};},generate:async()=>({text:'OK',usage:{}})};
  const {base,post}=await setup(t,providers);const saved=(await post('/api/projects',project)).body;
  const pending=post('/api/providers/gemini/probe',{model:'gemini-test'});await started;
  try{
    const boot=await(await fetch(base+'/api/bootstrap')).json();assert.deepEqual(boot.activeProbe,{provider:'gemini',model:'gemini-test'});
    assert.equal((await post('/api/providers/gemini/probe',{model:'gemini-test'})).status,400);
    assert.equal((await post(`/api/projects/${saved.id}/run`)).status,400);
    assert.equal((await post('/api/providers/gemini/connect',{key:'do-not-save'})).status,400);
  }finally{release();}
  const r=await pending;assert.equal(r.status,200);assert.equal(r.body.result.usage.totalTokens,2);assert.equal(r.body.result.text,undefined);
});
test('human acceptance is explicit, retained on export and never changes model status',async t=>{
  const providers={cache:new Map(),generate:async()=>({text:'OK',usage:{}})};const {app,base,post}=await setup(t,providers);
  const run=app.engine.create({id:'project',...project});
  let r=await post(`/api/runs/${run.id}/accept`,{decision:'accepted'});assert.equal(r.status,400);
  run.status='needs_attention';run.artifacts=[{id:'artifact',text:'OK',score:50}];run.bestArtifactId='artifact';run.finalArtifactId='artifact';app.store.put('runs',run);
  r=await post(`/api/runs/${run.id}/accept`,{decision:'accepted',note:'已人工核对'});assert.equal(r.status,200);assert.equal(r.body.status,'needs_attention');assert.equal(r.body.humanReview.decision,'accepted');
  assert.match(await(await fetch(base+`/api/runs/${run.id}/export`)).text(),/已人工核对/);
  r=await post(`/api/runs/${run.id}/accept`,{decision:'pass'});assert.equal(r.status,400);
});

test('pending connection discovery prevents stale credential changes and run starts',{timeout:5000},async t=>{
  let entered,release;const started=new Promise(r=>entered=r);
  const providers={cache:new Map([['gemini',{models:[{id:'gemini-test'}]}]]),discover:async()=>{entered();await new Promise(r=>release=r);const catalog={models:[{id:'gemini-test'}]};providers.cache.set('gemini',catalog);return catalog;}};
  const {app,base,post}=await setup(t,providers);const saved=(await post('/api/projects',project)).body;
  const pending=post('/api/providers/gemini/connect');await started;
  try{
    const boot=await(await fetch(base+'/api/bootstrap')).json();
    const removed=await fetch(base+'/api/providers/gemini',{method:'DELETE',headers:{'X-Workbench-Token':boot.token}});
    assert.equal(removed.status,400);
    assert.equal((await post('/api/providers/gemini/connect',{key:'must-not-write'})).status,400);
    assert.equal((await post(`/api/projects/${saved.id}/run`)).status,400);
    assert.equal((await post('/api/providers/gemini/probe',{model:'gemini-test'})).status,400);
    assert.equal(app.secrets.status('gemini').configured,false);
  }finally{release();await pending;}
  assert.equal((await(await fetch(base+'/api/bootstrap')).json()).activeConnection,null);
});
