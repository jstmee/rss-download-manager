const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {execute}=require('../../src/management/commands');
const {createDownloadJob}=require('../../src/database/repositories/downloads');
before(verifyTestDatabase); after(()=>pool.end());
test('Manual confirmation completes a post without local files and cancels its queued job',()=>isolatedTest(async db=>{
    const f=await createFixture(db);
    const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
    await assert.rejects(execute(['complete-manual',f.post.id],db));
    assert.equal((await execute(['complete-manual',f.post.id,'confirm'],db)).status,'completed');
    const post=(await db.query('SELECT * FROM posts WHERE id=$1',[f.post.id])).rows[0];
    assert.equal(post.completion_method,'manual');
    assert.equal((await db.query('SELECT status FROM download_jobs WHERE id=$1',[job.id])).rows[0].status,'cancelled');
    assert.equal((await db.query('SELECT id FROM download_files WHERE post_id=$1',[f.post.id])).rowCount,0);
    assert.equal((await execute(['complete-manual',f.post.id,'confirm'],db)).status,'completed');
}));
