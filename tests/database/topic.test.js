const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {execute}=require('../../src/management/commands');
const {parseTopic}=require('../../src/management/topic');
const {upsertPostLink}=require('../../src/database/repositories/links');
const {createDownloadJob}=require('../../src/database/repositories/downloads');
before(verifyTestDatabase); after(()=>pool.end());
test('Topic search accepts website and topic or combined code',()=>isolatedTest(async db=>{
    const f=await createFixture(db);
    for(const args of [[f.website.code,'12345'],[`${f.website.code}_12345`],[f.website.code,'topic/12345']]) {
        const result=await execute(['topic',...args,'--details'],db);
        assert.equal(result.found,1);
        assert.equal(result.matches[0].post.id,f.post.id);
        assert.equal(result.matches[0].searchCode,`${f.website.code}_12345`);
    }
}));
test('Topic IDs shared across websites remain distinct',()=>isolatedTest(async db=>{
    const a=await createFixture(db),b=await createFixture(db);
    const result=await execute(['topic','12345','--details'],db);
    assert.ok(result.matches.some(m=>m.post.id===a.post.id));
    assert.ok(result.matches.some(m=>m.post.id===b.post.id));
    assert.equal((await execute(['topic',b.website.code,'12345','--details'],db)).found,1);
    assert.equal((await execute(['topic',b.website.code,'999999999','--details'],db)).found,0);
}));
test('Topic lookup includes failure reason and original download links',()=>isolatedTest(async db=>{
    const f=await createFixture(db),url=`https://${f.domain}/synthetic`;
    await upsertPostLink({postId:f.post.id,url},db);
    const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
    await db.query("UPDATE download_jobs SET status='failed',last_error_code='FILE_NOT_FOUND',last_error_message='Synthetic failure',retry_mode='manual' WHERE id=$1",[job.id]);
    const {matches:[m]}=await execute(['topic',f.website.code,'12345','--details'],db);
    assert.equal(m.jobs[0].last_error_code,'FILE_NOT_FOUND');
    assert.equal(m.links[0].url,url);
    assert.equal(m.post.status,'pending');
}));
test('Topic lookup rejects malformed inputs',()=>{
    for(const args of [[],['bad_code','123'],['site','abc'],['site','1','2'],['1 OR 1=1']]) assert.throws(()=>parseTopic(args),/Usage/);
});

test('Compact topic output shows preferred links and failure without internal records',()=>isolatedTest(async db=>{
    const f=await createFixture(db),url=`https://${f.domain}/synthetic`;
    await db.query('UPDATE hosts SET automatic_download_enabled=false WHERE id<>$1',[f.host.id]);
    await upsertPostLink({postId:f.post.id,url},db);
    await upsertPostLink({postId:f.post.id,url:'https://unknown.invalid/other'},db);
    const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
    await db.query("UPDATE download_jobs SET status='failed',last_error_code='BROWSER_TIMEOUT',retry_mode='manual' WHERE id=$1",[job.id]);
    for (const args of [[f.website.code,'12345'],[`${f.website.code}_12345`],['12345']]) {
        const output=await execute(['topic',...args],db);
        assert.ok(output.includes(`${f.website.code}_12345`));
        assert.ok(output.includes('Status: failed'));
        assert.ok(output.includes('BROWSER_TIMEOUT'));
        assert.ok(output.includes(`${f.host.code} (Preferred host)`));
        assert.ok(output.includes(url));
        assert.ok(output.includes('https://unknown.invalid/other'));
        assert.ok(output.includes('Not downloaded'));
    }
}));
