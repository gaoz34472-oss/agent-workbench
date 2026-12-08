import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const [scenario, log] = process.argv.slice(2);
const usageCases = {
  'usage-cache-read': { inputTokens: 2380, outputTokens: 31, cachedReadTokens: 8178, cachedWriteTokens: 0, thoughtTokens: 0, totalTokens: 10589 },
  'usage-cache-write': { inputTokens: 100, outputTokens: 30, cachedReadTokens: 40, cachedWriteTokens: 20, thoughtTokens: 12, totalTokens: 190 },
  'usage-thoughts': { inputTokens: 10238, outputTokens: 680, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 628, totalTokens: 10918 },
  'usage-ordinary': { inputTokens: 100, outputTokens: 30, cachedInputTokens: 40, reasoningTokens: 12, totalTokens: 130 },
  'usage-null': null,
  'usage-null-optionals': { inputTokens: 100, outputTokens: 30, cachedReadTokens: null, cachedWriteTokens: null, thoughtTokens: null },
  'usage-invalid-optionals': { inputTokens: 100, outputTokens: 30, cachedReadTokens: -5, cachedWriteTokens: '20', thoughtTokens: -1, cachedInputTokens: 40, reasoningTokens: 12 },
  'usage-missing-input': { outputTokens: 30, cachedReadTokens: 40, cachedWriteTokens: 20, thoughtTokens: 12 },
};
const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
const record = value => fs.appendFileSync(log, JSON.stringify(value) + '\n');
const result = (id, value) => send({ id, result: value });
const error = (id, message, code = -32603) => send({ id, error: { code, message } });
let initialized = false, authenticated = scenario !== 'auth', model = 'gemini-official-low', effort = 'low', activePrompt;
const configOptions = () => [
  { id: 'reasoner', category: 'model', type: 'select', name: 'Model', currentValue: model, options: [{ group: 'gemini', name: 'Gemini', options: [{ value: 'gemini-official-low', name: 'Gemini Low' }, { value: 'gemini-official-high', name: 'Gemini High' }, { value: 'gemini-pro-orchestrator', name: 'Orchestrator' }, { value: 'claude-thirdparty', name: 'Claude' }] }] },
  { id: 'thinking-budget', category: 'thought_level', type: 'select', name: 'Thinking level', currentValue: effort, options: model === 'gemini-official-low' ? [{ value: 'low', name: 'Low' }] : [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
];
const session = () => scenario === 'legacy-models' ? { sessionId: 'agy-session', models: { currentModelId: model, availableModels: [{ modelId: 'gemini-official-low', name: 'Gemini Low' }, { modelId: 'gemini-official-high', name: 'Gemini High' }] } } : { sessionId: 'agy-session', configOptions: configOptions() };
const update = value => send({ method: 'session/update', params: { sessionId: 'agy-session', update: value } });
record({ args: process.argv.slice(2), cwd: process.cwd(), pid: process.pid });
const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
reader.on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { process.exit(2); }
  record(message);
  const { method, id, params = {} } = message;
  if (!method) {
    if (id === 900 && message.result?.outcome?.optionId !== 'real-reject-option' && message.result?.outcome?.outcome !== 'cancelled') error(activePrompt, 'permission was not denied');
    else if (id === 900) result(activePrompt, { stopReason: 'end_turn' });
    return;
  }
  if (method === 'initialize') {
    if (params.protocolVersion !== 1 || params.clientInfo?.name !== 'agent-workbench' || Object.keys(params.clientCapabilities || {}).length) return error(id, 'unsafe or dishonest initialize');
    initialized = true;
    if (scenario === 'init-hang') return;
    return result(id, { protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server', version: 'fixture' }, agentCapabilities: scenario === 'no-resume' ? {} : scenario === 'load-only' ? { loadSession: true } : { loadSession: true, sessionCapabilities: { resume: {} } }, authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }] });
  }
  if (!initialized) return error(id, 'initialize first');
  if (method === 'authenticate') {
    if (params.methodId !== 'oauth-personal') return error(id, 'wrong authentication method');
    authenticated = true;
    return result(id, {});
  }
  if (['session/new', 'session/load', 'session/resume'].includes(method)) {
    if (!authenticated) return error(id, 'Authentication required', -32000);
    if (params.cwd !== process.cwd() || !Array.isArray(params.mcpServers) || params.mcpServers.length) return error(id, 'unsafe session parameters');
    if (method !== 'session/new' && params.sessionId !== 'agy-session') return error(id, 'wrong session');
    if (method === 'session/load') update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OLD REPLAY' } });
    return result(id, session());
  }
  if (method === 'session/set_config_option') {
    if (params.configId === 'reasoner' && ['gemini-official-low', 'gemini-official-high'].includes(params.value)) model = params.value;
    else if (params.configId === 'thinking-budget' && ['low', 'high'].includes(params.value)) effort = params.value;
    else return error(id, 'invalid option');
    return result(id, { configOptions: configOptions() });
  }
  if (method === 'session/set_model') {
    model = params.modelId;
    return result(id, {});
  }
  if (method === 'session/cancel') {
    if (activePrompt) result(activePrompt, { stopReason: 'cancelled' });
    return;
  }
  if (method === 'session/prompt') {
    activePrompt = id;
    if (!fs.existsSync(path.join(process.cwd(), 'persisted-session'))) return error(id, 'prompt sent before session persistence');
    if (scenario === 'exit') return process.exit(7);
    if (scenario === 'malformed') return process.stdout.write('not-json\n');
    update({ sessionUpdate: 'usage_update', used: 21, size: 1000, cost: { amount: 0.25, currency: 'credits' } });
    update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'do not expose reasoning' } });
    send({ method: 'session/update', params: { sessionId: 'other-session', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'wrong-session' } } } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '甲' } });
    if (scenario === 'hang') return;
    if (scenario === 'error') return error(id, 'fixture turn failed');
    if (scenario === 'tool') return update({ sessionUpdate: 'tool_call', toolCallId: 'tool-1', title: 'run command', kind: 'execute', status: 'in_progress' });
    if (scenario === 'permission') return send({ id: 900, method: 'session/request_permission', params: { sessionId: 'agy-session', toolCall: { toolCallId: 'tool-1' }, options: [{ kind: 'allow_always', optionId: 'bad-allow', name: 'Allow' }, { kind: 'reject_once', optionId: 'real-reject-option', name: 'Reject' }] } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '乙' } });
    return result(id, { stopReason: scenario === 'incomplete' ? 'max_tokens' : 'end_turn', ...(Object.hasOwn(usageCases, scenario) ? { usage: usageCases[scenario] } : {}) });
  }
  error(id, 'unsupported fixture method: ' + method, -32601);
});
reader.on('close', () => process.exit(0));
