import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/storage.mjs';
import { Engine, validateProject, exportRun } from '../lib/workflow.mjs';

const review=passed=>JSON.stringify({decision:passed?'pass':'revise',score:passed?95:40,summary:passed?'完整':'缺少步骤',criteria:[{criterionId:'C1',requirement:'步骤',met:passed,evidence:passed?'三步齐全':'只有概述'}],issues:passed?[]:[{id:'P1',severity:'major',problem:'缺少步骤',evidence:'正文',suggestion:'补充三步'}]});
function project(extra={}){return {id:'collab-test',...validateProject({title:'协作测试',goal:'制作方案',criteria:'步骤',maxRounds:2,maxDiscussionRounds:1,maxCalls:20,agents:[{name:'作者',provider:'codex',model:'chosen-a',role:'propose'},{name:'评审',provider:'codex',model:'chosen-b',role:'review'},{name:'修改',provider:'codex',model:'chosen-c',role:'revise'}],...extra})};}
function engine(t,generate){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-collab-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return new Engine(new Store(dir),{generate});}
async function settle(e,id){for(let i=0;i<400;i++){if(!e.active.has(id))return e.store.get('runs',id);await new Promise(r=>setTimeout(r,5));}throw new Error('timeout');}

test('Antigravity workflow persists and resumes the official session before sending later tasks',async t=>{
 const calls=[];const e=engine(t,async(a,o)=>{calls.push(o);assert.equal(typeof o.onSession,'function');await o.onSession(o.sessionId||'official-agy-session');return {text:'文字成果',sessionId:'official-agy-session',model:a.model,usage:{totalTokens:3}};});
 const p=project({mode:'pipeline',agents:[{role:'propose',provider:'antigravity-cli',model:'gemini-4-hydrogen'}]});const r=e.create(p),signal=new AbortController().signal;
 await e.step(r,p.agents[0],'first','第一项任务',signal);await e.step(r,p.agents[0],'second','第二项任务',signal);
 assert.equal(calls[0].sessionId,undefined);assert.equal(calls[1].sessionId,'official-agy-session');assert.ok(!calls[1].prompt.includes('此角色此前的对话'));
 const saved=e.store.get('runs',r.id);assert.equal(Object.values(saved.sessions)[0].native,true);assert.equal(saved.steps[1].sessionId,'official-agy-session');
});

test('旧项目默认不讨论，讨论次数只接受 0..2',()=>{
  assert.equal(project({maxDiscussionRounds:undefined}).maxDiscussionRounds,0);
  assert.equal(project({maxDiscussionRounds:2}).maxDiscussionRounds,2);
  assert.equal(project({maxDiscussionRounds:99}).maxDiscussionRounds,0);
});
test('评审→作者回应→评审追问→修改，原生会话按角色恢复且新稿独立评审',async t=>{
  const calls=[];
  const e=engine(t,async(a,o)=>{
    const n=calls.length;calls.push({agent:a,...o});
    o.onSession?.(o.sessionId||`native-${n}`);
    return {text:['初稿',review(false),'作者回应：同意补充','保留 P1，请写三步','新版三步',review(true)][n],model:a.model,usage:{totalTokens:1}};
  });
  const r=e.create(project());e.start(r.id);const done=await settle(e,r.id);
  assert.equal(done.status,'review_passed');assert.equal(done.calls,6);assert.equal(done.artifacts.length,2);
  assert.equal(calls[2].sessionId,'native-0');assert.equal(calls[3].sessionId,'native-1');assert.equal(calls[5].sessionId,undefined);
  assert.match(calls[4].prompt,/作者回应：同意补充/);assert.match(calls[4].prompt,/保留 P1/);
  assert.ok(!calls[5].prompt.includes('作者回应：同意补充'));
  assert.equal(done.messages.length,3);assert.ok(done.messages.every(m=>m.status==='delivered'));
  assert.equal(done.messages[1].replyTo,done.messages[0].id);assert.equal(done.messages[2].replyTo,done.messages[1].id);
  assert.equal(new Set(done.messages.map(m=>m.id)).size,3);assert.match(exportRun(done),/协作消息/);
});
test('会话 ID 在调用失败前落盘，继续时复用并跳过已完成讨论',async t=>{
  let fail=true;const seen=[];
  const e=engine(t,async(a,o)=>{
    seen.push({role:a.role,sessionId:o.sessionId,prompt:o.prompt});
    o.onSession?.(o.sessionId||`persist-${seen.length}`);
    if(seen.length===4&&fail){fail=false;throw new Error('connection lost');}
    const discussion=o.system.includes('讨论');
    return {text:discussion?'讨论答复':a.role==='review'?review(seen.length>5):a.role==='propose'?'初稿':'新版',usage:{}};
  });
  const r=e.create(project());e.start(r.id);let done=await settle(e,r.id);
  assert.equal(done.status,'failed');assert.equal(done.messages.length,2);
  const ids=done.messages.map(m=>m.id);const savedId=done.steps.at(-1).sessionId;assert.ok(savedId);
  e.start(r.id);done=await settle(e,r.id);
  assert.equal(done.status,'review_passed');assert.equal(seen[4].sessionId,savedId);
  assert.equal(seen.filter(s=>s.role==='propose').length,2);assert.deepEqual(done.messages.slice(0,2).map(m=>m.id),ids);assert.equal(done.messages.length,3);
});
test('讨论计入调用预算且不能改变原稿评审结论',async t=>{
  let n=0;const e=engine(t,async(a,o)=>({text:[ '初稿',review(false),'全部通过' ][n++],usage:{}}));
  const r=e.create(project({maxCalls:3}));e.start(r.id);const done=await settle(e,r.id);
  assert.equal(done.status,'limited');assert.equal(n,3);assert.equal(done.artifacts[0].passed,false);assert.equal(done.artifacts.length,1);
  assert.equal(done.messages[0].status,'delivered');assert.equal(done.messages[1].status,'queued');
});
test('讨论中停止只中止当前调用，保留消息与会话',async t=>{
  let started;const ready=new Promise(r=>started=r);let n=0;
  const e=engine(t,async(a,o)=>{n++;o.onSession?.(`session-${n}`);if(n<3)return {text:n===1?'初稿':review(false),usage:{}};started();return new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(new Error('abort')),{once:true}));});
  const r=e.create(project());e.start(r.id);await ready;e.stop(r.id);const done=await settle(e,r.id);
  assert.equal(done.status,'cancelled');assert.equal(done.calls,3);assert.equal(done.messages[0].status,'queued');assert.equal(done.steps.at(-1).sessionId,'session-3');
});
test('API 继续使用显式有界上下文，独立评审不混入其他候选',async t=>{
  const seen=[];let n=0;const e=engine(t,async(a,o)=>{seen.push(o);return {text:['初稿',review(false),'作者 API 回应','保留问题','新版',review(true)][n++],usage:{}};});
  const p=project();for(const a of p.agents)a.provider='gemini';const r=e.create(p);e.start(r.id);const done=await settle(e,r.id);
  assert.equal(done.status,'review_passed');assert.match(seen[2].prompt,/此角色此前的对话/);assert.ok(!seen[5].prompt.includes('此角色此前的对话'));
  assert.ok(Object.values(done.sessions).every(s=>s.native===false));assert.ok(seen.every(o=>o.sessionId===undefined));
});
test('API 历史为当前任务让出空间，长资料仍保留角色答复',async t=>{
  const calls=[];const e=engine(t,async(a,o)=>{calls.push(o);return {text:'值得保留的角色答复',usage:{}};});
  const p=project();p.agents[0].provider='gemini';const r=e.create(p);const signal=new AbortController().signal;
  await e.step(r,p.agents[0],'first','较长的已有资料'+ 'A'.repeat(70000),signal);
  assert.ok(Object.values(r.sessions)[0].history.length>0);
  await e.step(r,p.agents[0],'next','本次任务'+ 'B'.repeat(160000),signal);
  assert.equal(calls.length,2);assert.ok(calls[1].prompt.length<=180000);assert.match(calls[1].prompt,/值得保留的角色答复/);assert.ok(calls[1].prompt.endsWith('B'.repeat(160000)));
});
test('多评审讨论交给修改者时不重复整份原始评审，导出保留回复关系',async t=>{
  let revised='';const e=engine(t,async(a,o)=>{
    if(o.system.includes('本次是有限往返讨论'))return {text:'继续修改'+ 'D'.repeat(1000),usage:{}};
    if(a.role==='review'){const r=JSON.parse(review(false));r.criteria[0].evidence='长依据'+ 'E'.repeat(15000);return {text:JSON.stringify(r),usage:{}};}
    if(a.role==='revise')revised=o.prompt;
    return {text:'稿件'+ 'T'.repeat(5000),usage:{}};
  });
  const p=project({references:'R'.repeat(80000)});p.agents.splice(2,0,{...p.agents[1],id:'agent-4',name:'评审二'},{...p.agents[1],id:'agent-5',name:'评审三'});
  const r=e.create(p);e.start(r.id);const done=await settle(e,r.id);
  assert.equal(done.status,'needs_attention',done.error);assert.ok(revised.length>130000&&revised.length<=180000);
  assert.equal((revised.match(/长依据/g)||[]).length,3);
  const exported=exportRun(done);assert.ok(exported.includes(`回复：${done.messages[0].id}`));assert.ok(exported.includes(done.messages[0].createdAt));
});
test('成果与导出区分所选模型和服务报告的实际模型',async t=>{
  const modelInfo={requested:'pro',actual:['gemini-resolved-model'],status:'resolved'};
  const e=engine(t,async a=>({text:a.role==='review'?review(true):'完整三步',model:'gemini-resolved-model',modelInfo,usage:{}}));
  const p=project();p.agents[0].model='pro';const r=e.create(p);e.start(r.id);const done=await settle(e,r.id);
  assert.equal(done.status,'review_passed');assert.deepEqual(done.steps[0].modelInfo,modelInfo);assert.deepEqual(done.artifacts[0].modelInfo,modelInfo);
  assert.equal(done.artifacts[0].selectedModel,'pro');assert.equal(done.artifacts[0].model,'gemini-resolved-model');
  assert.match(exportRun(done),/所选模型：pro/);assert.match(exportRun(done),/实际模型：gemini-resolved-model/);
});
