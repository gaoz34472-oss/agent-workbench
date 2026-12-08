import test from 'node:test';
import assert from 'node:assert/strict';
import {Engine,validateProject,exportRun} from '../lib/workflow.mjs';
const base={title:'核验',goal:'生成总价 JSON',criteria:'total 为720',mode:'pipeline',maxCalls:12,agents:[{role:'propose',provider:'deepseek',model:'fixture'},{role:'review',provider:'deepseek',model:'fixture'}]};
function setup(data,generate){const records=new Map();const store={root:'fixture',put:(_,r)=>records.set(r.id,structuredClone(r)),get:(_,id)=>structuredClone(records.get(id))};const engine=new Engine(store,{generate});const project={...validateProject({...base,...data}),id:'p'};return {engine,records,project};}
async function finish(engine,records,project){const run=engine.create(project);engine.start(run.id);while(engine.active.size)await new Promise(r=>setTimeout(r,5));return records.get(run.id);}
const review=JSON.stringify({decision:'pass',score:100,summary:'满足',criteria:[{criterionId:'C1',requirement:'total为720',met:true,evidence:'JSON total=720'}],issues:[]});
test('planner config is validated instead of silently ignored',()=>{
  assert.throws(()=>validateProject({...base,planningEnabled:true,plannerAgentId:'agent-2'}),/规划/);
});
test('planner subtasks use separate sessions, dependency messages, no review parser or premature artifacts',async()=>{
  const requests=[];
  const {engine,records,project}=setup({planningEnabled:true,plannerAgentId:'agent-1',maxConcurrentTasks:2},async(a,o)=>{
    requests.push(o);
    if(o.system.includes('本次仅负责规划'))return {text:JSON.stringify({tasks:[{id:'task-1',agentId:'agent-2',instruction:'查材料',dependsOn:[],access:'read'},{id:'task-2',agentId:'agent-1',instruction:'算结果',dependsOn:['task-1'],access:'read'}]})};
    if(o.system.includes('本次是前置子任务'))return {text:'资料检查结果'};
    return {text:a.role==='review'?review:'{"total":720}'};
  });
  const run=await finish(engine,records,project);
  assert.equal(run.status,'completed',run.error);assert.equal(run.calls,5);assert.equal(run.artifacts.length,1);assert.equal(run.plan.tasks.length,2);
  assert.ok(run.messages.some(m=>m.key.includes('dependency')&&m.status==='delivered'));
  assert.equal(new Set(run.steps.map(s=>s.sessionKey)).size,5);
  assert.ok(requests.every(o=>!o.allowWrite));
});
test('actual calculation and failed artifact assertions enter reviewer context and force attention',async()=>{
  let reviewerPrompt='';
  const {engine,records,project}=setup({executionTools:[{type:'calculate',title:'总价',expression:'40*18'},{type:'assert',title:'总价检查',target:'artifact',checks:[{path:'total',op:'equals',expected:720}]}]},async(a,o)=>{if(a.role==='review')reviewerPrompt=o.prompt;return {text:a.role==='review'?review:'{"total":700}'}});
  const run=await finish(engine,records,project);
  assert.equal(run.executions?.length,2);assert.equal(run.status,'needs_attention');assert.match(reviewerPrompt,/720/);assert.match(reviewerPrompt,/failed/);assert.match(exportRun(run),/SHA-256/);
});

test('compare gives each proposal shared evidence and reviews only the matching author evidence',async()=>{
  const requests=[];
  const agents=['propose','propose','review','review'].map(role=>({role,provider:'codex',model:'fixture'}));
  const {engine,records,project}=setup({mode:'compare',agents,executionTools:[{type:'calculate',title:'SHARED_CHECK',expression:'40*18'},{type:'assert',title:'candidate check',target:'artifact',checks:[{path:'total',op:'exists'}]}]},async(a,o)=>{
    requests.push({id:a.id,prompt:o.prompt});
    o.onToolEvent({id:a.id,type:'commandExecution',status:'completed',exitCode:0,aggregatedOutput:'NATIVE_ONLY_'+a.id});
    return {text:a.role==='review'?review:JSON.stringify({total:'VALUE_ONLY_'+a.id})};
  });
  const run=await finish(engine,records,project);
  assert.equal(run.status,'completed',run.error);
  const second=requests.find(r=>r.id==='agent-2').prompt;
  assert.match(second,/SHARED_CHECK/);
  assert.doesNotMatch(second,/VALUE_ONLY_agent-1|NATIVE_ONLY_agent-[134]/);
  const last=requests.at(-1).prompt;
  assert.match(last,/NATIVE_ONLY_agent-2/);
  assert.doesNotMatch(last,/NATIVE_ONLY_agent-[134]|VALUE_ONLY_agent-1/);
  const peer=run.steps.find(s=>s.agent.id==='agent-3');
  assert.equal(run.executions.find(x=>x.stepId===peer.id).artifactId,peer.candidateId);
});

test('compare resume excludes old peer native events and uses the reviewed candidate id',async()=>{
  let resumed=false, resumedPrompt;
  const agents=['propose','propose','review','review'].map(role=>({role,provider:'codex',model:'fixture'}));
  const {engine,records,project}=setup({mode:'compare',agents,executionTools:[{type:'assert',title:'candidate check',target:'artifact',checks:[{path:'total',op:'exists'}]}]},async(a,o)=>{
    if(a.id==='agent-4'&&!resumed)throw new Error('retry fixture');
    if(a.id==='agent-4'&&o.prompt.includes('FIRST_ARTIFACT'))resumedPrompt=o.prompt;
    o.onToolEvent({id:a.id,type:'commandExecution',status:'completed',exitCode:0,aggregatedOutput:a.role==='review'?'OLD_PEER_LOG':'FIRST_WRITER_LOG'});
    return {text:a.role==='review'?review:'{"total":"FIRST_ARTIFACT"}'};
  });
  const run=await finish(engine,records,project);
  assert.equal(run.status,'failed');
  for(const event of run.executions.filter(x=>x.type==='native'&&x.output.includes('OLD_PEER_LOG')))event.artifactId=null;
  run.finalArtifactId='stale-candidate';
  run.executions.push({id:'X-stale',type:'assert',artifactId:'stale-candidate',title:'STALE_ASSERT_ONLY',status:'passed',output:'later candidate'});
  engine.save(run);
  resumed=true;
  engine.start(run.id);
  await engine.active.get(run.id).promise;
  assert.equal(records.get(run.id).status,'completed');
  assert.match(resumedPrompt,/FIRST_WRITER_LOG/);
  assert.match(resumedPrompt,/candidate check/);
  assert.doesNotMatch(resumedPrompt,/OLD_PEER_LOG|STALE_ASSERT_ONLY/);
});

test('native tool output keeps bounded records and explicitly exports omissions and hash scope',async()=>{
  const {engine,records,project}=setup({agents:[{role:'propose',provider:'codex',model:'fixture'}]},async(a,o)=>{
    for(let i=0;i<42;i++)o.onToolEvent({id:String(i),type:'commandExecution',status:'completed',exitCode:0,aggregatedOutput:'A'.repeat(i===0?12001:1)});
    return {text:'{"total":720}'};
  });
  const run=await finish(engine,records,project);
  assert.equal(run.executions.length,40);
  assert.equal(run.nativeEventsOmitted,2);
  assert.equal(run.steps[0].nativeEventsOmitted,2);
  const report=exportRun(run);
  assert.match(report,/原生工具事件省略：2/);
  assert.match(report,/输出 SHA-256/);
  assert.match(report,/已截断/);
});
