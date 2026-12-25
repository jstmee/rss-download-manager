const {getEligibleAutomaticLinks,planDownloadJob}=require('../database/services/downloadJobPlanner');
const websites = require('../database/repositories/websites');
const feeds = require('../database/repositories/feeds');
const hosts = require('../database/repositories/hosts');
const domains = require('../database/repositories/websiteDomains');
const links = require('../database/repositories/links');
const pool = require('../database/pool');
const {withTransaction} = require('../database/transaction');
const names = ['websites','feeds','hosts','add-website','add-feed','enable-feed','disable-feed','add-host','add-domain','enable-host','disable-host','refresh-hosts','enable-auto-host','disable-auto-host','host-priority'];
const help = 'Catalog: websites | feeds | hosts | add-website CODE NAME DOMAIN | add-feed WEBSITE_ID CODE URL [SECONDS] | enable-feed ID | disable-feed ID | add-host CODE NAME | add-domain HOST_ID DOMAIN | enable-host ID | disable-host ID | enable-auto-host ID | disable-auto-host ID | host-priority ID PRIORITY | refresh-hosts.';
function code(value,max=20) {
    if (!value || value.length>max || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) throw new Error('Invalid code.');
    return value;
}
function name(value) { if (!value?.trim()) throw new Error('Name required.'); return value.trim(); }
async function execute(command,args,db,id) {
    if (command==='websites' && !args.length) return websites.listWebsites(db);
    if (command==='feeds' && !args.length) return feeds.listFeeds(db);
    if (command==='hosts' && !args.length) return hosts.listHosts(db);
    const transaction = fn => db===pool ? withTransaction(fn) : fn(db);
    if (command==='add-website' && args.length===3) return transaction(async client=>{
        const c=code(args[0],30), n=name(args[1]), domain=domains.normalizeDomain(args[2]);
        const result=await client.query('INSERT INTO websites(code,name) VALUES($1,$2) ON CONFLICT(code) DO NOTHING RETURNING id',[c,n]);
        if (!result.rowCount) throw new Error('Website code already exists.');
        return domains.setPrimaryDomain(result.rows[0].id,domain,client);
    });
    if (command==='add-feed' && [3,4].includes(args.length)) return transaction(async client=>{
        const websiteId=id(args[0]), c=code(args[1]), url=new URL(args[2]);
        const seconds=args[3]===undefined?300:Number(args[3]);
        if (!Number.isInteger(seconds)||seconds<1||seconds>2147483647) throw new Error('Invalid interval.');
        if (!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash) throw new Error('Invalid feed URL.');
        const website=await websites.getWebsiteById(websiteId,client);
        if (!website || website.primary_domain!==url.hostname) throw new Error('Feed must use the website primary domain.');
        const result=await client.query('INSERT INTO feeds(website_id,code,url,check_interval_seconds) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *',[websiteId,c,url.href,seconds]);
        if (!result.rowCount) throw new Error('Feed code or URL already exists.');
        return result.rows[0];
    });
    if (command==='add-host' && args.length===2) {
        const result=await db.query('INSERT INTO hosts(code,name,automatic_download_enabled) VALUES($1,$2,FALSE) ON CONFLICT(code) DO NOTHING RETURNING *',[code(args[0]),name(args[1])]);
        if (!result.rowCount) throw new Error('Host code already exists.');
        return result.rows[0];
    }
    if (command==='add-domain' && args.length===2) return hosts.addHostDomain(id(args[0]),args[1],db);
    if (['enable-feed','disable-feed','enable-host','disable-host'].includes(command)&&args.length===1) {
        const result=await (command.endsWith('feed')?feeds.setFeedEnabled:hosts.setHostEnabled)(id(args[0]),command.startsWith('enable'),db);
        if (!result) throw new Error('Record not found.');
        return result;
    }
    if (['enable-auto-host','disable-auto-host','host-priority'].includes(command)) {
        const {parsePriority,validateAutomaticHost}=require('./hostSettings');
        if(args.length !== (command==='host-priority'?2:1)) throw Error(help);
        const hostId=id(args[0]);
        return transaction(async client=>{
            // Lock affected posts before changing host settings, matching worker lock order.
            const affected=await client.query(`SELECT p.* FROM posts p WHERE p.status='pending' AND EXISTS (SELECT 1 FROM post_links l WHERE l.post_id=p.id AND l.host_id=$1) ORDER BY p.id FOR UPDATE OF p`,[hostId]);
            const host=await hosts.getHostById(hostId,client);
            if(!host) throw Error('Host not found.');
            let result;
            if(command==='host-priority') {
                result=(await client.query('UPDATE hosts SET priority=$2,updated_at=NOW() WHERE id=$1 RETURNING *',[hostId,parsePriority(args[1])])).rows[0];
            } else {
                const enabled=command==='enable-auto-host';
                if(enabled) validateAutomaticHost(host);
                result=await hosts.setAutomaticDownloadEnabled(hostId,enabled,client);
                if(enabled) for(const post of affected.rows) {
                    const eligible=await getEligibleAutomaticLinks(post.id,client);
                    await planDownloadJob({post,previousEligibleLinks:eligible},client);
                }
            }
            return result;
        });
    }
    if (command==='refresh-hosts' && !args.length) return transaction(async client=>{
        // Serialize with job claiming and link edits; do not alter active downloads.
        const locked=await client.query(`SELECT p.id FROM posts p WHERE EXISTS (SELECT 1 FROM post_links l JOIN host_domains d ON d.domain=l.hostname WHERE l.post_id=p.id AND l.host_id IS NULL) ORDER BY p.id FOR UPDATE OF p`);
        if (!locked.rowCount) return {updated:0};
        const previous=new Map();
        for(const row of locked.rows) previous.set(row.id,await getEligibleAutomaticLinks(row.id,client));
        const result=await client.query(`UPDATE post_links l SET host_id=d.host_id,updated_at=NOW() FROM host_domains d WHERE l.hostname=d.domain AND l.host_id IS NULL AND l.post_id=ANY($1::bigint[]) AND NOT EXISTS (SELECT 1 FROM download_jobs j WHERE j.post_id=l.post_id AND j.status='downloading') RETURNING l.post_id`,[locked.rows.map(r=>r.id)]);
        for(const postId of new Set(result.rows.map(row=>row.post_id))){
            const post=(await client.query("SELECT * FROM posts WHERE id=$1",[postId])).rows[0];
            if(post.status==='pending') await planDownloadJob({post,previousEligibleLinks:previous.get(postId)},client);
        }
        return {updated:result.rowCount};
    });
    throw new Error(help);
}
module.exports={names,help,execute};
