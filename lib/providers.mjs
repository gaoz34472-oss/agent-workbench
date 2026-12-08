import { discoverCodex, runCodex } from './codex-rpc.mjs';
import { discoverTextCLI, runTextCLI, tokenUsage } from './cli-runtime.mjs';
import { ConnectionHealth } from './connection-health.mjs';
import {discoverAntigravity,runAntigravity} from './antigravity-acp.mjs';

export const CLI_PROVIDERS = ['codex', 'claude-cli', 'gemini-cli','antigravity-cli'];
export const PROVIDERS = ['codex','antigravity-cli','gemini','deepseek','claude-cli','gemini-cli'];
export function isCLI(id) { return CLI_PROVIDERS.includes(id); }
function requireManagedGoogle(provider,executable){
  if(provider==='antigravity-cli'&&(!executable?.command||!executable?.workspace))throw new Error('请先使用工作台管理的官方 Antigravity 安装与 Google 授权入口，再检测连接。');
}
export function sanitizeError(error, key='') {
  let message=String(error?.message||error||'未知错误');
  if(key) message=message.split(key).join('[已隐藏凭据]');
  return message.replace(/Bearer\s+\S+/gi,'Bearer [已隐藏]')
    .replace(/\b(?:sk-|AIza|ya29\.|gh[opusr]_)[\w.-]+/g,'[已隐藏凭据]').slice(0,1800);
}
const httpFailures = {
  401: ['auth', '凭据无效或已过期'],
  402: ['billing', '账号余额不足'],
  403: ['permission', '账号权限、地区或 API 配置不允许此请求'],
  404: ['model', '模型或接口不存在'],
  429: ['rate_limit', '调用频率或账号额度达到限制'],
  503: ['unavailable', '服务暂时不可用'],
};
const accountActions = {
  gemini: {
    billing: ['检查 Gemini API 计费', 'https://aistudio.google.com/billing'],
    auth: ['检查 Gemini API 密钥', 'https://aistudio.google.com/apikey'],
  },
  deepseek: {
    billing: ['检查 DeepSeek 账户余额', 'https://platform.deepseek.com/'],
    auth: ['检查 DeepSeek API 密钥', 'https://platform.deepseek.com/api_keys'],
  },
};
const numeric = value => Number.isFinite(value) && value >= 0;
const failureCodes = new Set([
  'billing', 'auth', 'permission', 'model', 'rate_limit', 'unavailable',
  'network', 'cancelled', 'timeout', 'invalid_response', 'unknown','unsupported_client',
]);

export function failureInfo(error, provider) {
  if(provider==='antigravity-cli'&&(error?.code==='auth_required'||/Authentication required/i.test(error?.message||'')))return {code:'auth',message:'Antigravity 尚未取得有效的 Google 授权。请使用此连接卡片的官方 Google 授权入口，完成后重新检测。旧 Gemini CLI 登录会保留。',retryable:false,actionLabel:'官方账号登录说明',actionUrl:'https://antigravity.google/docs/install/?tab=cli'};
  if(provider==='gemini-cli'&&(/client is no longer supported/i.test(String(error?.failure?.message||error?.message||error))||error?.failure?.code==='unsupported_client'))return {code:'unsupported_client',message:'Google 官方服务已停止支持当前 Gemini CLI 客户端。已完成的账号登录不等于可继续生成；重复登录不能解决此限制。可改用其他已验证连接，或查看官方迁移说明。',retryable:false,actionLabel:'查看 Google 官方迁移入口',actionUrl:'https://antigravity.google'};
  const failure = error?.failure;
  const code = failureCodes.has(failure?.code) ? failure.code
    : error?.name === 'TimeoutError' ? 'timeout'
    : error?.name === 'AbortError' ? 'cancelled' : 'unknown';
  const httpStatus = failure?.httpStatus;
  const retryable = ['gemini', 'deepseek'].includes(provider) &&
    failure?.retryable === true && [429, 503].includes(httpStatus);
  const action = accountActions[provider]?.[code];
  return {
    code, message: sanitizeError(failure?.message || error), retryable,
    ...(Number.isInteger(httpStatus) ? {httpStatus} : {}),
    ...(retryable && numeric(failure?.retryAfterMs) ? {retryAfterMs: failure.retryAfterMs} : {}),
    ...(action ? {actionLabel: action[0], actionUrl: action[1]} : {}),
  };
}

function providerError(code, message, fields = {}, usage) {
  return Object.assign(new Error(message), {failure: {code, message, ...fields}}, usage ? {usage} : {});
}

function signalError(signal) {
  return signal?.reason?.name === 'TimeoutError' || signal?.reason?.failure?.code === 'timeout'
    ? providerError('timeout', '请求超时')
    : providerError('cancelled', '请求已停止');
}

function retryAfter(value) {
  if (!value) return undefined;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Math.max(0, Date.parse(value) - Date.now());
  return numeric(delay) ? delay : undefined;
}

export async function requestJSON(url, {key='',headers={},body,signal,fetcher=fetch}={}) {
  let response, text;
  try {
    response=await fetcher(url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal,redirect:'error'});
    text=await response.text();
  } catch(error) {
    if(signal?.aborted) throw signalError(signal);
    throw providerError('network', sanitizeError(error, key));
  }
  let result;
  try { result=JSON.parse(text); } catch { result=null; }
  if (!response.ok) {
    const httpStatus = response.status;
    const [code, hint] = httpFailures[httpStatus] || ['unknown', '服务返回错误'];
    const message = sanitizeError(`${hint}（HTTP ${httpStatus}）。${result?.error?.message || result?.message || ''}`, key);
    const retryable = httpStatus === 429 || httpStatus === 503;
    throw providerError(code, message, {httpStatus, retryable, retryAfterMs: retryAfter(response.headers?.get('Retry-After'))});
  }
  if (!result || typeof result !== 'object') throw providerError('invalid_response', '服务返回了非 JSON 响应，请检查代理或网络连接。');
  return result;
}

function modelIdentity(requested, actual, key) {
  const model = typeof actual === 'string' && actual.trim() ? sanitizeError(actual.trim(), key) : null;
  return {model, modelInfo: {requested, actual: model ? [model] : [], status: model ? 'resolved' : 'unreported'}};
}

function geminiExclusion(model) {
  const name = String(model.name || '').toLowerCase();
  if (/image|veo|nano-banana/.test(name)) return 'image_or_video';
  if (/audio|tts|live|transcrib/.test(name)) return 'audio';
  if (/music|lyria/.test(name)) return 'music';
  if (/research/.test(name)) return 'research';
  if (/agent|computer-use|robotics|antigravity/.test(name)) return 'agent';
  return model.supportedGenerationMethods?.includes('generateContent') ? null : 'unsupported_generation';
}

export class Providers {
  constructor(secrets,{fetcher=fetch,executables={},stateFile}={}) {
    this.secrets=secrets; this.fetcher=fetcher; this.executables=executables;
    this.cache=new Map(); this.health=new ConnectionHealth(stateFile);
  }
  getHealth(provider) { return this.health.get(provider); }
  clearHealth(provider) { this.health.clear(provider); }
  async discover(provider) {
    if(!PROVIDERS.includes(provider)) throw new Error('不支持的服务');
    let result;
    if(isCLI(provider)) {
      try {
        const executable=this.executables[provider];
        requireManagedGoogle(provider,executable);
        result=provider==='codex' ? await discoverCodex(executable) : provider==='antigravity-cli'?await discoverAntigravity(executable):await discoverTextCLI(provider,executable);
      } catch(error) { throw Object.assign(new Error(sanitizeError(error)),{code:error.code,rpcCode:error.rpcCode}); }
    }
    else {
      const key=await this.secrets.get(provider); if(!key) throw new Error('请先配置 API Key。');
      const signal=AbortSignal.timeout(45000);
      if(provider==='deepseek') {
        const data=await requestJSON('https://api.deepseek.com/models',{key,headers:{Authorization:`Bearer ${key}`},signal,fetcher:this.fetcher});
        result={models:(data.data||[]).filter(m=>!m.output_modalities||m.output_modalities.includes('text')).map(m=>({id:m.id,name:m.name||m.id,efforts:[],maxOutputTokens:m.max_output_tokens||null})),message:'已通过 DeepSeek API 读取模型目录；生成调用还需要可用额度。'};
      } else {
        const models=[], pages=new Set(), excludedReasons={}; let pageToken, excludedCount=0;
        do {
          const url=new URL('https://generativelanguage.googleapis.com/v1beta/models'); url.searchParams.set('pageSize','100'); if(pageToken)url.searchParams.set('pageToken',pageToken);
          const data=await requestJSON(url,{key,headers:{'x-goog-api-key':key},signal,fetcher:this.fetcher});
          for (const model of data.models || []) {
            const reason = geminiExclusion(model);
            if (reason) {
              excludedCount++;
              excludedReasons[reason] = (excludedReasons[reason] || 0) + 1;
            } else if (model.name) {
              models.push({id:model.name.replace(/^models\//,''),name:model.displayName||model.name,efforts:[],maxOutputTokens:model.outputTokenLimit||null});
            }
          }
          pages.add(pageToken);
          pageToken=data.nextPageToken;
        } while(pageToken&&!pages.has(pageToken)&&models.length+excludedCount<1000);
        result={models,excludedCount,excludedReasons,message:'已通过 Gemini API 读取支持文本生成的模型目录；部分模型仍可能需要额外权限。'};
      }
    }
    if(!result.models.length) throw new Error('连接成功，但没有发现适用于当前工作流的模型。');
    result.checkedAt=new Date().toISOString();
    this.health.catalog(provider, result.checkedAt);
    this.cache.set(provider,result);
    return result;
  }
  async probe(agent, {signal, workspace} = {}) {
    return this.generate(agent, {
      signal, workspace, maxOutputTokens: 1024,
      system: '这是一条连接测试。只使用文字，不使用工具，只回复 OK。',
      prompt: '请回复 OK。',
    });
  }
  async generate(agent, options) {
    if (!PROVIDERS.includes(agent.provider)) throw new Error('不支持的服务');
    let result;
    try {
      result = await this.generateOnce(agent, options);
    } catch (error) {
      const failure = failureInfo(options?.signal?.aborted ? signalError(options.signal) : error, agent.provider);
      this.health.result(agent.provider, agent.model, null, failure);
      throw Object.assign(new Error(failure.message), {failure}, error?.usage ? {usage: error.usage} : {});
    }
    const modelInfo = result.modelInfo || modelIdentity(agent.model, result.model).modelInfo;
    this.health.result(agent.provider, agent.model, {...result, modelInfo});
    return {...result, modelInfo};
  }
  async generateOnce(agent, {system,prompt,maxOutputTokens=4096,signal,workspace,onProgress=()=>{},onToolEvent=()=>{},webSearch=false,allowWrite=false,sessionId,onSession=()=>{}}) {
    if(signal?.aborted) throw signalError(signal);
    if(isCLI(agent.provider)) {
      requireManagedGoogle(agent.provider,this.executables[agent.provider]);
      const options={system,prompt,signal,workspace,onProgress,onToolEvent,webSearch,allowWrite,sessionId,onSession,executable:this.executables[agent.provider]};
      return agent.provider==='codex' ? runCodex(agent,options) : agent.provider==='antigravity-cli'?runAntigravity(agent,options):runTextCLI(agent,options);
    }
    const key=await this.secrets.get(agent.provider); if(!key) throw providerError('auth', `${agent.provider} 尚未配置 API Key。`);
    const known=this.cache.get(agent.provider)?.models.find(m=>m.id===agent.model);
    const limit=Math.min(maxOutputTokens,known?.maxOutputTokens||maxOutputTokens);
    if(agent.provider==='gemini') {
      const gemma = /^gemma(?:-|$)/i.test(agent.model);
      const body = {
        ...(gemma ? {} : {systemInstruction:{parts:[{text:system}]}}),
        contents:[{role:'user',parts:[{text:gemma ? [system, prompt].filter(Boolean).join('\n\n') : prompt}]}],
        generationConfig:{maxOutputTokens:limit},
      };
      const data=await requestJSON(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(agent.model)}:generateContent`,{key,headers:{'x-goog-api-key':key},body,signal,fetcher:this.fetcher});
      const candidate=data.candidates?.[0];
      const u=data.usageMetadata||{};
      const candidateTokens = numeric(u.candidatesTokenCount) ? u.candidatesTokenCount : undefined;
      const thoughtTokens = numeric(u.thoughtsTokenCount) ? u.thoughtsTokenCount : undefined;
      const output = candidateTokens === undefined && thoughtTokens === undefined
        ? undefined : (candidateTokens ?? 0) + (thoughtTokens ?? 0);
      const tokens = tokenUsage(u.promptTokenCount, output, u.totalTokenCount, u.cachedContentTokenCount, u.thoughtsTokenCount);
      const invalid = message => providerError('invalid_response', sanitizeError(message, key), {}, tokens);
      if(!candidate) throw invalid(`Gemini 没有返回结果：${data.promptFeedback?.blockReason||'响应为空'}`);
      const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
      const text=parts.filter(p=>!p?.thought && typeof p?.text === 'string').map(p=>p.text).join('\n').trim();
      if(!text) throw invalid(`Gemini 返回空文本（${candidate.finishReason||'未知原因'}），可以增大输出上限。`);
      if(candidate.finishReason && candidate.finishReason!=='STOP') throw invalid(`Gemini 输出未完整结束（${candidate.finishReason}），请调整输出上限或任务后重试。`);
      return {text,usage:tokens,...modelIdentity(agent.model,data.modelVersion,key)};
    }
    if(agent.provider==='deepseek') {
      const data=await requestJSON('https://api.deepseek.com/chat/completions',{key,headers:{Authorization:`Bearer ${key}`},body:{model:agent.model,messages:[{role:'system',content:system},{role:'user',content:prompt}],max_tokens:limit,stream:false},signal,fetcher:this.fetcher});
      const choice=data.choices?.[0];
      const content = choice?.message?.content;
      const text = typeof content === 'string' ? content.trim() : '';
      const u=data.usage||{};
      const tokens=tokenUsage(u.prompt_tokens,u.completion_tokens,u.total_tokens,u.prompt_cache_hit_tokens??u.prompt_tokens_details?.cached_tokens,u.completion_tokens_details?.reasoning_tokens);
      const invalid = message => providerError('invalid_response', sanitizeError(message, key), {}, tokens);
      if(!text) throw invalid('DeepSeek 返回空文本，请检查模型、输出上限和服务状态。');
      if(choice.finish_reason&&choice.finish_reason!=='stop') throw invalid(`DeepSeek 输出未完整结束（${choice.finish_reason}），请调整输出上限或任务后重试。`);
      return {text,usage:tokens,...modelIdentity(agent.model,data.model,key)};
    }
    throw new Error('不支持的服务');
  }
}

export { runCodex };
