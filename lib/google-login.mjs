import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {checkGeminiSystemScope,isolatedEnvironment,prepareGeminiWorkspace,stopOwnedProcess} from './cli-runtime.mjs';
import {sanitizeError} from './providers.mjs';
const exec=promisify(execFile),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const GEMINI_VERSION='0.72.1';
const digest='e63faaa417d43660f58202e9c298ad86c25bb221e38fbb90f208e1dedb131361';
const powershell=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
function location(dataDir){return path.join(dataDir,'tools','gemini-cli',GEMINI_VERSION);}
export function managedGemini(dataDir){
  const dir=location(dataDir),entry=path.join(dir,'bundle','gemini.js');
  let manifest;try{manifest=JSON.parse(fs.readFileSync(path.join(dir,'install.json'),'utf8').replace(/^\uFEFF/,''));}catch{return null;}
  if(manifest.version!==GEMINI_VERSION||manifest.sha256!==digest||!fs.statSync(entry,{throwIfNoEntry:false})?.isFile())return null;
  return {command:process.execPath,args:[entry],env:{GEMINI_CLI_HOME:path.join(dataDir,'google-cli-home')}};
}
async function installOfficial(dataDir){
  if(managedGemini(dataDir))return;
  if(process.platform!=='win32')throw new Error('此一键登录入口目前用于 Windows；其他系统请使用官方 Gemini CLI 登录。');
  await exec(powershell(),['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts','Install-Gemini.ps1'),'-DataDirectory',dataDir],{windowsHide:true,timeout:180000,maxBuffer:64000});
  if(!managedGemini(dataDir))throw new Error('官方 Gemini CLI 安装校验未通过。');
}
async function launchOfficial(dataDir){
  checkGeminiSystemScope();
  const executable=managedGemini(dataDir);if(!executable)throw new Error('请先安装官方 Gemini CLI。');
  fs.mkdirSync(path.join(dataDir,'workspaces'),{recursive:true});
  const scope=prepareGeminiWorkspace(path.join(dataDir,'workspaces','google-login'));
  fs.mkdirSync(executable.env.GEMINI_CLI_HOME,{recursive:true});
  const env={...isolatedEnvironment('gemini-cli'),...executable.env,WB_GOOGLE_NODE:executable.command,WB_GOOGLE_ENTRY:executable.args[0],WB_GOOGLE_WORKSPACE:scope.cwd,WB_GOOGLE_TRUST:scope.trustPath,WB_GOOGLE_POLICY:scope.policyPath};
  // Hidden supervisor owns the explicit interactive login window and its child CLI.
  const child=spawn(powershell(),['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts','Google-Login.ps1')],{cwd:scope.cwd,env,windowsHide:true,stdio:'ignore',shell:false});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});return child;
}
async function stop(child){
  if(child.exitCode!==null&&child.exitCode!==undefined)return;
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.removeListener('close',done);reject(new Error('登录窗口尚未结束，请关闭官方登录窗口后重试。'));},6000);
    function done(){clearTimeout(timer);resolve();}child.once('close',done);stopOwnedProcess(child);
  });
}
export class GoogleLogin {
  constructor({dataDir,installer=installOfficial,launcher=launchOfficial,stopper=stop,installed=()=>!!managedGemini(dataDir)}={}){Object.assign(this,{dataDir,installer,launcher,stopper,installed});this.state='idle';this.message='使用官方 Gemini CLI 在 Google 页面授权，然后回到工作台检测与测试模型。';this.child=null;}
  get busy(){return this.state==='launching'||!!this.child;}
  status(){return {state:this.state,active:this.busy,installed:this.installed(),version:this.installed()?GEMINI_VERSION:null,message:this.message};}
  async start(){
    if(this.closed)throw new Error('工作台正在关闭。');
    if(this.busy)throw new Error('Google 登录正在进行，请先完成或结束当前登录。');
    this.state='launching';this.message='正在准备官方 Gemini CLI 登录窗口…';
    try{
      checkGeminiSystemScope();
      await this.installer(this.dataDir);if(this.closed)throw new Error('工作台已关闭，登录未启动。');const child=await this.launcher(this.dataDir);this.child=child;
      if(this.closed){await this.stopper(child);this.child=null;throw new Error('工作台已关闭，登录窗口已结束。');}
      this.state='waiting';this.message='请在打开的官方 Gemini CLI 窗口及 Google 浏览器页面完成授权；完成后点击“完成登录并检测”。';
      const closed=(code)=>{if(this.child!==child)return;this.child=null;clearTimeout(this.timer);this.state=code?'error':'idle';this.message=code?'登录窗口已结束，请重新打开或查看官方窗口提示。':'登录窗口已关闭。请检测连接，再测试所选模型；关闭窗口不代表登录成功。';};
      child.once('close',closed);child.once('error',()=>closed(1));
      this.timer=setTimeout(()=>this.finish().catch(()=>{}),10*60*1000);this.timer.unref?.();
      return this.status();
    }catch(error){this.state='error';this.message=sanitizeError(error);throw new Error(this.message);}
  }
  async finish(){
    if(this.state==='launching')throw new Error('正在准备官方 CLI，请等待窗口打开后再结束。');
    if(this.child){await this.stopper(this.child);this.child=null;}
    clearTimeout(this.timer);this.state='idle';this.message='登录等待已结束。请通过连接检测及模型测试确认账号可用。';return this.status();
  }
  async shutdown(){this.closed=true;if(this.child)await this.finish();}
}
