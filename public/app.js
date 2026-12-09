const $=s=>document.querySelector(s);
const e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names={codex:'Codex','antigravity-cli':'Google · Antigravity','claude-cli':'Claude Code','gemini-cli':'Gemini CLI（旧版）',gemini:'Gemini API',deepseek:'DeepSeek API'},icons={codex:'⌘','antigravity-cli':'✦','claude-cli':'✳','gemini-cli':'✦',gemini:'✦',deepseek:'≈'},roles={propose:'方案提出',review:'独立评审',revise:'整合修改',verify:'验收复核'};
const isCLI=id=>['codex','claude-cli','gemini-cli','antigravity-cli'].includes(id);
const cliInfo={codex:{command:'codex login',url:'https://developers.openai.com/codex/app-server',description:'复用本机 Codex 登录，读取真实模型目录；按角色保存和继续原生会话。'},'antigravity-cli':{command:'',url:'https://antigravity.google/docs/cli/acp/',description:'通过 Google 官方 Antigravity 客户端与 ACP 接口协作，使用 Google 账号并选择实际可用的 Gemini 模型及思考级别。'},'claude-cli':{command:'claude auth login',url:'https://code.claude.com/docs/en/setup',description:'使用本机 Claude Code 和它管理的账号。为不同角色选择模型或别名，保留原生会话。'},'gemini-cli':{command:'gemini',url:'https://antigravity.google/docs/cli/gcli-migration/',description:'保留旧版连接和历史。Google 个人账号服务已停止支持此旧客户端，请使用 Google · Antigravity 连接；重复登录不能解决停用问题。'}};
const statuses={queued:'等待开始',running:'运行中',stopping:'正在停止',completed:'流程完成',review_passed:'模型评审通过',needs_attention:'需要关注',limited:'达到上限',failed:'运行失败',cancelled:'已停止',interrupted:'意外中断'};
const S={token:'',providers:[],projects:[],runs:[],projectId:null,agents:[],run:null,runTab:'artifacts',artifactId:null,leftId:null,rightId:null,connecting:new Set(),errors:{},activeRunId:null};
let pollTimer,noticeTimer,loadingRun=false,dirty=false;
S.activeProbe=null;
S.activeConnection=null;
S.probeDrafts={};
S.reviewDrafts={};
S.revisionDrafts={};
S.evidence=[];
S.inputFiles=[];
S.referenceFiles=[];
S.referenceResults=[];
S.referenceUploadStatus='';
S.plannerAgent=null;
S.experiments=[];
S.experimentSnapshots=new Map();
S.activeExperimentId=null;
S.benchmarks=[];
S.benchmarkId='';
S.googleLogin={};
S.demos=[];
let localProbe=null,startingRun=false,savingReview=false,localGoogleAction=null,googleEpoch=0;
let uploadingInputs=false,experimentAction=false,experimentListRequest=0;
let uploadingReferences=false,savingProject=false,projectEpoch=0;
const isActive=status=>['running','queued','stopping'].includes(status);
const currentProbe=()=>localProbe||S.activeProbe;
const providerBusy=()=>!!(currentProbe()||S.activeRunId||S.activeExperimentId||S.activeConnection||startingRun||S.connecting.size||S.googleLogin.active||localGoogleAction);
const runBusy=()=>providerBusy()||uploadingReferences||uploadingInputs||savingProject;
const healthStates={unverified:'生成待验证',catalog_ready:'目录已检测',ready:'生成已验证',blocked:'生成受阻',error:'生成异常'};
const modelStates={ready:'生成已验证',blocked:'生成受阻',error:'生成失败'};
const excludedReasons={image_or_video:'图像或视频',audio:'音频',music:'音乐',research:'研究专用',agent:'代理或工具专用',non_text:'非文本'};
const failureNames={billing:'额度或计费',auth:'身份验证',permission:'模型权限',model:'模型不可用',rate_limit:'请求限流',unavailable:'服务暂不可用',network:'网络故障',cancelled:'已取消',timeout:'请求超时',invalid_response:'响应无法处理',limit:'达到运行上限',unsupported_client:'客户端停止支持',unknown:'调用失败'};
const reviewNames={accepted:'已接受',changes_requested:'需修改'};
const fmt=n=>Number(n||0).toLocaleString('zh-CN');
const time=s=>new Date(s).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const elapsed=ms=>Number.isFinite(ms)?`${(Math.max(0,ms)/1000).toFixed(1)} 秒`:'';
function usageFields(usage){
  return [['输入','inputTokens'],['输出','outputTokens'],['总量','totalTokens'],['缓存输入','cachedInputTokens'],['推理','reasoningTokens']]
    .map(([label,key])=>`${label} ${Number.isFinite(usage?.[key])?fmt(usage[key]):'未报告'}`).join(' · ');
}
function failureMarkup(failure){
  if(!failure)return '';
  const url=String(failure.actionUrl||'');
  const link=failure.actionLabel&&url.startsWith('https://')?` <a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(failure.actionLabel)}</a>`:'';
  return `<p class="failure-detail"><strong>${e(failureNames[failure.code]||'调用失败')}${failure.httpStatus?` · HTTP ${e(failure.httpStatus)}`:''}</strong>${failure.message?` · ${e(failure.message)}`:''}${link}</p>`;
}
async function api(url,{method='GET',body}={}){
  const res=await fetch(url,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-Workbench-Token':S.token},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await res.json();if(!res.ok)throw Object.assign(new Error(data.error||'请求失败'),{data});return data;
}
function notice(message,error=false){clearTimeout(noticeTimer);$('#notice').textContent=message;$('#notice').className=`notice${error?' error':''}`;noticeTimer=setTimeout(()=>$('#notice').classList.add('hidden'),error?12000:6000);}
function provider(id){return S.providers.find(p=>p.id===id);}
function models(id){return provider(id)?.catalog?.models||[];}
function modelDefault(id){const list=models(id);return (list.find(m=>m.default)||list[0])?.id||'';}
function updateLocks(){
  $('#run-project').disabled=runBusy();
  $('#save-project').disabled=uploadingReferences||uploadingInputs||savingProject;
  $('#new-project').disabled=uploadingReferences||uploadingInputs;
  $('#load-demo').disabled=uploadingReferences||uploadingInputs||providerBusy();
  $('#load-benchmark').disabled=uploadingReferences||uploadingInputs||!S.benchmarks.length;
  document.querySelectorAll('[data-project]').forEach(button=>{button.disabled=uploadingReferences||uploadingInputs;});
  updateReferenceLocks();
  const revise=$('#submit-revision');if(revise)revise.disabled=runBusy();
  const resume=$('#resume-run');if(resume)resume.disabled=runBusy();
  document.querySelectorAll('[data-experiment-start]').forEach(button=>{button.disabled=providerBusy()||experimentAction;});
  document.querySelectorAll('[data-experiment-pause]').forEach(button=>{button.disabled=experimentAction;});
  const probe=currentProbe();
  const status=$('#probe-status');
  status.classList.toggle('hidden',!probe);
  if(probe)status.textContent=`${names[probe.provider]||probe.provider} 正在测试 ${probe.model}。测试结束后可开始运行或调整连接。`;
}
function newAgent(role='review',providerId='codex'){return {name:roles[role],role,provider:providerId,model:modelDefault(providerId),effort:'',instructions:''};}
function tab(name){document.querySelectorAll('.view').forEach(el=>el.classList.toggle('hidden',el.id!==`${name}-view`));document.querySelectorAll('.nav').forEach(el=>el.classList.toggle('active',el.dataset.tab===name));$('#breadcrumb').textContent={project:'项目与分工',runs:'运行记录',connections:'账号连接'}[name];if(name==='runs'){
  if(!S.run&&S.runs.length)selectRun(S.activeRunId||S.runs[0].id);
  renderExperimentProjects();
  refreshExperiments().catch(error=>notice(error.message,true));
}}
function healthState(p){return p.health?.state||(p.catalog?'catalog_ready':'unverified');}
function modelCheck(model,check){
  if(!check)return '';
  return `<div class="checked-model"><strong>${e(model)} · ${e(modelStates[check.state]||'待验证')}</strong>${check.lastCheckedAt?`<p>最近调用 ${time(check.lastCheckedAt)}</p>`:''}${check.lastSuccessAt?`<p>最近生成成功 ${time(check.lastSuccessAt)}</p>`:''}${check.modelInfo||check.lastSuccessAt?`<p>${e(modelLabel({...check,selectedModel:model}))}</p><p class="usage-detail">已报告用量 / token · ${e(usageFields(check.usage))}</p>`:''}${failureMarkup(check.lastError)}</div>`;
}
function renderProviderHealth(p){
  const health=p.health||{};
  const state=healthState(p);
  const checked=Object.entries(health.models||{});
  return `<div class="provider-health"><strong class="provider-state ${state==='ready'?'ready':['error','blocked'].includes(state)?'error':''}">${healthStates[state]||healthStates.unverified}</strong>
    ${health.catalogCheckedAt?`<p>最近目录检测 ${time(health.catalogCheckedAt)}</p>`:''}
    ${health.lastSuccessAt?`<p>最近生成成功 ${time(health.lastSuccessAt)}${health.lastModel?` · ${e(health.lastModel)}`:''}</p>`:''}
    ${failureMarkup(health.lastError)}
    ${checked.length?`<details class="model-history" id="model-history-${p.id}"><summary>已测试模型（${checked.length}）</summary>${checked.map(([model,check])=>modelCheck(model,check)).join('')}</details>`:''}</div>`;
}
function probeControls(p){
  if(!p.catalog)return '';
  const draft=S.probeDrafts[p.id]||{model:modelDefault(p.id),effort:''};
  const list=models(p.id);
  const model=list.find(item=>item.id===draft.model);
  const efforts=model?.efforts||[];
  const id=p.id,locked=providerBusy()?'disabled':'';
  const options=list.map(item=>`<option value="${e(item.id)}"${item.id===draft.model?' selected':''}>${e(item.name||item.id)}</option>`).join('');
  return `<div class="probe-controls"><label>测试模型${p.catalog.allowCustomModel?`<input id="probe-model-${id}" data-probe-model="${id}" list="probe-models-${id}" value="${e(draft.model)}" maxlength="161" ${locked}><datalist id="probe-models-${id}">${options}</datalist>`:`<select id="probe-model-${id}" data-probe-model="${id}" ${locked}>${!draft.model||!model?`<option value="${e(draft.model)}" selected>${draft.model?e(draft.model)+' · 目录未列出':'请选择模型'}</option>`:''}${options}</select>`}</label>
  ${efforts.length?`<label>推理强度<select id="probe-effort-${id}" data-probe-effort="${id}" ${locked}><option value="">模型默认</option>${efforts.map(effort=>`<option value="${e(effort)}"${effort===draft.effort?' selected':''}>${e(effort)}</option>`).join('')}</select></label>`:''}
  <button class="secondary small" type="button" data-probe="${id}" ${locked||(!draft.model||(!model&&!p.catalog.allowCustomModel)?'disabled':'')}>${currentProbe()?.provider===id?'测试中…':'测试此模型'}</button><p class="muted">发送一次简短文本请求，消耗账号模型额度。</p></div>`;
}

function googleLoginMarkup(){
  const status=S.googleLogin;
  const official=status.provider==='antigravity-cli',label=official?'Antigravity':'Gemini CLI';
  const canFinish=status.state==='waiting'||(status.installed&&!providerBusy());
  if(!S.googleLoginSupported)return '';
  return `<section class="google-login"><strong>${label} · Google 账号</strong>
    <p class="muted">${official?'点击下方登录按钮，在 Google 官方页面授权。已授权可直接检测连接，工具权限在文字协作期间保持拒绝。':'在官方 Gemini CLI 窗口选择 Google 登录，并在浏览器完成授权。'} Gemini API Key 在另一张卡片配置。</p>
    ${status.version?`<p class="muted">工作台管理的 ${label} ${e(status.version)}</p>`:''}
    ${localGoogleAction||status.message?`<p role="status" class="${status.state==='error'?'failure-detail':'muted'}">${e(localGoogleAction==='finish'?'正在结束登录窗口…':localGoogleAction==='start'&&status.state==='idle'?'正在准备官方登录窗口…':status.message)}</p>`:''}
    <div class="actions">
      ${!status.active&&localGoogleAction!=='finish'?`<button class="secondary small" type="button" data-google-login="start" ${providerBusy()?'disabled':''}>${status.installed?'使用 Google 账号登录':'安装并使用 Google 登录'}</button>`:''}
      ${status.active||status.installed||localGoogleAction==='finish'?`<button class="secondary small" type="button" data-google-login="finish" ${!canFinish||localGoogleAction?'disabled':''}>完成登录并检测</button>`:''}
      ${official&&status.active?`<button class="secondary small" type="button" data-google-login="cancel" ${localGoogleAction?'disabled':''}>取消本次授权</button>`:''}
    </div>
  </section>`;
}
async function googleLogin(action){
  if(localGoogleAction||!S.googleLoginSupported)return;
  if(action==='start'&&providerBusy())return;
  if(action==='finish'&&S.googleLogin.state!=='waiting'&&(!S.googleLogin.installed||providerBusy()))return;
  localGoogleAction=action;
  googleEpoch++;
  renderConnections();
  if(action==='start')schedulePoll();
  try{
    S.googleLogin=await api('/api/google-login/'+action,{method:'POST',body:{}});
    if(action==='finish'){
      localGoogleAction=null;
      googleEpoch++;
      if(!S.googleLogin.active)await connect(S.googleLogin.provider||'gemini-cli');
    }
  }catch(error){
    await refreshConnections().catch(()=>{});
    notice(error.message,true);
  }finally{
    googleEpoch++;
    localGoogleAction=null;
    renderConnections();
    if(S.googleLogin.active)schedulePoll();
  }
}

function renderConnections(){
  const cards=$('#provider-cards');
  const drafts=Object.fromEntries(S.providers.map(p=>[p.id,$(`#key-${p.id}`)?.value||'']));
  const focused=cards.contains(document.activeElement)?document.activeElement:null;
  const caret=focused instanceof HTMLInputElement?[focused.selectionStart,focused.selectionEnd]:null;
  const openHistory=new Set([...cards.querySelectorAll('details[open]')].map(el=>el.id));
  const connected=S.providers.filter(p=>p.catalog).length;$('#connection-count').textContent=`${connected}/${S.providers.length}`;
  $('#connection-strip').innerHTML=S.providers.map(p=>`<button type="button" class="connection-chip ${healthState(p)==='ready'?'ready':''}" data-tab="connections"><span class="provider-icon ${p.id}">${icons[p.id]}</span><strong>${names[p.id]}</strong><small>${currentProbe()?.provider===p.id?'测试中':S.connecting.has(p.id)?'检测中':healthStates[healthState(p)]}</small></button>`).join('');
  $('#provider-cards').innerHTML=S.providers.map(p=>{
    const busy=S.connecting.has(p.id),err=S.errors[p.id],cli=cliInfo[p.id];
    return `<article class="card provider-card"><span class="provider-icon ${p.id}">${icons[p.id]}</span><h2>${names[p.id]}</h2><p>${cli?cli.description:p.id==='gemini'?'连接 Google AI Studio 的 Gemini API，使用你的 API Key 与额度。':'连接 DeepSeek 开放平台，使用你的 API Key 与额度。'}</p>
      ${cli?`<div class="info-panel">${p.id==='antigravity-cli'?'使用下方官方 Google 授权入口。':p.id==='gemini-cli'?'旧版连接仅保留兼容入口。':`先安装官方 CLI，再在终端登录：<br><code>${cli.command}</code>`}<br><small>${p.id==='codex'?'也可以先在 Codex 应用登录。':'此接入用于文本协作。'} 个人账号的模型权限与可用额度由服务商决定。</small></div>`:`<label>API Key<input type="password" autocomplete="off" spellcheck="false" id="key-${p.id}" placeholder="${p.configured?'已保存，留空可直接检测':'粘贴你的 API Key'}" aria-label="${names[p.id]} API Key"></label>`}
      <div class="provider-state ${err?'error':''}">${busy?'正在检测本机工具或服务连接…':err?e(err):p.catalog?e(p.catalog.message||'已完成目录检测'):p.configured?'凭据已配置，等待检测':cli?'尚未检测本机工具与登录':'尚未配置 API Key'}</div>
      ${p.catalog?.excludedCount?`<p class="catalog-excluded">已过滤 ${p.catalog.excludedCount} 个不适用于文本协作的模型${Object.keys(p.catalog.excludedReasons||{}).length?`（${Object.entries(p.catalog.excludedReasons).map(([reason,count])=>`${e(excludedReasons[reason]||'其他')} ${e(count)}`).join('、')}）`:''}</p>`:''}
      ${p.catalog?.account?.plan?`<small class="muted">账号计划：${e(p.catalog.account.plan)}</small>`:''}
      ${p.id===(S.googleLogin.provider||'gemini-cli')?googleLoginMarkup():''}${renderProviderHealth(p)}${probeControls(p)}
      <div class="spacer"></div><button class="primary full" data-connect="${p.id}" ${providerBusy()?'disabled':''}>${busy?'<span class="busy-indicator"></span>检测中':cli?'检测本机 '+names[p.id]:p.configured?'检测 / 更新连接':'保存并连接'}</button>
      <div class="provider-links">${cli?`<a href="${cli.url}" target="_blank" rel="noreferrer">官方安装与登录说明</a>`:`<a href="${p.id==='gemini'?'https://aistudio.google.com/apikey':'https://platform.deepseek.com/api_keys'}" target="_blank" rel="noreferrer">获取 API Key</a><button class="text-button" data-disconnect="${p.id}" ${!p.configured||providerBusy()?'disabled':''}>移除本地 Key</button>`}</div></article>`;
  }).join('');
  for(const [id,value]of Object.entries(drafts))if($(`#key-${id}`))$(`#key-${id}`).value=value;
  for(const id of openHistory){const details=document.getElementById(id);if(details)details.open=true;}
  if(focused?.id){
    const field=document.getElementById(focused.id);
    field?.focus({preventScroll:true});
    if(field&&caret&&caret.every(Number.isInteger))field.setSelectionRange(...caret);
  }
  updateLocks();
}
async function connect(id){
  if(providerBusy())return;
  const key=$(`#key-${id}`)?.value?.trim()||'';
  if(!isCLI(id)&&!key&&!provider(id).configured){notice('请先填写 API Key。',true);return;}
  S.connecting.add(id);delete S.errors[id];renderConnections();
  try{
    const result=await api(`/api/providers/${id}/connect`,{method:'POST',body:{key}});
    S.providers[S.providers.findIndex(p=>p.id===id)]=result;
    const input=$(`#key-${id}`);
    if(key&&input?.value.trim()===key)input.value='';
    for(const a of S.agents)if(a.provider===id&&!a.model)a.model=modelDefault(id);
    renderAgents();
    notice(result.catalog.allowCustomModel?`${names[id]} 工具检测完成，可选择模型测试生成。`:`${names[id]} 已读取目录中的 ${result.catalog.models.length} 个模型。`);
  }
  catch(error){S.errors[id]=error.message;await refreshConnections().catch(()=>{});notice(error.message,true);}
  finally{S.connecting.delete(id);renderConnections();}
}
async function refreshConnections(){
  const loginAtRequest=googleEpoch;
  const data=await api('/api/bootstrap');
  const googleChanged=loginAtRequest===googleEpoch&&JSON.stringify(S.googleLogin)!==JSON.stringify(data.googleLogin||{});
  if(googleChanged)S.googleLogin=data.googleLogin||{};
  const changed=googleChanged||JSON.stringify(S.providers)!==JSON.stringify(data.providers)||
    S.activeRunId!==data.activeRunId||S.activeExperimentId!==(data.activeExperimentId||null)||JSON.stringify(S.activeProbe)!==JSON.stringify(data.activeProbe||null)||JSON.stringify(S.activeConnection)!==JSON.stringify(data.activeConnection||null);
  S.providers=data.providers;
  S.activeRunId=data.activeRunId;
  S.activeExperimentId=data.activeExperimentId||null;
  S.activeProbe=data.activeProbe||null;
  S.activeConnection=data.activeConnection||null;
  if(Array.isArray(data.runs)&&JSON.stringify(S.runs)!==JSON.stringify(data.runs)){S.runs=data.runs;renderSidebar();renderRunList();}
  if(changed)renderConnections();
  if(S.activeRunId||S.activeExperimentId||S.activeProbe||S.activeConnection||S.googleLogin.active||localGoogleAction)schedulePoll();
}
async function testModel(id){
  if(providerBusy())return;
  const model=$(`#probe-model-${id}`).value.trim();
  if(!model)return;
  const effort=$(`#probe-effort-${id}`)?.value;
  localProbe={provider:id,model};renderConnections();
  try{
    const {health,result}=await api(`/api/providers/${id}/probe`,{method:'POST',body:{model,...(effort?{effort}:{})}});
    provider(id).health=health;
    notice(`${names[id]} · ${modelLabel({...result,selectedModel:model})} · 测试成功${elapsed(result.elapsedMs)?' · '+elapsed(result.elapsedMs):''}`);
  }catch(error){
    if(error.data?.health)provider(id).health=error.data.health;
    else await refreshConnections().catch(()=>{});
    notice(error.message,true);
  }finally{
    localProbe=null;renderConnections();
    const history=$(`#model-history-${id}`);if(history)history.open=true;
  }
}
async function disconnect(id){
  if(providerBusy())return;
  S.connecting.add(id);renderConnections();
  try{
    const result=await api(`/api/providers/${id}`,{method:'DELETE'});
    S.providers[S.providers.findIndex(p=>p.id===id)]=result;
    delete S.errors[id];renderAgents();
    notice(result.configured?'本地 Key 已移除，当前仍检测到环境变量凭据。':'本地 Key 已移除。');
  }catch(error){await refreshConnections().catch(()=>{});throw error;}
  finally{S.connecting.delete(id);renderConnections();}
}
function renderAgents(){
  $('#agents').innerHTML=S.agents.map((a,i)=>{
    const list=models(a.provider),model=list.find(m=>m.id===a.model);const efforts=model?.efforts||[];
    return `<article class="agent" data-agent="${i}"><div class="agent-top"><div class="agent-heading"><span class="agent-badge">${String(i+1).padStart(2,'0')}</span><input class="agent-name" data-field="name" aria-label="Agent ${i+1} 名称" value="${e(a.name)}" maxlength="60"></div><div class="agent-actions"><button type="button" class="icon-button" data-move="up" aria-label="上移 Agent ${i+1}" ${i===0?'disabled':''}>↑</button><button type="button" class="icon-button" data-move="down" aria-label="下移 Agent ${i+1}" ${i===S.agents.length-1?'disabled':''}>↓</button><button type="button" class="icon-button" data-remove="${i}" aria-label="移除 Agent ${i+1}">×</button></div></div><div class="agent-fields"><label>职责<select data-field="role" aria-label="Agent ${i+1} 职责">${Object.entries(roles).map(([v,n])=>`<option value="${v}" ${a.role===v?'selected':''}>${n}</option>`).join('')}</select></label><label>模型服务<select data-field="provider" aria-label="Agent ${i+1} 服务">${Object.entries(names).map(([v,n])=>`<option value="${v}" ${a.provider===v?'selected':''}>${n}${provider(v)?.catalog?'':' · 待连接'}</option>`).join('')}</select></label>${['claude-cli','gemini-cli'].includes(a.provider)?`<label class="model-field">模型 ID / 别名（可选择或输入）<input data-field="model" list="models-${i}" value="${e(a.model)}" aria-label="Agent ${i+1} 模型" required maxlength="161" placeholder="先检测工具，再选择别名或填写模型 ID"><datalist id="models-${i}">${list.map(m=>`<option value="${e(m.id)}">${e(m.name)}</option>`).join('')}</datalist><small class="muted">预设来自官方模型选项；当前账号是否可用由实际调用验证。</small></label>`:`<label class="model-field">模型<select data-field="model" aria-label="Agent ${i+1} 模型" required>${!list.length?'<option value="">请先在账号连接中连接服务</option>':''}${a.model&&!list.some(m=>m.id===a.model)?`<option value="${e(a.model)}">${e(a.model)} · 尚未核验</option>`:''}${list.map(m=>`<option value="${e(m.id)}" ${a.model===m.id?'selected':''}>${e(m.name)}${m.name!==m.id?' · '+e(m.id):''}</option>`).join('')}</select></label>`}</div><details ${a.instructions?'open':''}><summary>单独分配任务${efforts.length?'与推理强度':''}</summary><label>该 Agent 的任务指令<textarea data-field="instructions" rows="3" maxlength="10000" placeholder="例如：重点审查可行性与事实依据，指出具体问题和修改建议。" aria-label="Agent ${i+1} 任务指令">${e(a.instructions)}</textarea></label>${efforts.length?`<label>推理强度<select data-field="effort" aria-label="Agent ${i+1} 推理强度"><option value="">模型默认${model.defaultEffort?'（'+e(model.defaultEffort)+'）':''}</option>${efforts.map(v=>`<option value="${e(v)}" ${a.effort===v?'selected':''}>${e(v)}</option>`).join('')}</select></label>`:''}</details></article>`;
  }).join('');
  renderPlanner();
}
const plannerEligible=agent=>['propose','revise'].includes(agent.role);
const plannerId=()=>S.agents.includes(S.plannerAgent)&&plannerEligible(S.plannerAgent)?`agent-${S.agents.indexOf(S.plannerAgent)+1}`:'';
function renderPlanner(){
  if(!plannerId())S.plannerAgent=null;
  const select=$('#planner-agent'), enabled=$('#planning-enabled').checked;
  select.innerHTML='<option value="">请选择提出者或修改者</option>'+S.agents.map((agent,index)=>plannerEligible(agent)
    ?`<option value="agent-${index+1}">${index+1} · ${e(agent.name||roles[agent.role])}（${roles[agent.role]}）</option>`:'').join('');
  select.value=plannerId();
  select.disabled=!enabled;
  select.required=enabled;
  $('#planning-fields').classList.toggle('hidden',!enabled);
}
function renderSidebar(){
  $('#project-list').innerHTML=S.projects.length?S.projects.map(p=>`<button class="project-link ${p.id===S.projectId?'active':''}" data-project="${p.id}" title="${e(p.title)}" ${uploadingReferences?'disabled':''}>${e(p.title)}</button>`).join(''):'<p class="muted">从第一个想法开始</p>';
  $('#run-count').textContent=S.runs.length;
}

const evidenceKinds={source:'来源',test:'测试',calculation:'计算'};
const benchmarkStrategies={single:'单模型提案',review:'提案 + 评审',improve:'评审优化',custom:'自定义'};
const benchmarkName=id=>S.benchmarks.find(b=>b.id===id)?.name||id;
const evidenceLength=()=>S.evidence.reduce((sum,record)=>sum+record.content.length,0);
function renderEvidenceCount(){
  const length=evidenceLength();
  const count=$('#evidence-count');
  count.textContent=`${S.evidence.length} / 8 条 · 正文合计 ${fmt(length)} / 60,000 字符`;
  count.classList.toggle('failure-detail',length>60000);
  $('#add-evidence').disabled=S.evidence.length>=8;
}
function renderEvidence(){
  $('#evidence-list').innerHTML=S.evidence.map((record,index)=>`<article class="evidence-record" data-evidence-index="${index}">
    <div class="evidence-header"><strong>E${index+1}</strong><button type="button" class="text-button" data-remove-evidence="${index}" aria-label="移除证据 E${index+1}">移除</button></div>
    <div class="form-row"><label>标题<input data-evidence-field="title" value="${e(record.title)}" maxlength="120"></label>
    <label>类型<select data-evidence-field="kind">${Object.entries(evidenceKinds).map(([kind,label])=>`<option value="${kind}" ${record.kind===kind?'selected':''}>${label}</option>`).join('')}</select></label></div>
    <label>内容<textarea data-evidence-field="content" rows="3" maxlength="12000">${e(record.content)}</textarea></label>
    <label>位置（可选）<input data-evidence-field="location" value="${e(record.location)}" maxlength="1000" placeholder="例如：资料名称、页码或链接"></label></article>`).join('');
  renderEvidenceCount();
}
function renderBenchmarkMarker(){
  const marker=$('#benchmark-marker');
  marker.classList.toggle('hidden',!S.benchmarkId);
  marker.textContent=S.benchmarkId?`基准任务 · ${benchmarkName(S.benchmarkId)}`:'';
}
function clearBenchmark(){
  S.benchmarkId='';
  renderBenchmarkMarker();
}
function renderBenchmarkOptions(){
  $('#benchmark-case').innerHTML=S.benchmarks.map(b=>`<option value="${e(b.id)}">${e(b.name)}</option>`).join('');
  $('#load-benchmark').disabled=!S.benchmarks.length;
}
const experimentStatuses={draft:'草稿',running:'运行中',pausing:'正在暂停',paused:'已暂停',completed:'已完成',pending:'待运行'};
const percent=value=>Number.isFinite(value)?`${(value*100).toLocaleString('zh-CN',{maximumFractionDigits:1})}%`:'—';
const average=value=>Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—';
function initExperimentPanel(){
  $('.benchmark-results').before($('#experiment-panel-template').content.cloneNode(true));
  $('#experiment-cases').insertAdjacentHTML('beforeend',S.benchmarks.map(item=>`<label class="check-label"><input type="checkbox" name="experiment-case" value="${e(item.id)}"><span>${e(item.name)}</span></label>`).join(''));
  $('#experiment-form').addEventListener('change',updateExperimentPreview);
  $('#experiment-form').addEventListener('submit',createExperiment);
  $('#experiment-panel').addEventListener('toggle',event=>{
    if(event.target.open&&!S.experiments.length)refreshExperiments().catch(error=>notice(error.message,true));
  });
  $('#experiment-list').addEventListener('toggle',event=>{
    if(event.target.open&&event.target.dataset.snapshot)loadExperimentSnapshot(event.target.dataset.snapshot).catch(error=>notice(error.message,true));
  },true);
}
function renderExperimentProjects(){
  const select=$('#experiment-project'), previous=select.value;
  const eligible=S.projects.filter(p=>p.agents.some(agent=>agent.role==='propose')&&p.agents.some(agent=>agent.role==='review'));
  const next=eligible.find(p=>p.id===previous)||eligible.find(p=>p.id===S.projectId)||eligible[0];
  select.innerHTML=eligible.length?eligible.map(p=>`<option value="${e(p.id)}">${e(p.title)}</option>`).join(''):'<option value="">请先保存含提出者和评审者的项目</option>';
  select.value=next?.id||'';
  updateExperimentPreview();
}
function experimentConfig(){
  return {projectId:$('#experiment-project').value,caseIds:[...document.querySelectorAll('input[name="experiment-case"]:checked')].map(node=>node.value),
    repetitions:Number($('#experiment-repetitions').value)};
}
function updateExperimentPreview(){
  const {projectId,caseIds,repetitions}=experimentConfig(), totalRuns=caseIds.length*repetitions*3;
  $('#experiment-preview').textContent=totalRuns?`${caseIds.length} 项任务 × ${repetitions} 次 × 3 种策略 = ${totalRuns} 轮运行。每轮最多 20 次模型调用，合计上限 ${totalRuns*20} 次。`:'请选择至少一项固定任务。';
  $('#create-experiment').disabled=!projectId||!totalRuns||experimentAction;
}
async function createExperiment(event){
  event.preventDefault();
  if(experimentAction||$('#create-experiment').disabled)return;
  experimentAction=true;
  updateExperimentPreview();
  updateLocks();
  try{
    const draft=await api('/api/experiments',{method:'POST',body:experimentConfig()});
    await refreshExperiments();
    document.getElementById(`experiment-${draft.id}`)?.scrollIntoView({block:'nearest'});
    notice('实验草稿已创建。请核对任务和模型快照，再选择启动。');
  }catch(error){notice(error.message,true);}
  finally{experimentAction=false;updateExperimentPreview();updateLocks();}
}
async function changeExperiment(id,action){
  if(experimentAction||(action==='start'&&providerBusy()))return;
  experimentAction=true;
  if(action==='start')startingRun=true;
  updateExperimentPreview();renderConnections();
  try{
    await api(`/api/experiments/${encodeURIComponent(id)}/${action}`,{method:'POST',body:{}});
    if(action==='start')S.activeExperimentId=id;
    schedulePoll();
    await refreshExperiments();
  }finally{
    experimentAction=false;
    if(action==='start')startingRun=false;
    updateExperimentPreview();renderConnections();
  }
}
async function refreshExperiments(){
  const request=++experimentListRequest;
  const {experiments,activeExperimentId}=await api('/api/experiments');
  if(request!==experimentListRequest)return;
  const changed=S.activeExperimentId!==activeExperimentId;
  S.activeExperimentId=activeExperimentId;
  if(JSON.stringify(S.experiments)!==JSON.stringify(experiments)||!$('#experiment-list').childElementCount){
    S.experiments=experiments;
    renderExperiments();
  }
  if(changed)renderConnections();
  if(activeExperimentId)schedulePoll();
}
function experimentSnapshotMarkup(project){
  if(!project)return '<p class="muted">展开时加载任务与模型快照。</p>';
  return `<ul class="experiment-agents">${project.agents.map(agent=>`<li><strong>${e(roles[agent.role]||agent.role)} · ${e(agent.name)}</strong>
    <div>${e(names[agent.provider]||agent.provider)} / ${e(agent.model)}${agent.effort?` · ${e(agent.effort)}`:''}</div>
    ${agent.instructions?`<p class="snapshot-instructions">${e(agent.instructions)}</p>`:''}</li>`).join('')}</ul>`;
}
async function loadExperimentSnapshot(id){
  if(S.experimentSnapshots.has(id))return;
  const record=await api(`/api/experiments/${encodeURIComponent(id)}`);
  const project=record.trials.find(trial=>trial.strategy==='improve')?.project;
  S.experimentSnapshots.set(id,project);
  const panel=document.getElementById(`snapshot-${id}`);
  if(panel)panel.innerHTML=experimentSnapshotMarkup(project);
}
function experimentTable(headers,rows){
  return `<div class="benchmark-table-wrap"><table class="benchmark-table"><thead><tr>${headers.map(name=>`<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function renderExperiments(){
  const list=$('#experiment-list');
  const opened=new Set([...list.querySelectorAll('details[open]')].map(details=>details.id));
  list.innerHTML=S.experiments.length?S.experiments.map(exp=>{
    const id=e(exp.id),url=`/api/experiments/${encodeURIComponent(exp.id)}`;
    const summary=experimentTable(['策略','进度','人工验收','固定规则','平均活跃时长 / 调用','已报告用量 / token'],exp.summary.map(row=>`<tr>
      <th scope="row">${e(benchmarkStrategies[row.strategy])}</th><td>${row.finished} / ${row.runs} 已结束<small>失败 ${row.failed}</small></td>
      <td>${percent(row.humanPassRate)}<small>${row.accepted} / ${row.reviewed} 已验收接受 · 需修改 ${row.rejected}</small><small>待验收 ${row.pending}${row.unreviewable===undefined?'':` · 无可验收成果 ${row.unreviewable}`}</small></td>
      <td>${percent(row.automaticPassRate)}${row.automaticCount===undefined?'':`<small>已结束尝试 ${row.automaticCount} 轮</small>`}</td>
      <td>${elapsed(row.avgActiveMs)||'—'} / ${average(row.avgCalls)}</td>
      <td>均值 ${average(row.avgTokens)}<small>完整报告 ${row.tokenRunCount} 轮</small>
      <small>已报告合计 ${row.reportedRunCount&&Number.isFinite(row.reportedTokens)?fmt(row.reportedTokens):'—'}${row.partialUsage?'（含部分报告）':''}</small></td></tr>`).join(''));
    const trials=experimentTable(['固定任务 / 策略','状态','人工验收','固定规则','活跃时长 / 调用','已报告总量 / token','Codex 工具事件'],exp.trials.map(row=>`<tr>
      <td>${row.runId?`<button type="button" class="text-button" data-trial-run="${e(row.runId)}">${e(benchmarkName(row.caseId))}</button>`:e(benchmarkName(row.caseId))}
      <small>${e(benchmarkStrategies[row.strategy])} · 第 ${row.repeat} 次</small></td><td>${e(statuses[row.status]||experimentStatuses[row.status]||row.status)}</td>
      <td>${e(reviewNames[row.humanDecision]||'未验收')}</td><td>${row.automaticPassed==null?'—':row.automaticPassed?'通过':'未通过'}</td>
      <td>${elapsed(row.activeMs)||'—'} / ${average(row.calls)}</td><td>${Number.isFinite(row.usage?.totalTokens)?fmt(row.usage.totalTokens):'—'}${Number.isFinite(row.usage?.totalTokens)&&!row.usageKnown?'（部分）':''}</td>
      <td>${row.runId?average(row.nativeToolEvents):'—'}</td></tr>`).join(''));
    return `<article class="experiment-record" id="experiment-${id}">
      <div class="run-title-row"><div><h3>${e(exp.title)}</h3><span class="status ${e(exp.status)}">${e(experimentStatuses[exp.status]||exp.status)}</span></div>
      <div class="actions">
        ${['draft','paused'].includes(exp.status)?`<button type="button" class="primary small" data-experiment-start="${id}" ${providerBusy()||experimentAction?'disabled':''}>${exp.status==='paused'?'继续实验':'启动实验'}</button>`:''}
        ${exp.status==='running'?`<button type="button" class="danger small" data-experiment-pause="${id}" ${experimentAction?'disabled':''}>暂停实验</button>`:''}
        <a class="secondary small" href="${url}/export">导出 JSON</a></div></div>
      <p class="muted">${time(exp.createdAt)} · ${exp.totalRuns} 轮 · 每任务 ${exp.repetitions} 次 · 最多 ${exp.maxCalls} 次模型调用</p>
      ${exp.error?`<p class="failure-detail">${e(exp.error)}</p>`:''}
      <details id="experiment-config-${id}" data-snapshot="${id}" ${opened.has(`experiment-config-${exp.id}`)?'open':''}><summary>固定任务与模型快照</summary>
        <p class="muted">${(exp.caseIds||[]).map(caseId=>e(benchmarkName(caseId))).join('、')}</p><div id="snapshot-${id}">${experimentSnapshotMarkup(S.experimentSnapshots.get(exp.id))}</div></details>
      ${summary}<p class="muted">固定规则通过率的分母包含已结束的失败尝试，未交付成果算未通过。平均时长和调用含失败运行，平均 token 仅计用量完整的运行。点击任务名称进入人工验收。</p>
      <details id="experiment-trials-${id}" ${opened.has(`experiment-trials-${exp.id}`)?'open':''}><summary>查看逐轮结果</summary>${trials}</details></article>`;
  }).join(''):'<p class="muted">创建草稿后可查看实验计划。</p>';
}
function loadBenchmark(){
  if(uploadingReferences||uploadingInputs){notice('正在读取文件，请完成后再切换项目。',true);return;}
  const preset=S.benchmarks.find(b=>b.id===$('#benchmark-case').value);
  if(!preset||(dirty&&!window.confirm('当前项目有未保存的编辑。载入基准任务会替换这些编辑，继续吗？')))return;
  const strategy=$('#benchmark-strategy').value;
  const providerOrder=['codex','antigravity-cli','deepseek','claude-cli','gemini','gemini-cli'];
  const selected=providerOrder.find(modelDefault)||providerOrder.find(id=>provider(id)?.configured)||'codex';
  const team=['propose',...(strategy==='single'?[]:['review']),...(strategy==='improve'?['revise']:[])];
  loadProject({...preset,id:null,benchmarkId:preset.id,title:`${preset.name} · ${benchmarkStrategies[strategy]}`,
    mode:strategy==='improve'?'improve':'pipeline',maxRounds:2,maxDiscussionRounds:0,
    timeoutMinutes:30,maxCalls:team.length===3?4:team.length,
    agents:team.map(role=>newAgent(role,selected))},{discardChanges:true});
  dirty=true;
  notice(modelDefault(selected)?'基准任务已载入，可检查模型和分工后开始。':'基准任务已载入。请先连接模型服务，再选择模型。');
}
function loadDemo(){
  if(uploadingReferences||uploadingInputs){notice('正在读取文件，请完成后再切换项目。',true);return;}
  const preset=S.demos.find(item=>item.id==='procurement');
  if(!preset||providerBusy()||(dirty&&!window.confirm('当前项目有未保存的编辑。载入演示会替换这些编辑，继续吗？')))return;
  const choices=['antigravity-cli','codex','deepseek','claude-cli','gemini'].filter(id=>modelDefault(id));
  const writer=choices[0]||'codex',reviewer=choices.find(id=>id!==writer)||writer;
  loadProject({...preset,id:null,agents:[newAgent('propose',writer),newAgent('review',reviewer)]},{discardChanges:true});
  dirty=true;notice('已载入可编辑的演示草稿。请核对模型；只有点击“开始协作”才会使用账号额度。');
}
async function refreshBenchmarks(){
  const button=$('#refresh-benchmarks');
  if(button.disabled)return;
  button.disabled=true;
  const panel=$('#benchmark-results');
  panel.setAttribute('aria-busy','true');
  try{
    const {results}=await api('/api/benchmarks/results');
    panel.innerHTML=results.length?`<div class="benchmark-table-wrap"><table class="benchmark-table"><thead><tr>${['任务 / 策略','所选模型','运行状态','调用 / 活跃耗时','已报告用量 / token','固定规则通过','人工验收'].map(title=>`<th scope="col">${title}</th>`).join('')}</tr></thead><tbody>
      ${results.map(r=>`<tr><td><button type="button" class="text-button" data-run="${e(r.runId)}">${e(r.title)}</button><small>${e(benchmarkName(r.benchmarkId))} · ${e(benchmarkStrategies[r.strategy]||'自定义')}</small></td>
      <td>${(r.models||[]).map(model=>`<small>${e(roles[model.role]||model.role)} · ${e(names[model.provider]||model.provider)} · ${e(model.model)}</small>`).join('')||'—'}</td>
      <td>${e(statuses[r.status]||r.status)}</td><td>${fmt(r.calls)} 次 · ${elapsed(r.activeMs)}</td>
      <td>${e(usageFields(r.usage))}</td>
      <td><details><summary>${r.passed} / ${r.total}</summary><ul>${r.checks.map(check=>`<li>${e(check.label)} · ${check.passed?'通过':'未通过'} · ${e(check.detail)}</li>`).join('')}</ul></details></td>
      <td>${e(reviewNames[r.humanDecision]||'未验收')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">完成基准任务后，结果会显示在这里。</p>';
  }catch(error){
    if(!panel.textContent)panel.textContent='基准结果暂时无法载入。';
    notice(error.message,true);
  }finally{
    panel.removeAttribute('aria-busy');
    button.disabled=false;
  }
}

const referenceExtension=/\.(docx|pdf|pptx|txt|md|csv|json)$/i;
const referenceEditBusy=()=>uploadingReferences||uploadingInputs||savingProject||startingRun;
const referenceTextLength=()=>$('#references').value.length+S.referenceFiles.reduce((sum,file)=>sum+file.text.length,0);
function updateReferenceLocks(){
  const locked=referenceEditBusy();
  $('#reference-file').disabled=locked||S.referenceFiles.length>=10;
  $('#reference-folder').disabled=locked||S.referenceFiles.length>=10;
  document.querySelectorAll('[data-remove-reference]').forEach(button=>{button.disabled=locked;});
  updateExecutionLocks();
}
function renderReferenceCount(){
  const count=$('#reference-count'),length=referenceTextLength();
  count.textContent=`${S.referenceFiles.length} / 10 个附件 · 粘贴与提取正文 ${fmt(length)} / 100,000 字符（未计来源标注）`;
  count.classList.toggle('failure-detail',length>100000);
}
function renderReferenceFiles(){
  const opened=new Set([...document.querySelectorAll('#reference-files-list details[open]')].map(node=>node.dataset.referencePreview));
  $('#reference-files-list').innerHTML=S.referenceFiles.map((file,index)=>`<article class="reference-record">
    <div class="reference-heading"><strong>R${index+1} · ${e(file.name)}</strong><div class="reference-actions">
      <button type="button" class="text-button" data-download-reference="${e(file.id)}">下载原文件</button>
      <button type="button" class="text-button" data-remove-reference="${e(file.id)}" ${referenceEditBusy()?'disabled':''}>从草稿移除</button></div></div>
    ${file.relativePath?`<p class="reference-path">${e(file.relativePath)}</p>`:''}
    <p class="reference-meta">${fmt(file.bytes)} 字节 · 已提取 ${fmt(file.chars)} 字符<br>SHA-256 <code>${e(file.sha256)}</code></p>
    ${(file.warnings||[]).length?`<ul class="reference-warnings">${file.warnings.map(warning=>`<li>${e(warning)}</li>`).join('')}</ul>`:''}
    <details data-reference-preview="${e(file.id)}" ${opened.has(file.id)?'open':''}><summary>预览提取文字</summary><pre class="reference-preview">${e(file.text)}</pre></details>
  </article>`).join('');
  $('#reference-upload-status').textContent=S.referenceUploadStatus;
  $('#reference-upload-status').setAttribute('aria-busy',String(uploadingReferences));
  $('#reference-upload-results').innerHTML=S.referenceResults.length?`<ul>${S.referenceResults.map(result=>`<li class="${result.error?'failure-detail':'muted'}"><strong>${e(result.name)}</strong> · ${e(result.message)}</li>`).join('')}</ul><button type="button" class="text-button" id="clear-reference-results">清除导入提示</button>`:'';
  $('#execution-upload-status').textContent=S.referenceUploadStatus;
  $('#execution-upload-status').setAttribute('aria-busy',String(uploadingReferences));
  $('#execution-upload-results').innerHTML=S.referenceResults.length?`<ul>${S.referenceResults.map(result=>`<li class="${result.error?'failure-detail':'muted'}"><strong>${e(result.name)}</strong> · ${e(result.message)}</li>`).join('')}</ul><button type="button" class="text-button" id="clear-execution-results">清除导入提示</button>`:'';
  renderExecutionSources();
  renderReferenceCount();updateReferenceLocks();
}
async function uploadReferences(event){
  let files=[...event.target.files];
  const folder=event.target.id==='reference-folder';
  const evidence=event.target.id==='execution-file';
  event.target.value='';
  if(!files.length)return;
  if(referenceEditBusy()){notice('正在保存项目或提取参考资料，请稍候再导入。',true);return;}
  let tools;
  if(evidence){
    try{
      tools=readExecutionTools();
      if(tools.length+files.length>12)throw new Error(`最多添加 12 项执行来源，当前剩余 ${12-tools.length} 项。请减少所选文件，或先移除不需要的来源。`);
    }catch(error){toolError(error.message);notice(error.message,true);return;}
  }
  const sourceName=folder?(files[0].webkitRelativePath.split('/')[0]||'所选文件夹'):'所选文件';
  if(folder){
    const eligible=files.filter(file=>referenceExtension.test(file.name)&&
      !file.webkitRelativePath.split('/').some(part=>part.startsWith('.')||part.toLowerCase()==='node_modules'));
    const skipped=files.length-eligible.length;
    if(skipped)S.referenceResults.push({name:sourceName,message:`已跳过 ${fmt(skipped)} 个不支持的文件或隐藏、依赖目录中的文件。`,error:false});
    files=eligible;
  }
  if(files.length>10-S.referenceFiles.length){
    S.referenceResults.push({name:sourceName,message:`包含 ${fmt(files.length)} 个待导入文件，剩余 ${10-S.referenceFiles.length} 个附件名额。本次未导入；请${folder?'选择更小的子文件夹':'减少所选文件'}，或先从草稿移除附件。`,error:true});
    renderReferenceFiles();return;
  }
  if(!files.length){S.referenceUploadStatus='所选文件夹中没有可导入的文件。';renderReferenceFiles();return;}
  uploadingReferences=true;
  const epoch=projectEpoch;
  let added=0,failed=0;
  updateLocks();
  try{
    for(const [index,file] of files.entries()){
      if(epoch!==projectEpoch)return;
      const name=file.webkitRelativePath||file.name;
      S.referenceUploadStatus=`正在本地上传并提取 ${index+1} / ${files.length}：${name}`;
      renderReferenceFiles();
      try{
        if(/\.(doc|ppt)$/i.test(file.name))throw new Error('请先将旧版 .doc / .ppt 转换为 .docx / .pptx 后导入。');
        if(!referenceExtension.test(file.name))throw new Error('格式不受支持；可导入 DOCX、PDF、PPTX、TXT、MD、CSV、JSON。');
        if(file.size>20*1024*1024)throw new Error('文件超过 20 MiB 上限，请拆分后导入。');
        if(!file.size)throw new Error('文件为空，没有可提取的内容。');
        const headers={'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name),'X-Workbench-Token':S.token};
        if(file.webkitRelativePath)headers['X-Relative-Path']=encodeURIComponent(file.webkitRelativePath);
        const response=await fetch('/api/references',{method:'POST',headers,body:file});
        let record;
        try{record=await response.json();}catch{throw new Error(`提取服务未返回可读结果（HTTP ${response.status||'未知'}），请重试。`);}
        if(epoch!==projectEpoch)return;
        if(!response.ok)throw new Error(record.error||'上传或文字提取失败。');
        if(!record.id||typeof record.text!=='string'||!record.text.trim())throw new Error('没有取得可用文字；扫描件需要先 OCR，加密文件需要先解密。');
        if(record.text.length>80000)throw new Error('提取文字超过 80,000 字符，请拆分文件后导入。');
        if(referenceTextLength()+record.text.length>100000)throw new Error('粘贴文字与附件正文合计超过 100,000 字符；请精简文字或拆分项目后重试。本文件未加入草稿。');
        S.referenceFiles=[...S.referenceFiles,record];
        if(evidence){tools=[...tools,{type:'file',title:executionTitle(`读取 ${record.name}`),referenceId:record.id}];setExecutionTools(tools);}
        clearBenchmark();dirty=true;added++;
      }catch(error){
        if(epoch!==projectEpoch)return;
        S.referenceResults.push({name,message:error.message,error:true});failed++;
      }
    }
    S.referenceUploadStatus=`本次导入完成：已加入 ${added} 个，失败 ${failed} 个。${added?'附件仍需保存到项目。':''}`;
  }finally{
    uploadingReferences=false;renderReferenceFiles();updateLocks();
  }
}
function removeReference(id){
  if(referenceEditBusy()||!S.referenceFiles.some(file=>file.id===id))return;
  executionEdit(tools=>{
    S.referenceFiles=S.referenceFiles.filter(file=>file.id!==id);
    setExecutionTools(tools.filter(tool=>!(tool.type==='file'&&tool.referenceId===id)));
    renderReferenceFiles();
  });
}
async function downloadReference(id){
  const file=S.referenceFiles.find(item=>item.id===id);
  if(!file)return;
  const response=await fetch(`/api/references/${encodeURIComponent(id)}/download`,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':S.token},body:'{}'});
  if(!response.ok){const result=await response.json().catch(()=>({}));throw new Error(result.error||'原文件下载失败。');}
  const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');
  link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

const fileId=index=>`file-${index+1}`;
const totalInputBytes=()=>S.inputFiles.reduce((total,file)=>total+file.bytes,0);
const toolTypes={file:'读取文件',fetch:'获取公开资料',search:'Crossref 学术书目',calculate:'计算',assert:'JSON 断言',native:'Codex 工具记录'};
function renderInputFiles(){
  $('#input-files-count').textContent=`${S.inputFiles.length} / 5 个 · ${fmt(totalInputBytes())} 字节`;
  $('#input-files').disabled=referenceEditBusy()||S.inputFiles.length>=5;
  $('#input-files-list').innerHTML=S.inputFiles.map((file,index)=>`<li>
    <div><strong>${fileId(index)} · ${e(file.name)}</strong><small>${fmt(file.bytes)} 字节 · ${file.sha256?`SHA-256 <code>${e(file.sha256)}</code>`:'保存后显示 SHA-256'}</small></div>
    <button type="button" class="text-button" data-remove-input="${index}" ${referenceEditBusy()?'disabled':''} aria-label="移除 ${fileId(index)}">移除</button></li>`).join('');
}
function toolError(message=''){
  const node=$('#execution-tools-error');
  node.textContent=message;
  node.classList.toggle('hidden',!message);
  $('#execution-tools').setAttribute('aria-invalid',String(!!message));
}
function readExecutionTools(){
  let tools;
  try{tools=JSON.parse($('#execution-tools').value.trim()||'[]');}
  catch{throw new Error('高级设置中的 JSON 无法解析，请展开高级设置，检查引号、逗号和括号；原有内容已保留。');}
  if(!Array.isArray(tools)||tools.length>12)throw new Error('工具配置须为 JSON 数组，最多 12 项。');
  for(const [index,tool] of tools.entries()){
    if(!tool||typeof tool.title!=='string'||!tool.title.trim()||!['file','fetch','search','calculate','assert'].includes(tool.type))throw new Error(`第 ${index+1} 项需要有效的 title 和 type。`);
  }
  return tools;
}
function setExecutionTools(tools){
  $('#execution-tools').value=JSON.stringify(tools,null,2);
  toolError();
  renderExecutionSources();
}
function updateExecutionLocks(){
  const locked=referenceEditBusy();
  let count=0;try{count=readExecutionTools().length;}catch{}
  $('#execution-url').disabled=locked;
  $('#execution-url-add').disabled=locked||count>=12;
  $('#execution-file').disabled=locked||count>=12||S.referenceFiles.length>=10;
  $('#execution-reference').disabled=locked;
  $('#execution-reference-add').disabled=locked||count>=12||!$('#execution-reference').value;
  $('#execution-tools').disabled=locked;
  $('#input-files').disabled=locked||S.inputFiles.length>=5;
  document.querySelectorAll('[data-remove-tool], [data-tool-preset], #execution-example, [data-remove-input]').forEach(button=>{button.disabled=locked;});
}
function renderExecutionSources(){
  let tools;
  try{tools=readExecutionTools();}
  catch{
    $('#execution-sources-list').innerHTML='<p class="failure-detail">高级设置尚未填写完整，现有配置已保留。请修正原始配置后继续添加或移除来源。</p>';
    $('#execution-source-count').textContent='原始配置待修正';return;
  }
  $('#execution-source-count').textContent=`已添加 ${tools.length} / 12 项 · 保存到项目后，开始运行时读取`;
  $('#execution-sources-list').innerHTML=tools.map((tool,index)=>{
    const file=tool.referenceId?S.referenceFiles.find(item=>item.id===tool.referenceId):S.inputFiles.find(item=>item.id===tool.fileId);
    const detail=tool.type==='fetch'?tool.url:tool.type==='file'?(file?.relativePath||file?.name||'文件未找到，请移除此项后重新添加'):
      tool.type==='search'?tool.query:tool.type==='calculate'?tool.expression:tool.type==='assert'?`核对${tool.target==='artifact'?'成果':S.inputFiles.find(item=>item.id===tool.target)?.name||tool.target} · ${tool.checks?.length||0} 条规则`:'';
    return `<article class="execution-source"><div><strong>${e(tool.title)}</strong><span class="muted">${e(toolTypes[tool.type])}</span><p>${e(detail)}</p>${tool.query&&tool.type==='file'?`<small>筛选文字：${e(tool.query)}</small>`:''}</div><button type="button" class="text-button" data-remove-tool="${index}" ${referenceEditBusy()?'disabled':''} aria-label="移除 ${e(tool.title)}">移除</button></article>`;
  }).join('')||'<p class="muted execution-empty">还没有执行来源。可在上方添加网页或上传文件。</p>';
  const select=$('#execution-reference'),selected=select.value,available=S.referenceFiles.filter(file=>!tools.some(tool=>tool.type==='file'&&tool.referenceId===file.id));
  select.innerHTML='<option value="">选择已上传文件</option>'+available.map(file=>`<option value="${e(file.id)}">${e(file.relativePath||file.name)}</option>`).join('');
  select.value=available.some(file=>file.id===selected)?selected:'';
  $('#execution-reference-row').classList.toggle('hidden',!available.length);
  // The other action buttons are refreshed by updateLocks after asynchronous operations.
  $('#execution-url-add').disabled=referenceEditBusy()||tools.length>=12;
  $('#execution-file').disabled=referenceEditBusy()||tools.length>=12||S.referenceFiles.length>=10;
  $('#execution-reference-add').disabled=referenceEditBusy()||tools.length>=12||!select.value;
}
function executionUrl(value){
  let url;
  try{url=new URL(String(value).trim());}catch{throw new Error('请粘贴完整的公开 HTTPS 网页地址，例如浏览器地址栏中 https:// 开头的网址。');}
  if(url.protocol!=='https:')throw new Error('仅支持 https:// 开头的公开网页地址。');
  if(url.username||url.password)throw new Error('网址不能包含账号或密码，请使用公开网页地址。');
  const host=url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'');
  let blocked=!host.includes('.')||/(^|\.)(localhost|local|internal|home\.arpa)$/i.test(host);
  if(/^\d+\.\d+\.\d+\.\d+$/.test(host)){
    const [a,b,c,d]=host.split('.').map(Number);
    blocked=a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||
      (a===192&&(b===168||(b===0&&(c===0||c===2))||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||
      (a===203&&b===0&&c===113)||(a===168&&b===63&&c===129&&d===16);
  }else if(host.includes(':')){
    const [first,second]=host.split(':').map(part=>parseInt(part||'0',16));
    blocked=first<0x2000||first>0x3fff||first===0x2002||first===0x3fff||(first===0x2001&&(second<=0x1ff||second===0xdb8));
  }
  if(blocked)throw new Error('请使用公开网站地址；本机、内网和保留地址不能用作网页来源。');
  if(url.href.length>2048)throw new Error('网页地址过长，请使用不超过 2,048 个字符的完整地址。');
  url.hash='';return url;
}
function executionTitle(text){return text.length>150?text.slice(0,149).replace(/[\uD800-\uDBFF]$/,'')+'…':text;}
function addExecutionUrl(){
  executionEdit(tools=>{
    const url=executionUrl($('#execution-url').value);
    if(tools.some(tool=>{if(tool.type!=='fetch')return false;try{return executionUrl(tool.url).href===url.href;}catch{return false;}}))throw new Error('这个网页已添加，请在下方查看或移除。');
    if(tools.length>=12)throw new Error('最多添加 12 项执行来源，请先移除不需要的来源。');
    setExecutionTools([...tools,{type:'fetch',title:executionTitle(`读取网页 ${url.hostname}`),url:url.href}]);
    $('#execution-url').value='';
  });
}
function addExecutionReference(){
  executionEdit(tools=>{
    const id=$('#execution-reference').value,file=S.referenceFiles.find(item=>item.id===id);
    if(!file)throw new Error('请先选择一个已上传的参考文件。');
    if(tools.some(tool=>tool.type==='file'&&tool.referenceId===id))throw new Error('这个文件已添加读取，请在下方查看。');
    if(tools.length>=12)throw new Error('最多添加 12 项执行来源，请先移除不需要的来源。');
    setExecutionTools([...tools,{type:'file',title:executionTitle(`读取 ${file.name}`),referenceId:id}]);
  });
}
function removeExecutionTool(index){
  executionEdit(tools=>{if(!tools[index])throw new Error('该来源已不存在，请刷新后重试。');setExecutionTools(tools.filter((_,i)=>i!==index));});
}
async function uploadInputs(event){
  const files=[...event.target.files], current=S.inputFiles;
  event.target.value='';
  if(!files.length)return;
  if(referenceEditBusy()){notice('正在保存项目或读取文件，请稍候再导入。',true);return;}
  uploadingInputs=true;
  renderInputFiles();updateLocks();
  try{
    if(current.length+files.length>5)throw new Error('最多可上传 5 个工具输入文件。');
    const added=[];
    for(const file of files){
      if(!/\.(txt|md|csv|json)$/i.test(file.name))throw new Error(`${file.name} 的格式不受支持。`);
      if(file.size>100*1024)throw new Error(`${file.name} 超过 100 KB。`);
      let content;
      try{content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());}
      catch{throw new Error(`${file.name} 无法读取为 UTF-8 文本。`);}
      if(content.includes('\0'))throw new Error(`${file.name} 含有二进制字符。`);
      added.push({id:fileId(current.length+added.length),name:file.name,content,bytes:file.size});
    }
    if(S.inputFiles!==current)return;
    if(totalInputBytes()+added.reduce((total,file)=>total+file.bytes,0)>250*1024)throw new Error('工具输入文件合计超过 250 KB。');
    S.inputFiles=[...current,...added];
    clearBenchmark();dirty=true;
  }catch(error){notice(error.message,true);}
  finally{uploadingInputs=false;renderInputFiles();renderExecutionSources();updateLocks();}
}
function executionEdit(action){
  if(referenceEditBusy()){notice('正在保存项目或读取文件，请稍候再修改执行来源。',true);return;}
  try{
    action(readExecutionTools());
    toolError();
    clearBenchmark();dirty=true;
  }catch(error){toolError(error.message);notice(error.message,true);}
}
function removeInput(index){
  if(uploadingInputs||!S.inputFiles[index])return;
  executionEdit(tools=>{
    const reference=tool=>tool.type==='file'?tool.fileId:tool.type==='assert'?tool.target:null;
    if(tools.some(tool=>reference(tool)===fileId(index)))throw new Error(`请先删除或改写引用 ${fileId(index)} 的工具，再移除此文件。`);
    const remap=new Map(S.inputFiles.map((_,i)=>[fileId(i),fileId(i>index?i-1:i)]));
    S.inputFiles=S.inputFiles.filter((_,i)=>i!==index).map((file,i)=>({...file,id:fileId(i)}));
    for(const tool of tools){
      const id=reference(tool);
      if(!/^file-[1-5]$/.test(id||''))continue;
      const key=tool.type==='file'?'fileId':'target';
      tool[key]=remap.get(id)||id;
    }
    setExecutionTools(tools);
    renderInputFiles();
  });
}
function toolPreset(type){
  return {file:{type,title:'读取输入文件',fileId:'file-1'},
    search:{type,title:'检索 Crossref 学术书目',query:'Hall Petch grain size strength'},calculate:{type,title:'计算总量',expression:'40*18'},
    assert:{type,title:'核对成果总量',target:'artifact',checks:[{path:'total',op:'equals',expected:720}]}}[type];
}
function addExecutionPreset(type){
  if(uploadingInputs)return;
  if(type==='fetch'){addExecutionUrl();return;}
  executionEdit(tools=>{
    if(type!=='example'){
      if(tools.length>=12)throw new Error('最多可配置 12 个执行工具。');
      setExecutionTools([...tools,toolPreset(type)]);return;
    }
    if(tools.length>9||S.inputFiles.length>=5)throw new Error('示例需要 1 个文件名额和 3 个工具名额。');
    const content='{"quantity":40,"unitPrice":18}\n';
    if(totalInputBytes()+content.length>250*1024)throw new Error('加入示例会超过 250 KB。');
    const id=fileId(S.inputFiles.length);
    S.inputFiles=[...S.inputFiles,{id,name:'计算示例.json',content,bytes:content.length}];
    setExecutionTools([...tools,{...toolPreset('file'),fileId:id},toolPreset('calculate'),toolPreset('assert')]);
    renderInputFiles();
    notice('已加入示例。请在项目目标中要求模型根据示例输入输出纯 JSON，例如 {"total":720}。');
  });
}
function readProject(){return {id:S.projectId,title:$('#title').value,goal:$('#goal').value,criteria:$('#criteria').value,references:$('#references').value,referenceFiles:S.referenceFiles.map(file=>({id:file.id})),mode:$('input[name="mode"]:checked').value,maxRounds:Number($('#max-rounds').value),maxDiscussionRounds:Number($('#discussion-rounds').value),maxCalls:Number($('#max-calls').value),timeoutMinutes:Number($('#timeout').value),maxOutputTokens:Number($('#max-output').value),maxRetries:Number($('#max-retries').value),requestTimeoutSeconds:Number($('#request-timeout').value),maxTotalTokens:Number($('#max-total-tokens').value),allowWrite:$('#allow-write').checked,maxConcurrentReviews:Number($('#max-concurrent-reviews').value),benchmarkId:S.benchmarkId,evidence:S.evidence.map((record,index)=>({...record,id:'E'+(index+1)})),inputFiles:S.inputFiles,executionTools:readExecutionTools(),planningEnabled:$('#planning-enabled').checked,plannerAgentId:plannerId(),maxConcurrentTasks:Number($('#max-concurrent-tasks').value),codexWebSearch:$('#codex-web-search').checked,agents:S.agents};}
function loadProject(p,{discardChanges=false}={}){
  if(uploadingReferences||uploadingInputs){notice('正在读取文件，请完成后再切换项目。',true);return false;}
  if(dirty&&!discardChanges&&!window.confirm('当前项目有未保存的编辑和附件。切换项目会丢弃这些草稿更改，继续吗？'))return false;
  projectEpoch++;
  S.benchmarkId=p?.benchmarkId||'';
  S.evidence=structuredClone(p?.evidence||[]);
  S.referenceFiles=structuredClone(p?.referenceFiles||[]);
  S.referenceResults=[];S.referenceUploadStatus='';
  S.projectId=p?.id||null;S.agents=p?structuredClone(p.agents):[newAgent('propose'),newAgent('review'),newAgent('revise')];
  $('#execution-url').value='';$('#execution-advanced').open=false;
  S.inputFiles=structuredClone(p?.inputFiles||[]);
  setExecutionTools(p?.executionTools||[]);
  renderInputFiles();
  S.plannerAgent=S.agents.find(agent=>agent.id===p?.plannerAgentId)||null;
  $('#planning-enabled').checked=!!p?.planningEnabled;
  $('#max-concurrent-tasks').value=p?.maxConcurrentTasks??2;
  $('#codex-web-search').checked=!!p?.codexWebSearch;
  $('#title').value=p?.title||'';$('#goal').value=p?.goal||'';$('#criteria').value=p?.criteria||'';$('#references').value=p?.references||'';
  $(`input[name="mode"][value="${p?.mode||'improve'}"]`).checked=true;
  $('#max-rounds').value=p?.maxRounds||3;$('#discussion-rounds').value=p?(p.maxDiscussionRounds??0):1;$('#max-calls').value=p?.maxCalls||20;$('#timeout').value=p?.timeoutMinutes||30;const outputCap=p?.maxOutputTokens||8192;const capSelect=$('#max-output');if(![...capSelect.options].some(o=>Number(o.value)===outputCap))capSelect.add(new Option(fmt(outputCap),String(outputCap)));capSelect.value=outputCap;$('#allow-write').checked=!!p?.allowWrite;
  $('#max-retries').value=p?(p.maxRetries??0):1;
  $('#request-timeout').value=p?.requestTimeoutSeconds??180;
  $('#max-total-tokens').value=p?.maxTotalTokens??0;
  $('#max-concurrent-reviews').value=p?.maxConcurrentReviews??1;
  renderReferenceFiles();
  renderEvidence();renderBenchmarkMarker();
  $('#project-heading').textContent=p?.title||'把想法，交给你的 AI 团队。';dirty=false;renderAgents();renderSidebar();updateMode();tab('project');
}
function updateMode(){const mode=$('input[name="mode"]:checked').value;$('#max-rounds').disabled=mode!=='improve';$('#discussion-rounds').disabled=mode!=='improve';$('.section-hint').textContent=mode==='improve'?'需要 1 个方案提出者、至少 1 个评审者和 1 个修改者；可额外加入验收复核。':mode==='compare'?'需要至少 2 个方案提出者和 1 个评审者。提案相互独立，按同一标准评审。':'按这里的顺序逐项执行。第一个 Agent 提出初稿，后续 Agent 获取此前成果。';}
async function saveProject(quiet=false){
  if(uploadingReferences)throw new Error('正在提取参考资料，请完成后再保存。');
  if(savingProject)throw new Error('正在保存项目，请稍候。');
  if(uploadingInputs)throw new Error('正在读取工具输入文件，请稍候再保存。');
  if(!$('#project-form').reportValidity())return null;
  if(evidenceLength()>60000){notice('证据正文合计不能超过 60,000 字符。',true);return null;}
  if(referenceTextLength()>100000){notice('粘贴文字与附件正文合计超过 100,000 字符，请精简后保存。',true);return null;}
  let payload;
  try{payload=readProject();toolError();}
  catch(error){toolError(error.message);$('#execution-advanced').open=true;$('#execution-tools').focus();throw error;}
  const snapshot=JSON.stringify(payload);
  const epoch=projectEpoch,references=S.referenceFiles;
  savingProject=true;updateLocks();
  try{
    const p=await api('/api/projects',{method:'POST',body:payload});
    S.projects=[p,...S.projects.filter(x=>x.id!==p.id)];
    if(epoch!==projectEpoch||S.agents!==payload.agents){renderSidebar();return p;}
    try{dirty=JSON.stringify(readProject())!==snapshot;}
    catch{dirty=true;}
    S.projectId=p.id;
    if(!dirty){S.benchmarkId=p.benchmarkId||'';renderBenchmarkMarker();}
    if(S.inputFiles===payload.inputFiles){S.inputFiles=p.inputFiles||[];renderInputFiles();}
    if(S.referenceFiles===references){S.referenceFiles=structuredClone(p.referenceFiles||[]);S.referenceUploadStatus='';renderReferenceFiles();}
    renderSidebar();$('#project-heading').textContent=p.title;if(!quiet)notice(dirty?'已保存提交时的版本。之后的编辑仍待保存。':'项目与分工已保存。');return p;
  }finally{savingProject=false;updateLocks();}
}
async function runProject(event){
  event?.preventDefault();if(runBusy())return;
  startingRun=true;renderConnections();
  try{const p=await saveProject(true);if(!p)return;const run=await api(`/api/projects/${p.id}/run`,{method:'POST',body:{}});S.activeRunId=run.id;S.run=run;S.artifactId=null;S.runTab='artifacts';upsertRun(run);tab('runs');renderRun();schedulePoll();}
  catch(error){await refreshConnections().catch(()=>{});notice(error.message,true);}
  finally{startingRun=false;renderConnections();}
}
function upsertRun(r){const summary={id:r.id,projectId:r.projectId,title:r.project.title,status:r.status,createdAt:r.createdAt,updatedAt:r.updatedAt,round:r.round,calls:r.calls,summary:r.summary};S.runs=[summary,...S.runs.filter(x=>x.id!==r.id)];renderSidebar();renderRunList();}
function renderRunList(){ $('#runs-list').innerHTML=S.runs.length?S.runs.map(r=>`<button class="run-link ${S.run?.id===r.id?'selected':''}" data-run="${r.id}"><strong>${e(r.title)}</strong><small>${time(r.createdAt)}</small><span class="status ${e(r.status)}">${statuses[r.status]||e(r.status)}</span></button>`).join(''):'<p class="muted">还没有运行记录</p>'; }
async function selectRun(id){if(loadingRun)return;loadingRun=true;try{S.run=await api(`/api/runs/${id}`);S.artifactId=null;S.leftId=null;S.rightId=null;upsertRun(S.run);renderRun();schedulePoll();}catch(error){notice(error.message,true);}finally{loadingRun=false;}}
function schedulePoll(){clearTimeout(pollTimer);pollTimer=setTimeout(poll,1800);}
async function poll(){
  try{
    const experimentWasActive=!!S.activeExperimentId;
    const ids=new Set([S.activeRunId,isActive(S.run?.status)?S.run.id:null].filter(Boolean));
    for(const id of ids){
      const run=await api(`/api/runs/${id}`);
      upsertRun(run);
      if(S.run?.id===id){
        S.run=run;renderRun();
        if(!isActive(run.status))notice(run.summary||'本次运行已结束。');
      }
    }
    await refreshConnections();
    if(experimentWasActive||S.activeExperimentId)await refreshExperiments();
  }catch(error){notice(`无法更新运行状态：${error.message}`,true);}
  finally{if(S.activeRunId||S.activeExperimentId||S.activeProbe||S.activeConnection||S.googleLogin.active||localGoogleAction||isActive(S.run?.status))schedulePoll();}
}
function stepProgress(step){
  if(!step)return '';
  const labels={requesting:'请求处理中',generating:'生成中',retry_wait:'等待重试',retrying:'正在重试',completed:'已保存',failed:'失败',cancelled:'已停止',interrupted:'已中断'};
  const progress=step.progress?.message||step.progress?.label||step.progress;
  const elapsedMs=isActive(step.status)&&step.startedAt
    ?(step.elapsedMs||0)+Math.max(0,Date.now()-Date.parse(step.startedAt)):step.elapsedMs;
  const retry=step.retryAt?`计划 ${time(step.retryAt)} 重试`:'';
  return [typeof progress==='string'?(labels[progress]||progress):'',elapsed(elapsedMs),retry].filter(Boolean).join(' · ');
}
function reviewDraft(run){
  return S.reviewDrafts[run.id]??run.humanReview?.note??'';
}
function humanReviewMarkup(run){
  if(!['completed','review_passed','needs_attention'].includes(run.status)||!run.artifacts.length)return '';
  const review=run.humanReview;
  return `<section class="card human-review"><h2>人工验收</h2>
    ${review?`<p class="muted">上次决定 ${e(reviewNames[review.decision])} · ${time(review.at)}${review.note?` · ${e(review.note)}`:''}</p>`:''}
    <label>验收备注（可选）<textarea id="human-review-note" rows="2" maxlength="2000">${e(reviewDraft(run))}</textarea></label>
    <div class="actions"><button class="primary small" type="button" data-review-decision="accepted" ${savingReview?'disabled':''}>接受成果</button><button class="secondary small" type="button" data-review-decision="changes_requested" ${savingReview?'disabled':''}>要求修改</button></div></section>`;
}
async function acceptRun(decision){
  if(savingReview)return;
  const id=S.run.id,note=$('#human-review-note').value;
  savingReview=true;renderRun();
  try{
    const run=await api(`/api/runs/${id}/accept`,{method:'POST',body:{decision,note}});
    upsertRun(run);
    if(S.run?.id===id)S.run=run;
    if(S.reviewDrafts[id]===note)delete S.reviewDrafts[id];
    notice(`人工验收已记录 · ${reviewNames[decision]}`);
  }finally{savingReview=false;renderRun();}
}

function revisionMarkup(run){
  if(isActive(run.status)||!run.artifacts.length)return '';
  const writers=run.project.agents.filter(agent=>['propose','revise'].includes(agent.role));
  if(!writers.length)return '';
  const draft=S.revisionDrafts[run.id]||{
    artifactId:run.finalArtifactId||run.artifacts.at(-1).id,
    agentId:writers.find(agent=>agent.role==='revise')?.id||writers[0].id,feedback:'',
  };
  S.revisionDrafts[run.id]=draft;
  const hasReviewers=run.project.agents.some(agent=>['review','verify'].includes(agent.role));
  const action=hasReviewers?'修改并重新评审':'生成修改版';
  const reviewNote=hasReviewers?'，原运行中配置的独立评审与复核角色分别检查一次':'';
  return `<section class="card human-review revision-card"><h2>按人工反馈修订</h2>
    <p class="muted">写作角色按反馈修改一次${reviewNote}。新运行沿用原运行的预算上限（${e(run.project.maxCalls)} 次调用、${e(run.project.timeoutMinutes)} 分钟），单独计数，并保留原成果。</p>
    <form id="revision-form">
      <div class="form-row"><label>源成果版本<select id="revision-artifact" data-revision-field="artifactId" required>${run.artifacts.map((artifact,index)=>`<option value="${e(artifact.id)}" ${artifact.id===draft.artifactId?'selected':''}>V${index+1} · ${e(artifact.name||'成果')}</option>`).join('')}</select></label>
      <label>写作角色<select id="revision-agent" data-revision-field="agentId" required>${writers.map(agent=>`<option value="${e(agent.id)}" ${agent.id===draft.agentId?'selected':''}>${e(agent.name)} · ${e(names[agent.provider]||agent.provider)} · ${e(agent.model)}</option>`).join('')}</select></label></div>
      <label>人工反馈<textarea id="revision-feedback" data-revision-field="feedback" rows="4" maxlength="12000" required placeholder="说明要修改的内容和应保留的部分。">${e(draft.feedback)}</textarea></label>
      <button id="submit-revision" class="primary small" type="submit" ${runBusy()?'disabled':''}>${action}</button>
    </form></section>`;
}
function revisionLineage(run){
  const request=run.revisionRequest;
  if(!request)return '';
  const writer=run.project.agents.find(agent=>agent.id===request.agentId);
  return `<section class="revision-lineage"><div class="actions"><strong>人工反馈修订</strong><button class="secondary small" type="button" data-run="${e(request.sourceRunId)}">查看原运行</button></div>
    <p class="muted">源成果 ${e(request.sourceArtifactId)}${writer?` · 写作角色 ${e(writer.name)}`:''}</p>
    <details><summary>查看人工反馈与源成果</summary><h3>人工反馈</h3><p>${e(request.feedback)}</p><h3>源成果</h3><p>${e(request.sourceArtifact)}</p></details></section>`;
}
async function reviseRun(event){
  event.preventDefault();
  if(runBusy()||!S.run||isActive(S.run.status))return;
  const {id}=S.run;
  const body={artifactId:$('#revision-artifact').value,agentId:$('#revision-agent').value,feedback:$('#revision-feedback').value.trim()};
  if(!body.feedback){notice('请填写人工反馈。',true);$('#revision-feedback').focus();return;}
  startingRun=true;
  renderConnections();
  try{
    const child=await api(`/api/runs/${id}/revise`,{method:'POST',body});
    delete S.revisionDrafts[id];
    S.activeRunId=child.id;
    S.run=child;
    S.artifactId=null;S.leftId=null;S.rightId=null;S.runTab='artifacts';
    upsertRun(child);
    renderRun();
    schedulePoll();
  }catch(error){
    await refreshConnections().catch(()=>{});
    notice(error.message,true);
  }finally{
    startingRun=false;
    renderConnections();
  }
}

function renderRun(){
  const r=S.run;if(!r)return;
  const detail=$('#run-detail');
  const focused=detail.dataset.runId===r.id&&detail.contains(document.activeElement)?document.activeElement:null;
  const sameRun=detail.dataset.runId===r.id;
  detail.dataset.runId=r.id;
  const active=isActive(r.status),current=r.steps.filter(s=>s.status==='running');
  const resumable=!r.experimentId&&['failed','cancelled','interrupted'].includes(r.status);
  const lineageOpen=sameRun&&!!detail.querySelector('.revision-lineage details[open]');
  const openSteps=new Set(sameRun?[...detail.querySelectorAll('details[data-step][open]')].map(x=>x.dataset.step):[]);
  const progress=current.map(step=>[step.agent.name,'所选 '+step.agent.model,stepProgress(step)].filter(Boolean).join(' · '));
  $('#run-detail').innerHTML=`<section class="card run-head"><div class="run-title-row"><div><h2>${e(r.project.title)}</h2><span class="status ${e(r.status)}">${active?'<span class="busy-indicator"></span>':''}${statuses[r.status]||e(r.status)}</span></div><div class="actions">
    ${active?`<button class="danger small" id="stop-run" ${r.status==='stopping'?'disabled':''}>${r.experimentId?'暂停整个实验':'停止运行'}</button>`:''}
    ${resumable?`<button class="primary small" id="resume-run" ${runBusy()?'disabled':''}>继续未完成步骤</button>`:''}
    <a class="secondary small" href="/api/runs/${r.id}/export">导出 Markdown</a><a class="secondary small" href="/api/runs/${r.id}/export?format=json">JSON</a></div></div>
    <div class="run-stats"><div><small>当前评审轮次</small><strong>${r.round} / ${r.project.mode==='improve'?r.project.maxRounds:1}</strong></div><div><small>调用次数</small><strong>${r.calls} / ${r.project.maxCalls}</strong></div><div><small>成果版本</small><strong>${r.artifacts.length}</strong></div></div>
    <p class="usage-detail">已报告用量 / token · ${e(usageFields(r.usage))}</p>
    <p class="muted">缓存输入和推理用量为子项。失败调用可能产生服务未报告的用量及费用。</p>
    ${active&&progress.length>1?`<ul class="run-summary running-steps">${progress.map(line=>`<li>${e(line)}</li>`).join('')}</ul>`:`<p class="run-summary">${e(active?progress[0]||'正在安排下一个步骤…':r.summary||r.error||'等待执行')}</p>`}
    ${revisionLineage(r)}
    ${failureMarkup(r.failure)}
    ${r.experimentId?`<p class="muted recovery-hint">本轮属于固定任务对比实验。<button type="button" class="text-button" data-show-experiment="${e(r.experimentId)}">在实验面板查看进度或继续</button></p>`:''}
    ${resumable?'<p class="muted recovery-hint">续跑沿用此运行的模型和指令，并跳过已完成步骤。更换模型或修改任务后，请保存项目并开始新运行。</p>':''}
    </section>
    ${humanReviewMarkup(r)}
    ${revisionMarkup(r)}
    <div class="result-tabs">${[['artifacts','成果版本'],['reviews','评审问题'],['compare','版本对比'],['executions','执行证据'],['plan','任务规划'],['messages','协作消息'],['activity','运行日志']].map(([v,n])=>`<button data-run-tab="${v}" class="${S.runTab===v?'active':''}">${n}</button>`).join('')}</div><div class="result-panel" id="result-panel"></div>`;
  if(S.runTab==='artifacts')renderArtifacts();else if(S.runTab==='reviews')renderReviews();else if(S.runTab==='compare')renderCompare();else if(S.runTab==='messages')renderMessages();else if(S.runTab==='executions')renderExecutions();else if(S.runTab==='plan')renderPlan();else renderActivity();
  for(const details of detail.querySelectorAll('details[data-step]'))if(openSteps.has(details.dataset.step))details.open=true;
  if(lineageOpen)detail.querySelector('.revision-lineage details').open=true;
  if(focused?.id){
    const field=document.getElementById(focused.id);
    field?.focus({preventScroll:true});
    if(field instanceof HTMLTextAreaElement)field.setSelectionRange(focused.selectionStart,focused.selectionEnd);
  }
}
function markdown(text){
  const source=String(text);const pattern=/```[^\n]*\n([\s\S]*?)```/g;let html='',offset=0;
  for(const match of source.matchAll(pattern)){html+=paragraphs(source.slice(offset,match.index))+`<pre>${e(match[1])}</pre>`;offset=match.index+match[0].length;}
  return html+paragraphs(source.slice(offset));
}
function paragraphs(text){return text.split(/\n\s*\n/).map(block=>{if(!block.trim())return '';const heading=block.match(/^(#{1,3})\s+([^\n]+)$/);if(heading)return `<h${heading[1].length}>${e(heading[2])}</h${heading[1].length}>`;return `<p>${e(block).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>')}</p>`;}).join('');}
function modelLabel(item){
  const info=item.modelInfo;
  const selected=item.selectedModel||item.agent?.model||info?.requested;
  const reported=(Array.isArray(info?.actual)?info.actual:[]).filter(Boolean);
  const actual=info
    ?info.status==='unreported'?'':reported.join('、')+(reported.length>1?'（多个模型参与）':'')
    :item.actualModel||(item.model&&selected&&item.model!==selected?item.model:'');
  return selected?`所选 ${selected} · 实际 ${actual||'服务未报告'}`:`实际 ${actual||'服务未报告'}`;
}
function renderArtifacts(){
  const r=S.run;if(!r.artifacts.length){$('#result-panel').innerHTML='<div class="card empty"><h2>成果生成后会出现在这里</h2><p>可以切换到运行日志查看当前步骤。</p></div>';return;}
  const id=S.artifactId||r.bestArtifactId||r.finalArtifactId;const a=r.artifacts.find(x=>x.id===id)||r.artifacts.at(-1);
  $('#result-panel').innerHTML=`<div class="card"><div class="artifact-select"><select id="artifact-select" aria-label="选择成果版本">${r.artifacts.map(x=>`<option value="${x.id}" ${x.id===a.id?'selected':''}>${e(x.name)}${x.id===r.bestArtifactId?' · 推荐版本':''}${x.id===r.finalArtifactId?' · 最新成果':''}</option>`).join('')}</select><button class="secondary small" id="copy-artifact">复制成果</button></div><div class="artifact-meta"><span>${e(a.provider)} / ${e(modelLabel(a))}</span><span>·</span><span>${a.score===null?'尚未评分':`模型评分 ${a.score.toFixed(1)} / 100`}</span><span>·</span><span>${time(a.createdAt)}</span></div><article class="markdown">${markdown(a.text)}</article></div>`;
}
function renderReviews(){
  const reviews=S.run.steps.filter(s=>s.review);const failures=S.run.steps.filter(s=>['review','verify'].includes(s.agent.role)&&s.status==='failed');
  if(!reviews.length&&!failures.length){$('#result-panel').innerHTML='<div class="card empty"><h2>等待评审意见</h2><p>评审者会逐条检查验收要求，并给出具体问题和依据。</p></div>';return;}
  $('#result-panel').innerHTML=[...reviews].reverse().map(s=>`<article class="card review-card"><div class="review-header"><h2>${e(s.agent.name)} · 第 ${s.round} 轮</h2><span class="status ${s.review.passed?'review_passed':'needs_attention'}">${s.review.score} 分 · ${s.review.passed?'通过':'需修改'}</span></div><p>${e(s.review.summary)}</p>${s.review.criteria.map(c=>`<div class="criterion"><strong>${c.met?'✓':'○'} ${e(c.requirement)}</strong><small>${e(c.evidence)}</small></div>`).join('')}${s.review.issues.map(i=>`<div class="issue"><strong>${e(i.id)} · ${{blocking:'阻断',major:'主要',minor:'次要'}[i.severity]} · ${e(i.problem)}</strong><p>依据：${e(i.evidence)}<br>建议：${e(i.suggestion)}</p></div>`).join('')}</article>`).join('')+failures.map(s=>`<div class="card review-card"><h2>评审未完成 · ${e(s.agent.name)}</h2><p>${e(s.error)}</p><details><summary>查看原始输出</summary><pre class="raw-output">${e(s.text||'未收到输出')}</pre></details></div>`).join('');
}
function diffLines(left,right){
  const a=left.split('\n'),b=right.split('\n');if(a.length*b.length>600000)return {left:e(left),right:e(right),limited:true};
  const table=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)table[i][j]=a[i]===b[j]?table[i+1][j+1]+1:Math.max(table[i+1][j],table[i][j+1]);
  let i=0,j=0,l='',r='';while(i<a.length||j<b.length){if(i<a.length&&j<b.length&&a[i]===b[j]){l+=`<span class="diff-same">${e(a[i++])||' '}</span>`;r+=`<span class="diff-same">${e(b[j++])||' '}</span>`;}else if(j<b.length&&(i===a.length||table[i][j+1]>=table[i+1][j]))r+=`<span class="diff-added">${e(b[j++])||' '}</span>`;else l+=`<span class="diff-removed">${e(a[i++])||' '}</span>`;}
  return {left:l,right:r};
}
function renderCompare(){
  const list=S.run.artifacts;if(list.length<2){$('#result-panel').innerHTML='<div class="card empty"><h2>有两个版本后，即可对比</h2><p>修改稿或不同方案会自动保留为独立成果。</p></div>';return;}
  const left=list.find(a=>a.id===S.leftId)||list[0],right=list.find(a=>a.id===S.rightId)||list.at(-1);const options=id=>list.map(a=>`<option value="${a.id}" ${id===a.id?'selected':''}>${e(a.name)}</option>`).join('');const diff=diffLines(left.text,right.text);
  $('#result-panel').innerHTML=`<div class="compare-controls"><select id="compare-left" aria-label="左侧版本">${options(left.id)}</select><select id="compare-right" aria-label="右侧版本">${options(right.id)}</select></div><p class="muted">${diff.limited?'内容较长，展示全文并排对比。':'左侧浅红表示移除的行，右侧浅绿表示新增的行。'}</p><div class="compare-grid"><div class="compare-column"><h3>${e(left.name)}</h3><pre>${diff.left}</pre></div><div class="compare-column"><h3>${e(right.name)}</h3><pre>${diff.right}</pre></div></div>`;
}
function renderMessages(){
  const r=S.run,name=id=>r.project.agents.find(a=>a.id===id)?.name||id;
  const sessions=Object.values(r.sessions||{});
  $('#result-panel').innerHTML=`<section class="card"><h2>角色会话</h2><p class="muted">原生 CLI 会话可继续。API 由工作台携带有限历史。每个新版成果的独立评审使用新的上下文。</p><div class="session-list">${sessions.length?sessions.map(s=>`<div class="session-item"><strong>${e(name(s.agentId))}</strong><small>${e(names[s.provider]||s.provider)} / ${e(s.model)}</small><small>${s.native?'原生会话':'工作台上下文'} · ${e(s.id||'建立中')}</small></div>`).join(''):'<p class="muted">此次运行尚未建立会话，或来自旧版本。</p>'}</div></section>
    <section class="card discussion-panel"><h2>问题、回应与交接</h2><p class="muted">“已送达”表示接收方步骤已完成，不表示对方已认可结论。讨论中的所有调用都计入预算。</p>${r.messages?.length?r.messages.map((m,i)=>`<article class="message-card"><div class="message-header"><strong>${e(name(m.from))} <span>→</span> ${e(name(m.to))}</strong><span class="status ${m.status==='delivered'?'completed':'queued'}">${m.status==='delivered'?'已送达':'等待处理'}</span></div><p class="muted">#${i+1} · ${time(m.createdAt)}${m.replyTo?' · 回复 #'+(r.messages.findIndex(x=>x.id===m.replyTo)+1):''}</p><div class="markdown">${markdown(m.content)}</div></article>`).join(''):'<div class="empty"><h3>尚无讨论消息</h3><p>在评审优化中开启讨论；初稿未通过且需要修改时，会自动进行有限往返。</p></div>'}</section>`;
}
function renderActivity(){
  const r=S.run;
  const steps=r.steps.map((s,index)=>{
    const progress=stepProgress(s);
    return `<details class="step-log" data-step="${e(s.id||index)}">
      <summary>${e(s.agent.name)}${stepKinds[s.kind]?` · ${stepKinds[s.kind]}`:''} · 第 ${s.round} 轮 · ${statuses[s.status]||e(s.status)}${s.attempts?` · 尝试 ${s.attempts} 次`:''}${progress?` · ${e(progress)}`:''}</summary>
      <p class="muted">${e(names[s.agent.provider]||s.agent.provider)} / ${e(modelLabel(s))}</p>
      <p class="usage-detail">已报告用量 / token · ${e(usageFields(s.usage))}</p>
      ${s.failure?failureMarkup(s.failure):s.error?`<p class="failure-detail">${e(s.error)}</p>`:''}
      ${s.sessionId?`<p class="session-id">会话：${e(s.sessionId)}</p>`:''}
      <pre class="raw-output">${e(s.text||'尚无输出')}</pre></details>`;
  }).join('');
  $('#result-panel').innerHTML=`<div class="card"><h2>步骤记录</h2>${steps}<div class="divider"></div><h2>时间线</h2>${[...r.events].reverse().map(ev=>`<div class="timeline-item"><time>${time(ev.at)}</time><span>${e(ev.message)}</span></div>`).join('')}</div>`;
}
const stepKinds={discussion:'讨论',planning:'任务规划',subtask:'子任务'};
const nativeTypes={commandExecution:'命令回报',fileChange:'文件变更',webSearch:'公开网页搜索请求'};
const executionStatuses={passed:'执行通过',failed:'执行失败',unverified:'执行结果未核实',recorded:'已记录操作'};
function httpsLink(url){
  try{
    const parsed=new URL(url);
    if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password)return parsed.href;
  }catch{}
  return '';
}
function renderExecutions(){
  const run=S.run, records=run.executions||[];
  const markup=records.map(record=>{
    const artifact=run.artifacts.find(item=>item.id===record.artifactId);
    const type=record.type==='native'?nativeTypes[record.input?.toolType]||toolTypes.native:toolTypes[record.type]||record.type;
    const description=['fetch','search'].includes(record.type)&&record.status==='passed'?'此记录证明工作台获取了资料，内容与结论仍需核验。':
      record.input?.toolType==='webSearch'?'记录 Codex 发起的搜索请求。搜索结果原文与引用结论需要单独核验。':'';
    let output=record.output;
    if(record.type==='native'){
      try{
        const result=JSON.parse(record.output);
        output=record.input?.toolType==='commandExecution'?`命令：${result.command||'未报告'}\n目录：${result.cwd||'未报告'}\n退出码：${result.exitCode??'未报告'}\n\n${result.log||'无输出'}`:JSON.stringify(result,null,2);
      }catch{}
    }
    return `<details class="step-log execution-record" data-step="execution-${e(record.id)}">
      <summary><span class="status ${record.status==='failed'?'failed':''}">${e(executionStatuses[record.status]||record.status)}</span> ${e(record.id)} · ${e(record.title)} · ${e(type)}</summary>
      <p class="muted">${[record.startedAt?time(record.startedAt):'',elapsed(record.elapsedMs)].filter(Boolean).join(' · ')}</p>
      <p>${artifact?`关联成果 <button type="button" class="text-button" data-show-artifact="${e(artifact.id)}">${e(artifact.name||record.artifactId)}</button>`:record.artifactId?`关联记录 ${e(record.artifactId)}`:'项目输入或工具活动'}</p>
      ${description?`<p class="muted">${description}</p>`:''}
      ${record.sources?.length?`<h3>来源</h3><ul class="execution-sources">${record.sources.map(source=>{
        const url=httpsLink(source.url),label=e(source.name||source.title||source.url||source.fileId||'来源');
        return `<li>${url?`<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`:label}
          ${source.relativePath?`<small>${e(source.relativePath)}</small>`:''}${Number.isFinite(source.bytes)?`<small>${fmt(source.bytes)} 字节</small>`:''}</li>`;
      }).join('')}</ul>`:''}
      ${record.checks?.length?`<h3>断言结果</h3><ul>${record.checks.map(check=>`<li>${check.passed?'通过':'未通过'} · ${e(check.path)} · ${e(check.op)}${check.reason?` · ${e(check.reason)}`:''}<small>预期值：${Object.hasOwn(check,'expected')?e(JSON.stringify(check.expected)):'字段存在'} · 实际值：${check.found===false?'字段不存在':Object.hasOwn(check,'actual')?e(JSON.stringify(check.actual)):'已取得，值过长或为复合结构，未展开'}</small></li>`).join('')}</ul>`:''}
      <h3>读取或执行结果</h3><pre class="raw-output">${e(output||'无输出')}</pre>
      ${record.error?`<p class="failure-detail">${e(record.error)}</p>`:''}
      <details class="execution-technical" data-step="execution-technical-${e(record.id)}"><summary>技术详情：原始输入与内容校验</summary>
        <h3>原始输入</h3><pre class="raw-output">${e(JSON.stringify(record.input??{},null,2))}</pre>
        <p class="record-hash">已保存输出 SHA-256 <code>${e(record.sha256||'未报告')}</code></p>
        ${record.sources?.length?`<ul class="execution-sources">${record.sources.map(source=>`<li>${e(source.name||source.title||source.url||source.fileId||'来源')}<small>原文件或取得内容 SHA-256 <code>${e(source.sha256||'未报告')}</code></small>${source.extractedSha256?`<small>提取文字 SHA-256 <code>${e(source.extractedSha256)}</code></small>`:''}${source.parser?`<small>文字提取器：${e(source.parser)}</small>`:''}</li>`).join('')}</ul>`:''}
      </details></details>`;
  }).join('');
  $('#result-panel').innerHTML=`<div class="card"><h2>实际执行证据</h2><p class="muted">展开记录可查看来源和读取结果。X 编号用于关联本次实际执行记录，用户提供的 E 证据可在项目配置查看。</p>${run.nativeEventsOmitted?`<p class="failure-detail">达到日志记录上限，省略了 ${fmt(run.nativeEventsOmitted)} 条原生工具事件；以下不是全部工具活动。</p>`:''}${markup||'<p class="muted">当前没有执行记录。</p>'}</div>`;
}
function renderPlan(){
  const run=S.run,planStep=run.steps.find(step=>step.kind==='planning');
  const planner=run.project.agents.find(agent=>agent.id===run.project.plannerAgentId);
  const items=(run.plan?.tasks||[]).map(task=>{
    const step=run.steps.find(item=>item.key===`subtask:${task.id}`);
    const agent=run.project.agents.find(item=>item.id===task.agentId);
    return `<details class="step-log" data-step="plan-${e(task.id)}">
      <summary>${e(task.id)} · ${e(agent?.name||task.agentId)} · ${e(statuses[step?.status]||step?.status||'待执行')}</summary>
      <p class="muted">访问方式 ${task.access==='write'?'独占写入':'只读'} · 前置任务 ${e(task.dependsOn?.join('、')||'无')}</p>
      <pre class="raw-output">${e(task.instruction)}</pre>
      ${step?.text?`<h3>子任务结果</h3><pre class="raw-output">${e(step.text)}</pre>`:''}
      ${step?.failure?failureMarkup(step.failure):step?.error?`<p class="failure-detail">${e(step.error)}</p>`:''}</details>`;
  }).join('');
  const intro=run.project.planningEnabled?`规划者 ${e(planner?.name||run.project.plannerAgentId)} · 只读并发上限 ${run.project.maxConcurrentTasks} 项`:'此运行未开启任务规划。';
  $('#result-panel').innerHTML=`<div class="card"><h2>任务规划</h2><p class="muted">${intro}</p>
    ${planStep?`<p>规划步骤 · ${e(statuses[planStep.status]||planStep.status)}</p>`:''}
    ${planStep?.failure?failureMarkup(planStep.failure):planStep?.error?`<p class="failure-detail">${e(planStep.error)}</p>`:''}
    ${items||(run.project.planningEnabled?'<p class="muted">当前没有可展示的子任务。</p>':'')}</div>`;
}

document.addEventListener('click',async event=>{
  const target=event.target.closest('button,a');if(!target)return;
  try{
    if(target.dataset.tab){tab(target.dataset.tab);return;}
    if(target.dataset.googleLogin){await googleLogin(target.dataset.googleLogin);return;}
    if(target.dataset.connect){await connect(target.dataset.connect);return;}
    if(target.dataset.disconnect){await disconnect(target.dataset.disconnect);return;}
    if(target.dataset.probe){await testModel(target.dataset.probe);return;}
    if(target.dataset.reviewDecision){await acceptRun(target.dataset.reviewDecision);return;}
    if(target.dataset.project){loadProject(S.projects.find(p=>p.id===target.dataset.project));return;}
    if(target.dataset.run){await selectRun(target.dataset.run);return;}
    if(target.dataset.trialRun){
      await selectRun(target.dataset.trialRun);
      if(S.run?.id===target.dataset.trialRun)($('#human-review-note')||$('#run-detail')).scrollIntoView({block:'nearest'});
      return;
    }
    if(target.dataset.showExperiment){
      $('#experiment-panel').open=true;
      await refreshExperiments();
      document.getElementById(`experiment-${target.dataset.showExperiment}`)?.scrollIntoView({block:'start'});
      return;
    }
    if(target.dataset.experimentStart){await changeExperiment(target.dataset.experimentStart,'start');return;}
    if(target.dataset.experimentPause){await changeExperiment(target.dataset.experimentPause,'pause');return;}
    if(target.id==='refresh-experiments'){await refreshExperiments();return;}
    if(target.dataset.showArtifact){S.artifactId=target.dataset.showArtifact;S.runTab='artifacts';renderRun();return;}
    if(target.dataset.runTab){S.runTab=target.dataset.runTab;renderRun();return;}
    if(target.dataset.removeInput!==undefined){removeInput(Number(target.dataset.removeInput));return;}
    if(target.dataset.removeTool!==undefined){removeExecutionTool(Number(target.dataset.removeTool));return;}
    if(target.id==='execution-url-add'){addExecutionUrl();return;}
    if(target.id==='execution-reference-add'){addExecutionReference();return;}
    if(target.dataset.removeReference){removeReference(target.dataset.removeReference);return;}
    if(target.dataset.downloadReference){target.disabled=true;try{await downloadReference(target.dataset.downloadReference);}finally{target.disabled=false;}return;}
    if(target.id==='clear-reference-results'||target.id==='clear-execution-results'){S.referenceResults=[];renderReferenceFiles();return;}
    if(target.dataset.toolPreset){addExecutionPreset(target.dataset.toolPreset);return;}
    if(target.id==='execution-example'){addExecutionPreset('example');return;}
    if(target.dataset.remove!==undefined){S.agents.splice(Number(target.dataset.remove),1);dirty=true;renderAgents();return;}
    if(target.dataset.move){const i=Number(target.closest('[data-agent]').dataset.agent),j=i+(target.dataset.move==='up'?-1:1);[S.agents[i],S.agents[j]]=[S.agents[j],S.agents[i]];dirty=true;renderAgents();return;}
    if(target.id==='new-project'){loadProject(null);return;}
    if(target.id==='add-agent'){if(S.agents.length>=8){notice('第一版最多配置 8 个 Agent。',true);return;}S.agents.push(newAgent());dirty=true;renderAgents();return;}
    if(target.id==='save-project'){await saveProject();return;}
    if(target.id==='load-benchmark'){loadBenchmark();return;}
    if(target.id==='load-demo'){loadDemo();return;}
    if(target.id==='refresh-benchmarks'){await refreshBenchmarks();return;}
    if(target.id==='add-evidence'){
      if(S.evidence.length>=8)return;
      S.evidence.push({title:'',kind:'source',content:'',location:''});
      clearBenchmark();dirty=true;renderEvidence();
      $('#evidence-list article:last-child input').focus();return;
    }
    if(target.dataset.removeEvidence!==undefined){
      S.evidence.splice(Number(target.dataset.removeEvidence),1);clearBenchmark();dirty=true;renderEvidence();return;
    }
    if(target.id==='example'){clearBenchmark();$('#title').value='个人知识管理方案';$('#goal').value='设计一个适合个人使用的知识管理方案，处理阅读笔记、项目资料和待验证的问题。希望能在现有电脑上逐步实施。请输出完整方案。';$('#criteria').value='1. 比较至少三种组织方式，说明适用条件和取舍。\n2. 给出一周内可执行的步骤和示例目录。\n3. 明确假设、成本与需要进一步验证的事项。\n4. 不编造软件价格、功能或资料来源。';dirty=true;return;}
    if(target.id==='help-button'){$('#help-dialog').showModal();return;}
    if(target.id==='close-help'){$('#help-dialog').close();return;}
    if(target.id==='stop-run'){
      target.disabled=true;
      try{
        const stopped=await api(`/api/runs/${S.run.id}/stop`,{method:'POST',body:{}});
        if(S.run?.id===stopped.id)S.run=stopped;
        upsertRun(stopped);renderRun();schedulePoll();
        if(stopped.experimentId)await refreshExperiments();
      }finally{target.disabled=false;}
      return;
    }
    if(target.id==='resume-run'){
      if(runBusy())return;
      const id=S.run.id;startingRun=true;renderConnections();
      try{
        const run=await api(`/api/runs/${id}/resume`,{method:'POST',body:{}});
        S.activeRunId=run.id;upsertRun(run);
        if(S.run?.id===id){S.run=run;renderRun();}
        schedulePoll();
      }catch(error){await refreshConnections().catch(()=>{});throw error;}
      finally{startingRun=false;renderConnections();}
      return;
    }
    if(target.id==='copy-artifact'){const id=$('#artifact-select').value,a=S.run.artifacts.find(x=>x.id===id);await navigator.clipboard.writeText(a.text);notice('成果已复制。');return;}
  }catch(error){notice(error.message,true);}
});
$('#agents').addEventListener('input',event=>{const field=event.target.dataset.field;if(!field)return;const a=S.agents[Number(event.target.closest('[data-agent]').dataset.agent)];a[field]=event.target.value;dirty=true;if(field==='name'||field==='role')renderPlanner();});
$('#agents').addEventListener('change',event=>{const field=event.target.dataset.field;if(!field)return;const a=S.agents[Number(event.target.closest('[data-agent]').dataset.agent)];if(field==='provider'){a.model=modelDefault(a.provider);a.effort='';renderAgents();}if(field==='model'&&event.target.tagName==='SELECT'){a.effort='';renderAgents();}});
document.addEventListener('change',event=>{if(event.target.name==='mode')updateMode();if(event.target.id==='artifact-select'){S.artifactId=event.target.value;renderArtifacts();}if(event.target.id==='compare-left'){S.leftId=event.target.value;renderCompare();}if(event.target.id==='compare-right'){S.rightId=event.target.value;renderCompare();}});
$('#provider-cards').addEventListener('input',event=>{
  const field=event.target;
  const id=field.dataset.probeModel||field.dataset.probeEffort;
  if(!id)return;
  if(field.dataset.probeEffort){S.probeDrafts[id]={model:$(`#probe-model-${id}`).value,effort:field.value};return;}
  S.probeDrafts[id]={model:field.value,effort:''};
  if(field instanceof HTMLSelectElement)renderConnections();
  else $(`[data-probe="${id}"]`).disabled=providerBusy()||!field.value.trim();
});
$('#run-detail').addEventListener('input',event=>{
  if(event.target.id==='human-review-note')S.reviewDrafts[S.run.id]=event.target.value;
  const field=event.target.dataset.revisionField;
  if(field)S.revisionDrafts[S.run.id][field]=event.target.value;
});
$('#run-detail').addEventListener('submit',event=>{if(event.target.id==='revision-form')reviseRun(event);});
$('#project-form').addEventListener('input',event=>{
  const field=event.target;
  if(['reference-file','reference-folder','execution-file','execution-url','execution-reference'].includes(field.id))return;
  dirty=true;
  if(field.id==='planning-enabled')renderPlanner();
  if(field.id==='planner-agent')S.plannerAgent=S.agents[Number(field.value.split('-')[1])-1]||null;
  if(field.dataset.evidenceField){
    S.evidence[Number(field.closest('[data-evidence-index]').dataset.evidenceIndex)][field.dataset.evidenceField]=field.value;
    renderEvidenceCount();
    clearBenchmark();
  }else if(['goal','criteria','references','execution-tools'].includes(field.id))clearBenchmark();
  if(field.id==='execution-tools'){toolError();renderExecutionSources();updateExecutionLocks();}
  if(field.id==='references')renderReferenceCount();
});
$('.benchmark-results').addEventListener('toggle',event=>{
  if(event.target.open&&!$('#benchmark-results').textContent)refreshBenchmarks();
});$('#project-form').addEventListener('submit',runProject);
$('#project-form').addEventListener('invalid',event=>{
  const details=event.target.closest('details');if(details)details.open=true;
},true);
$('#reference-file').addEventListener('change',uploadReferences);
$('#reference-folder').addEventListener('change',uploadReferences);
$('#execution-file').addEventListener('change',uploadReferences);
$('#execution-reference').addEventListener('change',updateExecutionLocks);
$('#execution-url').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();addExecutionUrl();}});
$('#input-files').addEventListener('change',uploadInputs);
window.addEventListener('beforeunload',event=>{if(dirty||uploadingReferences||uploadingInputs){event.preventDefault();event.returnValue='';}});
async function init(){
  try{
    const data=await api('/api/bootstrap');
    Object.assign(S,{token:data.token,providers:data.providers,projects:data.projects,runs:data.runs,activeRunId:data.activeRunId,activeExperimentId:data.activeExperimentId||null,activeProbe:data.activeProbe||null,activeConnection:data.activeConnection||null});
    S.googleLoginSupported=!!data.googleLogin;S.googleLogin=data.googleLogin||{};S.benchmarks=data.benchmarks||[];S.demos=data.demos||[];
    initExperimentPanel();renderBenchmarkOptions();renderConnections();loadProject(S.projects[0]||null);renderRunList();
    if(data.activeRunId)await selectRun(data.activeRunId);
    if(data.activeRunId||data.activeExperimentId)tab('runs');
    if(data.activeExperimentId)$('#experiment-panel').open=true;
    if(data.activeRunId||data.activeExperimentId||data.activeProbe||data.activeConnection||S.googleLogin.active)schedulePoll();
    else for(const p of S.providers)if(!p.catalog&&(p.id==='codex'||p.configured))await connect(p.id);
  }catch(error){notice(`工作台连接失败：${error.message}`,true);}
}
init();
