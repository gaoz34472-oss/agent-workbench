import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/\ninit\(\);\s*$/,'');
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const record=(id='ref-1',name='资料.pdf',text='[第1页]\n正文')=>({id,name,text,chars:text.length,bytes:123,sha256:'a'.repeat(64),warnings:[]});
const response=data=>({ok:true,json:async()=>data});
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function loadApp(){
  const fields=new Map(),listeners=new Map();
  const field=selector=>{
    if(!fields.has(selector))fields.set(selector,{id:selector.startsWith('#')?selector.slice(1):'',value:'',innerHTML:'',textContent:'',checked:false,disabled:false,
      dataset:{},options:[{value:'8192'}],events:new Map(),classList:{add(){},remove(){},toggle(){}},
      setAttribute(){},removeAttribute(){},addEventListener(name,handler){this.events.set(name,handler);},querySelectorAll(){return [];},
      add(option){this.options.push(option);},reportValidity(){return true;},focus(){},closest(){return null;}});
    return fields.get(selector);
  };
  const sandbox={URL,TextDecoder,structuredClone,Blob,Option:function(text,value){this.text=text;this.value=value;},
    document:{querySelector:field,querySelectorAll(){return [];},addEventListener(name,handler){listeners.set(name,handler);}},
    window:{confirm(){return true;},addEventListener(){}},setTimeout(){},clearTimeout(){},fetch:async()=>{throw new Error('Unexpected network call');}};
  const context=createContext(sandbox),evaluate=code=>runInContext(code,context);
  evaluate(source);field('input[name="mode"]:checked').value='improve';evaluate('loadProject(null);S.token="fixture-token";');
  return {field,evaluate,sandbox,listeners,tools:()=>JSON.parse(evaluate('JSON.stringify(readExecutionTools())')),
    upload(names){const target=field('#execution-file');target.files=names.map(name=>({name,size:123,webkitRelativePath:''}));return target.events.get('change')({target});}};
}

test('ordinary evidence controls show URL and document input while raw configuration is collapsed',()=>{
  const panel=html.slice(html.indexOf('<section class="card execution-card">'),html.indexOf('<section class="card"><div class="card-heading"><div><span class="step-tag">02'));
  assert.match(panel,/id="execution-url"/);
  assert.match(panel,/id="execution-file"[^>]*accept="\.docx,\.pdf,\.pptx,\.txt,\.md,\.csv,\.json"/);
  assert.match(panel,/<details[^>]*id="execution-advanced"[^>]*>[^]*id="execution-tools"/);
  assert.doesNotMatch(panel,/<details[^>]*id="execution-advanced"[^>]*\bopen\b/);
  assert.ok(panel.indexOf('id="execution-tools"')>panel.indexOf('id="execution-advanced"'));
  assert.doesNotMatch(panel,/data-tool-preset="fetch"/);
  assert.match(panel,/移除仅取消读取，文件仍保留在参考资料中/);
  assert.doesNotMatch(html,/工具输入最多 5 个 UTF-8 文件/);
  assert.match(html,/「执行证据」[^]*公开 HTTPS[^]*10 个[^]*12 项/);
});

test('adding a website normalizes it, renders a readable source, and does not request it',()=>{
  const app=loadApp();app.field('#execution-url').value='  https://WWW.Example.com/report#table  ';
  app.evaluate('addExecutionUrl()');
  assert.deepEqual(app.tools(),[{type:'fetch',title:'读取网页 www.example.com',url:'https://www.example.com/report'}]);
  assert.match(app.field('#execution-sources-list').innerHTML,/https:\/\/www.example.com\/report/);
  assert.match(app.field('#execution-sources-list').innerHTML,/data-remove-tool="0"/);
  assert.equal(app.field('#execution-url').value,'');assert.equal(app.evaluate('dirty'),true);
  app.field('#execution-url').value='https://www.example.com/report#another';app.evaluate('addExecutionUrl()');
  assert.equal(app.tools().length,1);assert.match(app.field('#execution-tools-error').textContent,/已添加/);
});

test('non-public addresses and embedded credentials fail visibly without changing configuration',()=>{
  const app=loadApp();
  for(const url of ['','http://example.com','https://user:secret@example.com','https://localhost/','https://127.1/','https://10.2.3.4/','https://192.168.1.1/','https://169.254.169.254/','https://[::1]/','https://[fc00::1]/','https://intranet/']){
    app.field('#execution-url').value=url;app.evaluate('addExecutionUrl()');
    assert.equal(app.tools().length,0,url);assert.ok(app.field('#execution-tools-error').textContent,url);
  }
  assert.equal(app.evaluate('dirty'),false);
});

test('document evidence upload shares reference storage and keeps successes around a failed extraction',async()=>{
  const app=loadApp(),calls=[];
  app.sandbox.fetch=async(url,options)=>{calls.push({url,options});return options.body.name==='broken.pdf'?{ok:false,json:async()=>({error:'无法读取 <损坏>'})}:response(record(`ref-${calls.length}`,options.body.name));};
  await app.upload(['one.docx','broken.pdf','three.pptx']);
  assert.equal(calls.length,3);assert.ok(calls.every(call=>call.url==='/api/references'));
  assert.deepEqual(app.tools().map(tool=>({type:tool.type,referenceId:tool.referenceId})),[{type:'file',referenceId:'ref-1'},{type:'file',referenceId:'ref-3'}]);
  assert.equal(app.evaluate('S.referenceFiles.length'),2);assert.equal(app.evaluate('dirty'),true);
  assert.match(app.field('#execution-upload-results').innerHTML,/broken.pdf[^]*&lt;损坏&gt;/);
  assert.match(app.field('#execution-sources-list').innerHTML,/one.docx[^]*three.pptx/);
});

test('existing reference can be selected once and removal of attachment removes its read operation only',()=>{
  const app=loadApp();app.sandbox.references=[record('one','already.pdf'),record('two','other.txt')];
  app.evaluate('S.referenceFiles=references;renderReferenceFiles();');
  assert.match(app.field('#execution-reference').innerHTML,/already.pdf/);
  app.field('#execution-reference').value='one';app.evaluate('addExecutionReference()');
  app.field('#execution-reference').value='one';app.evaluate('addExecutionReference()');assert.equal(app.tools().length,1);
  app.evaluate('setExecutionTools([...readExecutionTools(),{type:"calculate",title:"Total",expression:"40*18"}]);removeReference("one");');
  assert.deepEqual(app.tools(),[{type:'calculate',title:'Total',expression:'40*18'}]);
  assert.equal(app.evaluate('S.referenceFiles[0].id'),'two');
});

test('removing a readable card keeps its reference available and supports legacy tools',()=>{
  const app=loadApp();app.sandbox.references=[record()];app.evaluate('S.referenceFiles=references;S.inputFiles=[{id:"file-1",name:"legacy.txt",bytes:2}];setExecutionTools([{type:"file",title:"Read legacy",fileId:"file-1"},{type:"file",title:"Read uploaded",referenceId:"ref-1"}]);');
  assert.match(app.field('#execution-sources-list').innerHTML,/legacy.txt/);
  app.evaluate('removeExecutionTool(1);');assert.equal(app.tools().length,1);assert.equal(app.evaluate('S.referenceFiles.length'),1);
  app.evaluate('removeExecutionTool(0);removeInput(0);');assert.equal(app.evaluate('S.inputFiles.length'),0);
});

test('invalid advanced JSON is preserved by simple additions, uploads, and reference removal',async()=>{
  const app=loadApp();app.sandbox.references=[record()];app.evaluate('S.referenceFiles=references;');
  app.field('#execution-tools').value='[{';app.field('#execution-url').value='https://example.com/';
  app.evaluate('addExecutionUrl();removeReference("ref-1");');await app.upload(['one.docx']);
  assert.equal(app.field('#execution-tools').value,'[{');assert.equal(app.evaluate('S.referenceFiles.length'),1);
  assert.match(app.field('#execution-tools-error').textContent,/高级设置[^]*JSON/);
});

test('upload and save locks prevent new evidence mutations until the operation finishes',async()=>{
  const app=loadApp(),gate=deferred();app.sandbox.fetch=()=>gate.promise;
  const pending=app.upload(['pending.pdf']);
  assert.equal(app.field('#save-project').disabled,true);assert.equal(app.field('#run-project').disabled,true);
  assert.equal(app.field('#execution-url-add').disabled,true);assert.equal(app.field('#execution-tools').disabled,true);
  app.field('#execution-url').value='https://example.com/';app.evaluate('addExecutionUrl();loadProject({id:"other",title:"other",agents:[]});');
  assert.equal(app.tools().length,0);assert.equal(app.evaluate('S.projectId'),null);
  gate.resolve(response(record()));await pending;assert.equal(app.tools().length,1);
  assert.equal(app.field('#execution-tools').disabled,false);
  app.evaluate('savingProject=true;updateLocks();removeExecutionTool(0);');await app.upload(['late.pdf']);
  assert.equal(app.tools().length,1);assert.equal(app.evaluate('S.referenceFiles.length'),1);
});

test('tool and reference slots reject oversized selections before uploading any bytes',async()=>{
  const app=loadApp();app.evaluate('setExecutionTools(Array.from({length:12},()=>({type:"calculate",title:"Total",expression:"1+1"})));');
  app.field('#execution-url').value='https://example.com';app.evaluate('addExecutionUrl()');await app.upload(['one.docx']);
  assert.equal(app.tools().length,12);assert.equal(app.evaluate('S.referenceFiles.length'),0);
  assert.match(app.field('#execution-tools-error').textContent,/12/);
  app.sandbox.references=Array.from({length:10},(_,index)=>record(`ref-${index}`));app.evaluate('setExecutionTools([]);S.referenceFiles=references;');
  await app.upload(['one.pdf']);assert.equal(app.tools().length,0);
  assert.match(app.field('#execution-upload-results').innerHTML,/剩余 0/);
});

test('file picker and incomplete URL edits do not mark configuration dirty',()=>{
  const app=loadApp();for(const id of ['execution-file','execution-url','execution-reference'])app.field('#project-form').events.get('input')({target:app.field(`#${id}`)});
  assert.equal(app.evaluate('dirty'),false);
});

test('saved URL, reference, and advanced tools survive reload with no injected example',()=>{
  const app=loadApp();app.sandbox.saved={id:'saved',title:'Saved',agents:[],referenceFiles:[record()],executionTools:[{type:'file',title:'读取资料',referenceId:'ref-1'},{type:'fetch',title:'网页',url:'https://example.com/'},{type:'search',title:'原有查询',query:'alloy'}]};
  app.evaluate('loadProject(saved)');assert.deepEqual(app.tools(),app.sandbox.saved.executionTools);
  assert.equal(app.evaluate('dirty'),false);assert.match(app.field('#execution-sources-list').innerHTML,/原有查询/);
});

test('long filenames remain visible while generated titles fit the saved project limit',async()=>{
  const app=loadApp(),name='报告'.repeat(80)+'.pdf';app.sandbox.fetch=async()=>response(record('long',name));
  await app.upload([name]);assert.ok(app.tools()[0].title.length<=150);
  assert.ok(app.field('#execution-sources-list').innerHTML.includes(name));
  app.evaluate('removeExecutionTool(0)');app.field('#execution-reference').value='long';app.evaluate('addExecutionReference()');
  assert.ok(app.tools()[0].title.length<=150);
  app.field('#execution-url').value='https://'+['a'.repeat(60),'b'.repeat(60),'c'.repeat(60),'com'].join('.');app.evaluate('addExecutionUrl()');
  assert.ok(app.tools()[1].title.length<=150);
});

test('legacy input reads also lock save, project switching, and evidence edits until finished',async()=>{
  const app=loadApp(),gate=deferred();app.sandbox.buffer=gate.promise;
  const pending=app.evaluate('uploadInputs({target:{files:[{name:"legacy.txt",size:2,arrayBuffer:()=>buffer}],value:""}})');
  assert.equal(app.field('#save-project').disabled,true);assert.equal(app.field('#execution-file').disabled,true);
  app.evaluate('loadProject({id:"other",title:"other",agents:[]})');assert.equal(app.evaluate('S.projectId'),null);
  gate.resolve(new Uint8Array([65,66]).buffer);await pending;
  assert.equal(app.evaluate('S.inputFiles.length'),1);assert.equal(app.field('#save-project').disabled,false);
  app.evaluate('savingProject=true;updateLocks()');await app.evaluate('uploadInputs({target:{files:[{name:"late.txt",size:2,arrayBuffer:()=>buffer}],value:""}})');
  assert.equal(app.evaluate('S.inputFiles.length'),1);
});

test('result presents readable source and output before collapsed raw inputs and distinct hashes',()=>{
  const app=loadApp();app.evaluate('S.run={artifacts:[],executions:[{id:"X-1",title:"读取资料",type:"file",status:"passed",input:{referenceId:"ref-1"},output:"提取到的正文 <unsafe>",sha256:"output-hash",sources:[{name:"报告.pdf",sha256:"original-hash",extractedSha256:"text-hash",bytes:123}]}]};renderExecutions();');
  const markup=app.field('#result-panel').innerHTML,details=markup.indexOf('<details class="execution-technical"');
  assert.ok(details>0);assert.ok(markup.indexOf('报告.pdf')<details);assert.ok(markup.indexOf('提取到的正文 &lt;unsafe&gt;')<details);
  assert.ok(markup.indexOf('referenceId')>details);assert.ok(markup.indexOf('original-hash')>details);assert.ok(markup.indexOf('text-hash')>details);
  assert.doesNotMatch(markup,/<details class="execution-technical"[^>]*\bopen\b/);
});
