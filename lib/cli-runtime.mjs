import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const specifications = {
  codex: { name: 'Codex', bin: 'codex', variable: 'CODEX_BIN', packageName: '@openai/codex', install: '安装官方 Codex CLI，再运行 codex login' },
  'claude-cli': { name: 'Claude Code', bin: 'claude', variable: 'CLAUDE_BIN', packageName: '@anthropic-ai/claude-code', install: '安装或更新官方 Claude Code，再运行 claude auth login', aliases: ['sonnet', 'opus', 'haiku'], flags: ['--safe-mode', '--restricted', '--tools', '--strict-mcp-config', '--settings', '--session-id', '--resume', '--disable-slash-commands'] },
  'gemini-cli': { name: 'Gemini CLI', bin: 'gemini', variable: 'GEMINI_BIN', packageName: '@google/gemini-cli', install: '安装或更新官方 Gemini CLI，在终端运行 gemini 并选择 Google 账号登录', aliases: ['auto', 'pro', 'flash', 'flash-lite'], flags: ['--extensions', '--allowed-mcp-server-names', '--approval-mode', '--policy', '--resume', '--output-format'] },
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const stopped = () => new Error('运行已停止或超时');

const isTokenCount = value => Number.isFinite(value) && value >= 0;

export function tokenUsage(inputTokens, outputTokens, totalTokens, cachedInputTokens, reasoningTokens) {
  const sum = isTokenCount(inputTokens) && isTokenCount(outputTokens) ? inputTokens + outputTokens : undefined;
  return Object.fromEntries(Object.entries({
    inputTokens, outputTokens, totalTokens: isTokenCount(totalTokens) ? totalTokens : sum, cachedInputTokens, reasoningTokens,
  }).filter(([, value]) => isTokenCount(value)));
}

function isFile(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() || false;
}

function findWindowsExecutable(binary) {
  const hasPath = path.isAbsolute(binary) || /[\\/]/.test(binary);
  const dirs = hasPath ? [path.dirname(path.resolve(binary))] : (process.env.PATH || '').split(path.delimiter);
  const name = hasPath ? path.basename(binary) : binary;
  const names = path.extname(name) ? [name] : [`${name}.exe`, `${name}.com`, `${name}.cmd`, `${name}.bat`];
  for (const rawDir of dirs) {
    const dir = rawDir.trim().replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    for (const candidate of names) {
      const file = path.join(dir, candidate);
      if (isFile(file)) return file;
    }
  }
}

function resolveNpmEntry(shim, spec) {
  const packageRoot = path.join(path.dirname(shim), 'node_modules', spec.packageName);
  const manifest = path.join(packageRoot, 'package.json');
  if (isFile(manifest)) {
    const metadata = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    const bin = typeof metadata.bin === 'string' ? metadata.bin : metadata.bin?.[spec.bin];
    if (metadata.name === spec.packageName && typeof bin === 'string') {
      const entry = path.resolve(packageRoot, bin);
      const relative = path.relative(packageRoot, entry);
      if (relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) && isFile(entry)) {
        if (/\.(?:js|mjs|cjs)$/i.test(entry)) return { command: process.execPath, args: [entry] };
        if (/\.exe$/i.test(entry)) return { command: entry, args: [] };
      }
    }
  }
  throw new Error(`无法安全启动 ${spec.name} 的 Windows 命令包装。请使用官方可执行文件或通过 ${spec.variable} 指定其路径。`);
}

function resolveCLI(provider, executable) {
  if (executable && typeof executable === 'object') return executable;
  const spec = specifications[provider];
  const binary = executable || process.env[spec.variable] || (provider === 'gemini-cli' && process.env.GEMINI_CLI_BIN) || spec.bin;
  if (process.platform !== 'win32') return { command: binary, args: [] };
  const file = findWindowsExecutable(binary);
  if (!file) throw new Error(`找不到 ${spec.name}。请${spec.install}，并确保 ${spec.bin} 在 PATH 中。`);
  if (/\.(?:cmd|bat)$/i.test(file)) return resolveNpmEntry(file, spec);
  if (!/\.(?:exe|com)$/i.test(file)) throw new Error(`请通过 ${spec.variable} 指定官方 ${spec.name} 可执行文件。`);
  return { command: file, args: [] };
}

export function launchCLI(provider, executable, args, { cwd, env } = {}) {
  const launch = resolveCLI(provider, executable);
  return spawn(launch.command, [...(launch.args || []), ...args], { cwd, env:{...(env||process.env),...(launch.env||{})}, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
}

export function stopOwnedProcess(proc) {
  if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => proc.kill());
    killer.on('close', code => { if (code && proc.exitCode === null && proc.signalCode === null) proc.kill(); });
  } else {
    proc.kill('SIGTERM');
    const timer = setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL'); }, 1500);
    timer.unref();
    proc.once('close', () => clearTimeout(timer));
  }
}

export function isolatedEnvironment(provider) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/API_KEY|ACCESS_TOKEN|SECRET|(?:^|_)AUTH_TOKEN|^(?:NODE_OPTIONS|NODE_PATH|CLAUDE_CODE_SIMPLE|CLAUDE_CODE_OAUTH_TOKEN|GEMINI_CLI_TRUST_WORKSPACE)$/i.test(key)) delete env[key];
    if (provider === 'claude-cli' && /^ANTHROPIC_(?:BASE_URL|CUSTOM_HEADERS)|^CLAUDE_CODE_USE_/i.test(key)) delete env[key];
    if (provider === 'gemini-cli' && /^(?:GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_GENAI_USE_VERTEXAI|GOOGLE_GEMINI_BASE_URL|GEMINI_CLI_AUTH_OVERRIDE|GEMINI_CLI_USE_COMPUTE_ADC|GEMINI_CLI_CUSTOM_HEADERS|GEMINI_CLI_IDE_.*|GEMINI_FOLDER_TRUST|CLOUD_SHELL|GEMINI_SANDBOX|GEMINI_SYSTEM_MD)$/i.test(key)) delete env[key];
  }
  return env;
}

function readCommand(provider, executable, args, { cwd, env = isolatedEnvironment(provider), signal } = {}) {
  if (signal?.aborted) return Promise.reject(stopped());
  const proc = launchCLI(provider, executable, args, { cwd, env });
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = '', timedOut = false;
    const abort = () => stopOwnedProcess(proc);
    const timer = setTimeout(() => { timedOut = true; abort(); }, 15000);
    const clean = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    proc.stdin.on('error', () => {});
    proc.stdin.end();
    proc.stdout.setEncoding('utf8').on('data', chunk => { stdout = (stdout + chunk).slice(-64000); });
    proc.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    proc.once('error', error => {
      clean();
      const spec = specifications[provider];
      reject(new Error(`无法启动 ${spec.name}。请${spec.install}。${error.code || ''}`));
    });
    proc.once('close', code => {
      clean();
      if (signal?.aborted) reject(stopped());
      else if (timedOut) reject(new Error(`${specifications[provider].name} 启动检查超时。`));
      else resolve({ code, stdout, stderr });
    });
  });
}

const claudeManagedError = () => new Error('此 Claude Code 环境可能受组织管理，工作台无法确认所有托管钩子已关闭。请使用无托管配置的个人 Claude 订阅登录。');

async function checkClaudeManagement() {
  const dir = process.platform === 'win32' ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode')
    : process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code';
  for (const file of ['managed-settings.json', 'managed-settings.d', 'managed-mcp.json']) {
    if (fs.lstatSync(path.join(dir, file), { throwIfNoEntry: false })) throw claudeManagedError();
  }
  if (process.platform !== 'win32') return;
  const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  for (const hive of ['HKLM', 'HKCU']) {
    const result = await new Promise((resolve, reject) => {
      const proc = spawn(reg, ['query', `${hive}\\SOFTWARE\\Policies\\ClaudeCode`, '/v', 'Settings'], { windowsHide: true, stdio: 'ignore' });
      proc.once('error', reject);
      proc.once('close', resolve);
    });
    if (result !== 1) throw claudeManagedError();
  }
}

function geminiSystemDir() {
  if (process.platform === 'win32') return 'C:\\ProgramData\\gemini-cli';
  return process.platform === 'darwin' ? '/Library/Application Support/GeminiCli' : '/etc/gemini-cli';
}

export function checkGeminiSystemScope() {
  if (process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH || fs.lstatSync(path.join(geminiSystemDir(), 'settings.json'), { throwIfNoEntry: false })) {
    throw new Error('检测到 Gemini CLI 的系统级设置。工作台无法在保留这些设置的同时确认文本模式，已停止。');
  }
}

async function verifyTextCLI(provider, executable, { cwd, env, signal, readVersion = false } = {}) {
  const spec = specifications[provider];
  if (provider === 'gemini-cli') checkGeminiSystemScope();
  if (provider === 'claude-cli') await checkClaudeManagement();
  const help = await readCommand(provider, executable, ['--help'], { cwd, env, signal });
  if (help.code !== 0 || !spec.flags.every(flag => help.stdout.includes(flag))) {
    throw new Error(`${spec.name} 版本不支持工作台所需的文本模式。请${spec.install}。`);
  }
  let version;
  if (readVersion || provider === 'gemini-cli') {
    const output = await readCommand(provider, executable, ['--version'], { cwd, env, signal });
    version = output.stdout.match(/\b\d+\.\d+\.\d+(?:[-+][\w.-]+)?\b/)?.[0];
    if (output.code !== 0 || !version) throw new Error(`无法确认 ${spec.name} 版本。请${spec.install}。`);
    const [major, minor] = version.split('.').map(Number);
    if (provider === 'gemini-cli' && major === 0 && minor < 71) throw new Error('Gemini CLI 文本模式需要 0.71.0 或更新版本。');
  }
  let account;
  if (provider === 'claude-cli') {
    const response = await readCommand(provider, executable, ['auth', 'status'], { signal });
    let auth;
    try { auth = JSON.parse(response.stdout); } catch {}
    if (response.code !== 0 || auth?.loggedIn !== true || auth.authMethod !== 'claude.ai') {
      throw new Error('无法确认 Claude Code 的本机 Claude 订阅登录。请在终端运行 claude auth login，然后重试。');
    }
    const plan = String(auth.subscriptionType || '').toLowerCase();
    if (!['free', 'pro', 'max', 'ultra'].includes(plan)) throw claudeManagedError();
    account = { type: 'claude.ai', plan, authenticated: true };
  }
  return { version, account };
}

export async function discoverTextCLI(provider, executable) {
  const { version, account } = await verifyTextCLI(provider, executable, { readVersion: true });
  const spec = specifications[provider];
  const prefix = account ? `已检测到 ${spec.name} ${version} 的本机订阅登录` : `已检测到 ${spec.name} ${version}；登录状态需通过实际调用确认`;
  return {
    models: spec.aliases.map(id => ({ id, name: id, efforts: [] })),
    allowCustomModel: true, catalogSource: 'configured', version, ...(account ? { account } : {}),
    message: `${prefix}。列表是官方配置示例，可手动输入模型 ID。账号是否可用该模型需通过实际调用验证。`,
  };
}

function parseLine(line) {
  try { return JSON.parse(line); } catch { return null; }
}

function streamCommand(provider, executable, args, { cwd, env, signal, input, accept }) {
  if (signal?.aborted) return Promise.reject(stopped());
  const proc = launchCLI(provider, executable, args, { cwd, env });
  const reader = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  return new Promise((resolve, reject) => {
    let stderr = '', failure;
    let handling = Promise.resolve();
    const abort = () => stopOwnedProcess(proc);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    proc.stdin.on('error', () => {});
    proc.stdin.end(input, 'utf8');
    proc.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    reader.on('line', line => {
      const event = parseLine(line);
      if (!event || failure) return;
      handling = handling.then(() => { if (!failure) return accept(event); }).catch(error => { failure = error; abort(); });
    });
    proc.once('error', error => { failure ||= error; });
    proc.once('close', async code => {
      reader.close();
      await handling;
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(stopped());
      else if (failure) reject(failure);
      else resolve({ code, stderr });
    });
  });
}

const claudeSettings = { disableAllHooks: true, disableClaudeAiConnectors: true, permissions: { deny: ['*'] } };

function geminiTextSettings(projectKey) {
  return {
    hooksConfig: { enabled: false }, skills: { enabled: false },
    tools: { core: [], allowed: [], discoveryCommand: '', callCommand: '' },
    mcp: { serverCommand: '' }, useWriteTodos: false,
    experimental: { enableAgents: false, adk: { agentSessionNoninteractiveEnabled: false }, autoMemory: false },
    context: { fileName: `workbench-${projectKey}.md`, includeDirectoryTree: false, includeDirectories: [], loadFromIncludeDirectories: false },
    advanced: { ignoreLocalEnv: true }, security: { disableYoloMode: true, auth: { selectedType: 'oauth-personal', useExternal: false } },
    ide: { enabled: false },
  };
}

export function prepareGeminiWorkspace(projectWorkspace) {
  const parentDir = fs.realpathSync(path.dirname(projectWorkspace));
  const projectPath = path.join(parentDir, path.basename(projectWorkspace));
  const projectKey = createHash('sha256').update(process.platform === 'win32' ? projectPath.toLowerCase() : projectPath).digest('hex');
  const storageDir = path.join(parentDir, '.gemini-cli');
  const cwd = path.join(storageDir, projectKey);
  const settingsDir = path.join(cwd, '.gemini');
  const invalid = () => new Error('Gemini CLI 专用目录含可疑配置或链接，无法确认文本模式。');
  for (const dir of [storageDir, cwd, settingsDir]) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(dir) !== dir) throw invalid();
  }
  const contents = new Map([
    ['settings.json', JSON.stringify(geminiTextSettings(projectKey))],
    ['trusted-folders.json', JSON.stringify({ [cwd]: 'TRUST_FOLDER' })],
    ['deny-tools.toml', '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n'],
    // Gemini checks this file before searching parent directories for environment files.
    ['.env', ''],
  ]);
  if (fs.readdirSync(cwd).some(name => name !== '.gemini') || fs.readdirSync(settingsDir).some(name => !contents.has(name))) throw invalid();
  for (const [name, expected] of contents) {
    const file = path.join(settingsDir, name);
    try { fs.writeFileSync(file, expected, { flag: 'wx', mode: 0o600 }); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.readFileSync(file, 'utf8') !== expected) throw invalid();
    }
  }
  return { cwd, trustPath: path.join(settingsDir, 'trusted-folders.json'), policyPath: path.join(settingsDir, 'deny-tools.toml') };
}

function geminiModelInfo(requested, stats) {
  const actual = Object.entries(stats?.models || {})
    .filter(([, usage]) => typeof usage?.output_tokens === 'number' && usage.output_tokens > 0)
    .map(([id]) => id);
  if (actual.length && !specifications['gemini-cli'].aliases.includes(requested) && !actual.includes(requested)) {
    throw new Error(`Gemini CLI 请求模型 ${requested}，但最终统计的输出模型为 ${actual.join('、')}。已停止采用该结果。`);
  }
  return { requested, actual, status: actual.length === 1 ? 'resolved' : actual.length > 1 ? 'multiple' : 'unreported' };
}

export async function runTextCLI(agent, { system, prompt, workspace, signal, onSession, onProgress, sessionId, executable }) {
  const provider = agent.provider;
  const spec = specifications[provider];
  if (typeof agent.model !== 'string' || !/^[a-z\d][^\s\0]*$/i.test(agent.model)) throw new Error(`请为 ${spec.name} 选择或填写有效模型 ID。`);
  if (sessionId && !uuid.test(sessionId)) throw new Error(`${spec.name} 的会话 ID 必须是完整 UUID。`);
  let cwd = path.resolve(workspace);
  await fs.promises.mkdir(cwd, { recursive: true });
  const env = isolatedEnvironment(provider);
  const args = ['--model', agent.model, '--output-format', 'stream-json'];
  const claude = provider === 'claude-cli';
  let expectedSession = sessionId, nativeSession, model = claude ? null : agent.model, result, assistantUsage, text = '', failure;
  let input = `${system}\n\n以下是本次分配的任务与资料：\n${prompt}`.trim();

  async function accept(event) {
    const init = claude ? event.type === 'system' && event.subtype === 'init' : event.type === 'init';
    if ((init || event.type === 'result') && event.session_id != null) {
      const id = event.session_id;
      if (typeof id !== 'string' || !uuid.test(id) || (nativeSession && id !== nativeSession) || (expectedSession && id !== expectedSession)) {
        throw new Error(`${spec.name} 返回不同或无效的会话 ID，已停止。`);
      }
      if (!nativeSession) {
        nativeSession = id;
        await onSession(id);
      }
    }
    if (init) {
      if (claude && (!Array.isArray(event.tools) || event.tools.length || (event.mcp_servers?.length || 0))) {
        throw new Error('Claude Code 启用了工具或 MCP 服务器，文本模式已停止。');
      }
      if (claude && typeof event.model === 'string' && event.model.trim()) model = event.model;
      onProgress(`${spec.name} 正在处理任务`);
    }
    if (claude && event.type === 'assistant') {
      const parts = event.message?.content || [];
      if (parts.some(part => /tool_use$/.test(part.type))) throw new Error('Claude Code 返回了工具请求，文本模式已停止。');
      if (typeof event.message?.model === 'string' && event.message.model.trim()) model = event.message.model;
      if (event.message?.usage && typeof event.message.usage === 'object') assistantUsage = event.message.usage;
    }
    if (!claude && ['tool_use', 'tool_result'].includes(event.type)) throw new Error('Gemini CLI 返回了工具事件，文本模式已停止。');
    if (!claude && event.type === 'message' && event.role === 'assistant' && typeof event.content === 'string') text += event.content;
    if (event.type === 'error' && (claude || event.severity !== 'warning')) failure = event.message || event.error?.message;
    if (event.type === 'result') result = event;
  }

  if (claude) {
    expectedSession ||= randomUUID();
    args.push('--print', '--verbose', '--safe-mode', '--restricted', '--tools', '', '--disallowed-tools', '*', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--permission-mode', 'default', '--settings', JSON.stringify(claudeSettings), '--disable-slash-commands', sessionId ? '--resume' : '--session-id', expectedSession);
    if (agent.effort) args.push('--effort', agent.effort);
  } else {
    checkGeminiSystemScope();
    const project = prepareGeminiWorkspace(cwd);
    cwd = project.cwd;
    env.GEMINI_CLI_TRUSTED_FOLDERS_PATH = project.trustPath;
    env.NO_BROWSER = '1';
    // v0.71 rejects empty allowlist names. An unused randomized name excludes every configured server.
    args.push('--extensions', 'none', '--allowed-mcp-server-names', `workbench-unused-${randomUUID()}`, '--approval-mode', 'default', '--policy', project.policyPath);
    if (sessionId) args.push('--resume', sessionId);
    // Gemini's headless input otherwise treats @path as a file inclusion command.
    input = input.replace(/(?<!\\)@/g, '\\@');
  }
  function reportedUsage() {
    const u = claude ? result?.usage ?? assistantUsage : result?.stats;
    const inputTokens = isTokenCount(u?.input_tokens) && claude
      ? u.input_tokens + (isTokenCount(u.cache_read_input_tokens) ? u.cache_read_input_tokens : 0)
        + (isTokenCount(u.cache_creation_input_tokens) ? u.cache_creation_input_tokens : 0)
      : u?.input_tokens;
    return tokenUsage(inputTokens, u?.output_tokens, u?.total_tokens, claude ? u?.cache_read_input_tokens : u?.cached_input_tokens, u?.reasoning_tokens);
  }

  try {
    await verifyTextCLI(provider, executable, { cwd, env, signal });
    const { code, stderr } = await streamCommand(provider, executable, args, { cwd, env, signal, input: `任务信息\n${input}`, accept });
    const success = claude ? result?.subtype === 'success' && !result.is_error : result?.status === 'success';
    if (code !== 0 || !success || failure) {
      throw new Error(result?.errors?.join('\n') || result?.error?.message || failure || stderr.trim() || `${spec.name} 未返回完整结果。`);
    }
    if (claude) text = result.result || '';
    if (!nativeSession || !text.trim()) throw new Error(`${spec.name} 未返回完整文本或会话 ID。`);
    const modelInfo = claude ? undefined : geminiModelInfo(agent.model, result.stats);
    if (modelInfo?.status === 'resolved') model = modelInfo.actual[0];
    return { text: text.trim(), usage: reportedUsage(), model, sessionId: nativeSession, ...(modelInfo ? { modelInfo } : {}) };
  } catch (error) {
    const usage = reportedUsage();
    if (Object.keys(usage).length) error.usage = usage;
    throw error;
  }
}
