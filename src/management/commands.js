const posts = require('../database/repositories/posts');
const jobs = require('../database/repositories/downloads');
const history = require('../database/repositories/history');
const links = require('../database/repositories/links');
const storage = require('../database/repositories/storage');
const jobStatuses = {queued:'queued',failed:'failed',partial:'partial',interrupted:'interrupted',downloading:'downloading','no-host':'no_preferred_host'};
const postStatuses = ['pending','completed','ignored'];
const help = 'Commands: stats | pending | completed | ignored | queued | failed | partial | interrupted | downloading | no-host | retry-scheduled | info POST_ID | retry JOB_ID | ignore POST_ID REASON | restore POST_ID. Lists accept [limit] [offset] (default 100 0).';
function id(value) {
    if (!/^[1-9]\d{0,18}$/.test(value || '') || BigInt(value) > 9223372036854775807n) throw new Error('A positive database ID is required.');
    return value;
}
function pagination(args) {
    if (args.length > 2 || args.some(x => !/^\d+$/.test(x))) throw new Error('Invalid pagination.');
    const [limit=100,offset=0] = args.map(Number);
    if (!Number.isSafeInteger(limit) || limit<1 || limit>1000 || !Number.isSafeInteger(offset)) throw new Error('Invalid pagination.');
    return {limit,offset};
}
async function execute(argv, db) {
    const [command='help',...args] = argv;
    if(command==='help') return help;
    if(command==='stats' && !args.length) {
        const result=await db.query(`SELECT j.status, count(*) AS count FROM download_jobs j JOIN posts p ON p.id=j.post_id WHERE p.status='pending' GROUP BY j.status`);
        return {posts:await posts.countPostsByStatus(db),pendingJobs:result.rows};
    }
    if(postStatuses.includes(command)) return (await posts.listPosts({status:command,...pagination(args)},db)).map(p=>({postId:p.id,uniqueId:p.unique_id,title:p.display_title,status:p.status}));
    if(Object.hasOwn(jobStatuses,command)||command==='retry-scheduled') {
        const {limit,offset}=pagination(args);
        const result=await db.query(`SELECT j.id AS job_id,p.id AS post_id,COALESCE(p.custom_title,p.original_title) AS title,j.status,j.last_error_code,j.retry_mode,j.next_retry_at FROM download_jobs j JOIN posts p ON p.id=j.post_id WHERE p.status='pending' AND (($1::text IS NOT NULL AND j.status=$1) OR ($1::text IS NULL AND j.retry_mode='automatic' AND j.status IN ('failed','partial','interrupted'))) ORDER BY p.published_at ASC NULLS LAST,j.id LIMIT $2 OFFSET $3`,[jobStatuses[command]??null,limit,offset]);
        return result.rows;
    }
    if(command==='info' && args.length===1) {
        const postId=id(args[0]); const post=await posts.getPostById(postId,db);
        if(!post) throw new Error('Post not found.');
        const result=await db.query('SELECT id,status,host_id,retry_mode,next_retry_at,last_error_code FROM download_jobs WHERE post_id=$1 ORDER BY id DESC LIMIT 100',[postId]);
        return {post:{id:post.id,title:post.custom_title??post.original_title,status:post.status,url:post.current_url,ignoreReason:post.ignore_reason},jobs:result.rows,links:(await links.listPostLinks(postId,db)).map(l=>({id:l.id,hostname:l.hostname,status:l.status,host:l.host_code})),folder:await storage.getPostFolder(postId,db),history:await history.listPostStatusHistory(postId,{},db)};
    }
    // Mutations use repository-owned transactions in the real CLI. Tests may supply a transaction.
    const tx= db===require('../database/pool') ? null : db;
    let result;
    if(command==='retry' && args.length===1) result=await jobs.requestJobRetry(id(args[0]),tx);
    else if(command==='ignore' && args.length===2 && args[1].trim()) result=await history.ignorePost({postId:id(args[0]),reason:args[1]},tx);
    else if(command==='restore' && args.length===1) result=await history.restoreIgnoredPost(id(args[0]),tx);
    else throw new Error(help);
    if(!result) throw new Error('No eligible record changed.');
    return {id:result.id,status:result.status};
}
module.exports={execute,pagination,id,help};
