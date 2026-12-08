const { resolvePost } = require('./identifiers');
const { withTransaction } = require('../database/transaction');
async function prepare(args, db, confirm) {
    const [reference, provider] = args;
    const postId = /^[1-9]\d*$/.test(reference) ? reference : (await resolvePost(reference, db)).id;
    const post = (await db.query('SELECT * FROM posts WHERE id=$1 FOR UPDATE', [postId])).rows[0];
    if (!post || post.status !== 'completed') throw new Error('A completed post is required. Use retry for incomplete jobs.');
    if ((await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status NOT IN ('completed','cancelled')", [postId])).rowCount) throw new Error('An active job already exists.');
    const hosts = (await db.query(`SELECT h.id,h.code,count(l.id)::integer AS files FROM hosts h JOIN post_links l ON l.host_id=h.id WHERE l.post_id=$1 AND h.code='cloudfam' AND h.enabled AND h.automatic_download_enabled AND l.status<>'disabled' GROUP BY h.id,h.code,h.priority HAVING bool_and(l.status IN ('unknown','available')) ORDER BY h.priority,h.id`, [postId])).rows;
    const host = provider ? hosts.find(h=>h.code===provider) : hosts[0];
    if (!host) throw new Error('No eligible automatic provider with all required links available.');
    if (!confirm) return {postId, title:post.original_title, provider:host.code, files:host.files, availableProviders:hosts.map(h=>h.code), action:'Preview only; append confirm to queue a fresh download.'};
    return (await db.query("INSERT INTO download_jobs(post_id,host_id,status,is_redownload) VALUES($1,$2,'queued',true) RETURNING id,post_id,status,is_redownload",[postId,host.id])).rows[0];
}
async function run(args) {
    const confirm=args.at(-1)==='confirm';
    const values=confirm?args.slice(0,-1):args;
    if(values.length<1||values.length>2) throw new Error('Usage: redownload POST_CODE [PROVIDER] [confirm]');
    return withTransaction(db=>prepare(values,db,confirm));
}
module.exports={run,prepare};
