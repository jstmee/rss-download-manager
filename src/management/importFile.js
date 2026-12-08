const { inspectFile } = require('./manual');
const { resolvePost } = require('./identifiers');
const { withTransaction } = require('../database/transaction');
const { addFileLocation } = require('../database/repositories/storage');
const { requestJobRetry } = require('../database/repositories/downloads');
function validateReplacement(file, actual) {
    if (!['pending','partial','failed','interrupted'].includes(file.status)) throw new Error('File is not eligible for replacement.');
    if (!file.expected_bytes || String(file.expected_bytes)!==String(actual.size)) throw new Error('Known expected size must match the replacement.');
    if (!file.file_name || file.file_name!==actual.fileName) throw new Error('Expected filename must match.');
    if (file.sha256 && file.sha256!==actual.sha256) throw new Error('Known SHA256 does not match.');
}
async function run(args,pool) {
    const [postRef,fileId,locationId,relativePath,confirm]=args;
    if(args.length<4 || args.length>5 || !/^[1-9]\d*$/.test(fileId||'') || !/^[1-9]\d*$/.test(locationId||'') || (confirm && confirm!=='confirm')) throw new Error('Usage: import-file POST FILE_ID STORAGE_ID RELATIVE_PATH [confirm]');
    const postId=/^[1-9]\d*$/.test(postRef)?postRef:(await resolvePost(postRef,pool)).id;
    return withTransaction(async db=>{
        const post=(await db.query('SELECT * FROM posts WHERE id=$1 FOR UPDATE',[postId])).rows[0];
        if(post?.status!=='pending') throw new Error('Post must be pending.');
        const job=(await db.query("SELECT * FROM download_jobs WHERE post_id=$1 AND status NOT IN ('completed','cancelled') FOR UPDATE",[postId])).rows[0];
        if(!job || !['failed','partial','interrupted','queued'].includes(job.status)) throw new Error('Stop the worker and release the active job first.');
        const file=(await db.query('SELECT * FROM download_files WHERE id=$1 AND job_id=$2 FOR UPDATE',[fileId,job.id])).rows[0];
        if(!file) throw new Error('File does not belong to this job.');
        const busy=await db.query("SELECT id FROM storage_operations WHERE download_file_id=$1 AND status NOT IN ('committed','cancelled')",[fileId]);
        if(busy.rowCount) throw new Error('Unfinished storage operation; recover first.');
        const location=(await db.query('SELECT * FROM storage_locations WHERE id=$1 FOR UPDATE',[locationId])).rows[0];
        if(!process.env.WORKER_MACHINE_ID || !location?.enabled || location.machine_id!==process.env.WORKER_MACHINE_ID || !['downloads','general'].includes(location.purpose)) throw new Error('Use registered local downloads or general storage.');
        const actual=await inspectFile(location.root_path,relativePath);
        validateReplacement(file,actual);
        if(!confirm) return {preview:true,postId,jobId:job.id,fileId,...actual};
        await db.query("UPDATE download_files SET acquisition_method='manual',status='completed',downloaded_bytes=expected_bytes,sha256=$2,completed_at=now(),last_verified_at=now(),updated_at=now(),partial_relative_path=NULL,partial_storage_location_id=NULL,last_error_code=NULL,last_error_message=NULL WHERE id=$1",[fileId,actual.sha256]);
        await addFileLocation({fileId,storageLocationId:locationId,relativePath:actual.relativePath,isPrimary:true,status:'available'},db);
        if(job.status!=='queued') await requestJobRetry(job.id,db);
        return {imported:true,jobId:job.id,fileId,...actual,partialDataRetained:true};
    });
}
module.exports={run,validateReplacement};
