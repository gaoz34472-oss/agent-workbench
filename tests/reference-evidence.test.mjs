import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {validateExecution,executeEvidence,executionContext} from '../lib/execution-evidence.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
const reference={id:'12345678-1234-1234-1234-123456789abc',name:'计划.pdf',relativePath:'项目/计划.pdf',bytes:456,sha256:sha('original PDF bytes'),text:'[第 1 页]\n预算为 4854 元。\n[第 2 页]\n余款为 146 元。',parser:'Synthetic parser',warnings:['扫描页可能缺少正文。']};
const tool={type:'file',title:'读取计划',referenceId:reference.id};
test('document evidence preserves original and extracted hashes, page labels and parser warnings',async()=>{
 const {executionTools}=validateExecution({referenceFiles:[reference],executionTools:[tool]});
 const record=await executeEvidence(executionTools[0],{referenceFiles:[reference]});
 assert.equal(record.status,'passed');assert.match(record.output,/第 1 页[\s\S]*4854[\s\S]*第 2 页/);
 assert.match(record.output,/扫描页/);assert.equal(record.sources[0].sha256,reference.sha256);
 assert.equal(record.sources[0].extractedSha256,sha(reference.text));assert.equal(record.sources[0].bytes,456);
 assert.equal(record.sources[0].relativePath,'项目/计划.pdf');assert.equal(record.sources[0].referenceId,reference.id);
 assert.equal(record.sha256,sha(record.output));assert.match(executionContext([record]),/Retrieved content does not establish truth/);
});
test('document file tools reject unknown or ambiguous sources and keep legacy input support',async()=>{
 assert.throws(()=>validateExecution({executionTools:[tool]}),/reference|参考/i);
 assert.throws(()=>validateExecution({referenceFiles:[reference],inputFiles:[{name:'a.txt',content:'a'}],executionTools:[{...tool,fileId:'file-1'}]}),/exactly one|二选一|同时/i);
 assert.throws(()=>validateExecution({referenceFiles:[reference],executionTools:[{...tool,referenceId:'../private'}]}),/reference|参考/i);
 const legacy=validateExecution({inputFiles:[{name:'legacy.txt',content:'原有工具输入'}],executionTools:[{type:'file',title:'读取旧文件',fileId:'file-1'}]});
 assert.equal((await executeEvidence(legacy.executionTools[0],legacy)).output,'原有工具输入');
 assert.equal((await executeEvidence({...tool,id:'missing'},{referenceFiles:[]})).status,'failed');
});
test('document file queries operate on the saved extracted text and bound output',async()=>{
 const {executionTools}=validateExecution({referenceFiles:[reference],executionTools:[{...tool,query:'余款'}]});
 const filtered=await executeEvidence(executionTools[0],{referenceFiles:[reference]});
 assert.match(filtered.output,/4: 余款为 146 元/);assert.doesNotMatch(filtered.output,/预算为/);
 const long={...reference,text:'x'.repeat(16000)};const bounded=await executeEvidence({...tool,id:'long'},{referenceFiles:[long]});
 assert.equal(bounded.status,'passed');assert(bounded.output.length<=12000);assert.match(bounded.output,/truncated/);
});
