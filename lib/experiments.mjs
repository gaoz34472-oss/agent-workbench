import {randomUUID,randomInt} from 'node:crypto';
import {BENCHMARKS,benchmarkResults} from './benchmarks.mjs';
import {BUDGET_EXHAUSTED,validateProject} from './workflow.mjs';
const strategies=['single','review','improve'];
const now=()=>new Date().toISOString();
const completedStatuses=new Set(['completed','review_passed','needs_attention']);
const unfinishedStatuses=new Set(['pending','queued','running','stopping','interrupted','cancelled']);
export class Experiments{
  constructor(store,engine){this.store=store;this.engine=engine;this.activeId=null;this.stopping=false;}
  save(record){record.updatedAt=now();this.store.put('experiments',record);}
  recover(){for(const record of this.store.list('experiments'))if(['running','pausing'].includes(record.status)){record.status='paused';record.error='服务退出后暂停，可继续原实验。';this.save(record);}}
  create({project,caseIds,repetitions=1}){
    if(!project)throw new Error('请先保存一个配置好提出者和评审者的项目。');
    const author=project.agents.find(a=>a.role==='propose'),reviewer=project.agents.find(a=>a.role==='review'),reviser=project.agents.find(a=>a.role==='revise')||author;
    if(!author||!reviewer)throw new Error('对比实验需要项目中各一名提出者和评审者。');
    if(!Array.isArray(caseIds)||!caseIds.length||caseIds.length>BENCHMARKS.length||new Set(caseIds).size!==caseIds.length||caseIds.some(id=>!BENCHMARKS.some(b=>b.id===id)))throw new Error('请选择有效且不重复的固定任务。');
    if(!Number.isInteger(repetitions)||repetitions<1||repetitions>3)throw new Error('每项任务重复次数应为 1 至 3。');
    const id=randomUUID(),seed=randomInt(0,3),trials=[];
    for(let repeat=1;repeat<=repetitions;repeat++)for(const [index,caseId] of caseIds.entries()){
      const fixture=BENCHMARKS.find(b=>b.id===caseId),offset=(seed+repeat-1+index)%3;
      for(let i=0;i<3;i++){
        const strategy=strategies[(i+offset)%3];
        const agents=[{...author,role:'propose'},...(strategy==='single'?[]:[{...reviewer,role:'review'}]),...(strategy==='improve'?[{...reviser,role:'revise'}]:[])];
        const config=validateProject({...fixture,title:fixture.name,benchmarkId:caseId,mode:strategy==='improve'?'improve':'pipeline',agents,
          maxRounds:3,maxDiscussionRounds:strategy==='improve'?1:0,maxCalls:20,maxRetries:0,timeoutMinutes:project.timeoutMinutes,requestTimeoutSeconds:project.requestTimeoutSeconds,maxOutputTokens:project.maxOutputTokens,maxTotalTokens:project.maxTotalTokens,codexWebSearch:false,allowWrite:false,planningEnabled:false,maxConcurrentReviews:1,inputFiles:[],executionTools:[]});
        trials.push({id:`trial-${trials.length+1}`,caseId,strategy,repeat,status:'pending',runId:null,project:{...config,id:`${id}-${trials.length+1}`}});
      }
    }
    const models=[author,reviewer,{...reviser,role:'revise'}].map(({name,role,provider,model,effort})=>({name,role,provider,model,effort}));
    const toolProfiles=[...new Set(models.map(m=>m.provider))].map(provider=>({
      provider,profile:provider==='codex'?'只读原生工具；关闭网页检索和写入':'仅文本'
    }));
    const record={id,models,toolProfiles,title:`固定任务对比 · ${project.title}`,sourceProjectId:project.id,createdAt:now(),updatedAt:now(),status:'draft',seed,repetitions,caseIds:[...caseIds],trials,totalRuns:trials.length,maxCalls:trials.length*20};
    this.save(record);return record;
  }
  start(id){
    if(this.activeId||this.engine.active.size)throw new Error('已有运行或实验进行中。');
    const record=this.store.get('experiments',id);if(!record)throw new Error('实验不存在。');
    if(!['draft','paused'].includes(record.status))throw new Error('当前实验无法启动。');
    record.status='running';record.error=null;this.stopping=false;this.activeId=id;this.save(record);
    this.promise=this.execute(record).catch(error=>{record.status='paused';record.error=error.message;this.save(record);}).finally(()=>{this.activeId=null;this.stopping=false;});
    return record;
  }
  pause(id){
    if(this.activeId!==id)throw new Error('该实验当前未运行。');
    this.stopping=true;
    for(const [runId,{run}] of this.engine.active)if(run.experimentId===id)this.engine.stop(runId);
    const record=this.store.get('experiments',id);record.status='pausing';this.save(record);return record;
  }
  async execute(record){
    for(const trial of record.trials){
      if(this.stopping)break;
      if(trial.status==='done')continue;
      let run=trial.runId?this.store.get('runs',trial.runId):null;
      if(run&&!['queued','cancelled','interrupted'].includes(run.status)){
        // A completed or failed trial is never silently repeated after restart.
        trial.status='done';this.save(record);continue;
      }
      if(!run){run=this.engine.create(trial.project);run.experimentId=record.id;run.experimentTrialId=trial.id;this.engine.save(run);trial.runId=run.id;}
      trial.status='running';this.save(record);
      try{this.engine.start(run.id);}
      catch(error){
        if(error.code!==BUDGET_EXHAUSTED||!['cancelled','interrupted'].includes(run.status))throw error;
        run.status='limited';
        run.error=error.message;
        run.failure={code:'limit',message:error.message,retryable:false};
        run.summary=error.message;
        run.finishedAt=now();
        this.engine.save(run);
        trial.status='done';
        this.save(record);
        continue;
      }
      await this.engine.active.get(run.id)?.promise;
      run=this.store.get('runs',run.id);
      if(this.stopping||['cancelled','interrupted'].includes(run.status)){trial.status='pending';this.stopping=true;this.save(record);break;}
      trial.status='done';this.save(record);
    }
    record.status=this.stopping?'paused':'completed';this.save(record);
  }
}

export function experimentResults(record,runs){
  const byId=new Map(runs.map(r=>[r.id,r]));
  const automatic=new Map(benchmarkResults(runs.filter(r=>r.project)).map(r=>[r.runId,r]));
  const trials=record.trials.map(t=>{
    const r=byId.get(t.runId),a=automatic.get(t.runId);
    const status=r?.status||t.status;
    const finished=!unfinishedStatuses.has(status);
    const steps=r?.steps||[];
    const reported=steps.filter(s=>Number.isFinite(s.usage?.totalTokens));
    const usage={...r?.usage};
    delete usage.totalTokens;
    if(reported.length)usage.totalTokens=reported.reduce((sum,s)=>sum+s.usage.totalTokens,0);
    const usageKnown=reported.length>0&&reported.length===steps.length&&
      steps.every(s=>s.status==='completed'&&s.attempts===1);
    const nativeEventsOmitted=r?.nativeEventsOmitted??steps.reduce((sum,s)=>sum+(s.nativeEventsOmitted||0),0);
    const nativeToolEvents=(r?.executions||[]).filter(x=>x.type==='native').length+nativeEventsOmitted;
    return {
      id:t.id,caseId:t.caseId,strategy:t.strategy,repeat:t.repeat,runId:t.runId,status,
      humanDecision:r?.humanReview?.decision||null,activeMs:r?.activeMs??null,calls:r?.calls??null,
      usage,usageKnown,nativeToolEvents,nativeEventsOmitted,
      reviewable:completedStatuses.has(status)&&!!r?.artifacts?.length,
      automaticPassed:finished?!!a&&a.passed===a.total:null
    };
  });
  const summary=strategies.map(strategy=>{
    const group=trials.filter(t=>t.strategy===strategy);
    const finished=group.filter(t=>!unfinishedStatuses.has(t.status));
    const reviewed=finished.filter(t=>['accepted','changes_requested'].includes(t.humanDecision));
    const accepted=reviewed.filter(t=>t.humanDecision==='accepted').length;
    const known=finished.filter(t=>t.usageKnown);
    const reported=finished.filter(t=>Number.isFinite(t.usage.totalTokens));
    const average=(rows,key)=>rows.length?rows.reduce((sum,t)=>sum+(t[key]||0),0)/rows.length:null;
    return {
      strategy,runs:group.length,finished:finished.length,remaining:group.length-finished.length,
      failed:finished.filter(t=>!completedStatuses.has(t.status)).length,
      reviewed:reviewed.length,accepted,rejected:reviewed.length-accepted,
      pending:finished.filter(t=>t.reviewable&&!t.humanDecision).length,
      unreviewable:finished.filter(t=>!t.reviewable).length,
      humanPassRate:reviewed.length?accepted/reviewed.length:null,
      automaticCount:finished.length,
      automaticPassRate:finished.length?finished.filter(t=>t.automaticPassed).length/finished.length:null,
      avgActiveMs:average(finished,'activeMs'),avgCalls:average(finished,'calls'),
      reportedTokens:reported.length?reported.reduce((sum,t)=>sum+t.usage.totalTokens,0):null,
      reportedRunCount:reported.length,partialUsage:known.length<finished.length,
      tokenRunCount:known.length,avgTokens:known.length?known.reduce((sum,t)=>sum+t.usage.totalTokens,0)/known.length:null,
      nativeToolEvents:group.reduce((sum,t)=>sum+t.nativeToolEvents,0),
      nativeEventsOmitted:group.reduce((sum,t)=>sum+t.nativeEventsOmitted,0)
    };
  });
  return {summary,trials};
}
