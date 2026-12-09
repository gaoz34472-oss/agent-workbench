import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const roots=['.gitignore','.gitattributes','LICENSE','README.md','README.zh-CN.md','RELEASE-NOTES.md','CONTRIBUTING.md','SECURITY.md','THIRD_PARTY_NOTICES.md','package.json','server.mjs','Setup.cmd','Setup.ps1','Start.cmd','Start.ps1','Stop.cmd','Stop.ps1','Diagnose.cmd','Diagnose.ps1','启动工作台.vbs','停止工作台.vbs'];
const scripts=['Install-Node.ps1','Workbench.Runtime.ps1','Run-ReferenceParser.ps1','Install-Antigravity.ps1','Install-Gemini.ps1','Google-Login.ps1','release-lib.mjs','check-release.mjs','prepare-release.mjs'];
const docs=['quickstart.md','quickstart.zh-CN.md','demos.md','demos.zh-CN.md','releasing.md'];
const extra=['.github/workflows/test.yml','.github/ISSUE_TEMPLATE/bug_report.yml','.github/ISSUE_TEMPLATE/feature_request.yml','.github/pull_request_template.md','examples/procurement-input.json','examples/procurement-expected.json','docs/assets/workflow.svg'];
function walk(root,dir){const full=path.join(root,dir);if(!fs.existsSync(full))throw new Error(`Missing directory: ${dir}`);if(fs.lstatSync(full).isSymbolicLink())throw new Error(`Symbolic links are not release sources: ${dir}`);return fs.readdirSync(full,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(e=>{const name=`${dir}/${e.name}`;if(e.isSymbolicLink())throw new Error(`Symbolic links are not release sources: ${name}`);return e.isDirectory()?walk(root,name):[name];});}
export function releaseFiles(root){return [...roots,...scripts.map(x=>`scripts/${x}`),...docs.map(x=>`docs/${x}`),...extra,...['lib','public','tests'].flatMap(x=>walk(root,x))].sort();}
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
export function checkRelease(root){
 const errors=[];let files;try{files=releaseFiles(root);}catch(e){return[e.message];}
 const paths=new Set(files);
 for(const name of files){const file=path.join(root,name);if(!fs.existsSync(file)){errors.push(`Missing required file: ${name}`);continue;}const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()){errors.push(`Invalid source file: ${name}`);continue;}
  const text=fs.readFileSync(file,'utf8');
  if(!/\.(?:mjs|js|json|css|html|svg|ps1|cmd|vbs|md|ya?ml)$/.test(name)&&!['LICENSE','.gitignore','.gitattributes'].includes(name))errors.push(`Unexpected source file type: ${name}`);
  if(/(?:^|\/)(?:\.data|qa|node_modules|vendor|\.git)(?:\/|$)/i.test(name))errors.push(`Private source path: ${name}`);
  // Test fixtures intentionally contain synthetic path/key examples; they are still checked for long credentials.
  if(!name.startsWith('tests/')&&(/(?:[A-Z]:[\\/]+Users[\\/]+(?!Public\b|Default\b)|\/Users\/[^/]+\/|\/home\/[^/]+\/)/i.test(text)))errors.push(`Potential private machine path: ${name}`);
  if(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{32,}|AIza[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,})/.test(text))errors.push(`Potential credential: ${name}`);
  if(name.endsWith('.md'))for(const match of text.matchAll(/\]\(([^)]+)\)/g)){const link=match[1].split('#')[0];if(!link||/^(?:https?:|mailto:)/i.test(link))continue;let decoded;try{decoded=decodeURIComponent(link);}catch{errors.push(`Invalid link: ${name}`);continue;}const target=path.posix.normalize(path.posix.join(path.posix.dirname(name),decoded));if(!paths.has(target)&&![...paths].some(p=>p.startsWith(target.replace(/\/$/,'')+'/')))errors.push(`Broken local link: ${name} -> ${link}`);}
 }
 try{const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));if(pkg.license!=='MIT')errors.push('package license must be MIT');if(pkg.engines.node!=='>=24.5.0')errors.push('Node minimum must match runtime checks');const demo=JSON.parse(fs.readFileSync(path.join(root,'public/demo-result.json'),'utf8'));if(demo.status!=='verified'||demo.version!=='0.6.0-rc.1'||demo.calls!==2||demo.review?.passed!==true||demo.executions?.some(x=>x.status!=='passed'))errors.push('Recorded demo must retain its verified rc.1 provenance');if(demo.artifact?.total!==4854||demo.artifact?.remaining!==146)errors.push('Recorded demo values differ from fixture');}catch(e){errors.push(`Metadata: ${e.message}`);}
 try{
  const prefix='lib/document-parsers/',manifest=JSON.parse(fs.readFileSync(path.join(root,prefix,'manifest.json'),'utf8')),declared=new Set([prefix+'manifest.json']);
  for(const entry of manifest.files){if(typeof entry.path!=='string'||entry.path.split('/').includes('..')||path.posix.isAbsolute(entry.path)||entry.path.includes('\\'))throw new Error('Invalid bundled parser path');const name=prefix+entry.path;if(declared.has(name))throw new Error('Duplicate bundled parser path');declared.add(name);if(!paths.has(name)||hash(fs.readFileSync(path.join(root,name)))!==entry.sha256)errors.push(`Bundled parser integrity: ${name}`);}
  for(const name of paths)if(name.startsWith(prefix)&&!declared.has(name))errors.push(`Unexpected bundled parser file: ${name}`);
 }catch(e){errors.push(`Bundled parser manifest: ${e.message}`);}
 return errors;
}
export function prepareRelease(root,out){
 root=fs.realpathSync(root);out=path.resolve(out);if(fs.existsSync(out))throw new Error('Output already exists; choose a new directory.');
 const parent=fs.realpathSync(path.dirname(out)),resolved=path.join(parent,path.basename(out));const rel=path.relative(root,resolved);if(!rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)))throw new Error('Output must be outside the source directory.');
 const errors=checkRelease(root);if(errors.length)throw new Error(errors.join('\n'));
 fs.mkdirSync(resolved);const files=releaseFiles(root),manifest={version:JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,files:[]};
 for(const name of files){const data=fs.readFileSync(path.join(root,name));const dest=path.join(resolved,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,data,{flag:'wx'});manifest.files.push({path:name,sha256:hash(data)});}
 fs.writeFileSync(path.join(resolved,'RELEASE.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});return manifest;
}
