import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {prepareAntigravityScope,managedAntigravity,AntigravityLogin} from '../lib/antigravity-install.mjs';
function root(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wb-agy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('owned Antigravity profile denies tool access and refuses changed permissions',t=>{
 const dataDir=root(t),scope=prepareAntigravityScope(dataDir);
 const settings=JSON.parse(fs.readFileSync(scope.settingsFile,'utf8'));
 assert.equal(settings.toolPermission,'strict');assert.equal(settings.agentMode,'');assert.ok(settings.permissions.deny.includes('read_file(*)'));assert.ok(settings.permissions.deny.includes('command(*)'));
 assert.ok(scope.args.includes('--include-default-customizations=false'));assert.ok(!scope.args.includes('--dangerously-skip-permissions'));
 settings.permissions.allow=['command(*)'];fs.writeFileSync(scope.settingsFile,JSON.stringify(settings));
 assert.throws(()=>prepareAntigravityScope(dataDir),/权限配置/);
});
test('managed installation does not trust a missing or altered manifest',t=>{assert.equal(managedAntigravity(root(t)),null);});
test('new Google login stays busy until official authentication resolves and can be cancelled',async t=>{
 let resolveAuth,closed=0;const auth=new Promise(r=>resolveAuth=r);
 const rpc={open:async()=>{},authenticate:()=>auth,close:async()=>{closed++;}};
 const login=new AntigravityLogin({dataDir:root(t),installer:async()=>{},installed:()=>true,createRPC:()=>rpc,executable:()=>({command:'fixture'})});
 assert.equal((await login.start()).state,'waiting');assert.equal(login.busy,true);
 await assert.rejects(login.finish(),/授权尚未完成/);
 resolveAuth({});await login.pending;assert.equal(login.busy,false);assert.match(login.status().message,/授权完成/);assert.equal(closed,1);
 assert.equal((await login.finish()).provider,'antigravity-cli');await login.shutdown();
});
test('login cancellation closes only its owned client and does not report success',async t=>{
 let closed=0;const rpc={open:async()=>{},authenticate:()=>new Promise(()=>{}),close:async()=>{closed++;}};
 const login=new AntigravityLogin({dataDir:root(t),installer:async()=>{},installed:()=>true,createRPC:()=>rpc,executable:()=>({command:'fixture'})});
 await login.start();await login.cancel();assert.equal(login.busy,false);assert.match(login.status().message,/取消/);assert.equal(closed,1);
});

test('cancel during initialization cannot close or overwrite a newer login',async t=>{
 let finishOpen,firstClosed=0,secondClosed=0,calls=0;
 const first={open:()=>new Promise(r=>finishOpen=r),close:async()=>{firstClosed++;}};
 const second={open:async()=>{},authenticate:()=>new Promise(()=>{}),close:async()=>{secondClosed++;}};
 const login=new AntigravityLogin({dataDir:root(t),installer:async()=>{},installed:()=>true,createRPC:()=>++calls===1?first:second,executable:()=>({command:'fixture'})});
 const attempt=login.start();await new Promise(r=>setImmediate(r));await login.cancel();await login.start();finishOpen();
 await assert.rejects(attempt,/取消/);assert.equal(login.state,'waiting');assert.equal(login.rpc,second);assert.equal(secondClosed,0);assert.ok(firstClosed>=1);await login.cancel();
});
