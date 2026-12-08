import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {fileURLToPath} from 'node:url';
import {AntigravityRPC} from './antigravity-acp.mjs';
import {sanitizeError} from './providers.mjs';
const exec=promisify(execFile),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const ANTIGRAVITY_VERSION='1.5.26';
const digest='9cfbf2253b0f7dd4d9bf8b9e8cef9f7d3b62726a567bc7af151baa85616130b8c8673dbe8a3e45119eecd69978ba2ef98a4bec84d1286b088b9ac3f72cc99745';
const verified=new Map();
const strictSettings={agentMode:'',toolPermission:'strict',allowNonWorkspaceAccess:false,disableSlashCommands:true,permissions:{allow:[],ask:[],deny:['read_file(*)','write_file(*)','command(*)','unsandboxed(*)','read_url(*)','execute_url(*)','mcp(*)']}};
export function prepareAntigravityScope(dataDir){
 const geminiDir=path.join(dataDir,'antigravity-home'),appDir=path.join(geminiDir,'workbench-antigravity'),settingsFile=path.join(appDir,'settings.json'),workspace=path.join(dataDir,'workspaces','antigravity-connection');
 fs.mkdirSync(appDir,{recursive:true});fs.mkdirSync(workspace,{recursive:true});
 if(fs.existsSync(settingsFile)){
  let value;try{value=JSON.parse(fs.readFileSync(settingsFile,'utf8'));}catch{throw new Error('Antigravity 工作台权限配置无法读取，请保留文件并检查。');}
  if(JSON.stringify(value)!==JSON.stringify(strictSettings))throw new Error('Antigravity 工作台权限配置已改变，无法确认文本协作限制，请恢复工作台配置后再检测。');
 }else fs.writeFileSync(settingsFile,JSON.stringify(strictSettings,null,2),{mode:0o600});
 return {settingsFile,workspace,args:['acp','--gemini-dir',geminiDir,'--app-data-dir','workbench-antigravity','--include-default-customizations=false','--disable-telemetry','--log-file',path.join(appDir,'workbench.log')]};
}
export function managedAntigravity(dataDir){
 const dir=path.join(dataDir,'tools','antigravity-cli',ANTIGRAVITY_VERSION),binary=path.join(dir,'agy.exe');
 let manifest;try{manifest=JSON.parse(fs.readFileSync(path.join(dir,'install.json'),'utf8').replace(/^\uFEFF/,''));}catch{return null;}
 const stat=fs.statSync(binary,{throwIfNoEntry:false});
 if(manifest.version!==ANTIGRAVITY_VERSION||manifest.sha512!==digest||!stat?.isFile())return null;
 const stamp=`${stat.size}:${stat.mtimeMs}`;
 if(verified.get(binary)!==stamp){if(createHash('sha512').update(fs.readFileSync(binary)).digest('hex')!==digest)return null;verified.set(binary,stamp);}
 return {command:binary,...prepareAntigravityScope(dataDir)};
}
async function installOfficial(dataDir){
 if(managedAntigravity(dataDir))return;
 if(process.platform!=='win32'||process.arch!=='x64')throw new Error('此安装入口支持 Windows x64。');
 const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 await exec(shell,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts','Install-Antigravity.ps1'),'-DataDirectory',dataDir],{windowsHide:true,timeout:240000,maxBuffer:64000});
 if(!managedAntigravity(dataDir))throw new Error('官方 Antigravity CLI 安装验证失败。');
}
export class AntigravityLogin{
 constructor({dataDir,installer=installOfficial,installed=()=>!!managedAntigravity(dataDir),executable=()=>managedAntigravity(dataDir),createRPC=value=>new AntigravityRPC(value)}={}){
  Object.assign(this,{dataDir,installer,installed,executable,createRPC});this.provider='antigravity-cli';this.state='idle';this.message='通过官方 Antigravity 客户端授权 Google 账号。旧 Gemini CLI 登录会保留；新客户端可能需要一次独立授权。';this.rpc=null;this.generation=0;
 }
 get busy(){return this.state==='launching'||this.state==='waiting';}
 status(){return {provider:this.provider,state:this.state,active:this.busy,installed:this.installed(),version:this.installed()?ANTIGRAVITY_VERSION:null,message:this.message};}
 async start(){
  if(this.closed||this.busy)throw new Error('登录正在进行或工作台已关闭。');
  const generation=++this.generation;let rpc;this.state='launching';this.message='正在准备经过校验的官方 Antigravity 客户端…';
  try{
   await this.installer(this.dataDir);if(this.closed||generation!==this.generation)throw new Error('登录已取消。');
   const executable=this.executable();rpc=this.createRPC(executable);this.rpc=rpc;await rpc.open({cwd:executable.workspace});
   if(this.closed||generation!==this.generation)throw new Error('登录已取消。');
   this.state='waiting';this.message='请在 Google 官方页面完成 Antigravity 授权，然后点击完成授权并检测。';
   this.pending=rpc.authenticate('oauth-personal').then(()=>{if(generation===this.generation){this.state='idle';this.message='官方授权完成。请检测连接并测试所选模型。';}},error=>{if(generation===this.generation){this.state='error';this.message=sanitizeError(error).slice(0,800);}}).finally(async()=>{await rpc.close();if(this.rpc===rpc)this.rpc=null;});
   return this.status();
  }catch(error){if(generation===this.generation){this.state='error';this.message=sanitizeError(error).slice(0,800);}if(rpc)await rpc.close();if(this.rpc===rpc)this.rpc=null;throw error;}
 }
 async finish(){if(this.busy)throw new Error('官方授权尚未完成，请先完成 Google 页面或取消此次授权。');return this.status();}
 async cancel(){this.generation++;const rpc=this.rpc;this.rpc=null;this.state='idle';this.message='本次授权已取消，已保存的登录不会删除。';if(rpc)await rpc.close();return this.status();}
 async shutdown(){this.closed=true;await this.cancel();}
}
