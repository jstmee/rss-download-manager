const pool = require('../database/pool');
const {requestJobRetry} = require('../database/repositories/downloads');
const {withRetryableTransaction} = require('../database/transaction');

// Staged promotion holds are not failed network downloads.
const eligible = `(p.status='pending' OR (p.status='completed' AND j.is_redownload)) AND j.status IN ('failed','partial','interrupted')
    AND h.enabled AND h.automatic_download_enabled
    AND j.last_error_code IS DISTINCT FROM 'PILOT_AWAITING_PROMOTION'
    AND j.last_error_code IS DISTINCT FROM 'PILOT_PROMOTION_FAILED'
    AND EXISTS (SELECT 1 FROM post_links l WHERE l.post_id=p.id AND l.host_id=h.id AND l.status IN ('unknown','available'))`;

async function bulkRetry({provider=null,confirm=false},db=pool) {
    if(provider!==null && !(await db.query('SELECT id FROM hosts WHERE code=$1',[provider])).rowCount) throw new Error('Provider not found.');
    const rows=(await db.query(`SELECT w.code||'_'||p.external_post_id AS post_code,j.id AS job_id,p.id AS post_id,h.code AS provider,j.status,j.last_error_code
        FROM download_jobs j JOIN posts p ON p.id=j.post_id JOIN hosts h ON h.id=j.host_id JOIN websites w ON w.id=p.website_id
        WHERE ${eligible} AND ($1::text IS NULL OR h.code=$1) ORDER BY j.id`,[provider])).rows;
    if(!confirm) return {eligible:rows.length,jobs:rows};
    const requeued=[],skipped=[];
    for(const row of rows) {
        const action=async client=>{
            // Same post -> job lock order as requestJobRetry.
            await client.query('SELECT id FROM posts WHERE id=$1 FOR UPDATE',[row.post_id]);
            const current=await client.query(`SELECT j.id FROM download_jobs j JOIN posts p ON p.id=j.post_id JOIN hosts h ON h.id=j.host_id WHERE j.id=$1 AND ${eligible} AND ($2::text IS NULL OR h.code=$2) FOR UPDATE OF j`,[row.job_id,provider]);
            if(!current.rowCount) return null;
            return requestJobRetry(row.job_id,client);
        };
        const result=db===pool?await withRetryableTransaction(action):await action(db);
        (result?requeued:skipped).push(row.job_id);
    }
    return {eligible:rows.length,requeued,skipped};
}
module.exports={bulkRetry};
