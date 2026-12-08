const { withTransaction } = require('../database/transaction');
const { resolvePost } = require('./identifiers');
async function run(args, pool) {
    const [command, ref, id, ...rest] = args;
    if (!ref) throw new Error('Provide a post code.');
    const postId = /^[1-9]\d*$/.test(ref) ? ref : (await resolvePost(ref,pool)).id;
    if (command === 'transfers') {
        if (id) throw new Error('Usage: transfers POST');
        return (await pool.query(`SELECT t.*, f.file_name FROM external_transfer_records t JOIN download_files f ON f.id=t.download_file_id WHERE f.post_id=$1 ORDER BY t.id`,[postId])).rows;
    }
    if (!/^[1-9]\d*$/.test(id || '')) throw new Error('Provide a file ID or file-location ID.');
    const transfer = command === 'mark-transferred';
    const confirmed = rest.at(-1) === 'confirm';
    const values = confirmed ? rest.slice(0,-1) : rest;
    if (transfer ? (values.length < 1 || values.length > 2 || !values[0].trim() || values.some(v=>v.length>1000)) : values.length !== 0) throw new Error('Usage: mark-transferred POST FILE_ID DESTINATION [REFERENCE] [confirm] or mark-removed POST LOCATION_ID [confirm]');
    return withTransaction(async db => {
        const post = (await db.query('SELECT id FROM posts WHERE id=$1 FOR UPDATE',[postId])).rows[0];
        if (!post) throw new Error('Post not found.');
        const active = await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status='downloading'",[postId]);
        if (active.rowCount) throw new Error('Stop the worker and release the job first.');
        const row = (await db.query(transfer ? "SELECT id,file_name FROM download_files WHERE id=$1 AND post_id=$2 AND status='completed' FOR UPDATE" : "SELECT l.id,f.file_name,l.relative_path FROM file_locations l JOIN download_files f ON f.id=l.download_file_id WHERE l.id=$1 AND f.post_id=$2 AND f.status='completed' FOR UPDATE OF f,l",[id,postId])).rows[0];
        if (!row) throw new Error('Completed file or location not found for this post.');
        if (!confirmed) return {preview:true,command,...row,destination:values[0],reference:values[1]};
        if (transfer) await db.query('INSERT INTO external_transfer_records(download_file_id,destination,reference) VALUES($1,$2,$3)',[id,values[0].trim(),values[1] || null]);
        else await db.query("UPDATE file_locations SET status='missing',last_error='User reported intentional removal',updated_at=now() WHERE id=$1",[id]);
        return {recorded:true,command,...row,downloadHistoryUnchanged:true,filesystemUnchanged:true};
    });
}
module.exports={run};
