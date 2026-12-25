const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {decide}=require('../src/database/repositories/providerHealth');
const {allowJobRetry}=require('../src/worker/retryPolicy');
const {pruneEmptyStaging}=require('../src/worker/emptyStaging');
const initial={circuit_failures:0,circuit_cooldown:300};
test('Ambiguous failures never increment provider circuit, including recovery trial',()=>{
 for(const errorCode of ['BROWSER_TIMEOUT','BROWSER_RESOLUTION_FAILED','UNKNOWN_ERROR','PILOT_DOWNLOAD_FAILED']){
  for(let i=0;i<100;i++) assert.equal(decide(initial,{errorCode},false),null);
  assert.equal(decide(initial,{errorCode},true).state,'closed');
 }
});
test('Provider rate limits and browser startup failures still protect worker',()=>{
 assert.equal(decide(initial,{errorCode:'RATE_LIMITED'},false).state,'open');
 assert.equal(decide(initial,{errorCode:'BROWSER_START_FAILED'},false).state,'paused');
 assert.equal(allowJobRetry({retryable:true,errorCode:'BROWSER_TIMEOUT',automaticRetryCount:5}),false);
});
test('Empty staging preview and cleanup preserve partials and unknown directories',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rss-empty-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const token='12345678-1234-1234-1234-123456789abc';
 const empty=path.join(root,'job-1',token,'file-2');
 const partial=path.join(root,'job-2',token,'file-3');
 await fs.mkdir(empty,{recursive:true});await fs.mkdir(partial,{recursive:true});await fs.writeFile(path.join(partial,'a.part'),'abc');await fs.mkdir(path.join(root,'unknown'));
 assert.equal(await pruneEmptyStaging(root,{preview:true}),3);await fs.stat(empty);
 assert.equal(await pruneEmptyStaging(root,{jobId:1,claimToken:token}),3);
 assert.equal(await fs.readFile(path.join(partial,'a.part'),'utf8'),'abc');await fs.stat(path.join(root,'unknown'));
 assert.equal(await pruneEmptyStaging(root),0);
});
