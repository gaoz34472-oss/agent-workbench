import test from 'node:test';
import assert from 'node:assert/strict';
import * as planning from '../lib/planning.mjs';
const agents=[{id:'agent-1',provider:'codex',role:'propose'},{id:'agent-2',provider:'deepseek',role:'review'}];
const task=(id,dependsOn=[],access='read')=>({id,agentId:'agent-1',instruction:'独立检查材料',dependsOn,access});
test('planner rejects cycles, missing agents, unauthorized writes',()=>{
  assert.equal(typeof planning.validatePlan,'function');
  assert.throws(()=>planning.validatePlan({tasks:[task('a',['b']),task('b',['a'])]}, {agents}),/循环/);
  assert.throws(()=>planning.validatePlan({tasks:[{...task('a'),agentId:'no'}]}, {agents}),/Agent/);
  assert.throws(()=>planning.validatePlan({tasks:[task('a',[],'write')]}, {agents}),/写入/);
});
test('independent readers overlap; writes exclude all others; dependencies wait',async()=>{
  assert.equal(typeof planning.schedulePlan,'function');
  const tasks=planning.validatePlan({tasks:[task('a'),task('b'),task('w',['a'],'write'),task('c',['w'])]}, {agents,allowWrite:true});
  let active=0,peak=0;const done=[];
  await planning.schedulePlan(tasks,{concurrency:3,signal:new AbortController().signal,completed:new Set(),execute:async t=>{
    if(t.id==='w')assert.equal(active,0);
    if(t.id==='c')assert.ok(done.includes('w'));
    active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,10));active--;done.push(t.id);
  }});
  assert.equal(peak,2);assert.equal(done.length,4);
});
test('scheduler drains running work on budget failure and skips checkpoints',async()=>{
  assert.equal(typeof planning.schedulePlan,'function');
  const tasks=[task('a'),task('b'),task('c')];let finished=false;
  await assert.rejects(planning.schedulePlan(tasks,{concurrency:2,completed:new Set(['a']),signal:new AbortController().signal,execute:async t=>{
    if(t.id==='b')throw Object.assign(new Error('budget'),{code:'LIMIT'});
    await new Promise(r=>setTimeout(r,10));finished=true;
  }}),/budget/);
  assert.equal(finished,true);
});

test('planner rejects mixed-type IDs that would generate the same workflow checkpoint key',()=>{
  const plan={tasks:[task(['alpha']),{...task('alpha'),instruction:'另外核对总价'}]};
  assert.throws(()=>planning.validatePlan(JSON.stringify(plan),{agents}),/子任务编号无效或重复/);
  assert.deepEqual(planning.validatePlan({tasks:[task('alpha'),task('beta',['alpha'])]},{agents}).map(t=>t.id),['alpha','beta']);
});
