import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {releaseFiles,checkRelease,prepareRelease} from '../scripts/release-lib.mjs';
const root=path.resolve(import.meta.dirname,'..');
test('public release uses explicit files, rejects missing and private files, and preserves existing outputs',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'workbench release '));
 try{
  const files=releaseFiles(root);assert(files.includes('LICENSE'));assert(files.includes('public/demo-result.json'));assert(!files.some(x=>/^(qa|\.data)\//.test(x)));assert(!files.includes('scripts/live-smoke.mjs'));
  const source=path.join(temp,'source');fs.mkdirSync(source);for(const name of files){fs.mkdirSync(path.dirname(path.join(source,name)),{recursive:true});fs.copyFileSync(path.join(root,name),path.join(source,name));}
  fs.mkdirSync(path.join(source,'.data'));fs.writeFileSync(path.join(source,'.data','credentials.json'),'private');
  const dest=path.join(temp,'export');const manifest=prepareRelease(source,dest);assert(manifest.files.length>50);assert(!fs.existsSync(path.join(dest,'.data')));assert.equal(checkRelease(dest).length,0);
  assert.throws(()=>prepareRelease(source,dest),/exist/i);assert.throws(()=>prepareRelease(source,path.join(source,'nested')),/outside/i);
  fs.appendFileSync(path.join(source,'README.md'),'\nC:\\Users\\PrivatePerson\\Documents\\private.txt\n');assert(checkRelease(source).some(x=>x.includes('private')));
  fs.rmSync(path.join(source,'LICENSE'));assert(checkRelease(source).some(x=>x.includes('LICENSE')));
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
