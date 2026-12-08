export function validatePlan(value,project){
  if(typeof value==='string'){
    try{value=JSON.parse(value.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}
    catch{throw new Error('规划者必须返回有效的任务 JSON。');}
  }
  if(!Array.isArray(value?.tasks)||!value.tasks.length||value.tasks.length>8)throw new Error('规划需要 1 至 8 个子任务。');
  const ids=new Set();
  const tasks=value.tasks.map(t=>{
    if(!t||typeof t.id!=='string'||!/^task-[1-8]$|^[a-z][a-z0-9-]{0,39}$/.test(t.id)||ids.has(t.id))throw new Error('子任务编号无效或重复。');
    ids.add(t.id);
    const agent=project.agents.find(a=>a.id===t.agentId);
    if(!agent)throw new Error('规划指定了未配置的 Agent。');
    if(typeof t.instruction!=='string'||!t.instruction.trim()||t.instruction.length>4000)throw new Error('子任务说明需要 1 至 4,000 字符。');
    if(!Array.isArray(t.dependsOn)||t.dependsOn.length>7||new Set(t.dependsOn).size!==t.dependsOn.length)throw new Error('子任务依赖无效。');
    if(!['read','write'].includes(t.access))throw new Error('子任务访问方式无效。');
    if(t.access==='write'&&(!project.allowWrite||agent.provider!=='codex'||!['propose','revise'].includes(agent.role)))throw new Error('此子任务未获文件写入权限。');
    return {id:t.id,agentId:t.agentId,instruction:t.instruction.trim(),dependsOn:[...t.dependsOn],access:t.access};
  });
  for(const t of tasks)if(t.dependsOn.some(id=>id===t.id||!ids.has(id)))throw new Error('子任务引用了不存在或自身的依赖。');
  const visited=new Set(),visiting=new Set();
  function visit(t){if(visiting.has(t.id))throw new Error('子任务存在循环依赖。');if(visited.has(t.id))return;visiting.add(t.id);for(const id of t.dependsOn)visit(tasks.find(x=>x.id===id));visiting.delete(t.id);visited.add(t.id);}
  tasks.forEach(visit);return tasks;
}

// Every writer takes the whole workspace lock; readers never observe partial writes.
export async function schedulePlan(tasks,{concurrency=1,completed=new Set(),signal,execute}){
  concurrency=Math.min(3,Math.max(1,concurrency));
  const done=new Set(completed),running=new Map();let failure;
  while(done.size<tasks.length||running.size){
    if(!failure&&!signal.aborted){
      const ready=tasks.filter(t=>!done.has(t.id)&&!running.has(t.id)&&t.dependsOn.every(id=>done.has(id)));
      for(const t of ready){
        if(running.size>=concurrency)break;
        if([...running.values()].some(x=>x.task.access==='write'))break;
        if(t.access==='write'&&running.size)break;
        const promise=Promise.resolve().then(()=>execute(t)).then(()=>{done.add(t.id);},error=>{failure??=error;}).finally(()=>running.delete(t.id));
        running.set(t.id,{task:t,promise});
        if(t.access==='write')break;
      }
    }
    if(!running.size){if(failure)throw failure;if(signal.aborted)throw new Error('运行已停止');if(done.size<tasks.length)throw new Error('没有可执行的子任务，请检查依赖。');break;}
    await Promise.race([...running.values()].map(x=>x.promise));
  }
  if(failure)throw failure;
  if(signal.aborted)throw new Error('运行已停止');
}

export function plannerPrompt(project){
  return `把项目拆成 1 至 8 个有明确交付物的前置调查、分析或独立检查任务。最终成果仍由原工作流综合。只返回 JSON：{"tasks":[{"id":"task-1","agentId":"agent-1","instruction":"具体交付要求","dependsOn":[],"access":"read"}]}。任务依赖必须无环；不要凭空创建 Agent、工具或模型。互不依赖的任务将并行。read 只能读取资料并返回文本；write 独占工作区，仅允许获授权的 Codex 提出者或修改者。评审角色的前置检查返回文字，最终正式评审另行进行。最多并行 ${project.maxConcurrentTasks||1} 个。\n可分配成员：${JSON.stringify(project.agents.map(({id,name,role,provider})=>({id,name,role,provider,canWrite:!!project.allowWrite&&provider==='codex'&&['propose','revise'].includes(role)})))}`;
}
