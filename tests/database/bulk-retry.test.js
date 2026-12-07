const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {execute}=require('../../src/management/commands');
const {createDownloadJob}=require('../../src/database/repositories/downloads');
const {upsertPostLink}=require('../../src/database/repositories/links');
before(verifyTestDatabase); after(()=>pool.end());
async function fixture(db,code='PILOT_DOWNLOAD_FAILED',status='failed') {
    const f=await createFixture(db);
    await upsertPostLink({postId:f.post.id,url:`https://${f.domain}/synthetic`},db);
    const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
    await db.query('UPDATE download_jobs SET status=$2,last_error_code=$3,retry_mode=\'manual\' WHERE id=$1',[job.id,status,code]);
    return {...f,job};
}
test('Bulk retry preview does not mutate; confirmation preserves circuit and is idempotent',()=>isolatedTest(async db=>{
    const f=await fixture(db);
    await execute(['pause-provider',f.host.code],db);
    const preview=await execute(['retry-provider',f.host.code],db);
    assert.equal(preview.eligible,1);
    assert.equal((await db.query('SELECT status FROM download_jobs WHERE id=$1',[f.job.id])).rows[0].status,'failed');
    assert.deepEqual((await execute(['retry-provider',f.host.code,'confirm'],db)).requeued,[f.job.id]);
    assert.equal((await db.query('SELECT circuit_state FROM hosts WHERE id=$1',[f.host.id])).rows[0].circuit_state,'paused');
    assert.equal((await execute(['retry-provider',f.host.code,'confirm'],db)).eligible,0);
}));
test('Bulk retry excludes promotion holds and unrelated providers',()=>isolatedTest(async db=>{
    const a=await fixture(db,'PILOT_AWAITING_PROMOTION','partial');
    const b=await fixture(db);
    assert.equal((await execute(['retry-provider',a.host.code,'confirm'],db)).eligible,0);
    assert.equal((await db.query('SELECT status FROM download_jobs WHERE id=$1',[b.job.id])).rows[0].status,'failed');
}));
test('Bulk retry excludes dead links and disabled providers',()=>isolatedTest(async db=>{
    const a=await fixture(db),b=await fixture(db);
    await db.query("UPDATE post_links SET status='dead' WHERE post_id=$1",[a.post.id]);
    await db.query('UPDATE hosts SET enabled=false WHERE id=$1',[b.host.id]);
    for(const f of [a,b]) assert.equal((await execute(['retry-provider',f.host.code],db)).eligible,0);
}));
test('Bulk retry rejects invalid confirmation and unknown provider',()=>isolatedTest(async db=>{
    await assert.rejects(execute(['retry-failed','yes'],db),/Usage/);
    await assert.rejects(execute(['retry-provider','nonexistent-provider'],db),/Provider not found/);
}));
