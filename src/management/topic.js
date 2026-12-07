const storage = require('../database/repositories/storage');
const collections = require('../database/repositories/collections');
const links = require('../database/repositories/links');

function parseTopic(args) {
    let website = null, topic;
    if (args.length === 2) [website, topic] = args;
    else if (args.length === 1) {
        const match = /^([a-z0-9-]+)_(\d+)$/i.exec(args[0]);
        if (match) [, website, topic] = match;
        else topic = args[0];
    }
    if (website !== null) website = website.trim().toLowerCase();
    if (typeof topic === 'string') topic = topic.replace(/^\/?topic\//i, '').replace(/\/$/, '');
    if (!/^\d{1,100}$/.test(topic || '') || (website !== null && !/^[a-z0-9-]{1,30}$/.test(website))) {
        throw new Error('Usage: topic WEBSITE_CODE TOPIC_ID | topic WEBSITE_CODE_TOPIC_ID | topic TOPIC_ID');
    }
    return {website, topic};
}

async function lookupTopic(args, db) {
    const details = args.includes("--details");
    args = args.filter(arg => arg !== "--details");
    let {website,topic}=args.length===1 && /^https?:\/\//i.test(args[0]) ? {website:null,topic:null} : parseTopic(args);
    if(topic===null) {
        const ref=await require('./identifiers').resolvePost(args[0],db);
        ({website,topic}=parseTopic([ref.post_code]));
    }
    const {rows} = await db.query(`SELECT p.id::text AS id, w.code AS website_code,
        p.external_post_id, p.unique_id, p.original_title, p.custom_title,
        p.original_url, p.current_url, p.status, p.completion_method,
        p.completed_at, p.ignore_reason, p.published_at
        FROM posts p JOIN websites w ON w.id=p.website_id
        WHERE p.external_post_id=$1 AND ($2::text IS NULL OR w.code=$2)
        ORDER BY w.code`, [topic, website]);
    const matches = [];
    for (const post of rows) {
        const jobs = (await db.query(`SELECT j.id::text AS id,h.code AS provider,j.status,
            j.last_error_code,j.last_error_message,j.retry_mode,j.next_retry_at
            FROM download_jobs j LEFT JOIN hosts h ON h.id=j.host_id
            WHERE j.post_id=$1 ORDER BY j.id DESC`, [post.id])).rows;
        if (!details) {
            const preferred = (await db.query(`SELECT code FROM hosts WHERE enabled AND automatic_download_enabled ORDER BY priority, id LIMIT 1`)).rows[0]?.code ?? null;
            const job = jobs.find(j => !['completed','cancelled'].includes(j.status)) ?? jobs[0];
            const allLinks = await links.listPostLinks(post.id, db);
            const files = await storage.listPostFiles(post.id, db);
            const groups = new Map();
            for (const link of allLinks) {
                const key = link.host_code || 'Unknown hosts';
                if (!groups.has(key)) groups.set(key, []);
                const candidates = files.filter(f => String(f.post_link_id) === String(link.id));
                const file = candidates.find(f => f.status === 'completed') || candidates.at(-1);
                let status = 'Not downloaded';
                if (file?.status === 'completed') status = 'Downloaded';
                else if (link.status === 'dead') status = 'Dead link';
                else if (link.status === 'disabled') status = 'Disabled';
                else if (file && file.status !== 'pending' && file.status !== 'cancelled') status = file.status;
                else if (job?.provider === link.host_code && job.status === 'queued') status = 'Queued';
                groups.get(key).push({url:link.url,status,file});
            }
            const lines = [
                `${post.website_code}_${post.external_post_id} | ${post.custom_title || post.original_title}`,
                `Published: ${post.published_at ? new Date(post.published_at).toISOString() : 'Unknown'}`,
                `Post URL: ${post.current_url || post.original_url}`,
                `Status: ${post.status === 'pending' ? (job?.status || 'pending') : post.status}`,
                `Preferred host: ${preferred || 'None'}`,
                `Recorded completed files: ${files.filter(f => f.status === 'completed').length}`
            ];
            if (post.status === 'ignored') lines.push(`Reason: ${post.ignore_reason || 'Unknown'}`);
            if (post.status === 'pending' && job?.last_error_code) lines.push(`Error: ${job.last_error_code} ${job.last_error_message || ''}`.trim());
            if (post.status === 'pending' && job?.next_retry_at) lines.push(`Next retry: ${new Date(job.next_retry_at).toISOString()}`);
            for (const [host, entries] of [...groups].sort(([a],[b]) => Number(b === preferred) - Number(a === preferred))) {
                lines.push('', `${host}${host === preferred ? ' (Preferred host)' : ''}`);
                for (const {url,status,file} of entries) {
                    lines.push(`  ${url}`, `    Status: ${status}${file?.file_name ? ` | ${file.file_name}` : ''}${file?.downloaded_bytes != null ? ` | ${file.downloaded_bytes} bytes` : ''}`);
                    if (file?.last_error_code && file.status !== 'completed') lines.push(`    Error: ${file.last_error_code}`);
                }
            }
            if (!allLinks.length) lines.push('No recorded links.');
            matches.push(lines.join('\n'));
            continue;
        }
        const files = await storage.listPostFiles(post.id, db);
        for (const file of files) file.locations = await storage.listFileLocations(file.id, db);
        matches.push({searchCode:`${post.website_code}_${post.external_post_id}`,
            post, jobs:jobs.map(j=>({...j,post_code:`${post.website_code}_${post.external_post_id}`,job_id:j.id})), links:await links.listPostLinks(post.id, db), files,
            folder:await storage.getPostFolder(post.id, db),
            collections:await collections.listPostCollections(post.id, db)});
    }
    return details ? {found:matches.length, matches} : `Found ${matches.length} post(s).` + (matches.length ? "\n\n" + matches.join("\n\n----------------------------------------\n\n") : "");
}
module.exports = {parseTopic, lookupTopic};
