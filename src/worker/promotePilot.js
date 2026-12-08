const pool = require('../database/pool');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { withTransaction } = require('../database/transaction');
const { requireActiveClaim, listDownloadFiles, failDownloadJob } = require('../database/repositories/downloads');
const { assignPostFolder, createStorageOperation, transitionStorageOperation, normalizeRelativePath } = require('../database/repositories/storage');
const { completeAutomaticFile, completeAutomaticJob } = require('../database/repositories/completion');
const { loadMetadata } = require('../downloader/downloadMetadata');
const { loadWorkerConfig } = require('./config');
const { initializeStorage } = require('./storageRegistry');
const { startJobHeartbeat } = require('./heartbeat');
const { generateFolderName } = require('../folders');

async function checkedPath(root, relative, missingLeaf = false) {
    const parts = normalizeRelativePath(relative).split('/');
    let current = root;
    const rootStat = await fs.lstat(root);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Unsafe storage root');
    for (let i = 0; i < parts.length; i++) {
        current = path.join(current, parts[i]);
        const stat = await fs.lstat(current).catch(e => {
            if (e.code === 'ENOENT' && missingLeaf && i === parts.length - 1) return null;
            throw e;
        });
        if (stat && (stat.isSymbolicLink() || (i < parts.length - 1 && !stat.isDirectory()))) throw new Error('Unsafe storage path');
    }
    return current;
}
async function hashFile(file, signal) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
    return hash.digest('hex');
}
async function claimPilot(id, config) {
    return withTransaction(async db => {
        const post = (await db.query('SELECT p.* FROM posts p JOIN download_jobs j ON j.post_id=p.id WHERE j.id=$1 FOR UPDATE OF p', [id])).rows[0];
        const job = (await db.query('SELECT * FROM download_jobs WHERE id=$1 FOR UPDATE', [id])).rows[0];
        if (!post || !job || (post.status !== 'pending' && !(post.status === 'completed' && job.is_redownload))) throw new Error('Eligible post required');
        if (job.status !== 'partial' || job.retry_mode !== 'manual' || !['PILOT_AWAITING_PROMOTION','PILOT_PROMOTION_FAILED'].includes(job.last_error_code)) throw new Error('Job is not a staged pilot');
        return (await db.query(`UPDATE download_jobs SET status='downloading', worker_id=$2, claim_token=$3, claimed_at=clock_timestamp(), heartbeat_at=clock_timestamp(), lease_expires_at=clock_timestamp()+$4::integer*interval '1 second', retry_mode=NULL,next_retry_at=NULL,updated_at=NOW() WHERE id=$1 RETURNING *`, [id,config.machineId+'-promotion-'+randomUUID(),randomUUID(),config.leaseSeconds])).rows[0];
    });
}
async function promoteStagedJob(id, { config = loadWorkerConfig(), locations: suppliedLocations, signal } = {}) {
    id = String(id);
    if (!/^[1-9][0-9]*$/.test(id || '')) throw new Error('Provide a staged job ID');
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on('SIGINT',stop); process.on('SIGTERM',stop);
    let heartbeat, claim;
    try {
        const current = (await pool.query("SELECT j.status AS job_status, p.status AS post_status FROM download_jobs j JOIN posts p ON p.id=j.post_id WHERE j.id=$1", [id])).rows[0];
        if (current?.job_status === "completed" && current.post_status === "completed") return { status: "already_completed" };
        const locations = suppliedLocations || await initializeStorage(config);
        if (locations.some(l=>!l.enabled || l.availability_status!=='online')) throw new Error('Storage offline');
        const staging = locations.find(l=>l.purpose==='staging');
        const downloads = locations.find(l=>l.purpose==='downloads');
        signal?.throwIfAborted();
        const job = await claimPilot(id,config);
        claim = {jobId:job.id,claimToken:job.claim_token};
        heartbeat = startJobHeartbeat({...claim,signal:signal ? AbortSignal.any([signal,controller.signal]) : controller.signal,intervalMs:config.heartbeatIntervalMs,leaseSeconds:config.leaseSeconds});
        const files = await listDownloadFiles(id);
        if (!files.length) throw new Error('No staged files');
        const post = (await pool.query('SELECT p.*,w.code AS website_code,f.code AS feed_code FROM posts p JOIN websites w ON w.id=p.website_id JOIN feeds f ON f.id=p.canonical_feed_id WHERE p.id=$1',[job.post_id])).rows[0];
        const baseFolder = (!job.is_redownload && post.folder_relative_path) || generateFolderName({website:post.website_code,feedCode:post.feed_code,postId:post.external_post_id,title:post.original_title});
        const folder = job.is_redownload ? `redownload-job-${job.id}-${baseFolder}` : baseFolder;
        if (normalizeRelativePath(folder)!==folder || folder.includes('/')) throw new Error('Unsafe folder name');
        if (!job.is_redownload && post.storage_location_id && String(post.storage_location_id)!==String(downloads.id)) throw new Error('Different storage location');
        for (const file of files) {
            heartbeat.assertOwnership();
            if (file.status==='completed') continue;
            const size = Number(file.expected_bytes);
            if (!Number.isSafeInteger(size)||size<=0||String(file.expected_bytes)!==String(file.downloaded_bytes)||String(file.partial_storage_location_id)!==String(staging.id)) throw new Error('File is not fully staged');
            const source = await checkedPath(staging.root_path,file.partial_relative_path);
            const stat = await fs.lstat(source,{bigint:true});
            if (!stat.isFile()||stat.size!==BigInt(size)||path.basename(source)!==file.file_name) throw new Error('Staged file mismatch');
            const meta = await loadMetadata(source);
            if (!meta||meta.sourceUrl!==file.source_url||meta.fileName!==file.file_name||meta.totalBytes!==size||meta.etag!==file.etag) throw new Error('Staged metadata mismatch');
            const sha256 = await hashFile(source,heartbeat.signal);
            const relative = `${folder}/${file.file_name}`;
            let op = await withTransaction(async db=>{
                await db.query('SELECT id FROM posts WHERE id=$1 FOR UPDATE',[job.post_id]);
                await requireActiveClaim(id,claim.claimToken,db);
                const old = (await db.query("SELECT * FROM storage_operations WHERE download_file_id=$1 AND status NOT IN ('committed','cancelled') FOR UPDATE",[file.id])).rows;
                if(old.length>1) throw new Error('Multiple unfinished operations');
                if(old.length) {
                    const o=old[0];
                    if(o.operation_type!=='promote_file'||o.expected_sha256!==sha256||String(o.expected_bytes)!==String(size)||o.source_relative_path!==file.partial_relative_path||o.destination_relative_path!==relative||String(o.source_storage_location_id)!==String(staging.id)||String(o.destination_storage_location_id)!==String(downloads.id)) throw new Error('Operation identity mismatch');
                    return o;
                }
                const conflicts=await db.query('SELECT id FROM posts WHERE storage_location_id=$1 AND lower(folder_relative_path)=lower($2) AND id<>$3',[downloads.id,folder,job.post_id]);
                if(conflicts.rowCount) throw new Error('Folder already assigned');
                if(!post.folder_relative_path && !job.is_redownload) {
                    const existing=await fs.lstat(path.join(downloads.root_path,folder)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
                    if(existing) throw new Error('Existing unassigned folder');
                }
                if (!job.is_redownload) {
                    await assignPostFolder({postId:job.post_id,storageLocationId:downloads.id,relativePath:folder},db);
                    post.folder_relative_path=folder;
                }
                return createStorageOperation({postId:job.post_id,fileId:file.id,operationType:'promote_file',sourceStorageLocationId:staging.id,sourceRelativePath:file.partial_relative_path,destinationStorageLocationId:downloads.id,destinationRelativePath:relative,expectedBytes:size,expectedSha256:sha256},db);
            });
            await withTransaction(async db=>{
                await requireActiveClaim(id,claim.claimToken,db);
                heartbeat.assertOwnership();
                const transition=nextStatus=>transitionStorageOperation({operationId:op.id,operationToken:op.operation_token,expectedStatus:op.status,nextStatus},db);
                if(op.status==='prepared') op=await transition('in_progress');
                if(!['in_progress','filesystem_completed'].includes(op.status)) throw new Error('Unsupported operation state');
                await fs.mkdir(path.join(downloads.root_path,folder),{recursive:true});
                const dest=await checkedPath(downloads.root_path,relative,true);
                try { await fs.link(source,dest); } catch(e) { if(e.code!=='EEXIST') throw e; }
                const actual=await fs.lstat(dest,{bigint:true});
                if(!actual.isFile()||actual.ino===0n||actual.ino!==stat.ino||actual.dev!==stat.dev||actual.size!==stat.size) throw new Error('Destination conflict');
                if(op.status==='in_progress') op=await transition('filesystem_completed');
                await completeAutomaticFile({...claim,fileId:file.id,operationId:op.id,operationToken:op.operation_token,fileName:file.file_name,size,sha256},db);
            });
            console.log(`Promoted file ${file.id}; SHA256 recorded. Staging retained for verification.`);
        }
        await completeAutomaticJob(claim);
        console.log(`Job ${id} and post ${job.post_id} completed.`);
        return { status: "completed" };
    } catch(error) {
        if(claim && !heartbeat?.getError()) await failDownloadJob({...claim,errorCode:'PILOT_PROMOTION_FAILED',errorMessage:'Promotion stopped; staged files retained.',retryable:false}).catch(()=>{});
        throw error;
    } finally {
        await heartbeat?.stop();
        process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);
    }
}
if (require.main === module) {
    promoteStagedJob(process.argv[2]).then(result => {
        if (result.status === 'already_completed') console.log('Job already completed.');
    }).catch(e=>{console.error('Promotion stopped:',e.code||e.message);process.exitCode=1;}).finally(()=>pool.end());
}
module.exports = { promoteStagedJob };
