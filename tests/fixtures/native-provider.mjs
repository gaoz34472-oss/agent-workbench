import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const [provider, log, ...args] = process.argv.slice(2);
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
const record = value => fs.appendFileSync(log, JSON.stringify(value) + '\n');
const geminiSession = '9d3056d2-48d8-4308-9f32-2d51e11bf1cf';

if (provider === 'codex') {
  record({ args });
  let threadId;
  let model;
  const send = (method, params) => emit({ method, params });
  const reader = createInterface({ input: process.stdin });
  reader.on('line', line => {
    const msg = JSON.parse(line);
    record(msg);
    const result = data => emit({ id: msg.id, result: data });
    if (msg.method === 'initialize') result({ userAgent: 'test', codexHome: 'mock' });
    if (msg.method === 'account/read') result({ account: { type: 'chatgpt', planType: 'plus' } });
    if (msg.method === 'model/list') result({ data: [{ model: 'test-model', displayName: 'Test', defaultReasoningEffort: 'low' }], nextCursor: null });
    if (msg.method === 'thread/start' || msg.method === 'thread/resume') {
      threadId = msg.params.threadId || 'codex-thread-fixture';
      model = msg.params.model;
      if (msg.method === 'thread/start') send('thread/started', { thread: { id: threadId } });
      result(model === 'unreported-model-fixture' ? {thread:{id:threadId}} : model === 'nested-model-fixture' ? {thread:{id:threadId,model:'resolved-model-fixture'},reasoningEffort:'medium'} : { thread: { id: threadId }, model, reasoningEffort: 'medium' });
    }
    if (msg.method === 'turn/start') {
      const persisted = path.join(msg.params.cwd, 'confirmed-session');
      if (!fs.existsSync(persisted) || fs.readFileSync(persisted, 'utf8') !== threadId) {
        emit({ id: msg.id, error: { code: -32000, message: 'session was not persisted before turn/start' } });
        return;
      }
      if (model === 'pending-turn-fixture') {
        setTimeout(() => process.exit(3), 1800).unref();
        return;
      }
      result({ turn: { id: 'turn-fixture', status: 'inProgress' } });
      if (['usage-fail-fixture', 'usage-stop-fixture', 'usage-empty-fixture'].includes(model)) {
        const current = {threadId, turnId: 'turn-fixture'};
        send('thread/tokenUsage/updated', {...current, tokenUsage: {last: {inputTokens: 6, outputTokens: 4, totalTokens: 10, cachedInputTokens: 2}}});
        send('item/started', current);
        if (model !== 'usage-stop-fixture') {
          send('turn/completed', {threadId, turn: {id: 'turn-fixture', status: model === 'usage-fail-fixture' ? 'failed' : 'completed'}});
        }
        return;
      }
      if (model === 'stop-fixture') {
        send('item/started', { threadId, turnId: 'turn-fixture' });
        return;
      }
      if (model === 'fail-fixture') {
        send('error', { threadId, turnId: 'turn-fixture', willRetry: false, error: { message: 'fixture request failed' } });
        send('turn/completed', { threadId, turn: { id: 'turn-fixture', status: 'failed' } });
        return;
      }
      emit({ id: 'approval-1', method: 'item/commandExecution/requestApproval', params: { threadId, turnId: 'turn-fixture' } });
    }
    if (msg.id === 'approval-1') {
      if (msg.result?.decision !== 'decline') process.exit(4);
      const current = { threadId, turnId: 'turn-fixture' };
      if(model==='tools-fixture'){
        for(const item of [{id:'cmd',type:'commandExecution',command:'node --test',cwd:process.cwd(),status:'completed',aggregatedOutput:'1 test passed',exitCode:0,durationMs:10},{id:'search',type:'webSearch',query:'official documentation',action:{type:'openPage',url:'https://example.com/'}},{id:'file',type:'fileChange',status:'completed',changes:[{path:'test.txt',kind:'add',diff:'+test'}]}])send('item/completed',{...current,item});
        send('item/completed',{...current,turnId:'unrelated',item:{id:'wrong',type:'commandExecution',command:'no',status:'failed'}});
      }
      send('item/completed', { ...current, item: { id: 'state', type: 'agentMessage', phase: 'commentary', text: 'Fixture update' } });
      send('item/completed', { ...current, item: { id: 'final', type: 'agentMessage', phase: 'final_answer', text: 'Codex 结果' } });
      send('item/completed', { ...current, threadId: 'unrelated', item: { id: 'wrong', type: 'agentMessage', text: 'unrelated' } });
      send('thread/tokenUsage/updated', { ...current, tokenUsage: { last: { inputTokens: 5, outputTokens: 2, totalTokens: 7, ...(model==='nested-model-fixture'?{cachedInputTokens:3,reasoningOutputTokens:1}:{}) }, total: { inputTokens: 55, outputTokens: 32, totalTokens: 87 } } });
      send('turn/completed', { threadId, turn: { id: 'different-turn', status: 'failed' } });
      send('turn/completed', { threadId, turn: { id: 'turn-fixture', status: 'completed' } });
    }
    if (msg.method === 'turn/interrupt') result({});
  });
} else {
  const option = flag => args[args.indexOf(flag) + 1];
  const cwd = process.cwd();
  const settingsPath = process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH || path.join(cwd, '.gemini', 'settings.json');
  const settings = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, 'utf8')) : undefined;
  const trustPath = process.env.GEMINI_CLI_TRUSTED_FOLDERS_PATH;
  const trust = trustPath ? JSON.parse(fs.readFileSync(trustPath, 'utf8')) : undefined;
  const policy = args.includes('--policy') ? fs.readFileSync(option('--policy'), 'utf8') : undefined;
  record({ args, settings, trust, cwd, policy, systemOverride: !!process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH });
  if (args.includes('--version')) {
    console.log(provider === 'claude-cli' ? '2.1.328 (Claude Code)' : '0.71.0');
  } else if (args.includes('--help')) {
    console.log(provider === 'claude-cli'
      ? '--safe-mode --restricted --tools --disallowed-tools --strict-mcp-config --settings --session-id --resume --disable-slash-commands'
      : '--extensions --allowed-mcp-server-names --approval-mode --policy --resume --output-format');
  } else if (args[0] === 'auth' && args[1] === 'status') {
    emit({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro' });
  } else {
    let input = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
    record({ input });
    const model = option('--model');
    if (provider === 'claude-cli') {
      const session_id = args.includes('--resume') ? option('--resume') : option('--session-id');
      const reported = model === 'unknown-fixture' ? {} : {model: 'claude-response-model'};
      emit({ type: 'system', subtype: 'init', session_id, ...reported, tools: [], mcp_servers: [] });
      if (model === 'fail-fixture') {
        emit({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id, errors: ['fixture error after session ID'] });
        process.exitCode = 1;
      } else {
        const usage = {input_tokens: 3, output_tokens: 7, cache_read_input_tokens: 5, cache_creation_input_tokens: 1};
        emit({type: 'assistant', message: {...reported, content: [{type: 'text', text: 'Claude 结果'}],
          ...(model === 'assistant-usage-fail-fixture' ? {usage} : {})}, session_id});
        if (model === 'assistant-usage-fail-fixture') {
          emit({type:'result', subtype:'error_during_execution', is_error:true, session_id, errors:['fixture after usage']});
          process.exitCode = 1;
        } else {
          emit({ type: 'result', subtype: 'success', is_error: false, result: 'Claude 结果',
            ...(model === 'unknown-fixture' ? {} : {usage}), session_id });
        }
      }
    } else {
      const session_id = args.includes('--resume') ? option('--resume') : geminiSession;
      emit({ type: 'init', session_id, model });
      emit({ type: 'message', role: 'user', content: 'must not echo' });
      emit({ type: 'message', role: 'assistant', delta: true, content: 'Gemini ' });
      emit({ type: 'message', role: 'assistant', delta: true, content: '结果' });
      if (model === 'tool-fixture') emit({ type: 'tool_use', tool_name: 'run_shell_command' });
      const observed = {
        flash: { 'gemini-test-flash': { input_tokens: 8, output_tokens: 7 }, 'gemini-cache-probe': { input_tokens: 3, output_tokens: 0 } },
        auto: { 'gemini-test-pro': { input_tokens: 5, output_tokens: 3 }, 'gemini-test-flash': { input_tokens: 6, output_tokens: 4 } },
        'mismatch-fixture': { 'gemini-unexpected-model': { input_tokens: 11, output_tokens: 7 } },
        'unknown-fixture': undefined,
      };
      const models = Object.hasOwn(observed, model) ? observed[model] : { [model]: { input_tokens: 11, output_tokens: 7 } };
      if (model === 'usage-fail-fixture') {
        emit({type: 'result', status: 'error', stats: {input_tokens: 11, output_tokens: 7, total_tokens: 18, models}});
        process.exitCode = 1;
      } else {
        emit({type: 'result', status: 'success', ...(model === 'no-usage-fixture' ? {} : {stats: {input_tokens: 11, output_tokens: 7, total_tokens: 18, models}})});
      }
    }
  }
}
