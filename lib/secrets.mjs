import { spawn } from 'node:child_process';
import path from 'node:path';
import { readJSON, writeJSON } from './storage.mjs';

const ENV_KEYS = { gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], deepseek: ['DEEPSEEK_API_KEY'] };
function dpapi(input, decrypt = false) {
  const action = decrypt ? 'Unprotect' : 'Protect';
  const read = decrypt ? '[Convert]::FromBase64String($raw)' : '[Text.Encoding]::UTF8.GetBytes($raw)';
  const output = decrypt ? '[Text.Encoding]::UTF8.GetString($result)' : '[Convert]::ToBase64String($result)';
  const code = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $raw=[Console]::In.ReadToEnd(); $bytes=${read}; $result=[Security.Cryptography.ProtectedData]::${action}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write(${output})`;
  return new Promise((resolve,reject) => {
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { windowsHide:true, stdio:['pipe','pipe','pipe'] });
    let out=''; const timer=setTimeout(()=>proc.kill(),15000);
    proc.stdout.on('data', b=>out+=b); proc.stderr.resume(); proc.stdin.on('error',()=>{});
    proc.on('error',()=>{clearTimeout(timer);reject(new Error('无法使用 Windows 凭据加密功能。'));});
    proc.on('close', status=>{clearTimeout(timer);status===0?resolve(out):reject(new Error('Windows 凭据加密/解密失败，请在当前 Windows 用户下重新保存 Key。'));});
    proc.stdin.end(input);
  });
}
export class Secrets {
  constructor(root) { this.file=path.join(root,'credentials.json'); this.memory=new Map(); }
  async get(provider) {
    if (!ENV_KEYS[provider]) throw new Error('不支持的服务');
    if (this.memory.has(provider)) return this.memory.get(provider);
    const record=readJSON(this.file, {})[provider];
    if (record) {
      if(process.platform!=='win32') throw new Error('此凭据由 Windows 加密，请在原 Windows 用户下使用。');
      const key=await dpapi(record.encrypted,true); this.memory.set(provider,key); return key;
    }
    for(const name of ENV_KEYS[provider]) if(process.env[name]) return process.env[name];
    return '';
  }
  status(provider) {
    const record=readJSON(this.file,{})[provider];
    const env=(ENV_KEYS[provider]||[]).find(n=>!!process.env[n]);
    return { configured:!!record||this.memory.has(provider)||!!env, source:record?'Windows 加密存储':this.memory.has(provider)?'本次会话':env?'环境变量':'未配置' };
  }
  async set(provider, key) {
    if(!ENV_KEYS[provider]) throw new Error('不支持的服务');
    if(typeof key!=='string'||key.trim().length<8||key.length>4096||/\s/.test(key.trim())) throw new Error('API Key 格式无效，请重新粘贴完整 Key。');
    key=key.trim();
    if(process.platform==='win32') {
      const encrypted=await dpapi(key); const records=readJSON(this.file,{});
      records[provider]={encrypted,updatedAt:new Date().toISOString()}; writeJSON(this.file,records);
    }
    this.memory.set(provider,key);
  }
  remove(provider) {
    if(!ENV_KEYS[provider]) throw new Error('不支持的服务');
    const records=readJSON(this.file,{}); delete records[provider]; writeJSON(this.file,records); this.memory.delete(provider);
  }
}
