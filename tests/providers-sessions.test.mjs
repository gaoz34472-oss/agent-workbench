import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as providerModule from '../lib/providers.mjs';
import { VERSION } from '../lib/version.mjs';

const fixture = fileURLToPath(new URL('./fixtures/native-provider.mjs', import.meta.url));
const options = { system: '限定角色', prompt: '待处理资料 & | " 不运行 shell' };
const providerIds = ['codex', 'claude-cli', 'gemini-cli','antigravity-cli'];
const allRecords = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));

function harness(t, provider) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-provider-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'project');
  const log = path.join(root, `${provider}.log`);
  const providers = new providerModule.Providers({ get: async () => assert.fail('Native CLI must not read a stored API key') }, {
    executables: { [provider]: { command: process.execPath, args: [fixture, provider, log] } },
  });
  const seen = [];
  const onSession = async id => {
    seen.push(id);
    await fs.promises.writeFile(path.join(workspace, 'confirmed-session'), id);
  };
  return { providers, workspace, seen, onSession, records: () => allRecords(log) };
}

test('native CLI providers are registered separately from API providers', () => {
  assert.deepEqual(providerModule.CLI_PROVIDERS, providerIds);
  assert.ok(providerIds.every(id => providerModule.PROVIDERS.includes(id) && providerModule.isCLI(id)));
  assert.equal(providerModule.isCLI('gemini'), false);
  assert.equal(providerModule.isCLI('deepseek'), false);
});

test('Codex starts and resumes a saved thread, preserving that ID before turn work', async t => {
  const { providers, workspace, seen, onSession, records } = harness(t, 'codex');
  const agent = { provider: 'codex', model: 'chosen-model', effort: 'high' };
  const first = await providers.generate(agent, { ...options, workspace, onSession });
  const second = await providers.generate(agent, { ...options, workspace, onSession, sessionId: first.sessionId, allowWrite: true });
  assert.deepEqual(first, { text: 'Codex 结果', model: 'chosen-model', sessionId: 'codex-thread-fixture', usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 }, modelInfo: {requested:'chosen-model', actual:['chosen-model'], status:'resolved'} });
  assert.equal(second.sessionId, first.sessionId);
  assert.deepEqual(seen, [first.sessionId, first.sessionId]);
  assert.equal(records().find(r=>r.method==='initialize').params.clientInfo.version,VERSION);
  const starts = records().filter(line => ['thread/start', 'thread/resume'].includes(line.method));
  const launches=records().filter(line=>Array.isArray(line.args));
  for(const {args} of launches){
    assert.equal(args.includes('features.prefer_mxc=true'),process.platform==='win32');
    assert.equal(args.includes('--dangerously-bypass-approvals-and-sandbox'),false);
  }
  assert.deepEqual(starts.map(line => [line.method, line.params.sandbox, line.params.approvalPolicy]), [
    ['thread/start', 'read-only', 'never'], ['thread/resume', 'workspace-write', 'never'],
  ]);
  assert.notEqual(starts[0].params.ephemeral, true);
  assert.equal(starts[1].params.threadId, first.sessionId);
  const turns = records().filter(line => line.method === 'turn/start');
  assert.equal(turns.length, 2);
  assert.ok(turns.every(({params})=>params.sandboxPolicy.networkAccess===false));
  assert.deepEqual(turns.map(({ params }) => [params.model, params.effort, params.sandboxPolicy.type]), [
    ['chosen-model', 'high', 'readOnly'], ['chosen-model', 'high', 'workspaceWrite'],
  ]);
  assert.match(turns[1].params.input[0].text, /限定角色[\s\S]*待处理资料 & \|/);
});

test('Codex keeps its ID when a turn fails', async t => {
  const { providers, workspace, seen, onSession } = harness(t, 'codex');
  await assert.rejects(providers.generate({ provider: 'codex', model: 'fail-fixture', effort: 'low' }, { ...options, workspace, onSession }), /fixture request failed/);
  assert.deepEqual(seen, ['codex-thread-fixture']);
  assert.equal(fs.readFileSync(path.join(workspace, 'confirmed-session'), 'utf8'), seen[0]);
});

test('Codex preserves official tool events independently of narrative and ignores unrelated turns',async t=>{
  const {providers,workspace,onSession,records}=harness(t,'codex');const seen=[];
  await providers.generate({provider:'codex',model:'tools-fixture'},{...options,workspace,onSession,webSearch:true,onToolEvent:item=>seen.push(item)});
  assert.deepEqual(seen.map(i=>i.type),['commandExecution','webSearch','fileChange']);
  assert.equal(seen[0].exitCode,0);assert.match(seen[0].aggregatedOutput,/1 test passed/);
  assert.equal(records().find(r=>r.method==='thread/start').params.config.web_search,'live');
});

test('unsupported Gemini client is distinct from login errors',()=>{
  const failure=providerModule.failureInfo(new Error('This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite of products: https://antigravity.google'),'gemini-cli');
  assert.equal(failure.code,'unsupported_client');assert.equal(failure.retryable,false);assert.match(failure.message,/登录/);
});

test('Codex uses reported thread model and retains optional token subsets',async t=>{
  const {providers,workspace,onSession}=harness(t,'codex');
  const r=await providers.generate({provider:'codex',model:'nested-model-fixture'},{...options,workspace,onSession});
  assert.equal(r.model,'resolved-model-fixture');assert.equal(r.usage.totalTokens,7);assert.equal(r.usage.cachedInputTokens,3);assert.equal(r.usage.reasoningTokens,1);
});
test('Codex does not invent actual model metadata when server omits it',async t=>{
  const {providers,workspace,onSession}=harness(t,'codex');
  const r=await providers.generate({provider:'codex',model:'unreported-model-fixture'},{...options,workspace,onSession});
  assert.equal(r.model,null);assert.equal(r.modelInfo.status,'unreported');
});

test('Codex cancels its owned turn and returns the previously recorded ID via the callback', async t => {
  const { providers, workspace, seen, onSession, records } = harness(t, 'codex');
  const cancel = new AbortController();
  await assert.rejects(providers.generate({ provider: 'codex', model: 'stop-fixture', effort: 'low' }, {
    ...options, workspace, onSession, signal: cancel.signal, onProgress: () => cancel.abort(),
  }), /停止|取消/);
  assert.deepEqual(seen, ['codex-thread-fixture']);
  const interrupt = records().find(line => line.method === 'turn/interrupt');
  assert.deepEqual(interrupt?.params, { threadId: 'codex-thread-fixture', turnId: 'turn-fixture' });
});

test('Codex closes promptly if turn/start never replies after the session was recorded', async t => {
  const { providers, workspace, seen, onSession, records } = harness(t, 'codex');
  const controller = new AbortController();
  const running = providers.generate({ provider: 'codex', model: 'pending-turn-fixture', effort: 'low' }, { ...options, workspace, onSession, signal: controller.signal });
  const check = assert.rejects(running, /停止|取消/);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (seen.length && records().some(line => line.method === 'turn/start')) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const startedAt = Date.now();
  controller.abort();
  await check;
  assert.ok(Date.now() - startedAt < 1500);
  assert.deepEqual(seen, ['codex-thread-fixture']);
});

test('Claude uses native authentication, a limited CLI stream and exact UUID resumption', async t => {
  const { providers, workspace, seen, onSession, records } = harness(t, 'claude-cli');
  const catalog = await providers.discover('claude-cli');
  assert.equal(catalog.allowCustomModel, true);
  assert.equal(catalog.catalogSource, 'configured');
  assert.deepEqual(catalog.models.map(model => model.id), ['sonnet', 'opus', 'haiku']);
  const agent = { provider: 'claude-cli', model: 'my-claude-model' };
  const first = await providers.generate(agent, { ...options, workspace, onSession });
  await assert.rejects(providers.generate({ ...agent, model: 'fail-fixture' }, { ...options, workspace, onSession, sessionId: first.sessionId }), /fixture error after session ID/);
  assert.equal(first.text, 'Claude 结果');
  assert.equal(first.model, 'claude-response-model');
  assert.deepEqual(first.usage, { inputTokens: 9, outputTokens: 7, totalTokens: 16, cachedInputTokens: 5 });
  assert.deepEqual(seen, [first.sessionId, first.sessionId]);
  const [start, resume] = records().filter(line => line.args?.includes('--print')).map(line => line.args);
  assert.equal(start[start.indexOf('--session-id') + 1], first.sessionId);
  assert.equal(resume[resume.indexOf('--resume') + 1], first.sessionId);
  assert.equal(start[start.indexOf('--model') + 1], 'my-claude-model');
  assert.equal(start[start.indexOf('--tools') + 1], '');
  assert.ok(start.includes('--safe-mode') && start.includes('--strict-mcp-config'));
  assert.ok(!start.includes('--bare') && !start.includes('--dangerously-skip-permissions'));
  assert.match(records().find(line => line.input).input, /待处理资料 & \| "/);
});

test('Gemini streams only assistant text and supplies a text-only configuration on start and resume', async t => {
  const { providers, workspace, seen, onSession, records } = harness(t, 'gemini-cli');
  const catalog = await providers.discover('gemini-cli');
  assert.equal(catalog.allowCustomModel, true);
  assert.equal(catalog.catalogSource, 'configured');
  assert.match(catalog.message, /实际调用/);
  assert.equal(catalog.account?.authenticated, undefined);
  const agent = { provider: 'gemini-cli', model: 'exact-gemini-identifier' };
  const first = await providers.generate(agent, { ...options, workspace, onSession });
  const second = await providers.generate(agent, { ...options, workspace, onSession, sessionId: first.sessionId });
  assert.equal(first.text, 'Gemini 结果');
  assert.equal(first.sessionId, '9d3056d2-48d8-4308-9f32-2d51e11bf1cf');
  assert.deepEqual(first.usage, { inputTokens: 11, outputTokens: 7, totalTokens: 18 });
  assert.equal(second.sessionId, first.sessionId);
  assert.deepEqual(seen, [first.sessionId, first.sessionId]);
  const calls = records().filter(line => line.args?.includes('--output-format'));
  assert.equal(calls.length, 2);
  for (const { args, settings, policy, cwd, systemOverride, trust } of calls) {
    assert.equal(systemOverride, false);
    assert.notEqual(cwd, workspace);
    assert.ok(path.relative(workspace, cwd).startsWith(`..${path.sep}`));
    assert.deepEqual(trust, { [cwd]: 'TRUST_FOLDER' });
    assert.equal(args[args.indexOf('--model') + 1], agent.model);
    assert.equal(args[args.indexOf('--extensions') + 1], 'none');
    assert.equal(args[args.indexOf('--approval-mode') + 1], 'default');
    assert.match(args[args.indexOf('--allowed-mcp-server-names') + 1], /^workbench-unused-[a-f0-9-]{36}$/);
    assert.deepEqual(settings.tools.core, []);
    assert.equal(settings.hooksConfig.enabled, false);
    assert.equal(settings.experimental.adk.agentSessionNoninteractiveEnabled, false);
    assert.equal(settings.security.auth.selectedType, 'oauth-personal');
    assert.match(policy, /toolName\s*=\s*"\*"[\s\S]*decision\s*=\s*"deny"/);
  }
  assert.equal(calls[0].cwd, calls[1].cwd);
  assert.notEqual(calls[0].args[calls[0].args.indexOf('--allowed-mcp-server-names') + 1], calls[1].args[calls[1].args.indexOf('--allowed-mcp-server-names') + 1]);
  assert.equal(calls[1].args[calls[1].args.indexOf('--resume') + 1], first.sessionId);
});

test('Gemini rejects an unexpected tool event after persisting the session ID', async t => {
  const { providers, workspace, seen, onSession } = harness(t, 'gemini-cli');
  await assert.rejects(providers.generate({ provider: 'gemini-cli', model: 'tool-fixture' }, { ...options, workspace, onSession }), /工具|文本模式/);
  assert.deepEqual(seen, ['9d3056d2-48d8-4308-9f32-2d51e11bf1cf']);
});

test('Gemini refuses to trust workbench runtime folders containing unexpected customization', async t => {
  const { providers, workspace, records, onSession } = harness(t, 'gemini-cli');
  const agent = { provider: 'gemini-cli', model: 'gemini-fixture' };
  await providers.generate(agent, { ...options, workspace, onSession });
  const call = records().find(line => line.args?.includes('--output-format'));
  fs.mkdirSync(path.join(call.cwd, '.gemini', 'hooks'), { recursive: true });
  await assert.rejects(providers.generate(agent, { ...options, workspace, onSession }), /文本模式/);
  assert.equal(records().filter(line => line.input).length, 1);
});

test('Gemini attributes alias output to the model with output tokens in final stats', async t => {
  const { providers, workspace, onSession } = harness(t, 'gemini-cli');
  const output = await providers.generate({ provider: 'gemini-cli', model: 'flash' }, { ...options, workspace, onSession });
  assert.equal(output.model, 'gemini-test-flash');
  assert.deepEqual(output.modelInfo, { requested: 'flash', actual: ['gemini-test-flash'], status: 'resolved' });
});

test('Gemini rejects a concrete model mismatch and retains the native session ID', async t => {
  const { providers, workspace, seen, onSession } = harness(t, 'gemini-cli');
  await assert.rejects(providers.generate({ provider: 'gemini-cli', model: 'mismatch-fixture' }, { ...options, workspace, onSession }), /mismatch-fixture.*gemini-unexpected-model/);
  assert.deepEqual(seen, ['9d3056d2-48d8-4308-9f32-2d51e11bf1cf']);
});

test('Gemini distinguishes multiple output models from unreported per-model statistics', async t => {
  const { providers, workspace, onSession } = harness(t, 'gemini-cli');
  const multiple = await providers.generate({ provider: 'gemini-cli', model: 'auto' }, { ...options, workspace, onSession });
  const unknown = await providers.generate({ provider: 'gemini-cli', model: 'unknown-fixture' }, { ...options, workspace, onSession });
  assert.equal(multiple.model, 'auto');
  assert.deepEqual(multiple.modelInfo, { requested: 'auto', actual: ['gemini-test-pro', 'gemini-test-flash'], status: 'multiple' });
  assert.equal(unknown.model, 'unknown-fixture');
  assert.deepEqual(unknown.modelInfo, { requested: 'unknown-fixture', actual: [], status: 'unreported' });
});

for (const model of ['usage-fail-fixture', 'usage-stop-fixture', 'usage-empty-fixture']) {
  test(`Codex preserves the current turn usage for ${model}`, async t => {
    const {providers, workspace, onSession} = harness(t, 'codex');
    const controller = new AbortController();
    await assert.rejects(providers.generate({provider:'codex', model}, {
      ...options, workspace, onSession, signal:controller.signal,
      onProgress: () => { if (model === 'usage-stop-fixture') controller.abort(); },
    }), error => {
      assert.deepEqual(error.usage, {inputTokens:6, outputTokens:4, totalTokens:10, cachedInputTokens:2});
      return true;
    });
  });
}

test('Claude leaves unreported model and usage unavailable', async t => {
  const {providers, workspace, onSession} = harness(t, 'claude-cli');
  const result = await providers.generate({provider:'claude-cli', model:'unknown-fixture'}, {...options, workspace, onSession});
  assert.equal(result.model, null);
  assert.deepEqual(result.modelInfo, {requested:'unknown-fixture', actual:[], status:'unreported'});
  assert.deepEqual(result.usage, {});
});

test('Claude retains reported assistant usage when the command fails before final usage', async t => {
  const {providers, workspace, onSession} = harness(t, 'claude-cli');
  await assert.rejects(providers.generate({provider:'claude-cli', model:'assistant-usage-fail-fixture'}, {...options, workspace, onSession}), error => {
    assert.match(error.message, /fixture after usage/);
    assert.deepEqual(error.usage, {inputTokens:9, outputTokens:7, totalTokens:16, cachedInputTokens:5});
    return true;
  });
});

test('Gemini CLI leaves missing usage unavailable and preserves usage from a failure result', async t => {
  const {providers, workspace, onSession} = harness(t, 'gemini-cli');
  const result = await providers.generate({provider:'gemini-cli', model:'no-usage-fixture'}, {...options, workspace, onSession});
  assert.deepEqual(result.usage, {});
  await assert.rejects(providers.generate({provider:'gemini-cli', model:'usage-fail-fixture'}, {...options, workspace, onSession}), error => {
    assert.deepEqual(error.usage, {inputTokens:11, outputTokens:7, totalTokens:18});
    return true;
  });
});
