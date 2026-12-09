import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { Store, writeJSON } from './lib/storage.mjs';
import { Secrets } from './lib/secrets.mjs';
import { Providers, PROVIDERS, sanitizeError, isCLI, failureInfo } from './lib/providers.mjs';
import { Engine, validateProject, exportRun, revisionParticipants } from './lib/workflow.mjs';
import { managedGemini } from './lib/google-login.mjs';
import {AntigravityLogin,managedAntigravity} from './lib/antigravity-install.mjs';
import { BENCHMARKS, isBenchmarkProject, benchmarkResults } from './lib/benchmarks.mjs';
import {Experiments,experimentResults} from './lib/experiments.mjs';
import {DEMOS} from './lib/demos.mjs';
import {VERSION} from './lib/version.mjs';
import {ReferenceLibrary,MAX_REFERENCE_BYTES,validateReferenceName} from './lib/references.mjs';

export const ROOT=path.dirname(fileURLToPath(import.meta.url));
const instanceId=createHash('sha256').update(path.resolve(ROOT),'utf8').digest('hex').slice(0,16);
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
export function createApp({dataDir=path.join(ROOT,'.data'),providerService,loginService}={}){
  const managed=managedGemini(dataDir),antigravity=managedAntigravity(dataDir);
  const store=new Store(dataDir),secrets=new Secrets(dataDir),providers=providerService||new Providers(secrets,{stateFile:path.join(dataDir,'connections.json'),executables:{...(managed?{'gemini-cli':managed}:{}),...(antigravity?{'antigravity-cli':antigravity}:{})}}),engine=new Engine(store,providers),googleLogin=loginService||new AntigravityLogin({dataDir});
  const googleProvider=googleLogin.provider||'gemini-cli';
  let activeProbe=null,activeConnection=null;
  const references=new ReferenceLibrary(dataDir);
  const experiments=new Experiments(store,engine);
  experiments.recover();
  const busy=()=>!!(engine.active.size||experiments.activeId||activeProbe||activeConnection||googleLogin.busy||references.busy);
  engine.recover();const token=randomBytes(32).toString('hex');
  function bindManagedGemini(){
    const executable=managedGemini(dataDir);
    if(executable&&providers.executables)providers.executables['gemini-cli']=executable;
    const agy=managedAntigravity(dataDir);
    if(agy&&providers.executables)providers.executables['antigravity-cli']=agy;
  }
  function providerStatus(id){
    const health=providers.getHealth?.(id)||{state:'unverified',models:{}};
    if(id==='gemini-cli')for(const entry of [health,...Object.values(health.models||{})])if(entry.lastError&&/client is no longer supported/i.test(entry.lastError.message||'')){entry.lastError=failureInfo(new Error(entry.lastError.message),id);entry.state='blocked';}
    return {...(isCLI(id)?{configured:providers.cache.has(id),source:'由本机官方 CLI 管理登录',connectionType:'cli'}:{...secrets.status(id),connectionType:'api'}),health};
  }
  function checkModel(agent){
    const catalog=providers.cache.get(agent.provider);if(!catalog)throw new Error(`请先在账号连接中检测 ${agent.provider} 并获取模型。`);
    const custom=['claude-cli','gemini-cli'].includes(agent.provider)&&catalog.allowCustomModel===true;
    if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,160}$/.test(agent.model||'')||(!custom&&!catalog.models.some(m=>m.id===agent.model)))throw new Error(`${agent.name} 的模型不在当前目录中，请重新选择。`);
    const model=catalog.models.find(m=>m.id===agent.model);
    if(['codex','antigravity-cli'].includes(agent.provider)&&agent.effort&&!model?.efforts?.includes(agent.effort))throw new Error(`${agent.name} 的推理强度不受当前模型支持，请重新选择。`);
  }
  function send(res,status,data,type='application/json; charset=utf-8'){
    res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
    res.end(type.startsWith('application/json')?JSON.stringify(data):data);
  }
  const server=http.createServer(async(req,res)=>{
    try{
      const port=server.address().port,allowed=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
      if(!allowed.has(req.headers.host))return send(res,403,{error:'只接受本机访问。'});
      const url=new URL(req.url,`http://${req.headers.host}`),parts=url.pathname.split('/').filter(Boolean);
      if(req.headers.origin&&!new Set([`http://127.0.0.1:${port}`,`http://localhost:${port}`]).has(req.headers.origin))return send(res,403,{error:'跨站请求已拒绝。'});
      if(!['GET','POST','DELETE'].includes(req.method))return send(res,405,{error:'不支持的请求方法。'});
      let body={};
      if(req.method!=='GET'){
        const received=Buffer.from(req.headers['x-workbench-token']||'');const expected=Buffer.from(token);
        if(received.length!==expected.length||!timingSafeEqual(received,expected))return send(res,403,{error:'页面会话已失效，请刷新后重试。'});
        if(req.method==='POST'){
          if(url.pathname==='/api/references'){
            if(req.headers['content-type']!=='application/octet-stream')return send(res,415,{error:'上传文件请使用二进制内容。'});
            if(references.busy)return send(res,409,{error:'正在解析其他参考文件，请稍后重试。'});
            let name,relativePath;try{name=decodeURIComponent(req.headers['x-file-name']||'');relativePath=decodeURIComponent(req.headers['x-relative-path']||'');}catch{throw new Error('上传文件名编码无效。');}
            validateReferenceName(name,relativePath);
            if(Number(req.headers['content-length'])>MAX_REFERENCE_BYTES){req.resume();return send(res,413,{error:'每个参考文件不能超过 20 MiB。'});}
            references.busy=true;const controller=new AbortController();const disconnected=()=>{if(!res.writableEnded)controller.abort();};res.on('close',disconnected);
            try{
              req.setTimeout(30000,()=>req.destroy());let size=0;const chunks=[];
              for await(const chunk of req){size+=chunk.length;if(size>MAX_REFERENCE_BYTES){req.resume();return send(res,413,{error:'每个参考文件不能超过 20 MiB。'});}chunks.push(chunk);}
              const record=await references.add(Buffer.concat(chunks),name,relativePath,{signal:controller.signal});return send(res,200,record);
            }finally{references.busy=false;res.removeListener('close',disconnected);}
          }
          if(!req.headers['content-type']?.startsWith('application/json'))return send(res,415,{error:'请求必须为 JSON。'});
          let size=0,chunks=[];for await(const chunk of req){size+=chunk.length;if(size>2_500_000)throw new Error('提交内容过大，请精简资料。');chunks.push(chunk);}
          try{body=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{throw new Error('JSON 数据格式无效');}
        }
      }
      if(req.method==='GET'&&url.pathname==='/api/health')return send(res,200,{app:'agent-workbench',ok:true,version:VERSION,instanceId});
      if(parts[0]==='api'&&parts[1]==='references'&&parts.length===3&&req.method==='GET'){
        const record=references.get(parts[2]);return send(res,record?200:404,record||{error:'参考文件不存在。'});
      }
      if(parts[0]==='api'&&parts[1]==='references'&&parts.length===4&&parts[3]==='download'&&req.method==='POST'){
        const {record,bytes}=references.original(parts[2]);res.setHeader('Content-Disposition',`attachment; filename="reference${record.extension}"; filename*=UTF-8''${encodeURIComponent(record.name).replace(/'/g,'%27')}`);return send(res,200,bytes,'application/octet-stream');
      }
      if(req.method==='GET'&&url.pathname==='/api/google-login/status')return send(res,200,googleLogin.status());
      if(req.method==='GET'&&url.pathname==='/api/benchmarks/results')return send(res,200,{results:benchmarkResults(store.list('runs'))});
      if(req.method==='POST'&&url.pathname==='/api/google-login/start'){
        if(busy())throw new Error('项目、连接或登录正在进行，请等待完成后再登录。');
        if(Object.keys(body).length)throw new Error('登录入口不接收账号密码、路径或命令。');
        providers.cache.delete(googleProvider);providers.clearHealth?.(googleProvider);
        let status;
        try{status=await googleLogin.start();}
        finally{bindManagedGemini();}
        return send(res,200,status);
      }
      if(req.method==='POST'&&url.pathname==='/api/google-login/finish'){
        const status=await googleLogin.finish();
        bindManagedGemini();
        return send(res,200,status);
      }
      if(req.method==='POST'&&url.pathname==='/api/google-login/cancel'){
        if(typeof googleLogin.cancel!=='function')throw new Error('当前登录入口不支持取消，请结束官方登录窗口。');
        return send(res,200,await googleLogin.cancel());
      }
      if(req.method==='POST'&&url.pathname==='/api/shutdown'){
        if(experiments.activeId)experiments.pause(experiments.activeId);
        for(const id of engine.active.keys())engine.stop(id);
        activeProbe?.controller.abort();
        await googleLogin.shutdown?.();
        send(res,200,{message:'正在停止工作台'});server.close();return;
      }
      if(req.method==='GET'&&url.pathname==='/api/bootstrap')return send(res,200,{token,providers:PROVIDERS.map(id=>({id,...providerStatus(id),catalog:providers.cache.get(id)||null})),projects:store.list('projects'),runs:store.list('runs').map(runSummary),activeRunId:[...engine.active.keys()][0]||null,activeExperimentId:experiments.activeId,activeProbe:activeProbe?{provider:activeProbe.provider,model:activeProbe.model}:null,activeConnection,googleLogin:googleLogin.status(),benchmarks:BENCHMARKS,demos:DEMOS});
      if(parts[0]==='api'&&parts[1]==='experiments'){
        if(req.method==='GET'&&parts.length===2){const runs=store.list('runs');return send(res,200,{experiments:store.list('experiments').map(({trials,...record})=>({...record,...experimentResults({trials},runs)})),activeExperimentId:experiments.activeId});}
        if(req.method==='POST'&&parts.length===2){const project=store.get('projects',body.projectId);return send(res,200,experiments.create({project,caseIds:body.caseIds,repetitions:body.repetitions}));}
        const record=store.get('experiments',parts[2]);if(!record)return send(res,404,{error:'实验不存在。'});
        if(req.method==='GET'&&parts.length===3)return send(res,200,{...record,results:experimentResults(record,store.list('runs'))});
        if(req.method==='GET'&&parts[3]==='export'){res.setHeader('Content-Disposition',`attachment; filename="experiment-${record.id}.json"`);return send(res,200,JSON.stringify({...record,results:experimentResults(record,store.list('runs'))},null,2),'application/octet-stream');}
        if(req.method==='POST'&&parts[3]==='pause')return send(res,200,experiments.pause(record.id));
        if(req.method==='POST'&&parts[3]==='start'){
          if(busy())throw new Error('项目、实验或连接正在进行，请等待完成后再启动。');
          activeConnection={provider:null,action:'experiment-start'};
          try{const configs=record.trials.filter(t=>t.status!=='done').flatMap(t=>t.project.agents);for(const agent of configs){if(!providers.cache.has(agent.provider))await providers.discover(agent.provider);checkModel(agent);}return send(res,200,experiments.start(record.id));}
          finally{activeConnection=null;}
        }
      }
      if(parts[0]==='api'&&parts[1]==='providers'&&PROVIDERS.includes(parts[2])){
        const provider=parts[2];
        if(req.method==='POST'&&parts[3]==='probe'){
          if(busy())throw new Error('项目、模型测试、登录或连接更新正在进行，请等待完成后再测试。');
          if(body.key)throw new Error('请先在连接入口保存凭据；模型测试不接收 API Key。');
          const agent={provider,model:body.model,effort:body.effort||'',name:'连接测试',role:'propose'};checkModel(agent);
          if(typeof providers.probe!=='function')throw new Error('当前服务不支持模型测试。');
          const controller=new AbortController(),started=Date.now();activeProbe={provider,model:agent.model,controller};
          const timer=setTimeout(()=>controller.abort(new DOMException('测试超过 180 秒','TimeoutError')),180000);
          try{
            const result=await providers.probe(agent,{signal:controller.signal,workspace:path.join(store.root,'workspaces','connection-probes',provider)});
            return send(res,200,{id:provider,...providerStatus(provider),result:{model:result.model,modelInfo:result.modelInfo,usage:result.usage,elapsedMs:Date.now()-started}});
          }catch(error){return send(res,400,{error:sanitizeError(error),failure:failureInfo(error,provider),...providerStatus(provider)});}
          finally{clearTimeout(timer);activeProbe=null;}
        }
        if(req.method==='POST'&&parts[3]==='connect'){
          if(busy())throw new Error('项目、模型测试、登录或连接更新正在进行，请等待完成后再更新连接。');
          if(isCLI(provider)&&body.key)throw new Error('CLI 账号请通过本机官方工具登录，此处不接收 API Key。');
          activeConnection={provider,action:'connect'};
          try{
            if(!isCLI(provider)&&body.key){await secrets.set(provider,body.key);providers.clearHealth?.(provider);}
            providers.cache.delete(provider);
            const catalog=await providers.discover(provider);return send(res,200,{id:provider,...providerStatus(provider),catalog});
          }
          catch(error){return send(res,400,{error:sanitizeError(error,body.key||''),failure:failureInfo(error,provider),...providerStatus(provider)});}
          finally{activeConnection=null;}
        }
        if(req.method==='DELETE'&&parts.length===3&&!isCLI(provider)){
          if(busy())throw new Error('请等待项目、测试、登录或连接更新完成，再移除凭据。');
          secrets.remove(provider);providers.cache.delete(provider);providers.clearHealth?.(provider);return send(res,200,{id:provider,...providerStatus(provider),catalog:null});
        }
      }
      if(parts[0]==='api'&&parts[1]==='projects'){
        if(req.method==='POST'&&parts.length===2){
          const value=validateProject({...body,referenceFiles:references.resolve(body.referenceFiles)});if(value.benchmarkId&&!isBenchmarkProject(value))value.benchmarkId='';const old=body.id?store.get('projects',body.id):null;
          const record={...value,id:old?.id||randomUUID(),createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};store.put('projects',record);return send(res,200,record);
        }
        if(req.method==='POST'&&parts[3]==='run'){
          if(busy())throw new Error('项目、模型测试、登录或连接更新正在进行，请等待完成后再启动。');
          const project=store.get('projects',parts[2]);if(!project)return send(res,404,{error:'项目不存在。'});
          for(const agent of project.agents)checkModel(agent);
          const run=engine.create(project);return send(res,200,engine.start(run.id));
        }
      }
      if(parts[0]==='api'&&parts[1]==='runs'&&parts[2]){
        const run=store.get('runs',parts[2]);if(!run)return send(res,404,{error:'运行记录不存在。'});
        if(req.method==='GET'&&parts.length===3)return send(res,200,run);
        if(req.method==='GET'&&parts[3]==='export'){
          const json=url.searchParams.get('format')==='json';res.setHeader('Content-Disposition',`attachment; filename="run-${run.id}.${json?'json':'md'}"`);
          return send(res,200,json?JSON.stringify(run,null,2):exportRun(run),json?'application/octet-stream':'text/markdown; charset=utf-8');
        }
        if(req.method==='POST'&&parts[3]==='stop'){
          if(engine.active.has(run.id)&&run.experimentId&&experiments.activeId===run.experimentId){experiments.pause(run.experimentId);return send(res,200,store.get('runs',run.id));}
          return send(res,200,engine.stop(run.id));
        }
        if(req.method==='POST'&&parts[3]==='revise'){
          if(busy())throw new Error('项目、模型测试、登录或连接更新正在进行，请等待完成后再修改。');
          for(const agent of revisionParticipants(run.project,body.agentId))checkModel(agent);
          const child=engine.createRevision(run.id,body);return send(res,200,engine.start(child.id));
        }
        if(req.method==='POST'&&parts[3]==='accept'){
          if(engine.active.has(run.id)||!['completed','review_passed','needs_attention'].includes(run.status)||!run.artifacts?.length)throw new Error('请等待成果完成后再进行人工验收。');
          if(!['accepted','changes_requested'].includes(body.decision))throw new Error('人工验收结论无效。');
          if(body.note!==undefined&&(typeof body.note!=='string'||body.note.length>4000))throw new Error('验收说明最多 4000 字符。');
          run.humanReview={decision:body.decision,note:(body.note||'').trim(),at:new Date().toISOString()};run.updatedAt=new Date().toISOString();store.put('runs',run);return send(res,200,run);
        }
        if(req.method==='POST'&&parts[3]==='resume'){
          if(run.experimentId)throw new Error('该运行属于固定任务实验，请从实验面板继续，以保持对照配置和顺序。');
          if(busy())throw new Error('项目、模型测试、登录或连接更新正在进行，请等待完成后再继续。');
          activeConnection={provider:null,action:'resume'};
          try{
            const agents=run.revisionRequest?revisionParticipants(run.project,run.revisionRequest.agentId):run.project.agents;
            for(const agent of agents){
              if(!providers.cache.get(agent.provider))await providers.discover(agent.provider);
              checkModel(agent);
            }
            return send(res,200,engine.start(run.id));
          }finally{activeConnection=null;}
        }
      }
      if(req.method==='GET'&&!url.pathname.startsWith('/api/')){
        const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
        if(!['index.html','style.css','app.js','icon.svg','demo.html','demo.css','demo.js','demo-result.json'].includes(name))return send(res,404,'Not found','text/plain');
        if(name==='demo-result.json')return send(res,200,JSON.parse(fs.readFileSync(path.join(ROOT,'public',name),'utf8')));
        return send(res,200,fs.readFileSync(path.join(ROOT,'public',name)),MIME[path.extname(name)]||'text/plain');
      }
      send(res,404,{error:'接口不存在。'});
    }catch(error){if(!res.headersSent)send(res,400,{error:sanitizeError(error),failure:failureInfo(error)});else res.end();}
  });
  return {server,engine,store,secrets,providers,googleLogin,experiments,cancelProbe:()=>activeProbe?.controller.abort()};
}
function runSummary(r){return {id:r.id,projectId:r.projectId,title:r.project.title,status:r.status,createdAt:r.createdAt,updatedAt:r.updatedAt,calls:r.calls,round:r.round,summary:r.summary};}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.PORT||4317);if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('PORT 必须在 1024 至 65535 之间');
  const app=createApp();
  app.server.on('error',error=>{console.error(error.code==='EADDRINUSE'?`端口 ${port} 已被占用，请检查现有工作台或设置 PORT。`:sanitizeError(error));process.exitCode=1;});
  app.server.listen(port,'127.0.0.1',()=>{
    writeJSON(path.join(app.store.root,'server.json'),{pid:process.pid,port,root:ROOT,startedAt:new Date().toISOString()});
    console.log(`Agent Workbench v${VERSION}\nhttp://127.0.0.1:${port}\n数据目录：${app.store.root}`);
  });
  const stop=async()=>{if(app.experiments.activeId)app.experiments.pause(app.experiments.activeId);for(const id of app.engine.active.keys())app.engine.stop(id);app.cancelProbe();await app.googleLogin.shutdown?.().catch(()=>{});app.server.close(()=>process.exit());setTimeout(()=>process.exit(),5000).unref();};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
