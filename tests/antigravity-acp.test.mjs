import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AntigravityRPC, discoverAntigravity, runAntigravity } from '../lib/antigravity-acp.mjs';

const fixture = fileURLToPath(new URL('./fixtures/antigravity-acp.mjs', import.meta.url));
const agent = { provider: 'gemini-cli', model: 'gemini-official-high', effort: 'high' };
function harness(t, scenario = 'success') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-agy-test-'));
  const workspace = path.join(root, 'empty-workspace');
  fs.mkdirSync(workspace);
  const log = path.join(root, 'wire.jsonl');
  const executable = { command: process.execPath, args: [fixture, scenario, log], workspace };
  const saved = [];
  const options = { executable, workspace, system: '限定角色', prompt: '文字 & | " 资料', onSession: async id => { saved.push(id); await fs.promises.writeFile(path.join(workspace, 'persisted-session'), id); } };
  const records = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { executable, options, records, saved };
}

test('ACP discovers the actual account catalog without a model prompt', async t => {
  const h = harness(t);
  const catalog = await discoverAntigravity(h.executable);
  assert.deepEqual(catalog.models.map(m => m.id), ['gemini-official-low', 'gemini-official-high']);
  assert.deepEqual(catalog.models[0].efforts, ['low']);
  assert.deepEqual(catalog.models[1].efforts, ['low', 'high']);
  assert.equal(catalog.account.authenticated, true);
  assert.equal(h.records().some(m => m.method === 'session/prompt' || m.method === 'authenticate'), false);
});

test('ACP persists and resumes exact session, selects actual config IDs and streams only response text', async t => {
  const h = harness(t), progress = [];
  const first = await runAntigravity(agent, { ...h.options, onProgress: text => progress.push(text) });
  const second = await runAntigravity(agent, { ...h.options, sessionId: first.sessionId });
  assert.equal(first.text, '甲乙');
  assert.equal(first.model, agent.model);
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.text, '甲乙');
  assert.deepEqual(h.saved, ['agy-session', 'agy-session']);
  assert.ok(progress.length);
  const wire = h.records();
  assert.ok(wire.some(m => m.method === 'session/resume' && m.params.sessionId === first.sessionId));
  assert.ok(wire.some(m => m.method === 'session/set_config_option' && m.params.configId === 'reasoner' && m.params.value === agent.model));
  assert.ok(wire.some(m => m.method === 'session/set_config_option' && m.params.configId === 'thinking-budget' && m.params.value === 'high'));
  assert.match(wire.find(m => m.method === 'session/prompt').params.prompt[0].text, /限定角色[\s\S]*文字 & \|/);
  assert.deepEqual(first.usage, { contextUsedTokens: 21, contextSizeTokens: 1000, cost: { amount: 0.25, currency: 'credits' } });
});

test('ACP refuses missing model or effort before a model request', async t => {
  for (const override of [{ model: 'fabricated' }, { model: 'gemini-pro-orchestrator' }, { model: 'claude-thirdparty' }, { effort: 'fabricated' }, { model: 'gemini-official-low', effort: 'high' }]) {
    const h = harness(t);
    await assert.rejects(runAntigravity({ ...agent, ...override }, h.options), /目录|可用|支持/);
    assert.equal(h.records().some(m => m.method === 'session/prompt'), false);
  }
});

test('Antigravity cache and reasoning accounting preserves totals and context separately', async t => {
  const cases = [
    ['usage-cache-read', { inputTokens: 10558, outputTokens: 31, cachedInputTokens: 8178, reasoningTokens: 0, totalTokens: 10589 }],
    ['usage-cache-write', { inputTokens: 160, outputTokens: 30, cachedInputTokens: 40, reasoningTokens: 12, totalTokens: 190 }],
    ['usage-thoughts', { inputTokens: 10238, outputTokens: 680, cachedInputTokens: 0, reasoningTokens: 628, totalTokens: 10918 }],
    ['usage-ordinary', { inputTokens: 100, outputTokens: 30, cachedInputTokens: 40, reasoningTokens: 12, totalTokens: 130 }],
  ];
  for (const [scenario, expected] of cases) {
    const h = harness(t, scenario);
    const result = await runAntigravity(agent, h.options);
    assert.deepEqual(result.usage, { contextUsedTokens: 21, contextSizeTokens: 1000, cost: { amount: 0.25, currency: 'credits' }, ...expected }, scenario);
  }
});

test('ACP omitted, null or invalid usage fields do not manufacture token counts', async t => {
  const cases = [
    ['usage-null', {}],
    ['usage-null-optionals', { inputTokens: 100, outputTokens: 30, totalTokens: 130 }],
    ['usage-invalid-optionals', { inputTokens: 100, outputTokens: 30, cachedInputTokens: 40, reasoningTokens: 12, totalTokens: 130 }],
    ['usage-missing-input', { outputTokens: 30, cachedInputTokens: 40, reasoningTokens: 12 }],
  ];
  for (const [scenario, expected] of cases) {
    const h = harness(t, scenario);
    const result = await runAntigravity(agent, h.options);
    assert.deepEqual(result.usage, { contextUsedTokens: 21, contextSizeTokens: 1000, cost: { amount: 0.25, currency: 'credits' }, ...expected }, scenario);
  }
});

test('ACP reports authentication required without starting login', async t => {
  const h = harness(t, 'auth');
  await assert.rejects(discoverAntigravity(h.executable), e => e.rpcCode === -32000 && e.code === 'auth_required');
  assert.equal(h.records().some(m => m.method === 'authenticate'), false);
});

test('ACP authentication method is explicitly selected from advertised methods', async t => {
  const h = harness(t, 'auth'), rpc = new AntigravityRPC(h.executable);
  try {
    await rpc.open({ cwd: h.options.workspace });
    await assert.rejects(rpc.authenticate('invented-login'), /支持|方法/);
    await rpc.authenticate('oauth-personal');
    const session = await rpc.call('session/new', { cwd: h.options.workspace, mcpServers: [] });
    assert.equal(session.sessionId, 'agy-session');
  } finally { await rpc.close(); }
});

test('ACP permission requests are denied with their advertised option, never approved', async t => {
  const h = harness(t, 'permission');
  await runAntigravity(agent, h.options);
  const answer = h.records().find(m => m.id === 900 && m.result);
  assert.deepEqual(answer.result, { outcome: { outcome: 'selected', optionId: 'real-reject-option' } });
});

test('ACP rejects unexpected tool execution and preserves partial text, session and usage', async t => {
  const h = harness(t, 'tool');
  await assert.rejects(runAntigravity(agent, h.options), e => /工具/.test(e.message) && e.partialText === '甲' && e.sessionId === 'agy-session' && e.usage.contextUsedTokens === 21);
  assert.ok(h.records().some(m => m.method === 'session/cancel'));
});

test('ACP failures and incomplete completion preserve usage without claiming success', async t => {
  for (const scenario of ['error', 'incomplete']) {
    const h = harness(t, scenario);
    await assert.rejects(runAntigravity(agent, h.options), e => e.partialText.startsWith('甲') && e.sessionId === 'agy-session' && e.usage.contextSizeTokens === 1000);
  }
});

test('ACP cancellation interrupts a pending turn and keeps recorded state', { timeout: 5000 }, async t => {
  const h = harness(t, 'hang'), controller = new AbortController();
  await assert.rejects(runAntigravity(agent, { ...h.options, signal: controller.signal, onProgress: () => controller.abort() }), e => /停止|取消/.test(e.message) && e.partialText === '甲' && e.sessionId === 'agy-session');
  assert.ok(h.records().some(m => m.method === 'session/cancel'));
});

test('ACP refuses unsupported resumption rather than creating another conversation', async t => {
  const h = harness(t, 'no-resume');
  await assert.rejects(runAntigravity(agent, { ...h.options, sessionId: 'agy-session' }), /恢复|resume/);
  assert.equal(h.records().some(m => m.method === 'session/new'), false);
});

test('ACP supports the older reported model list without aliases', async t => {
  const h = harness(t, 'legacy-models');
  const result = await runAntigravity({ model: agent.model }, h.options);
  assert.equal(result.model, agent.model);
  assert.ok(h.records().some(m => m.method === 'session/set_model' && m.params.modelId === agent.model));
});

test('ACP load fallback does not return replayed response from an earlier turn', async t => {
  const h = harness(t, 'load-only');
  const output = await runAntigravity(agent, { ...h.options, sessionId: 'agy-session' });
  assert.equal(output.text, '甲乙');
  assert.ok(h.records().some(m => m.method === 'session/load'));
});

test('ACP persistence failure prevents sending a model request', async t => {
  const h = harness(t);
  await assert.rejects(runAntigravity(agent, { ...h.options, onSession: async () => { throw new Error('disk unavailable'); } }), /disk unavailable/);
  assert.equal(h.records().some(m => m.method === 'session/prompt'), false);
});

test('ACP unavailable executable does not leave a pending initialization', { timeout: 5000 }, async () => {
  const rpc = new AntigravityRPC(path.join(os.tmpdir(), 'absent-antigravity-workbench.exe'));
  try { await assert.rejects(rpc.open(), /启动/); }
  finally { await rpc.close(); }
});

test('ACP process exit and malformed output reject pending calls promptly', { timeout: 5000 }, async t => {
  for (const scenario of ['exit', 'malformed']) {
    const h = harness(t, scenario);
    await assert.rejects(runAntigravity(agent, h.options), /连接|协议|关闭/);
  }
});

test('ACP call timeout closes the owned process rather than hanging', { timeout: 5000 }, async t => {
  const h = harness(t, 'init-hang'), rpc = new AntigravityRPC(h.executable, { timeoutMs: 100 });
  try { await assert.rejects(rpc.open({ cwd: h.options.workspace }), /超时/); }
  finally { await rpc.close(); }
  const pid = h.records()[0]?.pid;
  assert.ok(pid);
  assert.throws(() => process.kill(pid, 0));
});
