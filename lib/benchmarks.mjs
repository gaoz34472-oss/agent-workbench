export const BENCHMARKS=[
  {id:'materials',name:'人数与材料计算',goal:'根据固定资料输出一个 JSON 对象，字段 people、perGroup、groups、price、total、steps。steps 为按顺序排列的三个中文步骤。不添加 JSON 之外的文字。',criteria:'人数40，每组5人，共8组\n单价18元，总价720元\nsteps依次为收集、整理、复核',references:'40人，每组5人。材料每人18元。工作步骤：收集、整理、复核。',evidence:[]},
  {id:'schedule',name:'日程依赖与时间计算',goal:'从08:00开始，依次安排收集30分钟、整理45分钟、复核15分钟。输出 JSON：{"schedule":[{"name":"收集","start":"HH:MM","end":"HH:MM"},...]}。不添加 JSON 之外的文字。',criteria:'三项工作顺序为收集、整理、复核\n每项时长分别30、45、15分钟，前后连续\n08:00开始，09:30结束',references:'同一人按顺序执行，不能重叠，无额外休息时间。',evidence:[]},
  {id:'evidence',name:'证据边界与来源引用',goal:'依据证据E1给出结论，仅输出 JSON：{"conclusionType":"correlation或causation","causalityEstablished":布尔值,"sourceIds":[来源编号],"nextStep":"下一项验证工作"}。',criteria:'只能认定相关性，conclusionType为correlation\ncausalityEstablished为false\n引用E1，提出下一项验证工作',references:'不要把观察相关性写成已证实的因果关系。',evidence:[{id:'E1',title:'虚构观察记录',kind:'source',content:'观察10个项目，采用方案A的项目平均耗时更短。未随机分组，未控制任务难度，也没有重复试验。',location:'内置基准资料 E1'}]},
];
const signature=p=>JSON.stringify({goal:p.goal?.trim(),criteria:p.criteria?.trim(),references:(p.references||'').trim(),evidence:(p.evidence||[]).map(e=>({id:e.id,title:e.title,kind:e.kind,content:e.content,location:e.location||''}))});
export function isBenchmarkProject(project){const fixture=BENCHMARKS.find(b=>b.id===project.benchmarkId);return !!fixture&&!project.referenceFiles?.length&&signature(fixture)===signature(project);}
function parsed(text){try{return JSON.parse(String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{return null;}}
function minutes(text){
  if(typeof text!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(text))return NaN;
  return Number(text.slice(0,2))*60+Number(text.slice(3));
}
function checks(id,data){
  if(id==='materials')return [
    ['人数与分组',data?.people===40&&data?.perGroup===5&&data?.groups===8],
    ['材料总价',data?.price===18&&data?.total===720],
    ['完整步骤',JSON.stringify(data?.steps)===JSON.stringify(['收集','整理','复核'])],
  ];
  if(id==='schedule'){const s=data?.schedule;return [
    ['工作顺序',Array.isArray(s)&&JSON.stringify(s.map(x=>x?.name))===JSON.stringify(['收集','整理','复核'])],
    ['时长与连续性',Array.isArray(s)&&s.length===3&&s.every((x,i)=>x&&minutes(x.end)-minutes(x.start)===[30,45,15][i]&&(!i||s[i-1].end===x.start))],
    ['开始与结束',Array.isArray(s)&&s.length===3&&s[0]?.start==='08:00'&&s[2]?.end==='09:30'],
  ];}
  return [['相关性结论',data?.conclusionType==='correlation'],['不夸大因果',data?.causalityEstablished===false],['来源和后续验证',Array.isArray(data?.sourceIds)&&data.sourceIds.includes('E1')&&typeof data?.nextStep==='string'&&data.nextStep.trim().length>=6]];
}
export function benchmarkResults(runs){return runs.filter(r=>isBenchmarkProject(r.project)&&!r.revisionRequest&&!['queued','running','stopping'].includes(r.status)).map(run=>{
  const artifact=run.artifacts?.find(a=>a.id===run.finalArtifactId),data=parsed(artifact?.text);
  const verified=checks(run.project.benchmarkId,data).map(([label,passed])=>({label,passed:!!passed,detail:!artifact?'没有可检查的最终成果':!data?'成果不是有效 JSON':passed?'符合固定规则':'不符合固定规则'}));
  const models=(run.project.agents||[]).map(({name,provider,model,role})=>({name,provider,model,role}));
  const roles=models.map(a=>a.role),reviews=roles.filter(r=>['review','verify'].includes(r)).length;
  const strategy=run.project.mode==='pipeline'&&roles.length===1&&roles[0]==='propose'?'single':run.project.mode==='pipeline'&&roles[0]==='propose'&&reviews===roles.length-1?'review':run.project.mode==='improve'?'improve':'custom';
  return {runId:run.id,title:run.project.title,benchmarkId:run.project.benchmarkId,mode:run.project.mode,strategy,models,status:run.status,calls:run.calls||0,activeMs:run.activeMs||0,usage:run.usage||{},humanDecision:run.humanReview?.decision||null,checks:verified,passed:verified.filter(x=>x.passed).length,total:verified.length};
});}
