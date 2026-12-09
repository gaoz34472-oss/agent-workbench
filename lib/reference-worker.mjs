import fs from 'node:fs';
const [inputPath,outputPath,extension]=process.argv.slice(2);
// The launcher grants the start signal only after applying OS memory limits.
await new Promise(resolve=>{process.stdin.once('data',resolve);process.stdin.resume();});process.stdin.pause();
// Only extracted text is returned. Parser diagnostics can contain machine paths.
console.log=console.warn=console.error=()=>{};
globalThis.fetch=async()=>{throw new Error('Reference parsing cannot access the network');};
let result;
try{const {extractReference}=await import('./reference-parser.mjs');result={result:await extractReference(fs.readFileSync(inputPath),extension)};}
catch(error){const message=String(error.message||'');result={error:/[\u4e00-\u9fff]/.test(message)?message:'文件无法解析，可能已损坏、加密或格式不受支持。请另存为标准格式后重试。'};}
fs.writeFileSync(outputPath,JSON.stringify(result),{mode:0o600,flag:'wx'});
