import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createHash,randomUUID} from 'node:crypto';
import {writeJSON,readJSON} from './storage.mjs';
export const MAX_REFERENCE_BYTES=20*1024*1024;
const EXTENSIONS=new Set(['.docx','.pdf','.pptx','.txt','.md','.csv','.json']);
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export function validateReferenceName(name,relativePath=''){
  if(typeof name!=='string'||!name.trim()||name.length>180||/[\\/\u0000-\u001f\u007f:<>"|?*]/.test(name)||name.startsWith('.')||name!==name.trim())throw new Error('文件名无效，请使用普通文件名。');
  const extension=path.extname(name).toLowerCase();if(!EXTENSIONS.has(extension))throw new Error('不支持此格式；Word/PPT 旧格式请转换为 .docx / .pptx。');
  if(typeof relativePath!=='string'||relativePath.length>500||/[\\:\u0000-\u001f\u007f]/.test(relativePath)||relativePath.startsWith('/')||relativePath.split('/').some(p=>p==='..'||p==='.'||p.startsWith('.')||p==='node_modules')||(relativePath&&path.posix.basename(relativePath)!==name))throw new Error('文件夹相对路径无效；请勿导入隐藏或程序数据目录。');
  return {name,relativePath,extension};
}
export function referenceText(files=[]){return files.map((r,i)=>`【R${i+1} · ${r.name}】\n位置：${r.relativePath||r.name}\nSHA-256：${r.sha256}\n${r.warnings?.length?'提取说明：'+r.warnings.join('；')+'\n':''}${r.text}`).join('\n\n');}
export function validateReferenceFiles(files=[]){
  if(!Array.isArray(files)||files.length>10)throw new Error('每个项目最多可添加 10 个参考文件。');
  const seen=new Set();return files.map(r=>{
    if(!r||!UUID.test(r.id)||seen.has(r.id))throw new Error('参考文件编号无效或重复。');seen.add(r.id);
    validateReferenceName(r.name,r.relativePath||'');
    if(typeof r.text!=='string'||!r.text.trim()||r.text.length>80000||!Number.isInteger(r.bytes)||r.bytes<1||r.bytes>MAX_REFERENCE_BYTES||!/^[a-f0-9]{64}$/.test(r.sha256)||!Array.isArray(r.sections)||r.sections.length>1000||!Array.isArray(r.warnings)||r.warnings.length>10||r.warnings.some(w=>typeof w!=='string'||w.length>3000))throw new Error('参考文件提取记录无效，请重新上传。');
    return {id:r.id,name:r.name,relativePath:r.relativePath||'',extension:path.extname(r.name).toLowerCase(),bytes:r.bytes,sha256:r.sha256,text:r.text,chars:r.text.length,sections:r.sections.map(s=>{if(typeof s.label!=='string'||s.label.length>180||typeof s.text!=='string'||s.text.length>80000)throw new Error('参考文件章节记录无效。');return {label:s.label,text:s.text};}),warnings:[...r.warnings],createdAt:String(r.createdAt||''),parser:String(r.parser||'')};
  });
}
export function parseInWorker(bytes,extension,{timeoutMs=30000,signal}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(new Error('资料导入已取消。'));
    const temp=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-reference-')),input=path.join(temp,'input'),output=path.join(temp,'output.json');
    fs.writeFileSync(input,bytes,{flag:'wx',mode:0o600});
    const entry=fileURLToPath(new URL('./reference-worker.mjs',import.meta.url));
    const windows=process.platform==='win32',env={...process.env};delete env.PSModulePath;
    // Keep parsers independent of shell/module injection flags from the host.
    delete env.NODE_OPTIONS;delete env.NODE_PATH;
    const command=windows?path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'):process.execPath;
    const args=windows?['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('../scripts/Run-ReferenceParser.ps1',import.meta.url)),'-NodePath',process.execPath,'-EntryPath',entry,'-InputPath',input,'-OutputPath',output,'-Extension',extension]:['--max-old-space-size=192',entry,input,output,extension];
    let child;try{child=spawn(command,args,{env,windowsHide:true,stdio:['pipe','ignore','ignore']});}catch(error){fs.rmSync(input,{force:true});fs.rmdirSync(temp);return reject(error);}
    let error=null,settled=false;const stop=message=>{error=new Error(message);child.kill();};
    const abort=()=>stop('资料导入已取消。');
    const timer=setTimeout(()=>stop('文件解析超过 30 秒，请拆分或简化后重试。'),timeoutMs);
    const memoryTimer=process.platform==='linux'?setInterval(()=>{try{const status=fs.readFileSync(`/proc/${child.pid}/status`,'utf8'),rss=Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]);if(rss>384*1024)stop('文件解析超过内存限制，请拆分后重试。');}catch{}},50):null;
    const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);if(memoryTimer)clearInterval(memoryTimer);signal?.removeEventListener('abort',abort);let message;
      try{if(!error){if(!fs.existsSync(output)||fs.statSync(output).size>1500000)throw new Error('文件解析失败或超过内存限制，请拆分后重试。');message=JSON.parse(fs.readFileSync(output,'utf8'));if(message.error)error=new Error(message.error);}}
      catch(e){error=e;}finally{for(const name of [input,output])fs.rmSync(name,{force:true});fs.rmdirSync(temp);}
      error?reject(error):resolve(message.result);
    };
    signal?.addEventListener('abort',abort,{once:true});
    child.once('error',()=>{error=new Error('无法启动本机文档解析程序，请运行 Diagnose.cmd 检查运行环境。');finish();});child.once('close',finish);
    child.stdin.on('error',()=>{});if(!windows)child.stdin.end('start\n');else child.stdin.end();
  });
}
export class ReferenceLibrary {
  constructor(dataDir){this.root=path.join(dataDir,'references');this.busy=false;}
  directory(id){if(!UUID.test(id||''))throw new Error('参考文件编号无效。');return path.join(this.root,id);}
  get(id){return readJSON(path.join(this.directory(id),'record.json'),null);}
  original(id){const record=this.get(id);if(!record)throw new Error('参考文件不存在。');return {record,bytes:fs.readFileSync(path.join(this.directory(id),'original'))};}
  resolve(files=[]){if(!Array.isArray(files)||files.length>10)throw new Error('每个项目最多可添加 10 个参考文件。');return validateReferenceFiles(files.map(f=>{const r=this.get(f?.id);if(!r)throw new Error('参考文件不存在，请重新上传。');return r;}));}
  async add(bytes,name,relativePath='',options={}){
    const info=validateReferenceName(name,relativePath);if(bytes.length<1||bytes.length>MAX_REFERENCE_BYTES)throw new Error('文件不能为空，且每个文件不能超过 20 MiB。');
    let used=0,count=0;if(fs.existsSync(this.root))for(const dir of fs.readdirSync(this.root)){if(!UUID.test(dir))continue;const f=path.join(this.root,dir,'original');if(fs.existsSync(f)){used+=fs.statSync(f).size;count++;}}
    if(count>=500||used+bytes.length>512*1024*1024)throw new Error('本机参考资料存储已达到 500 个文件或 512 MiB 上限，请备份并整理旧资料。');
    const extracted=await parseInWorker(bytes,info.extension,options),record={id:randomUUID(),...info,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),...extracted,chars:extracted.text.length,createdAt:new Date().toISOString()};
    validateReferenceFiles([record]);const dir=this.directory(record.id);fs.mkdirSync(dir,{recursive:true});
    try{fs.writeFileSync(path.join(dir,'original'),bytes,{flag:'wx',mode:0o600});writeJSON(path.join(dir,'record.json'),record);}catch(error){for(const name of ['original','record.json'])fs.rmSync(path.join(dir,name),{force:true});fs.rmdirSync(dir);throw error;}
    return record;
  }
}
