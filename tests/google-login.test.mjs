import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {GoogleLogin} from '../lib/google-login.mjs';

test('Google login launch is exclusive and never treats process exit as authentication',async()=>{
  let release;const pending=new Promise(r=>release=r);const child=new EventEmitter();let launches=0;
  const login=new GoogleLogin({dataDir:'unused',installer:async()=>pending,launcher:async()=>{launches++;return child;},installed:()=>true,stopper:async()=>child.emit('close',0)});
  const start=login.start();assert.equal(login.status().state,'launching');await assert.rejects(login.start(),/正在/);
  release();await start;assert.equal(login.status().state,'waiting');assert.equal(launches,1);
  child.emit('close',0);assert.equal(login.status().state,'idle');assert.equal(login.status().authenticated,undefined);
});
test('login finish waits for owned shutdown and errors hide sensitive strings',async()=>{
  const child=new EventEmitter();let stopped=false;
  const login=new GoogleLogin({dataDir:'unused',installer:async()=>{},launcher:async()=>child,installed:()=>true,stopper:async()=>{stopped=true;child.emit('close',0);}});
  await login.start();await login.finish();assert.equal(stopped,true);assert.equal(login.status().state,'idle');
  const broken=new GoogleLogin({dataDir:'unused',installed:()=>false,installer:async()=>{throw new Error('Bearer secret-value sk-secretvalue');}});
  await assert.rejects(broken.start());assert.equal(broken.status().state,'error');assert(!JSON.stringify(broken.status()).includes('secret-value'));
});

test('shutdown during pending launch stops the resulting owned child',async()=>{
  let release;const launched=new Promise(r=>release=r),child=new EventEmitter();let stopped=false;
  const login=new GoogleLogin({dataDir:'unused',installer:async()=>{},launcher:()=>launched,installed:()=>true,stopper:async process=>{assert.equal(process,child);stopped=true;child.emit('close',0);}});
  const pending=login.start();await new Promise(r=>setImmediate(r));await login.shutdown();release(child);
  await assert.rejects(pending,/关闭/);assert.equal(stopped,true);assert.equal(login.busy,false);
});

test('system Gemini settings block interactive login before installation or launch', async t => {
  const key = 'GEMINI_CLI_SYSTEM_SETTINGS_PATH';
  const previous = process.env[key];
  process.env[key] = 'unused-settings.json';
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  let installs = 0;
  let launches = 0;
  const login = new GoogleLogin({
    dataDir: 'unused',
    installer: async () => { installs++; },
    launcher: async () => { launches++; return new EventEmitter(); },
    installed: () => false
  });
  await assert.rejects(login.start(), /系统级设置/);
  assert.equal(installs, 0);
  assert.equal(launches, 0);
  assert.equal(login.busy, false);
});
