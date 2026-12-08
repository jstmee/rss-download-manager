const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { pool, verifyTestDatabase, createFixture } = require('./helpers');
const { withTransaction } = require('../../src/database/transaction');
const d = require('../../src/database/repositories/downloads');
const s = require('../../src/database/repositories/storage');
const { upsertPostLink } = require('../../src/database/repositories/links');
const { saveMetadata } = require('../../src/downloader/downloadMetadata');
const { promoteStagedJob } = require('../../src/worker/promotePilot');
const fixtures = [];
const fixtureIds = new Set();

before(async () => {
  await verifyTestDatabase();
});

afterEach(async () => {
  await withTransaction(async (db) => {
    for (const websiteId of fixtureIds) {
      const params = [websiteId];

      const postIds = `
                SELECT id FROM posts
                WHERE website_id = $1
            `;

      const jobIds = `
                SELECT id FROM download_jobs
                WHERE post_id IN (${postIds})
            `;

      const fileIds = `
                SELECT id FROM download_files
                WHERE post_id IN (${postIds})
            `;

      await db.query(
        `
                DELETE FROM storage_operations
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      await db.query(
        `
    DELETE FROM file_locations
    WHERE download_file_id IN (${fileIds})
`,
        params,
      );

      await db.query(
        `
                DELETE FROM download_attempts
                WHERE job_id IN (${jobIds})
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM download_files
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM download_jobs
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      for (const table of [
        "collection_suggestions",
        "collection_posts",
        "post_status_history",
        "post_url_history",
        "post_links",
      ]) {
        await db.query(
          `
                    DELETE FROM ${table}
                    WHERE post_id IN (${postIds})
                `,
          params,
        );
      }

      await db.query(`
                SET CONSTRAINTS
                posts_canonical_membership_fkey
                DEFERRED
            `);

      await db.query(
        `
                DELETE FROM post_feeds
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM posts
                WHERE website_id = $1
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM feed_url_history
                WHERE feed_id IN (
                    SELECT id FROM feeds
                    WHERE website_id = $1
                )
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM feeds
                WHERE website_id = $1
            `,
        params,
      );

      await db.query(
        `
                UPDATE websites
                SET primary_domain = NULL
                WHERE id = $1
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM website_domains
                WHERE website_id = $1
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM websites
                WHERE id = $1
            `,
        params,
      );
    }
  });

  fixtureIds.clear();
  for (const f of fixtures) {
    await pool.query("DELETE FROM host_domains WHERE host_id=$1", [f.host.id]);
    await pool.query("DELETE FROM hosts WHERE id=$1", [f.host.id]);
    await pool.query("DELETE FROM storage_locations WHERE machine_id=$1", [f.machineId]);
    await fs.rm(f.root, {recursive:true,force:true});
  }
  fixtures.length=0;
});

after(async () => {
  await pool.end();
});

async function stagedFixture() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rss-worker-test-'));
    const machineId = 'test-' + randomUUID();
    const config = { machineId, leaseSeconds:120, heartbeatIntervalMs:30000,
        downloadDirectory:path.join(root,'downloads'), stagingDirectory:path.join(root,'staging') };
    await fs.mkdir(config.downloadDirectory); await fs.mkdir(config.stagingDirectory);
    const f = await withTransaction(async db => {
        const f = await createFixture(db);
        const locations = [];
        for (const [purpose,rootPath] of [['downloads',config.downloadDirectory],['staging',config.stagingDirectory]]) {
            const loc = await s.registerStorageLocation({code:purpose+'-'+f.suffix,name:purpose,machineId,rootPath,purpose},db);
            locations.push(await s.updateStorageAvailability(loc.id,{status:'online',totalBytes:1000000,availableBytes:900000},db));
        }
        const url = `https://${f.domain}/synthetic`;
        const {link} = await upsertPostLink({postId:f.post.id,url},db);
        const {job} = await d.createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
        const token = randomUUID();
        await db.query("UPDATE download_jobs SET status='downloading',worker_id=$2,claim_token=$3,claimed_at=NOW(),heartbeat_at=NOW(),lease_expires_at=NOW()+interval '120 seconds' WHERE id=$1",[job.id,machineId,token]);
        const claim = {jobId:job.id,claimToken:token};
        const file = await d.ensureDownloadFile({...claim,postLinkId:link.id},db);
        const bytes = Buffer.from('synthetic worker test bytes');
        const fileName = 'fixture.zip';
        const etag = '"synthetic-etag"';
        const relativePath = `job-${job.id}/${token}/file-${file.id}/${fileName}`;
        const source = path.join(config.stagingDirectory,relativePath);
        await fs.mkdir(path.dirname(source), {recursive:true});
        await fs.writeFile(source,bytes);
        await saveMetadata(source,{sourceUrl:url,fileName,totalBytes:bytes.length,etag});
        await d.updateFileProgress({...claim,fileId:file.id,downloadedBytes:bytes.length,expectedBytes:bytes.length,fileName,etag},db);
        await s.setPartialFileLocation({...claim,fileId:file.id,storageLocationId:locations[1].id,relativePath},db);
        await d.failDownloadJob({...claim,errorCode:'PILOT_AWAITING_PROMOTION',retryable:false},db);
        return {...f,job,file,source,bytes,locations,config,root,machineId};
    }).catch(async e=>{await fs.rm(root,{recursive:true,force:true});throw e;});
    fixtureIds.add(f.website.id); fixtures.push(f); return f;
}

test('Staged synthetic file is promoted and post completed; repeat is harmless', async () => {
    const f=await stagedFixture();
    const options={config:f.config,locations:f.locations};
    assert.equal((await promoteStagedJob(f.job.id,options)).status,'completed');
    const row=(await pool.query('SELECT p.status,p.folder_relative_path,j.status AS job_status FROM posts p JOIN download_jobs j ON j.post_id=p.id WHERE j.id=$1',[f.job.id])).rows[0];
    assert.equal(row.status,'completed'); assert.equal(row.job_status,'completed');
    assert.deepEqual(await fs.readFile(path.join(f.config.downloadDirectory,row.folder_relative_path,'fixture.zip')),f.bytes);
    const file=(await d.listDownloadFiles(f.job.id))[0];
    assert.equal(file.sha256,createHash('sha256').update(f.bytes).digest('hex'));
    assert.equal((await promoteStagedJob(f.job.id,options)).status,'already_completed');
    assert.equal((await pool.query("SELECT count(*) FROM storage_operations WHERE post_id=$1 AND status='committed'",[f.post.id])).rows[0].count,'1');
});

test('Truncated staged file cannot complete a post', async () => {
    const f=await stagedFixture(); await fs.truncate(f.source,1);
    await assert.rejects(promoteStagedJob(f.job.id,{config:f.config,locations:f.locations}),/Staged file mismatch/);
    assert.equal((await pool.query('SELECT status FROM posts WHERE id=$1',[f.post.id])).rows[0].status,'pending');
    assert.deepEqual(await fs.readdir(f.config.downloadDirectory),[]);
});


const { runStagingPilot } = require('../../src/worker/stagingPilot');
const { runWorkerCycle } = require('../../src/worker/unifiedWorker');
const { cleanupCompletedJob } = require('../../src/worker/stagingCleanup');
const { recoverBeforeWork } = require('../../src/worker/recoveryCycle');

function workerOptions(f) {
    return {config:f.config, locations:f.locations, workerId:f.machineId,
        signal:new AbortController().signal};
}
async function queueSecondFile(f) {
    await withTransaction(async db => {
        await db.query("UPDATE hosts SET code='cloudfam' WHERE id=$1",[f.host.id]);
        await upsertPostLink({postId:f.post.id,url:`https://${f.domain}/second`,position:1},db);
        await d.requestJobRetry(f.job.id,db);
    });
    // Never allow this test to claim an unrelated fixture or stale test job.
    const other = await pool.query("SELECT id FROM download_jobs WHERE id<>$1 AND status IN ('queued','partial','failed','interrupted')",[f.job.id]);
    assert.equal(other.rowCount,0,'Test database must not contain unrelated pending jobs');
}
async function fakeDownload(url,directory,{onProgress}) {
    const fileName='second.zip', etag='"second-etag"';
    const bytes=Buffer.from('second synthetic payload');
    const filePath=path.join(directory,fileName);
    await fs.writeFile(filePath,bytes);
    await saveMetadata(filePath,{sourceUrl:url,fileName,totalBytes:bytes.length,etag});
    await onProgress({downloadedBytes:bytes.length,totalBytes:bytes.length,fileName,etag});
    return {filePath,fileName,size:bytes.length,etag};
}

test('Unified worker reuses staged first file, downloads second, promotes both and cleans staging', async () => {
    const f=await stagedFixture(); await queueSecondFile(f);
    let calls=0;
    const result=await runWorkerCycle(workerOptions(f),{stage:opts=>runStagingPilot(opts,{download:async (...args)=>{
        calls++; assert.match(args[0],/\/second$/); return fakeDownload(...args);
    }})});
    assert.equal(result.status,'completed'); assert.equal(calls,1);
    const files=await d.listDownloadFiles(f.job.id);
    assert.equal(files.length,2); assert.ok(files.every(x=>x.status==='completed'));
    await cleanupCompletedJob(f.job.id,f.locations);
    await assert.rejects(fs.stat(f.source),{code:'ENOENT'});
    const post=(await pool.query('SELECT * FROM posts WHERE id=$1',[f.post.id])).rows[0];
    assert.equal(post.status,'completed');
    assert.deepEqual(await fs.readFile(path.join(f.config.downloadDirectory,post.folder_relative_path,'fixture.zip')),f.bytes);
    assert.equal(await fs.readFile(path.join(f.config.downloadDirectory,post.folder_relative_path,'second.zip'),'utf8'),'second synthetic payload');
    await cleanupCompletedJob(f.job.id,f.locations);
});

test('Temporary transfer failure schedules retry and subsequent claim completes without redownloading first file', async () => {
    const f=await stagedFixture(); await queueSecondFile(f);
    const opts=workerOptions(f);
    const failed=await runStagingPilot(opts,{download:async()=>{throw Object.assign(new Error('synthetic outage'),{code:'NETWORK_ERROR'});}});
    assert.equal(failed.status,'failed');
    const job=await d.getDownloadJobById(f.job.id);
    assert.equal(job.retry_mode,'automatic'); assert.ok(new Date(job.next_retry_at).getTime()>Date.now()+290000);
    assert.equal((await runStagingPilot(opts,{download:fakeDownload})).status,'idle');
    await pool.query("UPDATE download_jobs SET next_retry_at=NOW()-interval '1 second' WHERE id=$1",[f.job.id]);
    const result=await runWorkerCycle(opts,{stage:o=>runStagingPilot(o,{download:fakeDownload})});
    assert.equal(result.status,'completed');
});

test('Permanent transfer failure remains on manual hold', async () => {
    const f=await stagedFixture(); await queueSecondFile(f);
    const opts=workerOptions(f);
    await runStagingPilot(opts,{download:async()=>{throw Object.assign(new Error('synthetic missing file'),{code:'FILE_NOT_FOUND'});}});
    const job=await d.getDownloadJobById(f.job.id);
    assert.equal(job.retry_mode,'manual'); assert.equal(job.next_retry_at,null);
    assert.equal((await runStagingPilot(opts,{download:fakeDownload})).status,'idle');
    assert.deepEqual(await fs.readFile(f.source),f.bytes);
});

test('Recovery cycle promotes persisted staging hold and cleanup is repeatable', async () => {
    const f=await stagedFixture();
    const result=await recoverBeforeWork(workerOptions(f));
    assert.equal(String(result.jobId),String(f.job.id)); assert.equal(result.status,'completed');
    await cleanupCompletedJob(f.job.id,f.locations);
    await cleanupCompletedJob(f.job.id,f.locations);
    await assert.rejects(fs.stat(f.source),{code:'ENOENT'});
    assert.equal(await recoverBeforeWork(workerOptions(f)),null);
});

// Real TLS socket, native downloader, copied partial and actual DB checkpoints.
test('Native HTTPS Range resume across claims completes the original bytes', {timeout:30000}, async () => {
    const f=await stagedFixture();
    const offset=8;
    await fs.rename(f.source,`${f.source}.part`);
    await fs.truncate(`${f.source}.part`,offset);
    await withTransaction(async db=>{
        await db.query("UPDATE hosts SET code='cloudfam' WHERE id=$1",[f.host.id]);
        await db.query('UPDATE download_files SET downloaded_bytes=$2 WHERE id=$1',[f.file.id,offset]);
        await d.requestJobRetry(f.job.id,db);
    });
    assert.equal((await pool.query("SELECT id FROM download_jobs WHERE id<>$1 AND status IN ('queued','partial','failed','interrupted')",[f.job.id])).rowCount,0);
    const https=require('node:https');
    const {Agent}=require('undici');
    const {downloadFile}=require('../../src/downloader/httpDownloader');
    const cert=await fs.readFile(path.join(__dirname,'fixtures','worker-local-cert.pem'));
    const key=await fs.readFile(path.join(__dirname,'fixtures','worker-local-key.pem'));
    const requests=[];
    const server=https.createServer({cert,key},(req,res)=>{
        requests.push({range:req.headers.range,match:req.headers['if-match']});
        if(req.headers.range!==`bytes=${offset}-` || req.headers['if-match']!=='"synthetic-etag"') {res.writeHead(412);res.end();return;}
        res.writeHead(206,{'Content-Length':f.bytes.length-offset,'Content-Range':`bytes ${offset}-${f.bytes.length-1}/${f.bytes.length}`,'ETag':'"synthetic-etag"'});
        res.end(f.bytes.subarray(offset));
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    try {
        const result=await runWorkerCycle(workerOptions(f),{stage:o=>runStagingPilot(o,{download:async (url,dir,opts)=>{ try { return await downloadFile(`https://127.0.0.1:${server.address().port}/file`,path.join(dir,'fixture.zip'),{...opts,sourceUrl:url},{createHttpAgent:()=>new Agent({connect:{ca:cert}})}); } catch(error) { console.error('Synthetic HTTPS diagnostic:', error); throw error; } }})});
        const diagnosticJob = (await pool.query('SELECT status,last_error_code,last_error_message FROM download_jobs WHERE id=$1',[f.job.id])).rows[0];
        assert.equal(result.status,'completed', JSON.stringify({result,job:diagnosticJob,requests}));
        assert.deepEqual(requests,[{range:`bytes=${offset}-`,match:'"synthetic-etag"'}]);
        const post=(await pool.query('SELECT * FROM posts WHERE id=$1',[f.post.id])).rows[0];
        assert.deepEqual(await fs.readFile(path.join(f.config.downloadDirectory,post.folder_relative_path,'fixture.zip')),f.bytes);
        assert.equal(String((await d.listDownloadFiles(f.job.id))[0].downloaded_bytes),String(f.bytes.length));
        assert.equal((await fs.stat(`${f.source}.part`)).size,offset);
    } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

// Reproduce the durable state after a crash between hardlink and SQL commit.
test('Expired promotion claim recovers existing hardlink and prepared journal', async()=>{
    const f=await stagedFixture();
    const folder='recovery-fixture';
    const relative=`${folder}/fixture.zip`;
    const file=(await d.listDownloadFiles(f.job.id))[0];
    const op=await withTransaction(async db=>{
        await db.query("UPDATE hosts SET code='cloudfam' WHERE id=$1",[f.host.id]);
        await s.assignPostFolder({postId:f.post.id,storageLocationId:f.locations[0].id,relativePath:folder},db);
        const op=await s.createStorageOperation({postId:f.post.id,fileId:file.id,operationType:'promote_file',sourceStorageLocationId:f.locations[1].id,sourceRelativePath:file.partial_relative_path,destinationStorageLocationId:f.locations[0].id,destinationRelativePath:relative,expectedBytes:f.bytes.length,expectedSha256:createHash('sha256').update(f.bytes).digest('hex')},db);
        await db.query("UPDATE download_jobs SET status='downloading',retry_mode=NULL,next_retry_at=NULL,worker_id=$2,claim_token=$3,claimed_at=NOW()-interval '3 minutes',heartbeat_at=NOW()-interval '3 minutes',lease_expires_at=NOW()-interval '1 minute' WHERE id=$1",[f.job.id,f.machineId,randomUUID()]);
        return op;
    });
    await fs.mkdir(path.join(f.config.downloadDirectory,folder));
    const dest=path.join(f.config.downloadDirectory,relative);
    await fs.link(f.source,dest);
    const before=await fs.stat(dest,{bigint:true});
    assert.equal(await recoverBeforeWork(workerOptions(f)),null);
    assert.equal((await d.getDownloadJobById(f.job.id)).status,'interrupted');
    assert.equal((await pool.query("SELECT id FROM download_jobs WHERE id<>$1 AND status IN ('queued','partial','failed','interrupted')",[f.job.id])).rowCount,0);
    const result=await runWorkerCycle(workerOptions(f),{stage:o=>runStagingPilot(o,{download:async()=>{assert.fail('Must not redownload staged file');}})});
    assert.equal(result.status,'completed');
    assert.equal((await s.getStorageOperation(op.id)).status,'committed');
    assert.equal((await fs.stat(dest,{bigint:true})).ino,before.ino);
    assert.deepEqual(await fs.readFile(dest),f.bytes);
    await cleanupCompletedJob(f.job.id,f.locations);
    assert.deepEqual(await fs.readFile(dest),f.bytes);
});
