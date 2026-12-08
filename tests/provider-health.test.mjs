import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as providers from '../lib/providers.mjs';

const key = 'fixture-key-should-be-private';
const options = { system: '系统指令', prompt: '用户资料' };
const agent = (provider, model) => ({ provider, model });
const json = (data, status = 200, headers) => Response.json(data, { status, headers });
const geminiModel = id => ({name: 'models/' + id, supportedGenerationMethods: ['generateContent']});
const candidate = finishReason => ({finishReason, content: {parts: [{text: '完成'}]}});
const deepseekOutput = { choices: [{ finish_reason: 'stop', message: { content: '完成' } }] };

function harness(t, fetcher) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-health-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateFile = path.join(dir, 'health.json');
  return {stateFile, open: () => new providers.Providers({get: async () => key}, {stateFile, fetcher})};
}

test('Gemini billing failure is provider-wide and survives discovery and restart', async t => {
  let calls = 0;
  const { open, stateFile } = harness(t, async (_url, request) => {
    if (request.method === 'GET') return json({models: [geminiModel('gemini-flash')]});
    calls++;
    return json({error: {message: '余额不足 ' + key, actionUrl: 'https://wrong.invalid'}}, 402);
  });
  const p = open();
  assert.equal(p.getHealth('gemini').state, 'unverified');
  await p.discover('gemini');
  assert.equal(p.getHealth('gemini').state, 'catalog_ready');
  await assert.rejects(p.probe(agent('gemini', 'gemini-flash'), options), error => {
    const failure = providers.failureInfo(error, 'gemini');
    assert.equal(failure.code, 'billing');
    assert.equal(failure.httpStatus, 402);
    assert.equal(failure.retryable, false);
    assert.ok(failure.actionUrl);
    assert.doesNotMatch(JSON.stringify(failure), /wrong.invalid|fixture-key/);
    return true;
  });
  assert.equal(calls, 1);
  const restarted = open();
  await restarted.discover('gemini');
  const health = restarted.getHealth('gemini');
  assert.equal(health.state, 'blocked');
  assert.equal(health.models['gemini-flash'].lastError.code, 'billing');
  assert.equal(health.lastError.code, 'billing');
  assert.ok(health.catalogCheckedAt);
  assert.doesNotMatch(fs.readFileSync(stateFile, 'utf8'), /fixture-key|wrong.invalid/);
  restarted.clearHealth('gemini');
  assert.deepEqual(open().getHealth('gemini'), {state: 'unverified', models: {}});
});

test('model permission and not-found failures preserve another model’s established readiness', async t => {
  const { open } = harness(t, async (_url, request) => {
    const {model} = JSON.parse(request.body);
    return model === 'available' ? json({...deepseekOutput, model}) : json({}, model === 'forbidden' ? 403 : 404);
  });
  const p = open();
  await p.generate(agent('deepseek', 'available'), options);
  for (const model of ['forbidden', 'absent']) await assert.rejects(p.generate(agent('deepseek', model), options));
  const health = open().getHealth('deepseek');
  assert.equal(health.state, 'ready');
  assert.equal(health.lastError, undefined);
  assert.equal(health.lastModel, 'available');
  assert.ok(health.models.available.lastSuccessAt);
  assert.equal(health.models.forbidden.lastError.code, 'permission');
  assert.equal(health.models.absent.lastError.code, 'model');
});

test('explicit API throttling and unavailable responses stay structured without internal retry', async t => {
  const statuses = [429, 503];
  const { open } = harness(t, async () => json({}, statuses.shift(), {'Retry-After': '2'}));
  const p = open();
  for (const [status, code] of [[429, 'rate_limit'], [503, 'unavailable']]) {
    await assert.rejects(p.generate(agent('deepseek', 'fixture'), options), error => {
      assert.deepEqual(Object.fromEntries(Object.entries(providers.failureInfo(error, 'deepseek')).filter(([key]) => ['httpStatus', 'code', 'retryable', 'retryAfterMs'].includes(key))),
        {httpStatus: status, code, retryable: true, retryAfterMs: 2000});
      return true;
    });
  }
  assert.deepEqual(statuses, []);
  assert.equal(providers.failureInfo(new Error('unstructured HTTP 503'), 'codex').retryable, false);
});

test('Gemini filters specialist models and uses Gemma-compatible text with response identity and usage', async t => {
  let body;
  const models = ['gemini-2.5-flash', 'gemma-3-27b-it', 'gemini-flash-image-preview',
    'gemini-flash-native-audio-dialog', 'lyria-realtime-exp', 'deep-research-pro-preview', 'gemini-computer-use-preview',
    'nano-banana-pro-preview', 'gemini-nano-banana-2.1', 'gemini-3.5-transcribe',
    'antigravity-preview-05-2026', 'antigravity-latest'];
  const { open } = harness(t, async (_url, request) => {
    if (request.method === 'GET') return json({models: models.map(geminiModel)});
    body = JSON.parse(request.body);
    return json({candidates: [candidate('STOP')], modelVersion: 'gemma-version',
      usageMetadata: {promptTokenCount: 20, candidatesTokenCount: 5, thoughtsTokenCount: 3, totalTokenCount: 28, cachedContentTokenCount: 4}});
  });
  const p = open();
  const catalog = await p.discover('gemini');
  assert.deepEqual(catalog.models.map(model => model.id), models.slice(0, 2));
  assert.equal(catalog.excludedCount, 10);
  assert.deepEqual(catalog.excludedReasons, {image_or_video:3, audio:2, music:1, research:1, agent:3});
  const result = await p.generate(agent('gemini', models[1]), options);
  assert.equal(body.systemInstruction, undefined);
  assert.match(body.contents[0].parts.map(part => part.text).join('\n'), /系统指令[\s\S]*用户资料/);
  assert.equal(result.model, 'gemma-version');
  assert.deepEqual(result.modelInfo, {requested: models[1], actual: ['gemma-version'], status: 'resolved'});
  assert.deepEqual(result.usage, {inputTokens: 20, outputTokens: 8, totalTokens: 28, cachedInputTokens: 4, reasoningTokens: 3});
});

test('absent identity and optional usage remain unreported, and truncation retains usage', async t => {
  const responses = [
    { ...deepseekOutput, usage: {prompt_tokens: 4, completion_tokens: 2, total_tokens: 6}},
    {model: 'version', choices: [{finish_reason: 'length', message: {content: 'partial'}}],
      usage: {prompt_tokens: 12, completion_tokens: 10, total_tokens: 22, prompt_cache_hit_tokens: 0, completion_tokens_details: {reasoning_tokens: 4}}},
  ];
  const { open } = harness(t, async () => json(responses.shift()));
  const p = open();
  const result = await p.generate(agent('deepseek', 'selected'), options);
  assert.equal(result.model, null);
  assert.deepEqual(result.modelInfo, {requested: 'selected', actual: [], status: 'unreported'});
  assert.deepEqual(result.usage, {inputTokens: 4, outputTokens: 2, totalTokens: 6});
  await assert.rejects(p.generate(agent('deepseek', 'selected'), options), error => {
    assert.equal(providers.failureInfo(error, 'deepseek').code, 'invalid_response');
    assert.deepEqual(error.usage, {inputTokens: 12, outputTokens: 10, totalTokens: 22, cachedInputTokens: 0, reasoningTokens: 4});
    return true;
  });
  assert.ok(open().getHealth('deepseek').models.selected.lastSuccessAt);
});
