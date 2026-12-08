import test from 'node:test';
import assert from 'node:assert/strict';
import * as ex from '../lib/experiments.mjs';
import {validateProject,Engine} from '../lib/workflow.mjs';
const base={title:'team',goal:'g',criteria:'c',mode:'pipeline',agents:[{role:'propose',provider:'deepseek',model:'fixture'},{role:'review',provider:'deepseek',model:'fixture'}]};
const store=()=>{const db={runs:new Map(),experiments:new Map()};return {root:'mock',get:(k,id)=>structuredClone(db[k].get(id)),put:(k,r)=>db[k].set(r.id,structuredClone(r)),list:k=>[...db[k].values()].map(r=>structuredClone(r))};};
test('experiment snapshot creates all three strategies fairly and does not run on create',()=>{
  assert.equal(typeof ex.Experiments,'function');const s=store(),engine=new Engine(s,{}),service=new ex.Experiments(s,engine);
  const project={id:'p',...validateProject(base)};const record=service.create({project,caseIds:['materials'],repetitions:2});
  assert.equal(record.trials.length,6);assert.equal(s.list('runs').length,0);assert.equal(record.status,'draft');
  assert.deepEqual(new Set(record.trials.map(t=>t.strategy)),new Set(['single','review','improve']));
  const improve=record.trials.find(t=>t.strategy==='improve').project;
  assert.equal(improve.maxDiscussionRounds,1);assert.equal(improve.allowWrite,false);assert.equal(improve.planningEnabled,false);
  project.agents[0].model='changed';assert.equal(record.trials[0].project.agents[0].model,'fixture');
});
test('manual acceptance rate excludes pending and failure remains separate; unknown tokens not zero',()=>{
  assert.equal(typeof ex.experimentResults,'function');
  const record={trials:[{strategy:'single',runId:'1'},{strategy:'single',runId:'2'},{strategy:'single',runId:'3'}]};
  const runs=[{id:'1',status:'completed',humanReview:{decision:'accepted'},activeMs:30,calls:1,usage:{totalTokens:0},steps:[]},{id:'2',status:'failed',activeMs:10,calls:1,steps:[]},{id:'3',status:'completed',humanReview:{decision:'changes_requested'},activeMs:20,calls:1,steps:[]}];
  const summary=ex.experimentResults(record,runs).summary.find(x=>x.strategy==='single');
  assert.equal(summary.humanPassRate,0.5);assert.equal(summary.reviewed,2);assert.equal(summary.failed,1);assert.equal(summary.tokenRunCount,0);assert.equal(summary.avgTokens,null);
});
test('sequential experiment stops without launching next trial and resumes same run checkpoints',async()=>{
  assert.equal(typeof ex.Experiments,'function');const s=store();let unblock;
  const engine=new Engine(s,{generate:async(a,{signal})=>{await new Promise(r=>{unblock=r;signal.addEventListener('abort',r,{once:true});});if(signal.aborted)throw new Error('stopped');return {text:'{}'};}});
  const service=new ex.Experiments(s,engine);const record=service.create({project:{id:'p',...validateProject(base)},caseIds:['materials'],repetitions:1});
  service.start(record.id);while(!unblock)await new Promise(r=>setTimeout(r,5));service.pause(record.id);
  while(service.activeId)await new Promise(r=>setTimeout(r,5));
  assert.equal(s.list('runs').length,1);assert.equal(s.get('experiments',record.id).status,'paused');
});

test('resuming exhausted interrupted or cancelled trials completes the queue without retrying them',async()=>{
  for(const limit of ['calls','tokens','time']){
    const s=store(), projectsCalled=[];
    const engine=new Engine(s,{generate:async(a,o)=>{projectsCalled.push(o.workspace);return {text:'{}'};}});
    const service=new ex.Experiments(s,engine);
    const record=service.create({project:{id:'p',...validateProject({...base,maxTotalTokens:10})},caseIds:['materials']});
    const trial=record.trials[0], run=engine.create(trial.project);
    Object.assign(run,{status:limit==='calls'?'cancelled':'interrupted',experimentId:record.id,experimentTrialId:trial.id});
    if(limit==='calls')run.calls=run.project.maxCalls;
    if(limit==='tokens')run.usage.totalTokens=run.project.maxTotalTokens;
    if(limit==='time')run.activeMs=run.project.timeoutMinutes*60000;
    engine.save(run);
    Object.assign(trial,{runId:run.id,status:'pending'});
    record.status='paused';
    service.save(record);
    assert.throws(()=>engine.start(run.id),{code:'BUDGET_EXHAUSTED'});
    service.start(record.id);
    await service.promise;
    const result=s.get('experiments',record.id);
    assert.equal(result.status,'completed',result.error);
    assert.ok(result.trials.every(t=>t.status==='done'));
    assert.equal(s.get('runs',run.id).status,'limited');
    assert.equal(s.get('runs',run.id).failure.code,'limit');
    assert.ok(s.get('runs',run.id).summary);
    assert.ok(projectsCalled.length>0&&!projectsCalled.some(p=>p.endsWith(run.projectId)));
  }
});

test('experiment captures provider profiles and actual native event counts',()=>{
  const s=store(), engine=new Engine(s,{}), service=new ex.Experiments(s,engine);
  const project={id:'p',...validateProject({...base,allowWrite:true,codexWebSearch:true,planningEnabled:true,plannerAgentId:'agent-1',
    agents:[{name:'Codex',role:'propose',provider:'codex',model:'fixture',effort:'high'},{name:'API',role:'review',provider:'deepseek',model:'fixture' }]})};
  const record=service.create({project,caseIds:['materials']});
  assert.ok(record.models.some(m=>m.name==='Codex'&&m.role==='propose'&&m.provider==='codex'&&m.model==='fixture'&&m.effort==='high'));
  assert.deepEqual(record.toolProfiles,[{provider:'codex',profile:'只读原生工具；关闭网页检索和写入'},{provider:'deepseek',profile:'仅文本'}]);
  assert.ok(record.trials.every(({project:p})=>!p.codexWebSearch&&!p.allowWrite&&!p.planningEnabled&&!p.executionTools.length));
  assert.deepEqual(s.get('experiments',record.id).models,record.models);
  assert.deepEqual(s.get('experiments',record.id).toolProfiles,record.toolProfiles);
  const trial=record.trials[0], run=engine.create(trial.project);
  trial.runId=run.id;
  Object.assign(run,{status:'completed',executions:[{type:'native'},{type:'calculate'}],nativeEventsOmitted:5});
  const result=ex.experimentResults(record,[run]);
  assert.equal(result.trials[0].nativeToolEvents,6);
  assert.equal(result.summary.find(r=>r.strategy===trial.strategy).nativeToolEvents,6);
});

test('experiment metrics distinguish partial, missing, and fully reported token use',()=>{
  const trials=['none','partial','known','pending','unfinished'].map(runId=>({strategy:'single',caseId:'materials',runId}));
  const project={benchmarkId:'materials'};
  const artifact={id:'artifact',text:'{}'};
  const baseRun={project,status:'completed',artifacts:[artifact],finalArtifactId:artifact.id};
  const step=(totalTokens)=>({status:'completed',attempts:1,usage:{totalTokens}});
  const runs=[
    {id:'none',project,status:'failed',usage:{totalTokens:0},steps:[]},
    {...baseRun,id:'partial',steps:[step(5),step(undefined)],usage:{totalTokens:5},humanReview:{decision:'accepted'}},
    {...baseRun,id:'known',steps:[step(0),step(3)],usage:{totalTokens:3},humanReview:{decision:'changes_requested'}},
    {...baseRun,id:'pending',steps:[step(undefined)],usage:{totalTokens:0}},
    {id:'unfinished',project,status:'cancelled',steps:[step(20)]}
  ];
  const {summary:[row],trials:results}=ex.experimentResults({trials},runs);
  assert.equal(row.reportedTokens,8);assert.equal(row.reportedRunCount,2);assert.equal(row.partialUsage,true);
  assert.equal(row.tokenRunCount,1);assert.equal(row.avgTokens,3);
  assert.equal(row.pending,1);assert.equal(row.unreviewable,1);assert.equal(row.remaining,1);
  assert.equal(row.automaticCount,4);assert.equal(row.automaticPassRate,0);assert.equal(row.humanPassRate,0.5);
  assert.equal(results[0].usage.totalTokens,undefined);
  const unknown=ex.experimentResults({trials:trials.slice(0,1)},runs).summary[0];
  assert.equal(unknown.reportedTokens,null);assert.equal(unknown.avgTokens,null);assert.equal(unknown.reportedRunCount,0);
});

test('each strategy and repetition sends the same system and task prompts to the initial proposer',async()=>{
  const s=store(), firstRequests=new Map();
  const engine=new Engine(s,{generate:async(agent,{workspace,system,prompt})=>{
    if(!firstRequests.has(workspace))firstRequests.set(workspace,{system,prompt,role:agent.role});
    return {text:agent.role==='review'?JSON.stringify({decision:'pass',score:100,summary:'已核对',
      criteria:['C1','C2','C3'].map(criterionId=>({criterionId,met:true,evidence:'已核对'})),issues:[]}):'{}'};
  }});
  const service=new ex.Experiments(s,engine);
  const record=service.create({project:{id:'p',...validateProject(base)},caseIds:['materials'],repetitions:2});
  service.start(record.id);
  await service.promise;
  const result=s.get('experiments',record.id);
  assert.equal(result.status,'completed',result.error);
  assert.deepEqual(new Set(result.trials.map(t=>t.strategy+'-'+t.repeat)),
    new Set(['single-1','review-1','improve-1','single-2','review-2','improve-2']));
  assert.equal(firstRequests.size,6);
  const [reference,...otherRequests]=firstRequests.values();
  assert.equal(reference.role,'propose');
  for(const request of otherRequests)assert.deepEqual(request,reference);
});
