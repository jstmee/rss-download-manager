const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {execute,pagination,id}=require('../../src/management/commands');
const {createDownloadJob}=require('../../src/database/repositories/downloads');
before(verifyTestDatabase); after(()=>pool.end());
test('Management validates pagination and bigint IDs',()=>{assert.deepEqual(pagination([]),{limit:100,offset:0}); assert.throws(()=>pagination(['1001'])); assert.throws(()=>id('1 OR 1=1')); assert.equal(id('9007199254740993'),'9007199254740993');});
test('Management lists pending posts and stats',()=>isolatedTest(async db=>{const f=await createFixture(db); assert.ok((await execute(['pending','1000'],db)).some(p=>p.postId===f.post.id)); assert.ok(Number((await execute(['stats'],db)).posts.pending)>0);}));
test('Management info and queued job listing',()=>isolatedTest(async db=>{const f=await createFixture(db); const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db); assert.ok((await execute(['queued','1000'],db)).some(j=>j.job_id===job.id)); assert.equal((await execute(['info',f.post.id],db)).post.id,f.post.id);}));
test('Management ignore and restore',()=>isolatedTest(async db=>{const f=await createFixture(db); assert.equal((await execute(['ignore',f.post.id,'not-interested'],db)).status,'ignored'); assert.equal((await execute(['restore',f.post.id],db)).status,'pending');}));
test('Management rejects retry of queued job',()=>isolatedTest(async db=>{const f=await createFixture(db); const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db); await assert.rejects(execute(['retry',job.id],db),/No eligible/);}));
const linkRepo=require('../../src/database/repositories/links');
test('Management inspects job progress and attempts',()=>isolatedTest(async db=>{const f=await createFixture(db); const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db); assert.equal(Number((await execute(['progress',job.id],db)).total_files),0); assert.deepEqual(await execute(['attempts',job.id],db),[]);}));
test('Management inspects post files and history',()=>isolatedTest(async db=>{const f=await createFixture(db); assert.deepEqual(await execute(['files',f.post.id],db),[]); assert.ok((await execute(['history',f.post.id],db)).length>0);}));
test('Management searches literal title text',()=>isolatedTest(async db=>{const f=await createFixture(db); await db.query('UPDATE posts SET custom_title=$1 WHERE id=$2',['Unique literal %_ '+f.post.id,f.post.id]); assert.ok((await execute(['search','%_ '+f.post.id],db)).some(p=>p.post_id===f.post.id));}));
test('Management lists and changes link status',()=>isolatedTest(async db=>{const f=await createFixture(db); const {link}=await linkRepo.upsertPostLink({postId:f.post.id,url:'https://unknown.example/test-'+f.post.id},db); assert.ok((await execute(['links',f.post.id],db)).some(l=>l.id===link.id)); assert.ok((await execute(['unknown-links'],db)).some(l=>l.hostname==='unknown.example')); assert.equal((await execute(['disable-link',link.id],db)).status,'disabled'); assert.equal((await execute(['restore-link',link.id],db)).status,'unknown');}));
test('Management lists dead links',()=>isolatedTest(async db=>{const f=await createFixture(db); const {link}=await linkRepo.upsertPostLink({postId:f.post.id,url:'https://unknown.example/dead-'+f.post.id},db); await linkRepo.recordLinkFailure(link.id,{errorCode:'FILE_NOT_FOUND',errorMessage:'Synthetic failure',permanent:true},db); assert.ok((await execute(['dead-links','1000'],db)).some(l=>l.link_id===link.id));}));
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const manual=require('../../src/management/manual');
const storageRepo=require('../../src/database/repositories/storage');
test('Manual registration verifies bytes and completes only on explicit confirmation',()=>isolatedTest(async db=>{
    const f=await createFixture(db); const root=await fs.mkdtemp(path.join(os.tmpdir(),'manual-db-'));
    try {
        await fs.writeFile(path.join(root,'sample.zip'),'synthetic');
        const location=await storageRepo.registerStorageLocation({code:'manual-'+f.post.id,name:'Manual test',machineId:'test-machine',rootPath:root},db);
        const options={postId:f.post.id,storageLocationId:location.id,relativePath:'sample.zip',machineId:'test-machine'};
        const first=await manual.registerManual(options,db); assert.equal(first.size,9); assert.equal(first.isNew,true);
        assert.equal((await manual.registerManual(options,db)).isNew,false);
        assert.equal((await execute(['info',f.post.id],db)).post.status,'pending');
        await assert.rejects(execute(['complete-manual',f.post.id],db));
        assert.equal((await manual.completeVerified(f.post.id,'test-machine',db)).status,'completed');
    } finally {await fs.rm(root,{recursive:true,force:true});}
}));
test('Manual file inspection rejects empty files and traversal',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'manual-db-'));
    try {await fs.writeFile(path.join(root,'empty.zip'),''); await assert.rejects(manual.inspectFile(root,'empty.zip')); await assert.rejects(manual.inspectFile(root,'../outside.zip'));}
    finally {await fs.rm(root,{recursive:true,force:true});}
});
test('Catalog creates website and feed without replacing existing identities',()=>isolatedTest(async db=>{
    const suffix=require('node:crypto').randomBytes(5).toString('hex');
    const domain=`site-${suffix}.example`;
    const w=await execute(['add-website','w-'+suffix,'Synthetic website',domain],db);
    assert.equal(w.primary_domain,domain);
    const f=await execute(['add-feed',w.id,'news',`https://${domain}/rss`,'60'],db);
    assert.equal(f.check_interval_seconds,60);
    assert.ok((await execute(['websites'],db)).some(x=>x.id===w.id));
    assert.ok((await execute(['feeds'],db)).some(x=>x.id===f.id));
    assert.equal((await execute(['disable-feed',f.id],db)).enabled,false);
    assert.equal((await execute(['enable-feed',f.id],db)).enabled,true);
    await assert.rejects(execute(['add-feed',w.id,'other','https://wrong.example/rss'],db),/primary domain/);
}));
test('Catalog registers manual-only hosts and refreshes unknown links',()=>isolatedTest(async db=>{
    const f=await createFixture(db);
    const suffix=require('node:crypto').randomBytes(5).toString('hex');
    const domain=`host-${suffix}.example`;
    const {link}=await linkRepo.upsertPostLink({postId:f.post.id,url:`https://${domain}/sample`},db);
    const h=await execute(['add-host','h-'+suffix,'Synthetic host'],db);
    assert.equal(h.automatic_download_enabled,false);
    await execute(['add-domain',h.id,domain],db);
    assert.ok((await execute(['refresh-hosts'],db)).updated>=1);
    assert.equal((await linkRepo.getLinkById(link.id,db)).host_id,h.id);
    assert.ok((await execute(['hosts'],db)).some(x=>x.id===h.id));
    assert.equal((await execute(['disable-host',h.id],db)).enabled,false);
    assert.equal((await execute(['enable-host',h.id],db)).enabled,true);
}));

test('Bulk folder registration and changed file rejection',()=>isolatedTest(async db=>{
    const f=await createFixture(db); const root=await fs.mkdtemp(path.join(os.tmpdir(),'bulk-db-'));
    try {
        await fs.mkdir(path.join(root,'folder','nested'),{recursive:true});
        await fs.writeFile(path.join(root,'folder','a.zip'),'abc');
        await fs.writeFile(path.join(root,'folder','nested','b.zip'),'def');
        const location=await storageRepo.registerStorageLocation({code:'bulk-'+f.post.id,name:'Bulk test',machineId:'test-machine',rootPath:root},db);
        const options={postId:f.post.id,storageLocationId:location.id,relativePath:'folder',machineId:'test-machine'};
        assert.equal((await manual.registerFolder(options,db)).newFiles,2);
        assert.equal((await manual.registerFolder(options,db)).newFiles,0);
        await fs.writeFile(path.join(root,'folder','a.zip'),'xyz');
        await assert.rejects(manual.completeVerified(f.post.id,'test-machine',db),/verification failed/);
        await fs.writeFile(path.join(root,'folder','a.zip'),'abc');
        assert.equal((await manual.completeVerified(f.post.id,'test-machine',db)).status,'completed');
    } finally {await fs.rm(root,{recursive:true,force:true});}
}));
test('Actual CLI help and invalid command exit codes',async()=>{
    const {execFile}=require('node:child_process');
    const run=require('node:util').promisify(execFile);
    const entry=path.resolve(__dirname,'../../src/management/index.js');
    const result=await run(process.execPath,[entry,'help'],{env:{...process.env,NODE_ENV:'test'}});
    assert.match(result.stdout,/register-folder/);
    await assert.rejects(run(process.execPath,[entry,'invalid-command'],{env:{...process.env,NODE_ENV:'test'}}),e=>e.code===1);
});

test('Restoring an ignored post assigns an eligible automatic host',()=>isolatedTest(async db=>{
    const f=await createFixture(db);
    await createDownloadJob({postId:f.post.id},db);
    await execute(['ignore',f.post.id,'not-interested'],db);
    await linkRepo.upsertPostLink({postId:f.post.id,url:`https://${f.domain}/sample`},db);
    await execute(['restore',f.post.id],db);
    const job=(await db.query('SELECT * FROM download_jobs WHERE post_id=$1',[f.post.id])).rows[0];
    assert.equal(job.status,'queued'); assert.equal(job.host_id,f.host.id);
}));
test('Restoring a dead automatic link requeues a failed job but restoring the post alone preserves failure',()=>isolatedTest(async db=>{
    const f=await createFixture(db);
    const {link}=await linkRepo.upsertPostLink({postId:f.post.id,url:`https://${f.domain}/sample`},db);
    const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
    await db.query("UPDATE download_jobs SET status='failed',retry_mode='manual',last_error_code='FILE_NOT_FOUND' WHERE id=$1",[job.id]);
    await linkRepo.recordLinkFailure(link.id,{errorCode:'FILE_NOT_FOUND',errorMessage:'Synthetic',permanent:true},db);
    await execute(['ignore',f.post.id,'dead-links'],db); await execute(['restore',f.post.id],db);
    assert.equal((await db.query('SELECT status FROM download_jobs WHERE id=$1',[job.id])).rows[0].status,'failed');
    await execute(['restore-link',link.id],db);
    assert.equal((await db.query('SELECT status FROM download_jobs WHERE id=$1',[job.id])).rows[0].status,'queued');
}));
test('Management rejects ignore and link changes while a job owns a claim',()=>isolatedTest(async db=>{
    const f=await createFixture(db);
    const {link}=await linkRepo.upsertPostLink({postId:f.post.id,url:`https://${f.domain}/sample`},db);
    const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
    await db.query("UPDATE download_jobs SET status='downloading',worker_id='test-worker',claim_token=$2,claimed_at=NOW(),heartbeat_at=NOW(),lease_expires_at=NOW()+interval '2 minutes' WHERE id=$1",[job.id,require('node:crypto').randomUUID()]);
    await assert.rejects(execute(['ignore',f.post.id,'not-interested'],db),/active download/);
    await assert.rejects(execute(['restore-link',link.id],db),/while downloading/);
    await assert.rejects(execute(['disable-link',link.id],db),/while downloading/);
    assert.equal((await execute(['info',f.post.id],db)).post.status,'pending');
}));
