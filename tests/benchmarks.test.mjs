import test from 'node:test';
import assert from 'node:assert/strict';
import {BENCHMARKS,isBenchmarkProject,benchmarkResults} from '../lib/benchmarks.mjs';
test('benchmark rules reject arithmetic mistakes and changed fixture inputs',()=>{
  const fixture=BENCHMARKS.find(x=>x.id==='materials');const project={...fixture,benchmarkId:fixture.id};
  assert.equal(isBenchmarkProject(project),true);assert.equal(isBenchmarkProject({...project,criteria:'changed'}),false);
  const run={id:'r',project,status:'completed',calls:1,activeMs:10,usage:{totalTokens:5},artifacts:[{id:'a',text:JSON.stringify({people:40,perGroup:5,groups:8,price:18,total:600,steps:['收集','整理','复核']})}],finalArtifactId:'a'};
  const result=benchmarkResults([run])[0];assert.equal(result.passed,2);assert.equal(result.total,3);assert.equal(result.calls,1);
  assert.equal(benchmarkResults([{...run,revisionRequest:{}}]).length,0);assert.equal(benchmarkResults([{...run,status:'running'}]).length,0);
});
test('missing or non-JSON result is not a benchmark pass',()=>{
  const fixture=BENCHMARKS[2];const project={...fixture,benchmarkId:fixture.id};
  const run={id:'r',project,status:'completed',artifacts:[{id:'a',text:'一切正确'}],finalArtifactId:'a'};
  assert.equal(benchmarkResults([run])[0].passed,0);
});

test('benchmark comparison retains strategy and selected model assignments',()=>{
  const f=BENCHMARKS[0],agents=[{name:'作者',role:'propose',provider:'deepseek',model:'flash'},{name:'评审',role:'review',provider:'codex',model:'sol'}];
  const run={id:'r',status:'completed',project:{...f,benchmarkId:f.id,mode:'pipeline',agents}};
  const result=benchmarkResults([run])[0];assert.equal(result.strategy,'review');assert.deepEqual(result.models,agents);
  assert.equal(benchmarkResults([{...run,project:{...run.project,agents:agents.slice(0,1)}}])[0].strategy,'single');
});

test('schedule benchmark rejects invalid clock fields and accepts valid boundaries', () => {
  const fixture = BENCHMARKS.find(x => x.id === 'schedule');
  const project = { ...fixture, benchmarkId: fixture.id };
  const score = boundary => {
    const schedule = [
      { name: '收集', start: '08:00', end: '08:30' },
      { name: '整理', start: '08:30', end: boundary },
      { name: '复核', start: boundary, end: '09:30' },
    ];
    const artifact = { id: 'a', text: JSON.stringify({ schedule }) };
    return benchmarkResults([{ project, status: 'completed', finalArtifactId: 'a', artifacts: [artifact] }])[0];
  };
  assert.equal(score('09:15').passed, 3);
  assert.equal(score('08:75').checks[1].passed, false);
  assert.equal(score('24:00').checks[1].passed, false);
  assert.equal(score(['09:15']).checks[1].passed, false);
});
