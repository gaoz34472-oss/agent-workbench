import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine, validateProject, exportRun } from '../lib/workflow.mjs';
import { Store } from '../lib/storage.mjs';
import { Providers } from '../lib/providers.mjs';

function setup(t,generate,extra={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-retry-'));
  const engine=new Engine(new Store(dir),{generate});
  t.after(async()=>{for(const id of engine.active.keys())engine.stop(id);for(const id of engine.active.keys())await settle(engine,id);fs.rmSync(dir,{recursive:true,force:true});});
  const project={id:'retry-project',...validateProject({title:'预算与恢复',goal:'输出一条建议',criteria:'一条建议',mode:'pipeline',maxRetries:1,maxCalls:5,maxTotalTokens:0,requestTimeoutSeconds:180,
    agents:[{provider:'deepseek',model:'test',role:'propose'}],...extra})};
  return {engine,project};
}
async function settle(engine,id){for(let n=0;n<500;n++){if(!engine.active.has(id))return engine.store.get('runs',id);await new Promise(r=>setTimeout(r,10));}throw new Error('test timed out');}
function rejected(code,status,retryable=true,extra={}){return Object.assign(new Error('request rejected'),{failure:{code,message:'request rejected',httpStatus:status,retryable,retryAfterMs:1,...extra}});}
const ok={text:'完成',usage:{inputTokens:2,outputTokens:1,totalTokens:3,cachedInputTokens:1,reasoningTokens:1}};

test('new retry settings validate and old projects have no automatic retries',()=>{
  const p=validateProject({title:'t',goal:'g',criteria:'c',mode:'pipeline',agents:[{provider:'deepseek',model:'m',role:'propose'}]});
  assert.equal(p.maxRetries,0);assert.equal(p.requestTimeoutSeconds,180);assert.equal(p.maxTotalTokens,0);
});
test('explicit 429 retry counts each request and keeps usage subsets separate',async t=>{
  let calls=0;const {engine,project}=setup(t,async()=>{if(++calls===1)throw rejected('rate_limit',429);return ok;});
  const run=engine.create(project);engine.start(run.id);const done=await settle(engine,run.id);
  assert.equal(done.status,'completed');assert.equal(calls,2);assert.equal(done.calls,2);assert.equal(done.steps[0].attempts,2);
  assert.equal(done.usage.totalTokens,3);assert.equal(done.usage.cachedInputTokens,1);assert.equal(done.usage.reasoningTokens,1);
});
test('billing failures are not retried and retain recovery guidance',async t=>{
  let calls=0;const {engine,project}=setup(t,async()=>{calls++;throw rejected('billing',402,false,{actionLabel:'管理账单',actionUrl:'https://aistudio.google.com/projects'});});
  const run=engine.create(project);engine.start(run.id);const done=await settle(engine,run.id);
  assert.equal(calls,1);assert.equal(done.status,'failed');assert.equal(done.failure.code,'billing');assert.equal(done.steps[0].failure.httpStatus,402);
  assert.match(exportRun(done),/检查 DeepSeek 账户余额/);
});
test('retry cannot exceed call budget',async t=>{
  let calls=0;const {engine,project}=setup(t,async()=>{calls++;throw rejected('rate_limit',429);},{maxCalls:1});
  const run=engine.create(project);engine.start(run.id);const done=await settle(engine,run.id);
  assert.equal(done.status,'limited');assert.equal(calls,1);
});
test('reported token ceiling stops next step and permits finishing current request',async t=>{
  let calls=0;const {engine,project}=setup(t,async()=>{calls++;return ok;},{maxTotalTokens:2,agents:[{provider:'deepseek',model:'test',role:'propose'},{provider:'deepseek',model:'test',role:'revise'}]});
  const run=engine.create(project);engine.start(run.id);const done=await settle(engine,run.id);
  assert.equal(done.status,'limited');assert.equal(calls,1);assert.equal(done.artifacts.length,1);assert.equal(done.usage.totalTokens,3);
});
test('stop during retry backoff sends no second request',async t=>{
  let attempted;const ready=new Promise(r=>attempted=r);let calls=0;
  const {engine,project}=setup(t,async()=>{calls++;attempted();throw rejected('unavailable',503,true,{retryAfterMs:10000});});
  const run=engine.create(project);engine.start(run.id);await ready;await new Promise(r=>setTimeout(r,30));engine.stop(run.id);
  const done=await settle(engine,run.id);assert.equal(done.status,'cancelled');assert.equal(calls,1);
});
test('per-request timeout stops the pending request with a distinct recoverable failure',async t=>{
  const {engine,project}=setup(t,async(a,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})));
  project.requestTimeoutSeconds=.03; // accelerated unit clock, production validation minimum is 10 seconds
  const run=engine.create(project);engine.start(run.id);const done=await settle(engine,run.id);
  assert.equal(done.status,'failed');assert.equal(done.failure.code,'timeout');assert.equal(done.calls,1);
});
test('failed generation retains reported usage before resume',async t=>{
  let fail=true;const {engine,project}=setup(t,async()=>{if(fail){fail=false;throw Object.assign(rejected('invalid_response',undefined,false),{usage:{inputTokens:5,outputTokens:4,totalTokens:9}});}return ok;});
  const run=engine.create(project);engine.start(run.id);let done=await settle(engine,run.id);assert.equal(done.usage.totalTokens,9);
  engine.start(run.id);done=await settle(engine,run.id);assert.equal(done.status,'completed');assert.equal(done.usage.totalTokens,12);
});

test('request watchdog marks connection timeout instead of retaining ready status',async t=>{
  const {engine,project}=setup(t,async()=>ok);
  const providers=new Providers({get:async()=>'fixture'},{fetcher:async(url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))});
  providers.health.result('deepseek','test',{modelInfo:{requested:'test',actual:['test'],status:'resolved'},usage:{}});
  engine.providers=providers;project.requestTimeoutSeconds=.03;
  const run=engine.create(project);engine.start(run.id);await settle(engine,run.id);
  const health=providers.getHealth('deepseek');assert.equal(health.state,'error');assert.equal(health.models.test.lastError.code,'timeout');
});
