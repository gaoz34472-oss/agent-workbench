import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createApp} from '../server.mjs';import {docx,pptx,pdf} from './reference-fixtures.mjs';import {exportRun,validateProject} from '../lib/workflow.mjs';
import {ReferenceLibrary} from '../lib/references.mjs';
const project={title:'资料测试',goal:'依据上传资料回答',criteria:'引用来源编号',mode:'pipeline',agents:[{name:'阅读者',role:'propose',provider:'deepseek',model:'fixture'}]};
test('uploaded document becomes executed evidence from canonical run snapshots',async t=>{
 const {upload,post,app,prompts}=await setup(t);
 const reference=await(await upload('计划.docx',docx())).json();
 const configured={...project,referenceFiles:[{id:reference.id,text:'伪造正文'}],executionTools:[{type:'file',title:'读取计划',referenceId:reference.id}]};
 const response=await post('/api/projects',configured);assert.equal(response.status,200,await response.clone().text());const saved=await response.json();
 const started=await post(`/api/projects/${saved.id}/run`);assert.equal(started.status,200);const run=await started.json();
 while(app.engine.active.size)await new Promise(r=>setTimeout(r,10));
 const completed=app.store.get('runs',run.id),record=completed.executions[0];assert.equal(record.status,'passed');
 assert.equal(record.sources[0].sha256,reference.sha256);assert.match(record.output,/参考资料/);assert.doesNotMatch(record.output,/伪造正文/);
 assert.match(JSON.stringify(prompts),/X-tool-1/);assert.match(JSON.stringify(prompts),/计划.docx/);
 const invalid=await post('/api/projects',{...configured,referenceFiles:[]});assert.equal(invalid.status,400);
 const changed=await post('/api/projects',{...saved,referenceFiles:[],executionTools:[]});assert.equal(changed.status,200);
 assert.deepEqual(app.store.get('runs',run.id).executions[0],record);assert.equal(app.store.get('runs',run.id).project.referenceFiles[0].id,reference.id);
});
test('pasted reference text is rejected instead of silently truncated',()=>{assert.throws(()=>validateProject({...project,references:'x'.repeat(100001)}),/100,000/);});
async function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'references-')),prompts=[];const providers={cache:new Map([['deepseek',{models:[{id:'fixture'}]}]]),generate:async(a,input)=>{prompts.push(input);return {text:'R1 引用完成',usage:{totalTokens:1}};}};const app=createApp({dataDir:dir,providerService:providers});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{while(app.engine.active.size)await new Promise(r=>setTimeout(r,10));await new Promise(r=>app.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});const base=`http://127.0.0.1:${app.server.address().port}`,boot=await(await fetch(base+'/api/bootstrap')).json();const token=boot.token;const post=async(route,body)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':token},body:JSON.stringify(body??{})});const upload=async(name,bytes,extra={})=>fetch(base+'/api/references',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Workbench-Token':token,'X-File-Name':encodeURIComponent(name),...extra},body:bytes});return {dir,app,base,token,post,upload,prompts};}
test('file upload, folder path, reopened storage and original download preserve bytes',async t=>{
 const {upload,post,app,base}=await setup(t);
 for(const [name,bytes] of [['方案.docx',docx()],['说明.pdf',pdf()],['演示.pptx',pptx()]]){
  const res=await upload(name,bytes,{'X-Relative-Path':encodeURIComponent('资料/子目录/'+name)});
  assert.equal(res.status,200,await res.clone().text());const record=await res.json();
  assert.equal(record.name,name);assert.equal(record.relativePath,'资料/子目录/'+name);assert.equal(record.sha256.length,64);
  const saved=await(await fetch(base+'/api/references/'+record.id)).json();assert.equal(saved.text,record.text);
  assert.deepEqual(Buffer.from(await(await post('/api/references/'+record.id+'/download')).arrayBuffer()),bytes);
  const reopened=new ReferenceLibrary(app.store.root);assert.deepEqual(reopened.get(record.id),record);
  assert.deepEqual(reopened.original(record.id).bytes,bytes);
 }
});
test('reference API rejects missing auth, cross-origin, invalid names and malformed documents',async t=>{const {base,token,upload}=await setup(t);assert.equal((await fetch(base+'/api/references',{method:'POST',body:'x'})).status,403);assert.equal((await upload('a.txt',Buffer.from('x'),{Origin:'https://outside.invalid'})).status,403);for(const name of ['../a.txt','file.doc','a.exe'])assert.equal((await upload(name,Buffer.from('abc'))).status,400);assert.equal((await upload('a.txt',Buffer.from('x'),{'X-Relative-Path':encodeURIComponent('../private/a.txt')})).status,400);assert.equal((await upload('a.pdf',Buffer.from('fake'))).status,400);assert.equal((await fetch(base+'/.data/references/anything')).status,404);assert.equal((await fetch(base+'/api/references/invalid/download')).status,404);assert.equal((await fetch(base+'/api/references',{method:'POST',headers:{'Content-Type':'text/plain','X-Workbench-Token':token},body:'x'})).status,415);});
test('saved projects hydrate canonical files, reject fake IDs, include source snapshots in prompts and exports',async t=>{const {upload,post,app,prompts}=await setup(t);const r=await(await upload('source.txt',Buffer.from('独有来源 4854'))).json();const saved=await(await post('/api/projects',{...project,referenceFiles:[{...r,text:'forged',name:'forged'}]})).json();assert.equal(saved.referenceFiles[0].text,r.text);assert.equal(saved.referenceFiles[0].name,r.name);assert.equal((await post('/api/projects',{...project,referenceFiles:[{id:'missing'}]})).status,400);const start=await post(`/api/projects/${saved.id}/run`);assert.equal(start.status,200,await start.clone().text());const run=await start.json();while(app.engine.active.size)await new Promise(r=>setTimeout(r,10));assert.match(JSON.stringify(prompts),/R1[\s\S]*source.txt[\s\S]*4854/);const completed=app.store.get('runs',run.id);assert.match(exportRun(completed),/source.txt[\s\S]*4854/);const old=completed.project.referenceFiles[0].text;await post('/api/projects',{...saved,referenceFiles:[]});assert.equal(app.store.get('runs',run.id).project.referenceFiles[0].text,old);});
test('combined reference budget and duplicate file IDs cannot bypass limits',async t=>{const {upload,post}=await setup(t);const r=await(await upload('long.txt',Buffer.from('x'.repeat(70000)))).json();assert.equal((await post('/api/projects',{...project,references:'y'.repeat(40000),referenceFiles:[{id:r.id}]})).status,400);assert.equal((await post('/api/projects',{...project,referenceFiles:[{id:r.id},{id:r.id}]})).status,400);assert.throws(()=>validateProject({...project,referenceFiles:Array(11).fill(r)}),/10/);});
