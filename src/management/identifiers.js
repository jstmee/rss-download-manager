const {parseTopic}=require('./topic');
const numeric=value=>/^[1-9]\d*$/.test(value||'');
async function resolvePost(value,db) {
    let website,topic,domain=null;
    if (/^https?:\/\//i.test(value||'')) {
        const u=new URL(value);
        if(u.username||u.password||u.port) throw new Error('Invalid topic URL.');
        const m=/\/topic\/(\d+)(?:-[^/]+)?\/?$/.exec(u.pathname);
        if(!m) throw new Error('Invalid topic URL.');
        topic=m[1]; domain=u.hostname; website=null;
    } else {
        ({website,topic}=parseTopic([value]));
        if(!website) throw new Error('Use WEBSITE_CODE_TOPIC_ID or a registered topic URL.');
    }
    const {rows}=await db.query(`SELECT p.id,w.code||'_'||p.external_post_id AS post_code FROM posts p JOIN websites w ON w.id=p.website_id WHERE p.external_post_id=$1 AND (($2::text IS NOT NULL AND w.code=$2) OR ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM website_domains d WHERE d.website_id=w.id AND d.domain=$3)))`,[topic,website,domain]);
    if(rows.length!==1) throw new Error('Post not found or ambiguous topic.');
    return rows[0];
}
async function normalizePostArgs(args,start,count,db) {
    const out=args.slice(0,start);
    let i=start,n=0;
    while(i<args.length && n<count) {
        let value=args[i++];
        if(/^[a-z0-9-]+$/i.test(value) && !numeric(value) && /^\d+$/.test(args[i]||'')) value+='_'+args[i++];
        out.push(numeric(value)?value:(await resolvePost(value,db)).id);
        n++;
    }
    return out.concat(args.slice(i));
}
async function jobReference(args,db) {
    if(args.length===1 && numeric(args[0])) return null;
    const value=args.length===2?`${args[0]}_${args[1]}`:args[0];
    if(!value||args.length>2) throw new Error('Invalid job reference.');
    const post=await resolvePost(value,db);
    const {rows}=await db.query(`SELECT j.id,j.status,h.code AS provider FROM download_jobs j LEFT JOIN hosts h ON h.id=j.host_id WHERE j.post_id=$1 ORDER BY (j.status NOT IN ('completed','cancelled')) DESC,j.id DESC`,[post.id]);
    return {...post,jobs:rows};
}
module.exports={resolvePost,normalizePostArgs,jobReference};
