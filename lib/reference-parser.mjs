import path from 'node:path';
import fs from 'node:fs';
import {inflateRawSync,crc32} from 'node:zlib';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {DOMParser}=require('./document-parsers/xmldom/lib/index.js');
export const MAX_REFERENCE_BYTES=20*1024*1024,MAX_REFERENCE_CHARS=80000;
export const REFERENCE_EXTENSIONS=['.docx','.pdf','.pptx','.txt','.md','.csv','.json'];
function fail(message){throw new Error(message);}
function decode(bytes){
  let encoding='utf-8';if(bytes[0]===255&&bytes[1]===254)encoding='utf-16le';else if(bytes[0]===254&&bytes[1]===255)encoding='utf-16be';
  try{const text=new TextDecoder(encoding,{fatal:true}).decode(bytes);if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))fail('文件不是可读取的文本。');return text.replaceAll('\r\n','\n');}catch{fail('文本编码无效，请另存为 UTF-8 或带 BOM 的 UTF-16 文本。');}
}
function archive(buffer){
  const bad=()=>fail('Office 文件损坏或采用了不支持的 ZIP 格式。');
  if(buffer.length<22)bad();let end=-1;
  for(let i=buffer.length-22;i>=Math.max(0,buffer.length-65557);i--)if(buffer.readUInt32LE(i)===0x06054b50&&i+22+buffer.readUInt16LE(i+20)===buffer.length){end=i;break;}
  if(end<0)bad();const count=buffer.readUInt16LE(end+10),start=buffer.readUInt32LE(end+16),size=buffer.readUInt32LE(end+12);
  if(buffer.readUInt16LE(end+4)||buffer.readUInt16LE(end+6)||count>4096||count!==buffer.readUInt16LE(end+8)||start+size!==end)bad();
  const entries=new Map();let p=start,total=0;
  for(let i=0;i<count;i++){
    if(p+46>end||buffer.readUInt32LE(p)!==0x02014b50)bad();
    const flags=buffer.readUInt16LE(p+8),method=buffer.readUInt16LE(p+10),crc=buffer.readUInt32LE(p+16),compressed=buffer.readUInt32LE(p+20),expanded=buffer.readUInt32LE(p+24),nl=buffer.readUInt16LE(p+28),el=buffer.readUInt16LE(p+30),cl=buffer.readUInt16LE(p+32),offset=buffer.readUInt32LE(p+42);
    if(p+46+nl+el+cl>end)bad();const name=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(p+46,p+46+nl));
    if(!name||/[\\:\u0000]/.test(name)||name.startsWith('/')||name.split('/').includes('..')||entries.has(name))fail('Office 压缩包含无效、重复或越界的文件路径。');
    if(flags&1)fail('不能读取加密的 Office 文件，请先另存为未加密的副本。');
    if(![0,8].includes(method)||offset+30>start)bad();total+=expanded;if(total>100*1024*1024)fail('Office 文件解压后过大，请拆分文件。');
    entries.set(name,{method,crc,compressed,expanded,offset});p+=46+nl+el+cl;
  }
  if(p!==end)bad();let readBytes=0;
  return {names:[...entries.keys()],has:name=>entries.has(name),read(name){
    const e=entries.get(name);if(!e)fail('Office 文件缺少必要的正文结构。');
    if(e.expanded>8*1024*1024||(readBytes+=e.expanded)>32*1024*1024)fail('Office 正文解压后过大，请拆分文件。');
    const o=e.offset;if(buffer.readUInt32LE(o)!==0x04034b50)bad();const nl=buffer.readUInt16LE(o+26),el=buffer.readUInt16LE(o+28),at=o+30+nl+el;
    if(at+e.compressed>start||buffer.subarray(o+30,o+30+nl).toString('utf8')!==name||buffer.readUInt16LE(o+8)!==e.method||buffer.readUInt16LE(o+6)&1)bad();
    const raw=buffer.subarray(at,at+e.compressed);const bytes=e.method===8?inflateRawSync(raw,{maxOutputLength:Math.max(1,e.expanded)}):raw;
    if(bytes.length!==e.expanded||crc32(bytes)!==e.crc)bad();return decode(bytes);
  }};
}
function xml(text){
  if(/<!DOCTYPE|<!ENTITY/i.test(text))fail('Office 文件含不支持的 DOCTYPE 或实体声明。');
  return new DOMParser({onError(){fail('Office XML 正文结构损坏。');}}).parseFromString(text,'application/xml');
}
const elements=(doc,name)=>Array.from(doc.getElementsByTagNameNS('*',name));
function textTree(node,depth=0){
  if(depth>128)fail('Office 正文嵌套过深。');
  const name=node.localName;
  if(name==='AlternateContent'&&node.namespaceURI==='http://schemas.openxmlformats.org/markup-compatibility/2006'){
    const children=Array.from(node.childNodes||[]).filter(n=>n.nodeType===1);
    // Text extraction understands standard Word/Drawing text inside a choice.
    // Read one representation only; the fallback often repeats the same textbox.
    const choice=children.find(n=>n.localName==='Choice'&&elements(n,'t').some(t=>/wordprocessingml|drawingml/.test(t.namespaceURI||'')));
    const selected=choice||children.find(n=>n.localName==='Fallback');return selected?textTree(selected,depth+1):'';
  }
  if(name==='del'||name==='instrText'||name==='delText')return '';
  if(name==='t')return node.textContent||'';
  if(name==='tab')return '\t';if(['br','cr'].includes(name))return '\n';
  let text='';for(const child of Array.from(node.childNodes||[])){text+=textTree(child,depth+1);if(text.length>MAX_REFERENCE_CHARS)fail('文件正文超过 80,000 字符，请拆分后导入。');}
  return text+(['p','tr'].includes(name)?'\n':name==='tc'?'\t':'');
}
function relations(zip,relPath,base){
  if(!zip.has(relPath))return new Map();const doc=xml(zip.read(relPath)),map=new Map();
  for(const r of elements(doc,'Relationship')){
    if(r.getAttribute('TargetMode')==='External')continue;
    const target=r.getAttribute('Target');if(!target||/[\\:\u0000]/.test(target))fail('Office 关系路径无效。');
    const full=target.startsWith('/')?target.slice(1):path.posix.normalize(path.posix.join(base,target));
    if(full.startsWith('../')||!full.startsWith('ppt/'))fail('Office 关系路径超出文档范围。');
    map.set(r.getAttribute('Id'),{path:full,type:r.getAttribute('Type')});
  }return map;
}
function office(bytes,extension){
  if(bytes.subarray(0,8).equals(Buffer.from([208,207,17,224,161,177,26,225])))fail('Office 文件已加密或采用旧格式，请解密并另存为 DOCX/PPTX。');
  const zip=archive(bytes),sections=[];
  if(extension==='.docx'){
    sections.push({label:'正文',text:textTree(xml(zip.read('word/document.xml')))});
    for(const name of zip.names.filter(n=>/^word\/(?:header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(n)).sort())sections.push({label:`附加文字 ${path.posix.basename(name)}`,text:textTree(xml(zip.read(name)))});
  }else{
    const doc=xml(zip.read('ppt/presentation.xml')),rels=relations(zip,'ppt/_rels/presentation.xml.rels','ppt');
    const slides=elements(doc,'sldId');if(slides.length>500)fail('PPTX 超过 500 张幻灯片，请拆分后导入。');
    for(const [i,s] of slides.entries()){
      const id=s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||s.getAttribute('r:id');
      const rel=rels.get(id);if(!rel?.type.endsWith('/slide'))fail('PPTX 幻灯片关系不完整。');
      sections.push({label:`幻灯片 ${i+1}`,text:textTree(xml(zip.read(rel.path)))});
      const base=path.posix.dirname(rel.path),side=path.posix.join(base,'_rels',path.posix.basename(rel.path)+'.rels');
      for(const n of relations(zip,side,base).values())if(n.type.endsWith('/notesSlide'))sections.push({label:`幻灯片 ${i+1} 备注`,text:textTree(xml(zip.read(n.path)))});
    }
  }
  return {sections,warnings:['提取正文与表格文字；图片、图表、公式及复杂排版可能未完整保留，请对照原件。'],parser:'Open XML / xmldom 0.9.12'};
}
async function pdf(bytes){
  if(bytes.subarray(0,1024).indexOf('%PDF-')<0)fail('文件不是有效 PDF。');
  const {getDocument}=await import('./document-parsers/pdfjs/pdf.mjs');
  const resources=JSON.parse(fs.readFileSync(new URL('./document-parsers/pdfjs/resources.json',import.meta.url),'utf8'));
  class LocalResources {async fetch({kind,filename}){const group=resources[kind];if(!group||!Object.hasOwn(group,filename))throw new Error('Unknown bundled PDF resource');return new Uint8Array(Buffer.from(group[filename],'base64'));}}
  const task=getDocument({data:Uint8Array.from(bytes),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,useWasm:false,useWorkerFetch:false,BinaryDataFactory:LocalResources,cMapUrl:'local/',standardFontDataUrl:'local/',verbosity:0});
  let doc;try{
    doc=await task.promise;if(doc.numPages>500)fail('PDF 超过 500 页，请拆分后导入。');
    const sections=[],empty=[];let total=0;
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n),content=await page.getTextContent();let text='';
      for(const item of content.items)if(typeof item.str==='string'){text+=item.str+(item.hasEOL?'\n':' ');if(text.length+total>MAX_REFERENCE_CHARS)fail('文件正文超过 80,000 字符，请拆分后导入。');}
      text=text.trim();total+=text.length;if(!text)empty.push(n);sections.push({label:`第 ${n} 页`,text});page.cleanup();
    }
    if(empty.length===doc.numPages)fail('PDF 没有可提取文字，可能是扫描版。请先 OCR 识别并导出带文字层的 PDF。');
    return {sections,parser:'PDF.js 6.5.438',warnings:['PDF 提取文字，不识别图片内容；复杂分栏、表格和公式请对照原件。',...(empty.length?[`以下页未提取到文字，可能需要 OCR：${empty.join('、')}`]:[])]};
  }catch(error){if(error.name==='PasswordException')fail('PDF 已加密，请先解密并另存副本。');throw error;}finally{await task.destroy();}
}
export async function extractReference(input,extension){
  const bytes=Buffer.from(input);if(!REFERENCE_EXTENSIONS.includes(extension))fail('不支持此格式；旧版 Word/PPT 请转换为 .docx / .pptx。');
  if(!bytes.length||bytes.length>MAX_REFERENCE_BYTES)fail('文件不能为空，且每个文件不能超过 20 MiB。');
  let result;if(extension==='.pdf')result=await pdf(bytes);else if(['.docx','.pptx'].includes(extension))result=office(bytes,extension);else result={sections:[{label:'文本',text:decode(bytes)}],warnings:[],parser:'Unicode text'};
  result.sections=result.sections.map(s=>({...s,text:s.text.trim()}));
  if(!result.sections.some(s=>s.text))fail('文件没有可提取的文字，请确认正文或先进行 OCR。');
  result.text=result.sections.map(s=>`[${s.label}]\n${s.text||'（本节没有提取到文字）'}`).join('\n\n');
  if(result.text.length>MAX_REFERENCE_CHARS)fail('文件正文超过 80,000 字符，请拆分后导入。');
  return result;
}
