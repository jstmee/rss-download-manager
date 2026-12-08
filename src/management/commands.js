const identifiers = require('./identifiers');
const {lookupTopic} = require('./topic');
const {bulkRetry} = require('./bulkRetry');
const collections = require('./collections');
const eligibility = require('./eligibility');
const catalog = require('./catalog');
const posts = require('../database/repositories/posts');
const jobs = require('../database/repositories/downloads');
const history = require('../database/repositories/history');
const links = require('../database/repositories/links');
const manual = require('./manual');
const completion = require('../database/repositories/completion');
const storage = require('../database/repositories/storage');
const jobStatuses = {queued:'queued',failed:'failed',partial:'partial',interrupted:'interrupted',downloading:'downloading','no-host':'no_preferred_host'};
const postStatuses = ['pending','completed','ignored'];
const help = 'Commands: stats | pending | completed | ignored | queued | failed | partial | interrupted | downloading | no-host | retry-scheduled | info POST_ID | retry JOB_ID | ignore POST_ID REASON | restore POST_ID. Extra: progress JOB_ID | files POST_ID | attempts JOB_ID | history POST_ID | search TEXT | links POST_ID | unknown-links | dead-links | restore-link LINK_ID | disable-link LINK_ID. Manual: storage | register-file POST_ID STORAGE_ID RELATIVE_PATH | register-folder POST_ID STORAGE_ID RELATIVE_PATH | complete-manual POST_ID confirm. Lists accept [limit] [offset] (default 100 0).';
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
    let [command='help',...args] = argv;
    const postCommands=['info','files','history','links','ignore','restore','register-file','register-folder','complete-manual','set-title','reset-title','post-collections'];
    if(postCommands.includes(command)) args=await identifiers.normalizePostArgs(args,0,1,db);
    if(['assign-collection','remove-collection-posts'].includes(command)) args=await identifiers.normalizePostArgs(args,1,Infinity,db);
    if(command==='membership-notes') args=await identifiers.normalizePostArgs(args,1,1,db);
    if(['retry','progress','attempts'].includes(command) && args.length) {
        const ref=await identifiers.jobReference(args,db);
        if(ref) {
            if(command==='attempts') {
                const result=[];
                for(const job of ref.jobs) for(const attempt of await jobs.listDownloadAttempts(job.id,db)) result.push({...attempt,post_code:ref.post_code,provider:job.provider});
                return result;
            }
            const job=ref.jobs[0];
            if(!job) throw new Error('No download job for this post.');
            if(command==='retry' && !['failed','partial','interrupted'].includes(job.status)) throw new Error('No eligible record changed.');
            return {...await execute([command,job.id],db),post_code:ref.post_code,job_id:job.id,provider:job.provider};
        }
    }
    if(command==='help') return help+'\n'+catalog.help+'\n'+collections.help+'\nProvider: provider-health | pause-provider CODE | resume-provider CODE\nBulk retry: retry-failed [confirm] | retry-provider CODE [confirm]\nTopic: topic WEBSITE_CODE TOPIC_ID | topic WEBSITE_CODE_TOPIC_ID | topic TOPIC_ID [--details]\nPost and job commands also accept WEBSITE_CODE_TOPIC_ID or registered topic URL.';
    if(command==='topic') return lookupTopic(args,db);
    if(command==='retry-failed' || command==='retry-provider') {
        const scoped=command==='retry-provider';
        const required=scoped?1:0;
        if(args.length<required || args.length>required+1 || (args.length===required+1 && args[required]!=='confirm') || (scoped && !args[0].trim())) throw new Error('Usage: retry-failed [confirm] | retry-provider CODE [confirm]');
        return bulkRetry({provider:scoped?args[0]:null,confirm:args.length===required+1},db);
    }
    if(command==='provider-health' && !args.length) return (await db.query('SELECT code,circuit_state,circuit_failures,circuit_cooldown,circuit_until,circuit_reason FROM hosts ORDER BY code')).rows;
    if(['pause-provider','resume-provider'].includes(command) && args.length===1) {
        const action=client=>require('../database/repositories/providerHealth').setPaused(client,args[0],command==='pause-provider');
        return db===require('../database/pool') ? require('../database/transaction').withTransaction(action) : action(db);
    }
    if(collections.names.includes(command)) { const result=await collections.execute(command,args,db,id,pagination); return ['unassigned','collection-posts'].includes(command)?result.map(p=>({...p,post_code:p.website_code+'_'+p.external_post_id})):result; }
    if(catalog.names.includes(command)) return catalog.execute(command,args,db,id);
    if(command==='stats' && !args.length) {
        const result=await db.query(`SELECT (SELECT row_to_json(s) FROM (SELECT count(*)::text AS total,(count(*) FILTER (WHERE status='pending'))::text AS pending,(count(*) FILTER (WHERE status='completed'))::text AS completed,(count(*) FILTER (WHERE status='ignored'))::text AS ignored FROM posts) s) AS posts, COALESCE((SELECT json_agg(j) FROM (SELECT j.status,count(*)::text AS count FROM download_jobs j JOIN posts p ON p.id=j.post_id WHERE (p.status='pending' OR (p.status='completed' AND j.is_redownload AND j.status NOT IN ('completed','cancelled'))) GROUP BY j.status) j),'[]'::json) AS "pendingJobs"`);
        return result.rows[0];
    }
    if(postStatuses.includes(command)) return (await posts.listPosts({status:command,...pagination(args)},db)).map(p=>({post_code:p.website_code+'_'+p.external_post_id,postId:p.id,uniqueId:p.unique_id,title:p.display_title,status:p.status}));
    if(Object.hasOwn(jobStatuses,command)||command==='retry-scheduled') {
        const {limit,offset}=pagination(args);
        const result=await db.query(`SELECT w.code||'_'||p.external_post_id AS post_code,h.code AS provider,j.id AS job_id,p.id AS post_id,COALESCE(p.custom_title,p.original_title) AS title,j.status,j.last_error_code,j.retry_mode,j.next_retry_at FROM download_jobs j JOIN posts p ON p.id=j.post_id JOIN websites w ON w.id=p.website_id LEFT JOIN hosts h ON h.id=j.host_id WHERE (p.status='pending' OR (p.status='completed' AND j.is_redownload)) AND (($1::text IS NOT NULL AND j.status=$1) OR ($1::text IS NULL AND j.retry_mode='automatic' AND j.status IN ('failed','partial','interrupted'))) ORDER BY p.published_at ASC NULLS LAST,j.id LIMIT $2 OFFSET $3`,[jobStatuses[command]??null,limit,offset]);
        return result.rows;
    }
    if(command==='info' && args.length===1) {
        const postId=id(args[0]); const post=await posts.getPostById(postId,db);
        if(!post) throw new Error('Post not found.');
        const result=await db.query('SELECT j.id,j.status,j.host_id,h.code AS provider,j.retry_mode,j.next_retry_at,j.last_error_code,j.last_error_message,w.code||\'_\'||p.external_post_id AS post_code FROM download_jobs j JOIN posts p ON p.id=j.post_id JOIN websites w ON w.id=p.website_id LEFT JOIN hosts h ON h.id=j.host_id WHERE j.post_id=$1 ORDER BY j.id DESC LIMIT 100',[postId]);
        return {post:{post_code:(await db.query('SELECT code FROM websites WHERE id=$1',[post.website_id])).rows[0].code+'_'+post.external_post_id,id:post.id,title:post.custom_title??post.original_title,status:post.status,url:post.current_url,ignoreReason:post.ignore_reason},jobs:result.rows,links:(await links.listPostLinks(postId,db)).map(l=>({id:l.id,hostname:l.hostname,status:l.status,host:l.host_code})),folder:await storage.getPostFolder(postId,db),history:await history.listPostStatusHistory(postId,{},db)};
    }
    if (['progress','attempts'].includes(command) && args.length===1) {
        const jobId=id(args[0]);
        if(!await jobs.getDownloadJobById(jobId,db)) throw new Error('Job not found.');
        return command==='progress' ? await jobs.getDownloadJobProgress(jobId,db) : await jobs.listDownloadAttempts(jobId,db);
    }
    if (['files','history','links'].includes(command) && args.length===1) {
        const postId=id(args[0]);
        if(!await posts.getPostById(postId,db)) throw new Error('Post not found.');
        if(command==='history') return history.listPostStatusHistory(postId,{},db);
        if(command==='links') return (await links.listPostLinks(postId,db)).map(l=>({id:l.id,url:l.url,host:l.host_code,status:l.status,lastError:l.last_error_code}));
        const files=await storage.listPostFiles(postId,db);
        return files.map(f=>({id:f.id,jobId:f.job_id,name:f.file_name,status:f.status,downloadedBytes:f.downloaded_bytes,expectedBytes:f.expected_bytes,partialPath:f.partial_relative_path}));
    }
    if(command==='search' && args.length===1 && args[0].trim()) {
        return (await db.query(`SELECT w.code||'_'||p.external_post_id AS post_code,p.id AS post_id,p.unique_id,COALESCE(p.custom_title,p.original_title) AS title,p.status FROM posts p JOIN websites w ON w.id=p.website_id WHERE strpos(lower(original_title),lower($1))>0 OR strpos(lower(COALESCE(custom_title,'')),lower($1))>0 ORDER BY p.published_at DESC NULLS LAST,p.id DESC LIMIT 100`,[args[0].trim()])).rows;
    }
    if(command==='unknown-links' && !args.length) return links.listUnknownDomains(db);
    if(command==='dead-links') {
        const {limit,offset}=pagination(args);
        return (await db.query(`SELECT id AS link_id,post_id,url,hostname,last_error_code,failure_count FROM post_links WHERE status='dead' ORDER BY id LIMIT $1 OFFSET $2`,[limit,offset])).rows;
    }
    // Mutations use repository-owned transactions in the real CLI. Tests may supply a transaction.
    const tx= db===require('../database/pool') ? null : db;
    if(command==='storage' && !args.length) return storage.listStorageLocations(db);
    if(command==='register-file' && args.length===3) return manual.registerManual({postId:id(args[0]),storageLocationId:id(args[1]),relativePath:args[2],machineId:process.env.WORKER_MACHINE_ID},tx);
    if(command==='register-folder' && args.length===3) return manual.registerFolder({postId:id(args[0]),storageLocationId:id(args[1]),relativePath:args[2],machineId:process.env.WORKER_MACHINE_ID},tx);
    if(command==='complete-manual' && args.length===2 && args[1]==='confirm') {
        const post=await require('../database/repositories/completion').completeManualPost(id(args[0]),tx);
        return {id:post.id,status:post.status};
    }
    let result;
    if(command==='retry' && args.length===1) result=await jobs.requestJobRetry(id(args[0]),tx);
    else if(command==='ignore' && args.length===2 && args[1].trim()) result=await history.ignorePost({postId:id(args[0]),reason:args[1]},tx);
    else if(command==='restore' && args.length===1) result=await eligibility.restorePost(id(args[0]),tx);
    else if(command==='restore-link' && args.length===1) result=await eligibility.restoreLink(id(args[0]),tx);
    else if(command==='disable-link' && args.length===1) result=await links.disableLink(id(args[0]),tx);
    else throw new Error(help);
    if(!result) throw new Error('No eligible record changed.');
    return {id:result.id,status:result.status};
}
module.exports={execute,pagination,id,help};
