import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/\ninit\(\);\s*$/,'');
function loadApp(){
  const fields=new Map();
  const field=selector=>{
    if(!fields.has(selector))fields.set(selector,{
      value:'',innerHTML:'',textContent:'',checked:false,
      setAttribute(){},addEventListener(){},querySelectorAll(){return [];},
      classList:{add(){},toggle(){}}
    });
    return fields.get(selector);
  };
  const context=createContext({URL,TextDecoder,document:{querySelector:field,addEventListener(){}},
    window:{addEventListener(){}},setTimeout(){},clearTimeout(){}});
  const evaluate=code=>runInContext(code,context);
  evaluate(source);
  return {field,evaluate};
}

test('loading the procurement demo creates only an editable draft and preserves unsaved changes on decline',()=>{
 const {evaluate}=loadApp();evaluate(`S.demos=[{id:'procurement',title:'采购演示'}];S.providers=[{id:'codex',catalog:{models:[{id:'codex-fixture'}]}},{id:'antigravity-cli',catalog:{models:[{id:'gemini-fixture'}]}}];loadProject=p=>{S.loaded=p;};notice=()=>{};api=()=>{throw new Error('must not call API');};`);
 evaluate('loadDemo()');assert.equal(evaluate('S.loaded.id'),null);assert.equal(evaluate('S.loaded.agents[0].provider'),'antigravity-cli');assert.equal(evaluate('S.loaded.agents[1].provider'),'codex');assert.equal(evaluate('dirty'),true);
 evaluate('S.loaded=null;window.confirm=()=>false;loadDemo()');assert.equal(evaluate('S.loaded'),null);
});

test('Google official login uses the new provider and offers cancellation while waiting',async()=>{
 const {evaluate}=loadApp();
 evaluate("S.googleLoginSupported=true;S.googleLogin={provider:'antigravity-cli',installed:true,state:'waiting',active:true};");
 assert.match(evaluate('googleLoginMarkup()'),/Antigravity/);assert.match(evaluate('googleLoginMarkup()'),/data-google-login="cancel"/);
 assert.equal(evaluate("isCLI('antigravity-cli')"),true);assert.match(evaluate("cliInfo['gemini-cli'].description"),/停止支持/);
 await evaluate(`(async()=>{S.googleLogin.active=false;S.googleLogin.state='idle';renderConnections=()=>{};api=async()=>({provider:'antigravity-cli',installed:true,state:'idle',active:false});connect=async id=>{S.connected=id;};await googleLogin('finish');})()`);
 assert.equal(evaluate('S.connected'),'antigravity-cli');
});

test('removing an input guards references and remaps later IDs to the same underlying file',()=>{
  const {evaluate,field}=loadApp();
  evaluate(`S.inputFiles=[{id:'file-1',name:'a.txt',bytes:1},{id:'file-2',name:'b.txt',bytes:1}];
    setExecutionTools([{type:'file',title:'Read B',fileId:'file-2'}]);
    removeInput(1);`);
  assert.equal(evaluate('S.inputFiles.length'),2);
  assert.match(field('#execution-tools-error').textContent,/file-2/);
  evaluate('removeInput(0)');
  assert.equal(evaluate('S.inputFiles[0].name'),'b.txt');
  assert.equal(evaluate('readExecutionTools()[0].fileId'),'file-1');
});

test('invalid tool JSON remains intact when an edit action needs a parsed tool list',()=>{
  const {evaluate,field}=loadApp();
  field('#execution-tools').value='[{';
  evaluate("addExecutionPreset('calculate')");
  assert.equal(field('#execution-tools').value,'[{');
  assert.match(field('#execution-tools-error').textContent,/JSON/);
});

test('planner follows the selected Agent through a rename and reorder and clears when no longer eligible',()=>{
  const {evaluate,field}=loadApp();
  field('#planning-enabled').checked=true;
  evaluate(`S.agents=[{name:'Author',role:'propose'},{name:'Editor',role:'revise'}];
    S.plannerAgent=S.agents[0];
    S.agents.reverse();S.plannerAgent.name='Renamed';renderPlanner();`);
  assert.equal(field('#planner-agent').value,'agent-2');
  assert.match(field('#planner-agent').innerHTML,/Renamed/);
  evaluate("S.plannerAgent.role='review';renderPlanner()");
  assert.equal(field('#planner-agent').value,'');
  assert.equal(evaluate('S.plannerAgent'),null);
});

test('executed records escape tool output and restrict source links to HTTPS',()=>{
  const {evaluate,field}=loadApp();
  evaluate(`S.run={artifacts:[],executions:[{id:'X-1',title:'<title>',type:'fetch',status:'failed',
    output:'<script>unsafe</script>',sources:[{url:'javascript:alert(1)'},{url:'https://example.com/source'}]}]};renderExecutions();`);
  const markup=field('#result-panel').innerHTML;
  assert.match(markup,/执行失败/);
  assert.match(markup,/&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(markup,/href="javascript:/);
  assert.match(markup,/href="https:\/\/example.com\/source"/);
});

test('experiment draft shows explicit start and export with unknown rates and usage left blank',()=>{
  const {evaluate,field}=loadApp();
  evaluate(`S.experiments=[{id:'example',title:'Saved team',status:'draft',createdAt:'2026-12-08T00:00:00Z',
    totalRuns:3,maxCalls:60,repetitions:1,caseIds:['materials'],trials:[],summary:[{strategy:'single',runs:1,finished:0,
      failed:0,reviewed:0,accepted:0,rejected:0,pending:0,unreviewable:0,humanPassRate:null,automaticPassRate:null,
      automaticCount:0,avgActiveMs:null,avgCalls:null,tokenRunCount:0,avgTokens:null,reportedTokens:null}]}];
    renderExperiments();`);
  const markup=field('#experiment-list').innerHTML;
  assert.match(markup,/data-experiment-start="example"/);
  assert.match(markup,/href="\/api\/experiments\/example\/export"/);
  assert.match(markup,/均值 —/);
  assert.match(markup,/已报告合计 —/);
  assert.doesNotMatch(markup,/0%/);
});

test('evidence panel distinguishes observed mismatch from missing data and reveals omitted native events',()=>{
  const {evaluate,field}=loadApp();
  evaluate(`S.run={artifacts:[],nativeEventsOmitted:2,executions:[{id:'X-1',title:'测试总价',type:'assert',status:'failed',output:'FAIL',checks:[{path:'total',op:'equals',expected:720,actual:700,found:true,passed:false},{path:'missing',op:'exists',found:false,passed:false}]}]};renderExecutions();`);
  const markup=field('#result-panel').innerHTML;assert.match(markup,/实际值[^]*700/);assert.match(markup,/预期值[^]*720/);assert.match(markup,/字段不存在/);assert.match(markup,/省略了 2 条/);
});

test('poll discovers fast experiment trials even when none is still active',async()=>{
  const {evaluate,field}=loadApp();
  await evaluate(`(async()=>{renderConnections=()=>{};api=async()=>({providers:[],projects:[],googleLogin:{},activeRunId:null,activeExperimentId:null,runs:[{id:'trial-a',project:{},title:'fast trial',createdAt:'2026-12-08T00:00:00Z',status:'completed'}]});await refreshConnections();})()`);
  assert.equal(evaluate('S.runs.length'),1);assert.equal(field('#run-count').textContent,1);assert.match(field('#runs-list').innerHTML,/fast trial/);
});
