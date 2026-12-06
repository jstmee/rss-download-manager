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
        const source = path.join(config.stagingDirectory,fileName);
        await fs.writeFile(source,bytes);
        await saveMetadata(source,{sourceUrl:url,fileName,totalBytes:bytes.length,etag});
        await d.updateFileProgress({...claim,fileId:file.id,downloadedBytes:bytes.length,expectedBytes:bytes.length,fileName,etag},db);
        await s.setPartialFileLocation({...claim,fileId:file.id,storageLocationId:locations[1].id,relativePath:fileName},db);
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
