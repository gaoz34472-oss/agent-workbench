import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { VERSION } from './version.mjs';
import { isolatedEnvironment, stopOwnedProcess, tokenUsage } from './cli-runtime.mjs';

const stopped = () => Object.assign(new Error('Antigravity 运行已停止或取消。'), { code: 'cancelled' });
const nonempty = value => typeof value === 'string' && value.length > 0;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function rpcError(value) {
  const error = new Error(value?.message || 'Antigravity 请求失败。');
  error.rpcCode = value?.code;
  if (value?.code === -32000 && /auth|登录/i.test(error.message)) error.code = 'auth_required';
  return error;
}

// Owns one vendor subprocess. Object args are complete launch arguments; a string
// executable uses the ordinary `agy acp` invocation. Never invoke a shell wrapper.
export class AntigravityRPC extends EventEmitter {
  constructor(executable, { timeoutMs = 45000 } = {}) {
    super();
    this.executable = executable;
    this.timeoutMs = timeoutMs;
    this.pending = new Map();
    this.seq = 0;
  }

  async open({ cwd, env, signal } = {}) {
    if (signal?.aborted) throw stopped();
    if (this.proc) throw new Error('Antigravity 连接已经启动。');
    const launch = typeof this.executable === 'object' ? this.executable : { command: this.executable || 'agy', args: ['acp'] };
    if (!nonempty(launch?.command) || /\.(?:bat|cmd)$/i.test(launch.command)) throw new Error('请指定官方 Antigravity 可执行文件。');
    this.signal = signal;
    this.abort = () => { this.fail(stopped()); stopOwnedProcess(this.proc); };
    this.stderr = '';
    this.proc = spawn(launch.command, launch.args || [], { cwd, env: { ...isolatedEnvironment('gemini-cli'), ...env, ...launch.env }, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.exited = new Promise(resolve => this.proc.once('close', () => { this.didExit = true; resolve(); }));
    this.proc.stderr.setEncoding('utf8').on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-4000); });
    this.proc.on('error', error => this.fail(new Error(`无法启动 Antigravity：${error.code || error.message}`)));
    this.proc.on('close', (code, reason) => this.fail(new Error(`Antigravity 连接已关闭（${code ?? reason ?? 'unknown'}）。${this.stderr ? ' ' + this.stderr.slice(-1500) : ''}`)));
    this.proc.stdin.on('error', error => this.fail(new Error(`Antigravity 连接写入失败：${error.code || error.message}`)));
    this.reader = createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.reader.on('line', line => {
      if (!line.trim() || this.failure) return;
      try {
        const message = JSON.parse(line);
        if (message?.jsonrpc !== '2.0') throw new Error('Antigravity 返回了无效 JSON-RPC 协议。');
        if (message.method) {
          if (message.id != null) this.decline(message);
          else this.emit('notification', message);
          return;
        }
        const pending = this.pending.get(message.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        if (message.error) pending.reject(rpcError(message.error));
        else if (Object.hasOwn(message, 'result')) pending.resolve(message.result);
        else pending.reject(new Error('Antigravity 返回了无效的协议响应。'));
      } catch (error) {
        this.fail(error instanceof SyntaxError ? new Error('Antigravity 返回了无效的 JSON 协议。') : error);
      }
    });
    signal?.addEventListener('abort', this.abort, { once: true });
    if (signal?.aborted) this.abort();
    this.initialization = await this.call('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'agent-workbench', title: 'Agent Workbench', version: VERSION } });
    if (this.initialization?.protocolVersion !== 1) {
      const error = new Error('Antigravity 未协商支持的 ACP 协议版本。');
      this.fail(error);
      throw error;
    }
    return this;
  }

  send(message) {
    if (this.failure) throw this.failure;
    if (!this.proc?.stdin.writable || this.proc.stdin.destroyed) throw new Error('Antigravity 连接已关闭。');
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n', error => {
      if (error) this.fail(new Error(`Antigravity 连接写入失败：${error.code || error.message}`));
    });
  }

  notify(method, params = {}) { this.send({ method, params }); }

  decline({ id, method, params }) {
    if (method === 'session/request_permission') {
      const reject = params?.options?.find(option => option.kind === 'reject_once' && nonempty(option.optionId));
      this.send({ id, result: { outcome: reject ? { outcome: 'selected', optionId: reject.optionId } : { outcome: 'cancelled' } } });
      this.emit('permissionDenied', params);
    } else {
      this.send({ id, error: { code: -32601, message: 'Agent Workbench does not provide filesystem, terminal, or other client tools.' } });
    }
  }

  call(method, params = {}, timeout = this.timeoutMs) {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.fail(Object.assign(new Error(`Antigravity ${method} 超时。`), { code: 'timeout' }));
        stopOwnedProcess(this.proc);
      }, Number.isFinite(timeout) && timeout > 0 ? timeout : this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (error) { this.fail(error); }
    });
  }

  async authenticate(methodId = 'oauth-personal', timeout = 300000) {
    const method = this.initialization?.authMethods?.find(item => item.id === methodId);
    if (!method || (method.type && method.type !== 'agent')) throw new Error('Antigravity 未提供此协议登录方法。');
    return this.call('authenticate', { methodId }, timeout);
  }

  fail(error) {
    if (this.failure) return;
    this.failure = error;
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
    this.pending.clear();
    this.emit('closed', error);
  }

  async close() {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      this.signal?.removeEventListener('abort', this.abort);
      if (!this.proc) return;
      this.fail(new Error('Antigravity 连接已关闭。'));
      this.reader?.close();
      this.proc.stdin.end();
      if (this.didExit) return;
      await Promise.race([this.exited, delay(150)]);
      if (!this.didExit) stopOwnedProcess(this.proc);
      await Promise.race([this.exited, delay(1800)]);
      if (!this.didExit) {
        this.proc.kill('SIGKILL');
        this.proc.stdout.destroy();
        this.proc.stderr.destroy();
        this.proc.stdin.destroy();
        this.proc.unref();
      }
    })();
    return this.closing;
  }
}

const values = option => (option?.options || []).flatMap(item => Array.isArray(item.options) ? item.options : [item]).filter(item => nonempty(item.value));
function selector(session, category) {
  return session?.configOptions?.find(option => option.type === 'select' && (option.category === category || (category === 'model' && option.id === 'model')));
}
function catalogOf(session) {
  const model = selector(session, 'model'), thinking = selector(session, 'thought_level');
  const choices = model ? values(model).map(item => ({ id: item.value, name: item.name || item.value, default: item.value === model.currentValue })) : (session?.models?.availableModels || []).filter(item => nonempty(item.modelId)).map(item => ({ id: item.modelId, name: item.name || item.modelId, default: item.modelId === session.models.currentModelId }));
  return choices.filter(item => item.id.startsWith('gemini-') && !/orchestrator/i.test(item.id)).map(item => ({ ...item, efforts: thinking ? values(thinking).map(value => value.value) : [], defaultEffort: thinking?.currentValue || '' }));
}
function modelOf(session) { return selector(session, 'model')?.currentValue || session?.models?.currentModelId || null; }

function reportedUsage(update = {}) {
  if (!update || typeof update !== 'object') return {};
  const count = value => Number.isFinite(value) && value >= 0;
  // ACP end-turn usage remains a draft with provider-specific accounting:
  // https://agentclientprotocol.com/rfds/end-turn-token-usage
  // Captured Antigravity 1.5.26 totals exclude cache reads from inputTokens and
  // include thoughtTokens in outputTokens. Treat its separate cache-write count
  // as input too (captured writes were zero). Cache reads and reasoning remain
  // subsets in Workbench; never add either to the reported total again.
  const input = count(update.inputTokens)
    ? update.inputTokens + (count(update.cachedReadTokens) ? update.cachedReadTokens : 0)
      + (count(update.cachedWriteTokens) ? update.cachedWriteTokens : 0)
    : update.inputTokens;
  const cached = count(update.cachedReadTokens) ? update.cachedReadTokens : update.cachedInputTokens;
  const reasoning = count(update.thoughtTokens) ? update.thoughtTokens : update.reasoningTokens;
  const usage = tokenUsage(input, update.outputTokens, update.totalTokens, cached, reasoning);
  if (Number.isFinite(update.used) && update.used >= 0) usage.contextUsedTokens = update.used;
  if (Number.isFinite(update.size) && update.size >= 0) usage.contextSizeTokens = update.size;
  if (Number.isFinite(update.cost?.amount) && nonempty(update.cost?.currency)) usage.cost = { amount: update.cost.amount, currency: update.cost.currency };
  return usage;
}

export async function discoverAntigravity(executable) {
  const temporary = executable?.workspace ? null : await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workbench-agy-discovery-'));
  const cwd = path.resolve(executable?.workspace || temporary);
  const rpc = new AntigravityRPC(executable);
  try {
    await fs.promises.mkdir(cwd, { recursive: true });
    await rpc.open({ cwd });
    let session = await rpc.call('session/new', { cwd, mcpServers: [] });
    if (!nonempty(session?.sessionId)) throw new Error('Antigravity 未返回有效会话 ID。');
    const models = catalogOf(session);
    if (!models.length) throw new Error('Antigravity 没有返回当前账号的模型目录。');
    // Thinking options are model-dependent. Query each ordinary Gemini selector
    // without generating a response, rather than copying one model's choices.
    for (const model of models) {
      const selected = selector(session, 'model');
      if (!selected) continue;
      const response = await rpc.call('session/set_config_option', { sessionId: session.sessionId, configId: selected.id, value: model.id });
      session = { ...session, ...response };
      if (modelOf(session) !== model.id) throw new Error('Antigravity 没有确认模型目录选择。');
      const thinking = selector(session, 'thought_level');
      model.efforts = thinking ? values(thinking).map(item => item.value) : [];
      model.defaultEffort = thinking?.currentValue || '';
    }
    return { models, account: { type: 'antigravity', authenticated: true, plan: session._meta?.antigravity?.tier?.name || '' }, catalogSource: 'antigravity-acp', allowCustomModel: false, message: '已读取 Antigravity 当前账号的普通 Gemini 模型；暂不开放 Orchestrator 和第三方模型。协作期间拒绝工具批准请求，实际调用仍受账号权限与额度限制。' };
  } finally {
    await rpc.close();
    if (temporary) await fs.promises.rm(temporary, { recursive: true, force: true });
  }
}

export async function runAntigravity(agent, { system = '', prompt = '', workspace, signal, onProgress = () => {}, onSession = () => {}, sessionId, executable, timeoutMs = 600000 } = {}) {
  if (signal?.aborted) throw stopped();
  const cwdValue = executable?.workspace || workspace;
  if (!nonempty(cwdValue)) throw new Error('Antigravity 需要独立的协作工作目录。');
  const cwd = path.resolve(cwdValue);
  await fs.promises.mkdir(cwd, { recursive: true });
  const rpc = new AntigravityRPC(executable);
  let id, text = '', usage = {}, active = false, currentModel = null, session;
  const cancel = () => {
    if (id && active && !rpc.failure) {
      try { rpc.notify('session/cancel', { sessionId: id }); } catch {}
    }
  };
  const abort = () => { cancel(); rpc.fail(stopped()); };
  rpc.on('notification', message => {
    const { method, params = {} } = message;
    if (method !== 'session/update' || params.sessionId !== id || !active) return;
    const update = params.update || {};
    if (update.sessionUpdate === 'usage_update') usage = { ...usage, ...reportedUsage(update) };
    if (update.sessionUpdate === 'config_option_update') {
      const updated = { ...session, configOptions: update.configOptions };
      const actual = modelOf(updated);
      if (actual && actual !== agent.model) { cancel(); rpc.fail(new Error(`Antigravity 实际模型已更改为 ${actual}，与指定模型 ${agent.model} 不一致。`)); }
      else { session = updated; currentModel = actual || currentModel; }
    }
    if (['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) {
      cancel();
      rpc.fail(new Error('Antigravity 返回了工具调用，已停止本次文字协作；未将其报告为已完成的工作。'));
      return;
    }
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
      text += update.content.text || '';
      onProgress(update.content.text || 'Antigravity 正在处理任务');
    }
  });
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) throw stopped();
    await rpc.open({ cwd });
    if (signal?.aborted) throw stopped();
    let method = 'session/new';
    if (sessionId) {
      const capabilities = rpc.initialization?.agentCapabilities;
      if (capabilities?.sessionCapabilities?.resume != null && capabilities.sessionCapabilities.resume !== false) method = 'session/resume';
      else if (capabilities?.loadSession === true) method = 'session/load';
      else throw new Error('Antigravity 未声明会话恢复能力，不能恢复原会话。');
    }
    session = await rpc.call(method, { cwd, mcpServers: [], ...(sessionId ? { sessionId } : {}) });
    id = session?.sessionId || (method !== 'session/new' ? sessionId : undefined);
    if (!nonempty(id) || (sessionId && id !== sessionId)) throw new Error('Antigravity 未返回一致的有效会话 ID。');
    await onSession(id);
    if (signal?.aborted) throw stopped();
    if (!catalogOf(session).some(item => item.id === agent.model)) throw new Error(`指定模型 ${agent.model || '(空)'} 不在 Antigravity 当前可用目录中。`);
    const model = selector(session, 'model');
    if (model) {
      const selected = await rpc.call('session/set_config_option', { sessionId: id, configId: model.id, value: agent.model });
      session = { ...session, ...selected };
      if (modelOf(session) !== agent.model) throw new Error('Antigravity 没有确认指定模型。');
    } else {
      await rpc.call('session/set_model', { sessionId: id, modelId: agent.model });
      session.models = { ...session.models, currentModelId: agent.model };
    }
    if (agent.effort) {
      const thinking = selector(session, 'thought_level');
      if (!thinking || !values(thinking).some(item => item.value === agent.effort)) throw new Error(`Antigravity 当前模型不支持思考级别 ${agent.effort}。`);
      const selected = await rpc.call('session/set_config_option', { sessionId: id, configId: thinking.id, value: agent.effort });
      session = { ...session, ...selected };
      if (selector(session, 'thought_level')?.currentValue !== agent.effort) throw new Error('Antigravity 没有确认指定思考级别。');
    }
    currentModel = modelOf(session);
    if (signal?.aborted) throw stopped();
    active = true;
    const content = `${system}\n\n以下是本次分配的任务与资料：\n${prompt}\n\n只根据以上资料输出本次文字成果。不要调用工具、读取文件或凭据、运行命令、联网、创建其他 Agent 或修改任何内容。`;
    const completed = await rpc.call('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: content }] }, timeoutMs);
    active = false;
    if (signal?.aborted) throw stopped();
    usage = { ...usage, ...reportedUsage(completed?.usage) };
    if (completed?.stopReason !== 'end_turn') throw new Error(`Antigravity 轮次未完成（${completed?.stopReason || 'unknown'}）。`);
    if (!text.trim()) throw new Error('Antigravity 未返回完整结果。');
    return { text: text.trim(), usage, model: currentModel, sessionId: id };
  } catch (error) {
    cancel();
    if (id) error.sessionId = id;
    if (text) error.partialText = text;
    if (Object.keys(usage).length) error.usage = usage;
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    await rpc.close();
  }
}
