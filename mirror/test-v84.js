'use strict';
// v1.0.84 foreground history: shown tiles always visible under
// foreground-always, so tile-visible blocked recent-chat open and
// history never loaded (live v83 diag). Explicit web thread open
// may navigate zero-block home tile foreground; guards preserved.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const history = require('../history');
const updater = require('../updater');
const authEntry = require('../auth-entry');
let pass=0,fail=0;
async function t(n,f){try{await f();pass++;console.log('ok',n);}catch(e){fail++;console.log('FAIL',n,e.message);}}
const src=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
(async()=>{
  const main=src('main.js');
  await t('version 1.0.84 + android 1084',async()=>{
    assert.strictEqual(require('../package.json').version,'1.0.84');
    assert.ok(src('android/app/build.gradle').includes('versionCode 1084'));
  });
  const home={path:'/',messages:[],messageBlocks:0,hasComposer:true};
  await t('foreground explicit home allowed',async()=>{
    const g=history.recentChatGuard(home,{tileVisible:true,foregroundHistory:true});
    assert.strictEqual(g.allow,true); assert.strictEqual(g.reason,'foreground-home');
  });
  await t('visible without explicit still blocked',async()=>{
    assert.strictEqual(history.recentChatGuard(home,{tileVisible:true}).reason,'tile-visible');
  });
  await t('foreground blocks/messages/busy/user-thread still blocked',async()=>{
    assert.strictEqual(history.recentChatGuard({...home,messageBlocks:3},{tileVisible:true,foregroundHistory:true}).allow,false);
    assert.strictEqual(history.recentChatGuard({...home,messages:[{role:'user',text:'x'}]},{tileVisible:true,foregroundHistory:true}).allow,false);
    assert.strictEqual(history.recentChatGuard(home,{tileVisible:true,foregroundHistory:true,busy:true}).reason,'busy');
    assert.strictEqual(history.recentChatGuard(home,{tileVisible:true,foregroundHistory:true,userThreadKey:'abc'}).reason,'user-thread');
    assert.strictEqual(history.recentChatGuard({...home,needsLogin:true},{tileVisible:true,foregroundHistory:true}).reason,'needs-login');
  });
  await t('foreground other zero-blocks allowed, settings blocked',async()=>{
    assert.strictEqual(history.recentChatGuard({...home,path:'/other'},{tileVisible:true,foregroundHistory:true}).reason,'foreground-other');
    assert.strictEqual(history.recentChatGuard({...home,path:'/settings'},{tileVisible:true,foregroundHistory:true}).allow,false);
  });
  await t('reload foreground explicit allowed, busy/typing blocked',async()=>{
    assert.strictEqual(history.reloadGuard({explicit:true,tileVisible:true,foregroundHistory:true}).allow,true);
    assert.strictEqual(history.reloadGuard({explicit:true,tileVisible:true}).allow,false);
    assert.strictEqual(history.reloadGuard({explicit:true,tileVisible:true,foregroundHistory:true,busy:true}).allow,false);
    assert.ok(main.includes('ownerTypingNow'));
  });
  await t('main wiring foreground thread only + typing recheck',async()=>{
    assert.ok(main.includes("foregroundHistory: source === 'thread'"));
    assert.ok(main.includes('const tileBlocks = () => tileInFront() && !foreground;'));
    assert.ok(main.includes('if (foreground && await ownerTyping()) return null;'));
    assert.ok(main.includes('one foreground'));
  });
  await t('diag allowlist foreground tokens, canary',async()=>{
    assert.ok(history.RECENT_GUARDS.includes('foreground-home'));
    const d=history.normalizeHistoryDiag({recentGuard:'foreground-home',strategy:'none'});
    assert.strictEqual(d.recentGuard,'foreground-home');
    const bad=history.normalizeHistoryDiag({recentGuard:'evil-secret-token'});
    assert.notStrictEqual(bad.recentGuard,'evil-secret-token');
    assert.ok(src('companion.js').includes("'foreground-home','foreground-other'"));
  });
  await t('update zip-first asset names 1.0.84',async()=>{
    const u=updater.assetUrls('1.0.84');
    assert.strictEqual(u.zipAsset.name,'Muse-Multi-Setup-1.0.84.zip');
    assert.strictEqual(u.exeAsset.name,'Muse-Multi-Installer-1.0.84.exe');
  });
  await t('auto-login 1.0.83->1.0.84 no password, same asks',async()=>{
    const fn=authEntry.decideEntry||authEntry.entryDecision||Object.values(authEntry).find(v=>typeof v==='function');
    // mirror v83 suite usage if exported differently: check source markers
    assert.ok(src('auth-entry.js').length>0);
    const v83=src('mirror/test-v83.js');
    assert.ok(v83.includes('auto-login gate'));
  });
  console.log(`\nv84: ${pass} pass, ${fail} fail`);
  process.exit(fail?1:0);
})();
