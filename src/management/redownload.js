const { resolvePost } = require('./identifiers');
const { withTransaction } = require('../database/transaction');
async function prepare(args, db, confirm) {
    const [reference, provider, selection] = args;
    const selected = selection == null ? null : parseSelection(selection);
    const postId = /^[1-9]\d*$/.test(reference) ? reference : (await resolvePost(reference, db)).id;
    const post = (await db.query('SELECT * FROM posts WHERE id=$1 FOR UPDATE', [postId])).rows[0];
    if (!post || post.status !== 'completed') throw new Error('A completed post is required. Use retry for incomplete jobs.');
    if ((await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status NOT IN ('completed','cancelled')", [postId])).rowCount) throw new Error('An active job already exists.');
    if (selected) {
        const rows = (await db.query(`SELECT DISTINCT l.id,l.host_id,h.code FROM post_links l JOIN hosts h ON h.id=l.host_id JOIN download_files f ON f.post_link_id=l.id AND f.post_id=l.post_id WHERE l.post_id=$1 AND l.id=ANY($2::bigint[]) AND f.status='completed' AND l.status IN ('unknown','available') AND h.code='cloudfam' AND h.enabled AND h.automatic_download_enabled`,[postId,selected])).rows;
        if (rows.length!==selected.length || new Set(rows.map(r=>r.host_id)).size!==1 || (provider && rows[0].code!==provider)) throw new Error('Select completed files with eligible links from one supported provider.');
        if (!confirm) return {postId,provider:rows[0].code,selectedLinkIds:selected,action:'Preview only; append confirm.'};
        return (await db.query("INSERT INTO download_jobs(post_id,host_id,status,is_redownload,selected_link_ids) VALUES($1,$2,'queued',true,$3) RETURNING *",[postId,rows[0].host_id,selected])).rows[0];
    }
    const hosts = (await db.query(`SELECT h.id,h.code,count(l.id)::integer AS files FROM hosts h JOIN post_links l ON l.host_id=h.id WHERE l.post_id=$1 AND h.code='cloudfam' AND h.enabled AND h.automatic_download_enabled AND l.status<>'disabled' GROUP BY h.id,h.code,h.priority HAVING bool_and(l.status IN ('unknown','available')) ORDER BY h.priority,h.id`, [postId])).rows;
    const host = provider ? hosts.find(h=>h.code===provider) : hosts[0];
    if (!host) throw new Error('No eligible automatic provider with all required links available.');
    if (!confirm) return {postId, title:post.original_title, provider:host.code, files:host.files, availableProviders:hosts.map(h=>h.code), action:'Preview only; append confirm to queue a fresh download.'};
    return (await db.query("INSERT INTO download_jobs(post_id,host_id,status,is_redownload) VALUES($1,$2,'queued',true) RETURNING id,post_id,status,is_redownload",[postId,host.id])).rows[0];
}
function parseSelection(value) {
    const ids=value.split(',');
    if (!ids.length || ids.some(id=>!(/^[1-9]\d*$/.test(id)) || BigInt(id)>9223372036854775807n) || new Set(ids).size!==ids.length) throw new Error('Use distinct positive link IDs separated by commas.');
    return ids;
}
async function run(args) {
    const confirm=args.at(-1)==='confirm';
    const values=confirm?args.slice(0,-1):args;
    const flag=values.indexOf('--files');
    if(flag!==-1) {
        if(flag<1 || flag>2 || values.length!==flag+2) throw new Error('Usage: redownload POST_CODE [PROVIDER] --files LINK_ID[,LINK_ID] [confirm]');
        return withTransaction(db=>prepare([values[0],flag===2?values[1]:null,values[flag+1]],db,confirm));
    }
    if(values.length<1||values.length>2) throw new Error('Usage: redownload POST_CODE [PROVIDER] [confirm]');
    return withTransaction(db=>prepare(values,db,confirm));
}
module.exports={run,prepare,parseSelection};
