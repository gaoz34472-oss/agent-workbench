import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, exportRun, validateProject } from '../lib/workflow.mjs';
import { BENCHMARKS, benchmarkResults } from '../lib/benchmarks.mjs';

const agent = role => ({ role, provider: 'deepseek', model: 'mock' });
const input = {
  title: 'Test', goal: 'Original goal', criteria: 'One criterion', mode: 'improve',
  maxRounds: 2, maxCalls: 12,
  agents: ['propose', 'review', 'review', 'revise', 'verify'].map(agent)
};
const passing = JSON.stringify({
  decision: 'pass', score: 90, summary: 'OK',
  criteria: [{ criterionId: 'C1', requirement: 'One criterion', met: true, evidence: 'At paragraph 1' }],
  issues: []
});
const failing = passing.replace('"pass"', '"revise"');
function revisionReview(feedback, met = true) {
  const result = JSON.parse(passing);
  result.criteria.push({ criterionId: 'F1', requirement: feedback, met, evidence: 'Checked against the updated artifact' });
  return JSON.stringify(result);
}

function fixture(overrides, generate) {
  const records = new Map();
  const store = {
    root: 'mock',
    get: (_, id) => structuredClone(records.get(id)),
    put: (_, run) => records.set(run.id, structuredClone(run))
  };
  const project = { id: 'test-project', ...validateProject({ ...input, ...overrides }) };
  const engine = new Engine(store, { generate });
  return { records, project, engine };
}

async function until(condition) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Expected condition was not reached');
}

test('child uses a selected earlier artifact, fresh budget and original snapshot', async () => {
  const calls = [];
  const { records, project, engine } = fixture({}, async (who, request) => {
    calls.push({ who, request });
    if (who.role === 'propose' && request.prompt.includes('Fix it')) return { text: 'Human revised version' };
    if (who.role === 'propose') return { text: 'Source version one' };
    if (who.role === 'revise') return { text: 'Revised version' };
    if (request.prompt.includes('Human revised version')) return { text: revisionReview('Fix it') };
    return { text: request.prompt.includes('Source version one') ? failing : passing };
  });
  const parent = engine.create(project);
  engine.start(parent.id);
  await until(() => !engine.active.size);
  const saved = records.get(parent.id);
  assert.equal(saved.artifacts.length, 2);
  const bytes = JSON.stringify(saved);
  const source = saved.artifacts[0];
  project.goal = 'Edited goal';
  for (const feedback of [null, '', '   ', 'a'.repeat(12001)]) {
    assert.throws(() => engine.createRevision(parent.id, { artifactId: source.id, feedback, agentId: 'agent-1' }));
  }
  assert.throws(() => engine.createRevision(parent.id, { artifactId: 'absent', feedback: 'Fix it', agentId: 'agent-1' }));
  assert.throws(() => engine.createRevision(parent.id, { artifactId: source.id, feedback: 'Fix it', agentId: 'agent-2' }));
  const before = calls.length;
  assert.equal(records.size, 1);
  const child = engine.createRevision(parent.id, { artifactId: source.id, feedback: 'Fix it', agentId: 'agent-1' });
  assert.equal(child.status, 'queued');
  assert.equal(child.calls, 0);
  assert.equal(child.project.maxCalls, saved.project.maxCalls);
  assert.deepEqual(child.sessions, {});
  assert.deepEqual(child.revisionRequest, {
    sourceRunId: parent.id, sourceArtifactId: source.id,
    sourceArtifact: source.text, feedback: 'Fix it', agentId: 'agent-1'
  });
  assert.equal(calls.length, before);
  engine.start(child.id);
  assert.throws(() => engine.createRevision(child.id, { artifactId: source.id, feedback: 'Fix it', agentId: 'agent-1' }));
  await until(() => !engine.active.size);
  const final = records.get(child.id);
  assert.equal(final.status, 'review_passed');
  assert.equal(final.calls, 4);
  assert.match(calls[before].request.prompt, /Original goal[\s\S]*F1: Fix it[\s\S]*Source version one/);
  assert.doesNotMatch(calls[before].request.prompt, /Edited goal/);
  assert.match(exportRun(final), new RegExp(parent.id));
  assert.match(exportRun(final), /Fix it/);
  assert.equal(JSON.stringify(records.get(parent.id)), bytes);
});

test('independent reviews overlap within bound, drain siblings and resume checkpoints', async () => {
  let fail;
  let release;
  let firstReview;
  let pendingSignal;
  const seen = [];
  let retried = false;
  const { records, project, engine } = fixture({ maxConcurrentReviews: 2 }, async (who, request) => {
    seen.push({ id: who.id, request });
    if (who.role === 'propose') return { text: 'Current artifact' };
    if (retried) return { text: passing };
    if (who.id === 'agent-2') return new Promise(resolve => { firstReview = resolve; });
    if (who.id === 'agent-3') return new Promise((_, reject) => { fail = reject; });
    pendingSignal = request.signal;
    return new Promise(resolve => { release = resolve; });
  });
  const run = engine.create(project);
  engine.start(run.id);
  await until(() => !!fail);
  assert.ok(firstReview);
  assert.equal(release, undefined);
  firstReview({ text: passing });
  await until(() => !!release);
  assert.equal(records.get(run.id).steps.find(step => step.agent.id === 'agent-2').status, 'completed');
  assert.equal(seen.filter(x => x.id === 'agent-3' || x.id === 'agent-5').length, 2);
  fail(new Error('Original reviewer failure'));
  await until(() => pendingSignal.aborted);
  assert.ok(engine.active.has(run.id));
  assert.equal(records.get(run.id).status, 'running');
  release({ text: passing });
  await until(() => !engine.active.size);
  assert.match(records.get(run.id).error, /Original reviewer failure/);
  retried = true;
  engine.start(run.id);
  await until(() => !engine.active.size);
  assert.equal(records.get(run.id).status, 'review_passed');
  assert.equal(seen.filter(x => x.id === 'agent-2').length, 1);
  assert.equal(seen.filter(x => x.id === 'agent-1').length, 1);
  assert.doesNotMatch(seen.find(x => x.id === 'agent-5').request.prompt, /At paragraph 1/);
  assert.equal(new Set(records.get(run.id).steps.filter(step => step.review).map(step => step.sessionKey)).size, 3);
});

test('parallel reviews cannot exceed shared call budget', async () => {
  let outstanding = 0;
  let peak = 0;
  const { records, project, engine } = fixture({ maxConcurrentReviews: 3, maxCalls: 3 }, async who => {
    if (who.role === 'propose') return { text: 'Artifact' };
    peak = Math.max(peak, ++outstanding);
    await new Promise(resolve => setTimeout(resolve, 15));
    outstanding--;
    return { text: passing };
  });
  const run = engine.create(project);
  engine.start(run.id);
  await until(() => !engine.active.size);
  assert.equal(peak, 2);
  assert.equal(outstanding, 0);
  assert.equal(records.get(run.id).status, 'limited');
  assert.equal(records.get(run.id).calls, 3);
  assert.equal(records.get(run.id).steps.filter(step => step.review).length, 2);
});

test('failed child resumes its review without rewriting completed revision', async () => {
  let fail = false;
  const { records, project, engine } = fixture({ mode: 'pipeline', agents: ['propose', 'verify'].map(agent) }, async (who, request) => {
    if (who.role === 'propose') return { text: 'Artifact' };
    if (fail) throw new Error('Verifier failure');
    return { text: request.prompt.includes('待评审成果') ? revisionReview('Manual feedback') : passing };
  });
  const parent = engine.create(project);
  engine.start(parent.id);
  await until(() => !engine.active.size);
  const saved = records.get(parent.id);
  const child = engine.createRevision(parent.id, {
    artifactId: saved.finalArtifactId, feedback: 'Manual feedback', agentId: 'agent-1'
  });
  fail = true;
  engine.start(child.id);
  await until(() => !engine.active.size);
  const failed = records.get(child.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.steps[0].status, 'completed');
  fail = false;
  engine.start(child.id);
  await until(() => !engine.active.size);
  const resumed = records.get(child.id);
  assert.equal(resumed.status, 'review_passed');
  assert.equal(resumed.calls, 3);
  assert.deepEqual(resumed.steps[0], failed.steps[0]);
  assert.deepEqual(records.get(parent.id), saved);
});

test('child completes once without reviewers', async () => {
  const { records, project, engine } = fixture({ mode: 'pipeline', agents: ['propose'].map(agent) }, async (_, request) => ({
    text: request.prompt.includes('Manual feedback') ? 'Updated artifact' : 'Original artifact'
  }));
  const parent = engine.create(project);
  engine.start(parent.id);
  await until(() => !engine.active.size);
  const child = engine.createRevision(parent.id, {
    artifactId: records.get(parent.id).finalArtifactId, feedback: 'Manual feedback', agentId: 'agent-1'
  });
  engine.start(child.id);
  await until(() => !engine.active.size);
  const saved = records.get(child.id);
  assert.equal(saved.status, 'completed');
  assert.equal(saved.calls, 1);
  assert.equal(saved.artifacts[0].text, 'Updated artifact');
});

test('revision review requires both original C1 and feedback F1', async () => {
  const feedback = 'Add a calculation';
  for (const [response, status] of [
    [passing, 'failed'],
    [revisionReview(feedback, false), 'needs_attention'],
    [revisionReview(feedback), 'review_passed']
  ]) {
    let childReview;
    const { records, project, engine } = fixture({ mode: 'pipeline', agents: ['propose', 'verify'].map(agent) }, async (who, request) => {
      if (who.role === 'propose') return { text: 'Artifact' };
      if (request.prompt.includes('待评审成果')) {
        childReview = request;
        return { text: response };
      }
      return { text: passing };
    });
    const parent = engine.create(project);
    engine.start(parent.id);
    await until(() => !engine.active.size);
    const saved = records.get(parent.id);
    const child = engine.createRevision(parent.id, { artifactId: saved.finalArtifactId, feedback, agentId: 'agent-1' });
    engine.start(child.id);
    await until(() => !engine.active.size);
    const revised = records.get(child.id);
    assert.equal(revised.status, status);
    assert.match(childReview.prompt, /C1: One criterion[\s\S]*F1: Add a calculation/);
    assert.match(childReview.system, /冲突[\s\S]*revise/);
    assert.match(exportRun(revised), /F1: Add a calculation/);
    assert.equal(revised.project.criteria, 'One criterion');
    assert.deepEqual(records.get(parent.id), saved);
  }
});

test('combined normalized project context is checked before a run is created', () => {
  const evidence = Array(5).fill({ title: 'Record', kind: 'source', location: '', content: 'e'.repeat(12000) });
  assert.throws(() => validateProject({ ...input, goal: 'g'.repeat(30000), references: 'r'.repeat(100000), evidence }), /170,000.*精简/);
  assert.doesNotThrow(() => validateProject({ ...input, goal: 'g'.repeat(30000), references: 'r'.repeat(70000), evidence }));
});

test('project context limit includes each rendered criterion number', () => {
  const criteria = Array(6000).fill('c').join('\n');
  const evidence = Array(2).fill({ title: 'Record', kind: 'source', location: '', content: 'e'.repeat(12000) });
  const project = { ...input, goal: 'g'.repeat(30000), references: 'r'.repeat(100000), criteria, evidence };
  assert.throws(() => validateProject(project), /170,000.*精简/);
  assert.doesNotThrow(() => validateProject({ ...project, references: 'r'.repeat(60000) }));
});

test('evidence and benchmark identity are validated, sent, and exported', async () => {
  const evidence = [{ title: 'Source title', kind: 'source', content: 'Source body', location: 'Appendix A' }];
  const normalized = validateProject({ ...input, evidence, benchmarkId: 'materials' });
  assert.deepEqual(normalized.evidence, [{ id: 'E1', ...evidence[0] }]);
  assert.equal(normalized.benchmarkId, 'materials');
  assert.equal(normalized.maxConcurrentReviews, 1);
  assert.deepEqual(validateProject(input).evidence, []);
  assert.throws(() => validateProject({ ...input, benchmarkId: 'unknown' }));
  for (const value of [null, {}, Array(9).fill(evidence[0]), Array(6).fill({ ...evidence[0], content: 'x'.repeat(12000) }),
    [{ ...evidence[0], title: 7 }], [{ ...evidence[0], title: 'x'.repeat(121) }],
    [{ ...evidence[0], content: 'x'.repeat(12001) }], [{ ...evidence[0], location: 'x'.repeat(1001) }],
    [{ ...evidence[0], kind: 'invalid' }]]) {
    assert.throws(() => validateProject({ ...input, evidence: value }));
  }
  const calls = [];
  const { records, project, engine } = fixture({ evidence }, async (who, request) => {
    calls.push(request);
    return { text: who.role === 'propose' ? 'Artifact' : passing };
  });
  const run = engine.create(project);
  engine.start(run.id);
  await until(() => !engine.active.size);
  for (const request of calls) assert.match(request.prompt, /E1[\s\S]*Source title[\s\S]*Appendix A[\s\S]*Source body/);
  assert.match(calls[1].system, /用户提供[\s\S]*独立验证/);
  assert.match(exportRun(records.get(run.id)), /E1[\s\S]*Source body/);
});

test('improve benchmark can revise an artifact and preserve the fixed JSON format', async () => {
  const benchmark = BENCHMARKS.find(item => item.id === 'materials');
  const answer = { people: 40, perGroup: 5, groups: 8, price: 18, total: 720, steps: ['收集', '整理', '复核'] };
  let revised = false;
  let revisionSystem;
  const { records, project, engine } = fixture({
    ...benchmark, benchmarkId: benchmark.id, agents: ['propose', 'review', 'revise'].map(agent)
  }, async (who, { system }) => {
    if (who.role === 'propose') return { text: JSON.stringify({ ...answer, total: 600 }) };
    if (who.role === 'revise') {
      revised = true;
      revisionSystem = system;
      const summary = /。末尾附简短修改说明/.test(system) ? '\n修改说明：已修正总价。' : '';
      return { text: JSON.stringify(answer) + summary };
    }
    return { text: JSON.stringify({
      decision: revised ? 'pass' : 'revise', score: revised ? 100 : 60, summary: 'Reviewed',
      criteria: benchmark.criteria.split('\n').map((requirement, index) => ({
        criterionId: `C${index + 1}`, requirement, met: revised || index !== 1, evidence: 'Computed'
      })), issues: []
    }) };
  });
  const run = engine.create(project);
  engine.start(run.id);
  await until(() => !engine.active.size);
  assert.equal(benchmarkResults([records.get(run.id)])[0].passed, 3);
  assert.match(revisionSystem, /固定输出格式/);
});
