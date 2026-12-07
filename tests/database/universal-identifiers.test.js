const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {execute}=require('../../src/management/commands');
const {createDownloadJob}=require('../../src/database/repositories/downloads');
before(verifyTestDatabase); after(()=>pool.end());
test('Post commands accept stable code and separate arguments',()=>isolatedTest(async db=>{
 const f=await createFixture(db),code=f.website.code+'_12345';
 assert.equal((await execute(['info',code],db)).post.id,f.post.id);
 assert.equal((await execute(['info',f.website.code,'12345'],db)).post.post_code,code);
 assert.deepEqual(await execute(['links',code],db),await execute(['links',f.post.id],db));
 await execute(['set-title',code,'Synthetic title'],db);
 assert.equal((await execute(['info',code],db)).post.title,'Synthetic title');
}));
test('Job commands resolve current job and lists expose code',()=>isolatedTest(async db=>{
 const f=await createFixture(db),code=f.website.code+'_12345';
 const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
 assert.equal((await execute(['progress',code],db)).job_id,job.id);
 assert.deepEqual(await execute(['attempts',code],db),[]);
 assert.ok((await execute(['queued','1000'],db)).some(j=>j.job_id===job.id&&j.post_code===code));
 await assert.rejects(execute(['retry',code],db),/No eligible/);
}));
test('Registered topic URL resolves without network access',()=>isolatedTest(async db=>{
 const f=await createFixture(db);
 const domain=`topic-${f.website.code}.example`;
 await require('../../src/database/repositories/websiteDomains').addWebsiteDomain(f.website.id,domain,db);
 assert.equal((await execute(['info',`https://${domain}/topic/12345-title/`],db)).post.id,f.post.id);
 await assert.rejects(execute(['info','https://unregistered.invalid/topic/12345'],db),/Post not found/);
}));
test('Collection assignment accepts post codes',()=>isolatedTest(async db=>{
 const f=await createFixture(db),code=f.website.code+'_12345';
 const c=await execute(['create-collection','Synthetic '+f.website.code],db);
 await execute(['assign-collection',c.id,code],db);
 assert.ok((await execute(['collection-posts',c.id],db)).some(p=>p.post_code===code));
 await execute(['remove-collection-posts',c.id,code],db);
 assert.equal((await execute(['collection-posts',c.id],db)).length,0);
}));
