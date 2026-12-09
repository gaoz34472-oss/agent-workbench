import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { VERSION } from './version.mjs';
import { launchCLI, stopOwnedProcess, isolatedEnvironment, tokenUsage } from './cli-runtime.mjs';

const stopped = () => new Error('运行已停止或超时');

export class CodexRPC extends EventEmitter {
  constructor(executable) {
    super();
    this.executable = executable;
    this.pending = new Map();
    this.seq = 0;
  }

  async open({ cwd, env } = {}) {
    // Use the official Windows capability/policy check. Keep managed requirements,
    // per-turn filesystem permissions and network isolation unchanged.
    const platformConfig=process.platform==='win32'?['-c','features.prefer_mxc=true']:[];
    this.proc = launchCLI('codex', this.executable, [...platformConfig,'app-server', '--listen', 'stdio://'], { cwd, env });
    this.stderr = '';
    this.exited = new Promise(resolve => this.proc.once('close', resolve));
    this.proc.stderr.setEncoding('utf8').on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-4000); });
    this.proc.on('error', error => this.fail(new Error(`无法启动 Codex：${error.message}`)));
    this.proc.on('close', () => this.fail(new Error(`Codex 连接已关闭${this.stderr ? '：' + this.stderr.slice(-1500) : ''}`)));
    this.proc.stdin.on('error', error => this.fail(new Error(`Codex 连接已关闭：${error.message}`)));
    this.reader = createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.reader.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.method) {
        if (message.id != null) this.decline(message);
        else this.emit('notification', message);
        return;
      }
      const item = this.pending.get(message?.id);
      if (!item) return;
      clearTimeout(item.timer);
      this.pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message || 'Codex 请求失败'));
      else item.resolve(message.result);
    });
    await this.call('initialize', { clientInfo: { name: 'local_agent_workbench', title: 'Agent Workbench', version: VERSION } });
    this.send({ method: 'initialized', params: {} });
    return this;
  }

  send(payload) { this.proc.stdin.write(JSON.stringify(payload) + '\n'); }

  decline({ id, method }) {
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'applyPatchApproval', 'execCommandApproval'].includes(method)) {
      this.send({ id, result: { decision: method.endsWith('/requestApproval') ? 'decline' : 'denied' } });
    } else if (method === 'item/permissions/requestApproval') {
      this.send({ id, result: { permissions: {}, scope: 'turn' } });
    } else {
      this.send({ id, error: { code: -32601, message: 'Client does not support this server request' } });
    }
  }

  call(method, params = {}, timeout = 45000) {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} 超时`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  fail(error) {
    if (this.failure) return;
    this.failure = error;
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
    this.pending.clear();
    this.emit('closed', error);
  }

  async close() {
    if (!this.proc) return;
    this.reader.close();
    this.proc.stdin.end();
    const timer = setTimeout(() => stopOwnedProcess(this.proc), 900);
    try { await this.exited; } finally { clearTimeout(timer); }
  }
}

export async function discoverCodex(executable) {
  const rpc = new CodexRPC(executable);
  try {
    await rpc.open();
    const account = await rpc.call('account/read', { refreshToken: false });
    if (!account.account && account.requiresOpenaiAuth) throw new Error('尚未登录 Codex。请先在 Codex 应用中登录，或在终端运行 codex login。');
    const models = []; let cursor;
    do {
      const result = await rpc.call('model/list', { limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}) });
      models.push(...(result.data || []).map(m => ({ id: m.model || m.id, name: m.displayName || m.model || m.id, default: !!m.isDefault, efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort || '' })));
      cursor = result.nextCursor;
    } while (cursor && models.length < 1000);
    return { models, account: { type: account.account?.type || 'configured', plan: account.account?.planType || '' }, message: '已读取本机 Codex 登录和模型目录；实际调用仍受账号权限与额度限制。' };
  } finally { await rpc.close(); }
}

export async function runCodex(agent, { system, prompt, signal, workspace, onProgress = () => {}, onToolEvent=()=>{}, webSearch=false, allowWrite = false, sessionId, onSession = () => {}, executable }) {
  if (signal?.aborted) throw stopped();
  const cwd = path.resolve(workspace);
  await fs.promises.mkdir(cwd, { recursive: true });
  if (signal?.aborted) throw stopped();
  const rpc = new CodexRPC(executable);
  const approvalPolicy = 'never';
  const sandbox = allowWrite ? 'workspace-write' : 'read-only';
  const sandboxPolicy = allowWrite
    ? { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }
    : { type: 'readOnly', networkAccess: false };
  const config = { 'features.hooks': false, 'features.plugins': false, 'features.multi_agent': false, 'features.multi_agent_v2': false, web_search: webSearch?'live':'disabled', mcp_servers: {} };
  if (agent.effort) config.model_reasoning_effort = agent.effort;
  const threadOptions = { cwd, model: agent.model, approvalPolicy, sandbox, config };
  const pendingNotifications = [];
  const textByItem = new Map();
  const completedItems = new Set();
  const toolsSeen=new Set();
  function saveTool(item){
    if(!item||!['commandExecution','fileChange','webSearch'].includes(item.type)||toolsSeen.has(item.id))return;
    toolsSeen.add(item.id);onToolEvent(item);
  }
  let threadId, turnId, persistence, final, failure, latestUsage, terminalStatus, aborting;
  const completion = Promise.withResolvers();
  completion.promise.catch(() => {});

  function remember(id) {
    if (typeof id !== 'string' || !id) throw new Error('Codex 没有返回有效线程 ID。');
    if ((sessionId && id !== sessionId) || (threadId && id !== threadId)) throw new Error('Codex 返回了不同的线程 ID，已停止。');
    if (!persistence) {
      threadId = id;
      persistence = Promise.resolve(onSession(id));
      persistence.catch(() => {});
    }
  }

  function processNotification({ method, params = {} }) {
    if (method === 'thread/started' && !sessionId) {
      remember(params.thread?.id);
      return;
    }
    if (params.threadId !== threadId || terminalStatus) return;
    const notificationTurn = params.turnId ?? params.turn?.id;
    if (!notificationTurn) return;
    if (!turnId) { pendingNotifications.push({ method, params }); return; }
    if (notificationTurn !== turnId) return;
    if (method === 'item/started') onProgress('Codex 正在处理任务');
    if (method === 'item/agentMessage/delta' && !completedItems.has(params.itemId)) {
      textByItem.set(params.itemId, (textByItem.get(params.itemId) || '') + params.delta);
    }
    if (method === 'item/completed' && params.item?.type === 'agentMessage') saveMessage(params.item);
    if (method === 'item/completed')saveTool(params.item);
    if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.last) latestUsage = params.tokenUsage.last;
    if (method === 'error' && !params.willRetry) failure = params.error?.message || 'Codex 运行失败';
    if (method === 'turn/completed') {
      terminalStatus = params.turn.status;
      failure ||= params.turn.error?.message;
      for (const item of params.turn.items || []) {
        if (item.type === 'agentMessage') saveMessage(item);
        saveTool(item);
      }
      completion.resolve();
    }
  }

  function saveMessage(item) {
    completedItems.add(item.id);
    if (item.text) textByItem.set(item.id, item.text);
    if (item.phase !== 'commentary') final = textByItem.get(item.id) || final;
  }

  function abort() {
    aborting ||= (async () => {
      if (turnId && !terminalStatus) {
        await rpc.call('turn/interrupt', { threadId, turnId }, 800).catch(() => {});
      }
      completion.reject(stopped());
      rpc.fail(stopped());
    })();
  }

  function reportedUsage() {
    const u = latestUsage;
    return tokenUsage(u?.inputTokens, u?.outputTokens, u?.totalTokens, u?.cachedInputTokens, u?.reasoningOutputTokens);
  }

  rpc.on('notification', message => {
    try { processNotification(message); } catch (error) { rpc.fail(error); }
  });
  rpc.on('closed', completion.reject);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await rpc.open({ cwd, env: isolatedEnvironment('codex') });
    if (signal?.aborted) throw stopped();
    const thread = sessionId
      ? await rpc.call('thread/resume', { threadId: sessionId, excludeTurns: true, ...threadOptions })
      : await rpc.call('thread/start', { ...threadOptions, ephemeral: false });
    remember(thread.thread?.id);
    await persistence;
    if (signal?.aborted) throw stopped();
    const text = `${system}\n\n以下是本次分配的任务与资料：\n${prompt}\n\n只输出本次任务所需的最终成果。不要读取项目工作区以外的文件、账号信息或凭据。不要启动其他 Agent。`;
    const started = await rpc.call('turn/start', {
      threadId, input: [{ type: 'text', text, text_elements: [] }], cwd, approvalPolicy, sandboxPolicy,
      model: agent.model, effort: agent.effort || thread.reasoningEffort || undefined,
    });
    turnId = started.turn?.id;
    if (!turnId) throw new Error('Codex 没有返回有效轮次 ID。');
    for (const notification of pendingNotifications) processNotification(notification);
    if (signal?.aborted) abort();
    await completion.promise;
    if (signal?.aborted) throw stopped();
    if (terminalStatus !== 'completed' || failure) throw new Error(failure || `Codex 轮次未完成（${terminalStatus}）。`);
    const output = (final || (!completedItems.size && Array.from(textByItem.values()).join('')) || '').trim();
    if (!output) throw new Error('Codex 未返回完整结果。');
    const model=thread.model||thread.thread?.model||null;
    return { text: output, usage: reportedUsage(), model, sessionId: threadId };
  } catch (error) {
    const usage = reportedUsage();
    if (Object.keys(usage).length) error.usage = usage;
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    try { await persistence; } finally {
      await aborting;
      await rpc.close();
    }
  }
}
