import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/storage.mjs';
import { Engine, validateProject, parseReview, exportRun } from '../lib/workflow.mjs';
import { Providers, requestJSON } from '../lib/providers.mjs';
import { Secrets } from '../lib/secrets.mjs';
import { createApp } from '../server.mjs';

function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-workbench-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const report=(pass=true)=>({decision:pass?'pass':'revise',score:pass?92:55,summary:pass?'满足要求':'缺少具体步骤',criteria:[{criterionId:'C1',requirement:'给出步骤',met:pass,evidence:pass?'第 2 节给出三步操作':'当前只有概述'}],issues:pass?[]:[{id:'P1',severity:'major',problem:'缺少步骤',evidence:'正文',suggestion:'补充步骤'}]});
function project(extra={}){return {id:'project-test',...validateProject({title:'测试项目',goal:'完成方案',criteria:'给出步骤',maxRounds:3,maxCalls:20,agents:[{name:'提出者',provider:'gemini',model:'test-model',role:'propose'},{name:'评审者',provider:'deepseek',model:'test-model',role:'review'},{name:'修改者',provider:'codex',model:'test-model',role:'revise'}],...extra}),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};}
async function settle(engine,id){for(let i=0;i<500;i++){if(!engine.active.has(id))return engine.store.get('runs',id);await new Promise(r=>setTimeout(r,10));}throw new Error('test timed out');}
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});}

test('评审不能靠高分或字符串 true 绕过逐条验收',()=>{
  const conflicting=report(false);conflicting.score=100;conflicting.decision='pass';assert.equal(parseReview(JSON.stringify(conflicting)).passed,false);
  const invalid=report();invalid.criteria[0].met='true';assert.throws(()=>parseReview(JSON.stringify(invalid)),/验收/);
  const empty=report();empty.criteria=[];assert.throws(()=>parseReview(JSON.stringify(empty)),/验收/);
  assert.equal(parseReview('```json\n'+JSON.stringify(report())+'\n```').passed,true);
  assert.throws(()=>parseReview(JSON.stringify(report()),[{id:'C1'},{id:'C2'}]),/完整覆盖/);
});
test('模式配置必须满足角色约束',()=>{
  assert.throws(()=>project({agents:[{provider:'codex',model:'a',role:'review'}]}),/评审优化/);
  assert.throws(()=>project({mode:'compare'}),/方案比较/);
  assert.throws(()=>project({agents:[{provider:'x',model:'a',role:'review'}]}),/无效/);
});
test('真实工作流接口：修改后重新评审，保留原稿与改稿',async t=>{
  let reviews=0;const seen=[];
  const providers={generate:async(a,opts)=>{seen.push({a,prompt:opts.prompt});return {text:a.role==='review'?JSON.stringify(report(++reviews===2)):a.role==='revise'?'新版：第一步，第二步。':'初稿',usage:{inputTokens:2,outputTokens:3,totalTokens:5}};}};
  const store=new Store(temp(t)),engine=new Engine(store,providers),run=engine.create(project());engine.start(run.id);const result=await settle(engine,run.id);
  assert.equal(result.status,'review_passed');assert.equal(result.calls,4);assert.equal(result.artifacts.length,2);assert.equal(result.usage.totalTokens,20);assert.equal(result.bestArtifactId,result.artifacts[1].id);
  assert.match(seen[2].prompt,/缺少步骤/);assert.ok(!seen[3].prompt.includes('各评审者的完整意见'));assert.match(exportRun(result),/推荐版本/);
});
test('失败续跑跳过成功步骤，不重复生成初稿',async t=>{
  let fail=true,calls=[];const providers={generate:async a=>{calls.push(a.role);if(a.role==='review'&&fail){fail=false;throw new Error('网络失败');}return {text:a.role==='review'?JSON.stringify(report()):'初稿',usage:{totalTokens:2}};}};
  const engine=new Engine(new Store(temp(t)),providers),run=engine.create(project());engine.start(run.id);assert.equal((await settle(engine,run.id)).status,'failed');engine.start(run.id);const result=await settle(engine,run.id);
  assert.equal(result.status,'review_passed');assert.deepEqual(calls,['propose','review','review']);assert.equal(result.steps[1].attempts,2);
});
test('无效评审保留原始输出并停止，不误判为通过',async t=>{
  const engine=new Engine(new Store(temp(t)),{generate:async a=>({text:a.role==='review'?'很好，通过！':'初稿',usage:{totalTokens:7}})}),run=engine.create(project());engine.start(run.id);const result=await settle(engine,run.id);
  assert.equal(result.status,'failed');assert.equal(result.steps[1].text,'很好，通过！');assert.equal(result.usage.totalTokens,14);assert.equal(result.artifacts[0].passed,false);
});
test('调用预算到达后不再调用下一位模型',async t=>{
  let calls=0;const engine=new Engine(new Store(temp(t)),{generate:async()=>{calls++;return {text:'初稿',usage:{}};}}),run=engine.create(project({maxCalls:1}));engine.start(run.id);const result=await settle(engine,run.id);
  assert.equal(result.status,'limited');assert.equal(calls,1);assert.equal(result.artifacts.length,1);
});
test('取消会中断当前请求，保存已有成果',async t=>{
  let reviewStarted;const ready=new Promise(r=>reviewStarted=r);
  const engine=new Engine(new Store(temp(t)),{generate:async(a,{signal})=>{if(a.role!=='review')return {text:'初稿',usage:{}};reviewStarted();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));}});
  const run=engine.create(project());engine.start(run.id);await ready;engine.stop(run.id);const result=await settle(engine,run.id);assert.equal(result.status,'cancelled');assert.equal(result.artifacts.length,1);
});
test('方案比较彼此独立，选择达到要求的方案',async t=>{
  const seen=[];const providers={generate:async(a,{prompt})=>{seen.push(prompt);return {text:a.role==='review'?JSON.stringify(report(prompt.includes('B方案'))):a.name,usage:{}};}};
  const p=project({mode:'compare',agents:[{name:'A方案',role:'propose',provider:'gemini',model:'test'},{name:'B方案',role:'propose',provider:'codex',model:'test'},{role:'review',provider:'deepseek',model:'test'}]});
  const engine=new Engine(new Store(temp(t)),providers),run=engine.create(p);engine.start(run.id);const result=await settle(engine,run.id);assert.equal(result.status,'completed');assert.equal(result.artifacts.find(a=>a.id===result.bestArtifactId).text,'B方案');assert.ok(!seen[2].includes('A方案'));
});
test('流水线正确把前一步成果交给后一步',async t=>{
  let revisedInput='';const engine=new Engine(new Store(temp(t)),{generate:async(a,{prompt})=>{if(a.role==='revise')revisedInput=prompt;return {text:a.role==='propose'?'基准稿':'最终稿',usage:{}};}});
  const p=project({mode:'pipeline',agents:[{role:'propose',provider:'gemini',model:'test'},{role:'revise',provider:'deepseek',model:'test'}]});const run=engine.create(p);engine.start(run.id);const result=await settle(engine,run.id);assert.match(revisedInput,/基准稿/);assert.equal(result.artifacts.find(a=>a.id===result.finalArtifactId).text,'最终稿');
});
test('重启恢复把未完成运行标为可继续，而非成功',t=>{
  const store=new Store(temp(t)),engine=new Engine(store,{}),run=engine.create(project());run.status='running';run.steps=[{status:'running'}];store.put('runs',run);engine.recover();assert.equal(store.get('runs',run.id).status,'interrupted');assert.equal(store.get('runs',run.id).steps[0].status,'interrupted');
});
test('Gemini 模型分页、认证头和请求格式',async()=>{
  const seen=[];const fetcher=async(url,opts)=>{seen.push({url:String(url),opts});if(opts.method==='POST')return response({candidates:[{finishReason:'STOP',content:{parts:[{text:'实际响应内容'}]}}],usageMetadata:{promptTokenCount:3,candidatesTokenCount:5,totalTokenCount:8}});return String(url).includes('pageToken=next')?response({models:[{name:'models/gemini-second',supportedGenerationMethods:['generateContent']}] }):response({models:[{name:'models/gemini-first',supportedGenerationMethods:['generateContent']},{name:'models/embedding',supportedGenerationMethods:['embedContent']}],nextPageToken:'next'});};
  const p=new Providers({get:async()=> 'test-key'},{fetcher});const catalog=await p.discover('gemini');assert.equal(catalog.models.length,2);assert.equal(seen[0].opts.headers['x-goog-api-key'],'test-key');
  const generated=await p.generate({provider:'gemini',model:'gemini-first'},{system:'system',prompt:'project',maxOutputTokens:4096});assert.equal(generated.text,'实际响应内容');assert.equal(generated.usage.totalTokens,8);assert.equal(JSON.parse(seen[2].opts.body).generationConfig.maxOutputTokens,4096);assert.ok(!seen[2].url.includes('test-key'));
});
test('DeepSeek 按返回目录选模型，生成请求传递正确 ID',async()=>{
  let request;const p=new Providers({get:async()=> 'test-key'},{fetcher:async(url,opts)=>{if(opts.method==='GET')return response({data:[{id:'actual-model',name:'Actual Model'}]});request=JSON.parse(opts.body);assert.equal(opts.headers.Authorization,'Bearer test-key');return response({model:'actual-model',choices:[{message:{content:'完成'},finish_reason:'stop'}],usage:{prompt_tokens:4,completion_tokens:5,total_tokens:9}});}});
  assert.equal((await p.discover('deepseek')).models[0].id,'actual-model');const result=await p.generate({provider:'deepseek',model:'actual-model'},{system:'s',prompt:'p'});assert.equal(request.model,'actual-model');assert.equal(result.usage.totalTokens,9);
});
test('截断输出必须报错，服务错误必须隐藏 Key',async()=>{
  const p=new Providers({get:async()=> 'secret-test'},{fetcher:async()=>response({choices:[{message:{content:'截断'},finish_reason:'length'}]})});await assert.rejects(p.generate({provider:'deepseek',model:'m'},{system:'s',prompt:'p'}),/未完整/);
  await assert.rejects(requestJSON('https://example.invalid',{key:'secret-test',fetcher:async()=>response({error:{message:'invalid secret-test'}},401)}),error=>!error.message.includes('secret-test')&&error.message.includes('401'));
});
test('Windows 凭据往返加密且文件内不出现明文 Key',{skip:process.platform!=='win32'},async t=>{
  const root=temp(t),secrets=new Secrets(root);await secrets.set('gemini','test-only-key-not-real-123');assert.equal(await new Secrets(root).get('gemini'),'test-only-key-not-real-123');assert.ok(!fs.readFileSync(path.join(root,'credentials.json'),'utf8').includes('test-only-key'));secrets.remove('gemini');assert.equal(secrets.status('gemini').source,process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY?'环境变量':'未配置');
});
test('HTTP 会话、跨站防护、模型校验和静态资源隔离',async t=>{
  const root=temp(t),providers={cache:new Map([['codex',{models:[{id:'real-model'}]}]]),generate:async()=>({text:'输出',usage:{}})};
  const app=createApp({dataDir:root,providerService:providers});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>app.server.close(r)));const base=`http://127.0.0.1:${app.server.address().port}`;
  assert.equal((await fetch(base)).status,200);const bootstrap=await (await fetch(base+'/api/bootstrap')).json();assert.ok(bootstrap.token);assert.ok(!JSON.stringify(bootstrap).includes('encrypted'));
  assert.equal((await fetch(base+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/bootstrap',{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.equal((await fetch(base+'/.data/credentials.json')).status,404);
  const p=project({mode:'pipeline',agents:[{role:'propose',provider:'codex',model:'not-listed'}]});const saved=await (await fetch(base+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':bootstrap.token},body:JSON.stringify(p)})).json();
  const denied=await fetch(base+`/api/projects/${saved.id}/run`,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':bootstrap.token},body:'{}'});assert.equal(denied.status,400);assert.match((await denied.json()).error,/重新选择/);
});
