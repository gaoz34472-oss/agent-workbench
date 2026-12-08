import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {createApp} from '../server.mjs';
import {BENCHMARKS} from '../lib/benchmarks.mjs';
import {GEMINI_VERSION, GoogleLogin} from '../lib/google-login.mjs';
const model={id:'fixture'};
async function setup(t,login){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-v04-'));const providers={cache:new Map([['deepseek',{models:[model]}]]),generate:async()=>({text:'修改完成',usage:{totalTokens:1}})};const app=createApp({dataDir:dir,providerService:providers,loginService:typeof login==='function'?login(dir):login});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{for(let i=0;app.engine.active.size&&i<100;i++)await new Promise(r=>setTimeout(r,10));await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});const base=`http://127.0.0.1:${app.server.address().port}`;const boot=await(await fetch(base+'/api/bootstrap')).json();const post=async(route,body={})=>{const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':boot.token},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};return {app,post,base};}
const project={title:'测试',goal:'g',criteria:'c',mode:'pipeline',agents:[{name:'作者',role:'propose',provider:'deepseek',model:'fixture'}]};
test('Google login lock blocks probe/run/connect and clears when explicitly finished',async t=>{
  const login={busy:false,status(){return {state:this.busy?'waiting':'idle',active:this.busy,installed:true};},async start(){this.busy=true;return this.status();},async finish(){this.busy=false;return this.status();}};
  const {post}=await setup(t,login);const saved=(await post('/api/projects',project)).body;
  assert.equal((await post('/api/google-login/start',{path:'unused',command:'unused'})).status,400);
  assert.equal(login.busy,false);
  assert.equal((await post('/api/google-login/start')).status,200);
  assert.equal((await post(`/api/projects/${saved.id}/run`)).status,400);assert.equal((await post('/api/providers/deepseek/connect')).status,400);assert.equal((await post('/api/providers/deepseek/probe',{model:'fixture'})).status,400);
  assert.equal((await post('/api/google-login/finish')).status,200);assert.equal(login.busy,false);
});

for (const launchFails of [false, true]) {
  const outcome = launchFails ? 'launch failure' : 'natural window closure';
  test(`first Gemini CLI installation binds managed home after ${outcome} without finish`, async t => {
    const child = new EventEmitter();
    const digest = 'e63faaa417d43660f58202e9c298ad86c25bb221e38fbb90f208e1dedb131361';
    const bundle = dataDir => path.join(dataDir, 'tools', 'gemini-cli', GEMINI_VERSION, 'bundle');
    const { app, post, base } = await setup(t, dataDir => new GoogleLogin({
      dataDir,
      installer: async dataDir => {
        const folder = bundle(dataDir);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, 'gemini.js'), 'Fixture only. Never execute.');
        fs.writeFileSync(path.join(folder, '..', 'install.json'), JSON.stringify({ version: GEMINI_VERSION, sha256: digest }));
      },
      launcher: async () => {
        if (launchFails) throw new Error('Mock terminal launch failure');
        return child;
      }
    }));
    const dataDir = app.store.root;
    const providers = app.engine.providers;
    providers.executables = {};
    let discoveredExecutable;
    providers.discover = async id => {
      discoveredExecutable = providers.executables[id];
      providers.cache.set(id, { models: [model] });
      return providers.cache.get(id);
    };
    const start = await post('/api/google-login/start');
    assert.equal(start.status, launchFails ? 400 : 200, JSON.stringify(start.body));
    if (!launchFails) {
      assert.equal(start.body.state, 'waiting');
      assert.equal((await post('/api/providers/gemini-cli/connect')).status, 400);
      child.emit('close', 0);
    }
    const status = await (await fetch(base + '/api/google-login/status')).json();
    assert.equal(status.state, launchFails ? 'error' : 'idle');
    assert.equal(status.active, false);
    assert.equal(status.authenticated, undefined);
    assert.equal(providers.cache.has('gemini-cli'), false);
    const result = await post('/api/providers/gemini-cli/connect');
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(discoveredExecutable, {
      command: process.execPath, args: [path.join(bundle(dataDir), 'gemini.js')],
      env: { GEMINI_CLI_HOME: path.join(dataDir, 'google-cli-home') }
    });
  });
}
test('revision route validates before child creation and starts immutable linked child',async t=>{
  const {app,post}=await setup(t);const p=(await post('/api/projects',project)).body;const parent=app.engine.create(p);parent.status='completed';parent.artifacts=[{id:'a',text:'原稿'}];parent.finalArtifactId='a';app.store.put('runs',parent);const before=JSON.stringify(app.store.get('runs',parent.id));
  assert.equal((await post(`/api/runs/${parent.id}/revise`,{artifactId:'a',feedback:'重写',agentId:'missing'})).status,400);assert.equal(app.store.list('runs').length,1);
  const result=await post(`/api/runs/${parent.id}/revise`,{artifactId:'a',feedback:'重写',agentId:p.agents[0].id});assert.equal(result.status,200);assert.notEqual(result.body.id,parent.id);assert.equal(result.body.revisionRequest.sourceRunId,parent.id);assert.equal(JSON.stringify(app.store.get('runs',parent.id)),before);
});
test('edited benchmark inputs are saved as ordinary project',async t=>{const {post,base}=await setup(t);const fixture=BENCHMARKS[0];const saved=(await post('/api/projects',{...project,...fixture,benchmarkId:fixture.id,goal:'自定义目标'})).body;assert(!saved.benchmarkId);const results=await(await fetch(base+'/api/benchmarks/results')).json();assert.deepEqual(results.results,[]);});

test('revision HTTP resume does not attempt discovery of an unused writer', async t => {
  const { app, post } = await setup(t);
  const discovery = [];
  app.engine.providers.discover = async provider => {
    discovery.push(provider);
    throw new Error('Provider unavailable');
  };
  let reviewerFails = true;
  app.engine.providers.generate = async agent => {
    if (agent.role === 'propose') return { text: '修改完成' };
    if (reviewerFails) throw new Error('Temporary reviewer failure');
    return { text: JSON.stringify({
      decision: 'pass', score: 100, summary: '通过',
      criteria: [
        { criterionId: 'C1', requirement: 'c', met: true, evidence: '新版' },
        { criterionId: 'F1', requirement: '重写', met: true, evidence: '新版' },
      ],
      issues: []
    }) };
  };
  const saved = (await post('/api/projects', {
    ...project, mode: 'compare',
    agents: [...project.agents,
      { name: '备用作者', role: 'propose', provider: 'gemini-cli', model: 'fixture' },
      { name: '评审者', role: 'review', provider: 'deepseek', model: 'fixture' }]
  })).body;
  const parent = app.engine.create(saved);
  parent.status = 'completed';
  parent.artifacts = [{ id: 'a', text: '原稿' }];
  app.store.put('runs', parent);
  const launched = await post(`/api/runs/${parent.id}/revise`, {
    artifactId: 'a', feedback: '重写', agentId: saved.agents[0].id
  });
  assert.equal(launched.status, 200, JSON.stringify(launched.body));
  const childId = launched.body.id;
  for (let i = 0; app.engine.active.has(childId) && i < 100; i++) await new Promise(r => setTimeout(r, 10));
  const failed = app.store.get('runs', childId);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.steps[0].status, 'completed');
  reviewerFails = false;
  const retried = await post(`/api/runs/${childId}/resume`);
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  for (let i = 0; app.engine.active.has(childId) && i < 100; i++) await new Promise(r => setTimeout(r, 10));
  const resumed = app.store.get('runs', childId);
  assert.equal(resumed.status, 'review_passed');
  assert.deepEqual(discovery, []);
  assert.deepEqual(resumed.steps[0], failed.steps[0]);
});
