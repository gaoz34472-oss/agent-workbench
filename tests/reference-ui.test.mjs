import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/\ninit\(\);\s*$/,'');
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const record=(id='ref-1',name='资料.pdf',text='[第1页]\n正文')=>({id,name,extension:name.split('.').pop(),bytes:123,
  sha256:'a'.repeat(64),text,chars:text.length,sections:[{label:'第1页',text:'正文'}],warnings:[],createdAt:'2026-12-09T00:00:00Z',parser:'fixture'});
const response=data=>({ok:true,json:async()=>data});
const inputFile=(name,size=123,webkitRelativePath='')=>({name,size,webkitRelativePath});
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function loadApp(){
  const fields=new Map(),listeners=new Map(),windowListeners=new Map(),downloads=[],timers=[];
  const field=selector=>{
    if(!fields.has(selector)){
      const events=new Map();
      fields.set(selector,{id:selector.startsWith('#')?selector.slice(1):'',value:'',innerHTML:'',textContent:'',checked:false,disabled:false,
        dataset:{},options:[{value:'8192'}],events,classList:{add(){},remove(){},toggle(){}},
        setAttribute(){},removeAttribute(){},addEventListener(name,handler){events.set(name,handler);},querySelectorAll(){return [];},
        add(option){this.options.push(option);},reportValidity(){return true;},focus(){},closest(){return null;}});
    }
    return fields.get(selector);
  };
  const sandbox={URL:{createObjectURL(blob){downloads.push({blob});return 'blob:reference';},revokeObjectURL(url){downloads.push({revoked:url});}},
    TextDecoder,structuredClone,Blob,Option:function(text,value){this.text=text;this.value=value;},
    document:{querySelector:field,querySelectorAll(){return [];},addEventListener(name,handler){listeners.set(name,handler);},
      createElement(){return {click(){downloads.push({href:this.href,download:this.download});},remove(){}};},body:{append(){}}},
    window:{confirm(){return true;},addEventListener(name,handler){windowListeners.set(name,handler);}},
    setTimeout(handler){timers.push(handler);},clearTimeout(){},fetch:async()=>{throw new Error('Unexpected fetch');}};
  const context=createContext(sandbox),evaluate=code=>runInContext(code,context);
  evaluate(source);
  field('input[name="mode"]:checked').value='improve';
  evaluate('loadProject(null); S.token="fixture-token";');
  return {field,evaluate,sandbox,downloads,timers,listeners,windowListeners,
    upload(files,{folder=false}={}){const target=field(folder?'#reference-folder':'#reference-file');target.files=files;target.value='selected';return target.events.get('change')({target});}};
}

test('reference controls support documents and folder snapshots with explicit extraction boundaries',()=>{
  assert.match(html,/id="reference-file"[^>]*accept="\.docx,\.pdf,\.pptx,\.txt,\.md,\.csv,\.json"/);
  assert.match(html,/id="reference-folder"[^>]*webkitdirectory/);
  assert.match(html,/本地提取[^<]*不调用模型/);
  assert.match(html,/OCR/);assert.match(html,/\.doc[^]*\.ppt/);assert.match(html,/重新导入/);
});

test('sequential uploads keep successes and persistent per-file failures without rewriting pasted references',async()=>{
  const app=loadApp(),first=deferred(),calls=[];
  const files=[inputFile('第一份.docx'),inputFile('损坏.pdf'),inputFile('第三份.pptx')];
  app.field('#references').value='手工粘贴';
  app.evaluate('S.benchmarkId="materials";');
  app.sandbox.fetch=async(url,options)=>{calls.push({url,options});
    if(calls.length===1)return first.promise;
    if(options.body.name==='损坏.pdf')return {ok:false,json:async()=>({error:'无法提取 <损坏>'})};
    return response(record('ref-3',options.body.name));};
  const pending=app.upload(files);
  assert.equal(calls.length,1,'second upload must wait for extraction of first');
  assert.equal(app.field('#save-project').disabled,true);assert.equal(app.field('#run-project').disabled,true);
  assert.match(app.field('#reference-upload-status').textContent,/1\s*\/\s*3/);
  assert.equal(calls[0].options.body,files[0]);
  assert.equal(calls[0].options.headers['Content-Type'],'application/octet-stream');
  assert.equal(calls[0].options.headers['X-Workbench-Token'],'fixture-token');
  assert.equal(calls[0].options.headers['X-File-Name'],encodeURIComponent('第一份.docx'));
  first.resolve(response(record('ref-1','第一份.docx')));await pending;
  assert.deepEqual(JSON.parse(app.evaluate('JSON.stringify(S.referenceFiles.map(file=>file.id))')),['ref-1','ref-3']);
  assert.equal(app.field('#references').value,'手工粘贴');
  assert.equal(app.evaluate('dirty'),true);assert.equal(app.evaluate('S.benchmarkId'),'');
  assert.match(app.field('#reference-upload-results').innerHTML,/损坏.pdf/);
  assert.match(app.field('#reference-upload-results').innerHTML,/&lt;损坏&gt;/);
  assert.equal(app.field('#reference-file').value,'');assert.equal(app.field('#save-project').disabled,false);
  await app.upload([inputFile('下一批.txt')]);
  assert.match(app.field('#reference-upload-results').innerHTML,/损坏.pdf/,'failure remains after next batch');
});

test('pending extraction blocks project replacement and run/save, including demo and benchmark actions',async()=>{
  const app=loadApp(),gate=deferred();
  app.evaluate('S.projectId="original"; S.demos=[{id:"procurement",title:"Demo",agents:[]}];S.benchmarks=[{id:"bench",title:"Bench",agents:[]}];');
  app.field('#benchmark-case').value='bench';app.sandbox.fetch=()=>gate.promise;
  const pending=app.upload([inputFile('source.pdf')]);
  app.evaluate('loadProject({id:"other",title:"Other",agents:[]});loadDemo();loadBenchmark();');
  assert.equal(app.evaluate('S.projectId'),'original');
  assert.equal(app.field('#new-project').disabled,true);assert.equal(app.field('#load-demo').disabled,true);
  await assert.rejects(app.evaluate('saveProject()'),/参考资料|提取/);
  app.evaluate('api=async()=>{throw new Error("must not run");};');
  await app.evaluate('runProject()');
  assert.equal(app.evaluate('startingRun'),false);
  let prevented=false;app.windowListeners.get('beforeunload')({preventDefault(){prevented=true;}});assert.equal(prevented,true);
  gate.resolve(response(record()));await pending;
  assert.equal(app.evaluate('S.projectId'),'original');assert.equal(app.evaluate('S.referenceFiles.length'),1);
});

test('canonical records survive reload and save sends IDs only without marking an unchanged draft dirty',async()=>{
  const app=loadApp(),saved={id:'saved',title:'Saved',agents:[],referenceFiles:[record()]};
  app.sandbox.saved=saved;app.evaluate('loadProject(saved);');
  assert.equal(app.evaluate('S.referenceFiles[0].text'),saved.referenceFiles[0].text);
  assert.deepEqual(JSON.parse(app.evaluate('JSON.stringify(readProject().referenceFiles)')),[{id:'ref-1'}]);
  app.evaluate('api=async(url,{body})=>{S.submitted=body;return {...body,referenceFiles:saved.referenceFiles};};');
  await app.evaluate('saveProject()');
  assert.deepEqual(JSON.parse(app.evaluate('JSON.stringify(S.submitted.referenceFiles)')),[{id:'ref-1'}]);
  assert.equal(app.evaluate('dirty'),false);assert.equal(app.evaluate('S.referenceFiles[0].sha256'),'a'.repeat(64));
  app.evaluate('removeReference("ref-1");');
  assert.equal(saved.referenceFiles.length,1,'draft edits must not mutate stored snapshots');
  assert.equal(app.evaluate('S.referenceFiles.length'),0);assert.equal(app.evaluate('dirty'),true);
});

test('reference list escapes names, paths, warnings, and section-labelled preview text',()=>{
  const app=loadApp();
  app.sandbox.unsafe={...record('unsafe','<img src=x>.pdf','[第1页]\n<script>alert(1)</script>'),relativePath:'folder/<bad>/a.pdf',warnings:['<svg onload=1>']};
  app.evaluate('S.referenceFiles=[unsafe];renderReferenceFiles();');
  const markup=app.field('#reference-files-list').innerHTML;
  assert.match(markup,/R1/);assert.match(markup,/&lt;img src=x&gt;.pdf/);assert.match(markup,/folder\/&lt;bad&gt;/);
  assert.match(markup,/<pre[^>]*>\[第1页\]\n&lt;script&gt;/);assert.match(markup,/&lt;svg onload=1&gt;/);
  assert.doesNotMatch(markup,/<script>|<img src=x>|<svg onload/);
  assert.match(markup,/SHA-256/);assert.match(markup,/从草稿移除/);
});

test('removal renumbers references and invalidates benchmark without deleting original uploads',()=>{
  const app=loadApp();app.sandbox.references=[record('one'),record('two','second.txt')];
  app.evaluate('S.referenceFiles=references;S.benchmarkId="materials";removeReference("one");');
  assert.equal(app.evaluate('S.referenceFiles[0].id'),'two');assert.equal(app.evaluate('S.benchmarkId'),'');
  assert.equal(app.evaluate('dirty'),true);assert.match(app.field('#reference-files-list').innerHTML,/R1 · second.txt/);
  assert.doesNotMatch(app.field('#reference-files-list').innerHTML,/R2/);
});

test('original download uses authenticated POST and preserves the original filename',async()=>{
  const app=loadApp(),blob=new Blob(['original']),calls=[];
  app.sandbox.references=[record('ref-id','原始 文件.pptx')];app.evaluate('S.referenceFiles=references;');
  app.sandbox.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,blob:async()=>blob};};
  await app.evaluate('downloadReference("ref-id")');
  assert.equal(calls[0].url,'/api/references/ref-id/download');assert.equal(calls[0].options.method,'POST');
  assert.equal(calls[0].options.headers['X-Workbench-Token'],'fixture-token');
  assert.equal(calls[0].options.headers['Content-Type'],'application/json');assert.equal(calls[0].options.body,'{}');
  assert.equal(app.downloads[0].blob,blob);assert.deepEqual(app.downloads[1],{href:'blob:reference',download:'原始 文件.pptx'});
});

test('unsupported, legacy, empty, and oversized inputs fail visibly without uploading bytes',async()=>{
  const app=loadApp();await app.upload([inputFile('legacy.doc'),inputFile('legacy.ppt'),inputFile('image.png'),inputFile('big.pdf',20*1024*1024+1),inputFile('empty.txt',0)]);
  assert.equal(app.evaluate('S.referenceFiles.length'),0);
  const markup=app.field('#reference-upload-results').innerHTML;
  for(const filename of ['legacy.doc','legacy.ppt','image.png','big.pdf','empty.txt'])assert.ok(markup.includes(filename));
  assert.match(markup,/转换/);assert.match(markup,/20/);assert.equal(app.evaluate('dirty'),false);
});

test('oversized extracted text or combined raw text is rejected visibly without truncation',async()=>{
  const app=loadApp();app.sandbox.fetch=async()=>response(record('huge','huge.txt','x'.repeat(80001)));
  await app.upload([inputFile('huge.txt')]);assert.equal(app.evaluate('S.referenceFiles.length'),0);
  assert.match(app.field('#reference-upload-results').innerHTML,/80,000/);
  app.field('#references').value='p'.repeat(50000);app.sandbox.fetch=async()=>response(record('large','large.txt','x'.repeat(60000)));
  await app.upload([inputFile('large.txt')]);assert.equal(app.evaluate('S.referenceFiles.length'),0);
  assert.equal(app.field('#references').value.length,50000);assert.match(app.field('#reference-upload-results').innerHTML,/100,000/);
});

test('folder import filters unsupported and hidden/dependency paths and sends relative paths',async()=>{
  const app=loadApp(),calls=[];
  app.sandbox.fetch=async(url,options)=>{calls.push({url,options});return response({...record(`ref-${calls.length}`,options.body.name),relativePath:options.body.webkitRelativePath});};
  await app.upload([inputFile('same.md',1,'资料/one/same.md'),inputFile('same.md',1,'资料/two/same.md'),
    inputFile('photo.png',1,'资料/photo.png'),inputFile('secret.txt',1,'资料/.private/secret.txt'),
    inputFile('dep.json',1,'资料/node_modules/dep.json'),inputFile('config',1,'资料/.git/config'),
    inputFile('history.json',1,'资料/.data/history.json')],{folder:true});
  assert.equal(calls.length,2);assert.equal(calls[0].options.headers['X-Relative-Path'],encodeURIComponent('资料/one/same.md'));
  assert.match(app.field('#reference-files-list').innerHTML,/资料\/one\/same.md/);
  assert.match(app.field('#reference-files-list').innerHTML,/资料\/two\/same.md/);
  assert.match(app.field('#reference-upload-results').innerHTML,/跳过 5/);
});

test('folder exceeding remaining file slots is rejected as a whole selection',async()=>{
  const app=loadApp();app.sandbox.references=Array.from({length:9},(_,index)=>record(`existing-${index}`));
  app.evaluate('S.referenceFiles=references;');
  await app.upload([inputFile('a.txt',1,'folder/a.txt'),inputFile('b.txt',1,'folder/b.txt')],{folder:true});
  assert.equal(app.evaluate('S.referenceFiles.length'),9);assert.match(app.field('#reference-upload-results').innerHTML,/剩余 1/);
  assert.match(app.field('#reference-upload-results').innerHTML,/子文件夹/);
});

test('save in flight blocks new attachments and keeps subsequent pasted edits dirty',async()=>{
  const app=loadApp(),gate=deferred();app.sandbox.gate=gate.promise;
  app.evaluate('api=async(url,{body})=>{S.savedPayload=body;await gate;return {...body,id:"saved",referenceFiles:[]};};');
  const pending=app.evaluate('saveProject()');
  assert.equal(app.field('#reference-file').disabled,true);
  await app.upload([inputFile('late.pdf')]);assert.equal(app.evaluate('S.referenceFiles.length'),0);
  app.field('#references').value='edit during save';
  gate.resolve();await pending;assert.equal(app.evaluate('dirty'),true);
  assert.equal(app.field('#references').value,'edit during save');
});

test('file picker input events do not mark unsuccessful selections as unsaved changes',async()=>{
  const app=loadApp();
  app.field('#project-form').events.get('input')({target:app.field('#reference-file')});
  await app.upload([inputFile('legacy.doc')]);
  assert.equal(app.evaluate('dirty'),false);
  app.field('#project-form').events.get('input')({target:app.field('#reference-folder')});
  await app.upload([inputFile('image.png',123,'folder/image.png')],{folder:true});
  assert.equal(app.evaluate('dirty'),false);
});

test('switching away from unsaved attachment edits requires confirmation',()=>{
  const app=loadApp();app.sandbox.references=[record()];
  app.evaluate('S.referenceFiles=references;dirty=true;window.confirm=()=>false;loadProject(null);');
  assert.equal(app.evaluate('S.referenceFiles.length'),1);assert.equal(app.evaluate('dirty'),true);
  app.evaluate('window.confirm=()=>true;loadProject(null);');
  assert.equal(app.evaluate('S.referenceFiles.length'),0);assert.equal(app.evaluate('dirty'),false);
});

test('late save response updates history without replacing a subsequently selected draft',async()=>{
  const app=loadApp(),gate=deferred();app.sandbox.gate=gate.promise;app.sandbox.references=[record()];
  app.evaluate('S.referenceFiles=references;api=async(url,{body})=>{await gate;return {...body,id:"saved-old",referenceFiles:references};};');
  const pending=app.evaluate('saveProject()');
  app.evaluate('loadProject({id:"new-project",title:"New project",agents:[],referenceFiles:[]});');
  gate.resolve();await pending;
  assert.equal(app.evaluate('S.projectId'),'new-project');assert.equal(app.evaluate('S.referenceFiles.length'),0);
  assert.equal(app.evaluate('S.projects[0].id'),'saved-old');
});

test('network and invalid-response failures unlock controls and remain visible for retry',async()=>{
  const app=loadApp();let calls=0;
  app.sandbox.fetch=async()=>{if(!calls++)throw new Error('connection interrupted');return {ok:false,status:502,json:async()=>{throw new Error('not JSON');}};};
  await app.upload([inputFile('network.pdf'),inputFile('response.pdf')]);
  assert.match(app.field('#reference-upload-results').innerHTML,/connection interrupted/);
  assert.match(app.field('#reference-upload-results').innerHTML,/HTTP 502/);
  assert.equal(app.field('#save-project').disabled,false);assert.equal(app.field('#run-project').disabled,false);
  assert.equal(app.field('#reference-file').disabled,false);assert.equal(app.evaluate('dirty'),false);
});
