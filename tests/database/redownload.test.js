const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {prepare}=require('../../src/management/redownload');
const hosts=require('../../src/database/repositories/hosts');
const links=require('../../src/database/repositories/links');
const downloads=require('../../src/database/repositories/downloads');
before(verifyTestDatabase); after(()=>pool.end());
test('redownload preview and confirmation preserve original completion and prevent duplicate active jobs',()=>isolatedTest(async db=>{
    const {post,domain}=await createFixture(db);
    const host=await hosts.upsertHost({code:'cloudfam',name:'Cloudfam',automaticDownloadEnabled:true,priority:1},db);
    await hosts.addHostDomain(host.id,`redownload-${domain}`,db);
    await links.upsertPostLink({postId:post.id,url:`https://redownload-${domain}/synthetic`},db);
    await db.query("UPDATE posts SET status='completed',completion_method='manual',completed_at=now() WHERE id=$1",[post.id]);
    const original=(await db.query('SELECT * FROM posts WHERE id=$1',[post.id])).rows[0];
    const preview=await prepare([String(post.id)],db,false);
    assert.equal(preview.provider,'cloudfam');
    assert.equal(await downloads.getActiveDownloadJob(post.id,db),null);
    const job=await prepare([String(post.id)],db,true);
    assert.equal(job.is_redownload,true);
    assert.equal(job.status,'queued');
    await assert.rejects(prepare([String(post.id)],db,true),/active job/);
    assert.deepEqual((await db.query('SELECT * FROM posts WHERE id=$1',[post.id])).rows[0],original);
}));
test('pending posts cannot be redownloaded',()=>isolatedTest(async db=>{
    const {post}=await createFixture(db);
    await assert.rejects(prepare([String(post.id)],db,true),/completed post/);
}));
