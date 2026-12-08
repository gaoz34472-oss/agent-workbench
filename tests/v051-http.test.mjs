import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createApp} from '../server.mjs';
import {validateProject} from '../lib/workflow.mjs';import {failureInfo,Providers} from '../lib/providers.mjs';
test('new Google client is selectable and keeps official authentication errors distinct',()=>{
 const p=validateProject({title:'Google',goal:'g',criteria:'c',mode:'pipeline',agents:[{role:'propose',provider:'antigravity-cli',model:'gemini-4-neon',effort:'low'}]});assert.equal(p.agents[0].effort,'low');
 assert.equal(failureInfo(Object.assign(new Error('Authentication required'),{code:'auth_required'}),'antigravity-cli').code,'auth');
});

test('Antigravity cannot fall back to an unmanaged global CLI',async()=>{
 const p=new Providers({get:async()=>assert.fail('no API key needed')});
 await assert.rejects(p.discover('antigravity-cli'),/工作台管理/);
 await assert.rejects(p.generate({provider:'antigravity-cli',model:'gemini-4-neon'},{system:'s',prompt:'p'}),/工作台管理/);
});
test('Google login binds its declared provider and cancellation releases locks',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wb-v051-'));
 const login={provider:'antigravity-cli',busy:false,status(){return {provider:this.provider,state:this.busy?'waiting':'idle',active:this.busy,installed:true};},async start(){this.busy=true;return this.status();},async finish(){return this.status();},async cancel(){this.busy=false;return this.status();}};
 const providers={cache:new Map([['gemini-cli',{models:[{id:'old'}]}],['antigravity-cli',{models:[{id:'new'}]}]]),clearHealth(){}};
 const app=createApp({dataDir:root,providerService:providers,loginService:login});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.server.close(r));fs.rmSync(root,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.server.address().port}`,boot=await(await fetch(base+'/api/bootstrap')).json();
 const post=route=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':boot.token},body:'{}'});
 assert.equal((await post('/api/google-login/start')).status,200);assert.equal(providers.cache.has('gemini-cli'),true);assert.equal(providers.cache.has('antigravity-cli'),false);
 assert.equal((await post('/api/providers/codex/connect')).status,400);
 assert.equal((await post('/api/google-login/cancel')).status,200);assert.equal(login.busy,false);
});
