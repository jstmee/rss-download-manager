const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { emitKeypressEvents } = require('node:readline');
const { createInterface } = require('node:readline/promises');

const BASE = `FROM posts p JOIN websites w ON w.id=p.website_id JOIN feeds f ON f.id=p.canonical_feed_id
LEFT JOIN LATERAL (SELECT status FROM download_jobs WHERE post_id=p.id AND status NOT IN ('completed','cancelled') ORDER BY id DESC LIMIT 1) j ON true`;
const reserve = (...args) => require('../database/repositories/manualReservation').setManualReservation(...args);
const FILTERS = {ignored:null,reserved:null,all:null,failed:'failed',partial:'partial',queued:'queued',interrupted:'interrupted','no-host':'no_preferred_host'};
function queryParts({filter='all',search='',website='',feed='',host=''}) {
    if (!Object.hasOwn(FILTERS,filter)) throw Error('Unknown filter');
    const values=[];
    const bind=v=>{values.push(v);return '$'+values.length;};
    const clauses=[filter==='ignored'?"p.status='ignored'":"p.status='pending'", "NOT EXISTS (SELECT 1 FROM download_jobs a WHERE a.post_id=p.id AND a.status='downloading')"];
    if(filter==='reserved') clauses.push('p.manual_reserved_at IS NOT NULL');
    else if(filter!=='all'&&filter!=='ignored') clauses.push(`j.status=${bind(FILTERS[filter])}`);
    if(search) {const s=bind(search);clauses.push(`(strpos(lower(coalesce(p.custom_title,p.original_title)),lower(${s}))>0 OR strpos(lower(p.original_title),lower(${s}))>0 OR strpos(lower(w.code||'_'||p.external_post_id),lower(${s}))>0)`);}
    if(website) clauses.push(`w.code=${bind(website)}`);
    if(feed) clauses.push(`EXISTS (SELECT 1 FROM post_feeds pf JOIN feeds ff ON ff.id=pf.feed_id WHERE pf.post_id=p.id AND ff.code=${bind(feed)})`);
    if(host) clauses.push(`EXISTS (SELECT 1 FROM post_links pl JOIN hosts h ON h.id=pl.host_id WHERE pl.post_id=p.id AND h.code=${bind(host)})`);
    return {where:clauses.join(' AND '),values};
}
async function pagePosts(db,options) {
    const {where,values}=queryParts(options);
    const size=options.size??10;
    if(![10,20,50].includes(size)) throw Error('Invalid page size');
    const total=Number((await db.query(`SELECT count(*) AS n ${BASE} WHERE ${where}`,values)).rows[0].n);
    const pages=Math.max(1,Math.ceil(total/size));
    const page=Math.min(pages,Math.max(1,options.page??1));
    const rows=(await db.query(`SELECT p.id,p.status,p.ignore_reason,p.manual_reserved_at,p.original_title,p.custom_title,p.published_at,w.code||'_'||p.external_post_id AS code,j.status AS job_status ${BASE} WHERE ${where} ORDER BY p.published_at ASC NULLS LAST,p.id ASC LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,size,(page-1)*size])).rows;
    return {rows,total,page,pages};
}
function safeUrl(value){const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Unsafe URL');return u.href;}
function openTarget(value,kind='url') {
    if(kind==='url') value=safeUrl(value);
    if(process.platform!=='win32') throw Error('Opening targets is supported on Windows only');
    return new Promise((resolve,reject)=>{
        const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command','Start-Process -FilePath $env:RSS_OPEN_TARGET'],{env:{...process.env,RSS_OPEN_TARGET:value},stdio:'ignore',windowsHide:true});
        child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Could not open target')));
    });
}
async function createFolder(postId){
    const {withTransaction}=require('../database/transaction');
    const {loadWorkerConfig}=require('../worker/config');
    const {initializeStorage}=require('../worker/storageRegistry');
    const {assignPostFolder,normalizeRelativePath}=require('../database/repositories/storage');
    const config=loadWorkerConfig();
    const location=(await initializeStorage(config)).find(l=>l.purpose==='downloads');
    if(!location?.enabled||location.availability_status!=='online')throw Error('Download storage offline');
    return withTransaction(async db=>{
        const p=(await db.query(`SELECT p.*,w.code AS website_code,f.code AS feed_code FROM posts p JOIN websites w ON w.id=p.website_id JOIN feeds f ON f.id=p.canonical_feed_id WHERE p.id=$1 FOR UPDATE OF p`,[postId])).rows[0];
        if(!p||p.status!=='pending')throw Error('Post no longer pending');
        if((await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status='downloading'",[postId])).rowCount)throw Error('Automatic download active');
        await db.query('SELECT id FROM storage_locations WHERE id=$1 FOR UPDATE',[location.id]);
        if(p.storage_location_id&&String(p.storage_location_id)!==String(location.id))throw Error('Post assigned to different storage');
        const name=p.folder_relative_path||require('../folders').generateFolderName({website:p.website_code,feedCode:p.feed_code,postId:p.external_post_id,title:p.original_title});
        if(normalizeRelativePath(name)!==name||name.includes('/')||name.includes('\\'))throw Error('Unsafe folder name');
        if((await db.query('SELECT id FROM posts WHERE storage_location_id=$1 AND lower(folder_relative_path)=lower($2) AND id<>$3',[location.id,name,postId])).rowCount)throw Error('Folder assigned to another post');
        const root=location.root_path; const dir=path.join(root,name);
        const rootStat=await fs.lstat(root);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw Error('Unsafe storage root');
        const existing=await fs.lstat(dir).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
        if(existing&&(!existing.isDirectory()||existing.isSymbolicLink()||!p.folder_relative_path))throw Error('Unsafe or unassigned existing folder');
        await reserve(postId,true,db);
        await assignPostFolder({postId,storageLocationId:location.id,relativePath:name},db);
        if(!existing)await fs.mkdir(dir);
        return dir;
    });
}
const clean=v=>String(v??'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
// Keep rendering independent of database and filesystem operations.
const tty=()=>Boolean(process.stdin.isTTY&&process.stdout.isTTY);
const paint=(code,value)=>tty()?`\x1b[${code}m${value}\x1b[0m`:value;
function fit(value,width){
    const chars=Array.from(clean(value));
    return chars.length>width?chars.slice(0,Math.max(0,width-1)).join('')+'…':chars.join('')+' '.repeat(Math.max(0,width-chars.length));
}
function renderPage(result,options,selected=0,width=process.stdout.columns||100){
    const titleWidth=Math.max(12,width-49);
    const line='─'.repeat(Math.max(20,Math.min(width-1,120)));
    const out=[paint('1;36','RSS DOWNLOAD MANAGER  /  MANUAL QUEUE'),line,
        `Matching posts: ${result.total}   Page ${result.page}/${result.pages}   Oldest first`,
        `Filter: ${clean(options.filter)}   Search: ${clean(options.search)||'—'}`,line,
        `    ${fit('POST TITLE',titleWidth)}  ${fit('PUBLISHED',10)}  STATUS`];
    result.rows.forEach((p,i)=>{
        const status=p.status==='ignored'?'Ignored':p.manual_reserved_at?'Reserved':clean(p.job_status??'no job');
        const date=p.published_at?new Date(p.published_at):null;
        const day=date&&!Number.isNaN(date.valueOf())?date.toISOString().slice(0,10):'—';
        const color=status==='failed'?'31':['no_preferred_host','Reserved'].includes(status)?'33':'36';
        out.push(`${i===selected?'❯':' '} ${String(i+1).padStart(2)} ${fit(p.custom_title??p.original_title,titleWidth)}  ${fit(day,10)}  ${paint(color,status)}`);
    });
    if(!result.rows.length)out.push('No matching posts.');
    out.push(line,'↑/↓ Select  Enter Open  N/P Page  / Search  F Filter  L Size','G Jump  R Refresh  Q Quit  (numbers also work)');
    return out.join('\n');
}
function redraw(text){if(tty())process.stdout.write('\x1b[2J\x1b[H');console.log(text);}
// Raw mode is used only during selection; ordinary readline handles text prompts.
async function selectPage(rl,result,options,abort){
    if(!tty()){console.log(renderPage(result,options));return (await rl.question('Choice: ',{signal:abort.signal})).trim();}
    let selected=0, digits='';
    rl.pause();emitKeypressEvents(process.stdin);
    const priorListeners=process.stdin.listeners('keypress');
    for(const listener of priorListeners)process.stdin.removeListener('keypress',listener);
    const previous=process.stdin.isRaw;
    return new Promise(resolve=>{
        const finish=value=>{process.stdin.removeListener('keypress',key);abort.signal.removeEventListener('abort',cancel);process.stdin.setRawMode(Boolean(previous));for(const listener of priorListeners)process.stdin.on('keypress',listener);rl.resume();resolve(value);};
        const cancel=()=>finish('q');
        const draw=()=>{redraw(renderPage(result,options,selected));if(digits)console.log('Select: '+digits);};
        const key=(str,k={})=>{
            if(k.ctrl&&k.name==='c')return finish('q');
            if(k.name==='up'||k.name==='down'){digits='';selected=Math.max(0,Math.min(result.rows.length-1,selected+(k.name==='up'?-1:1)));draw();return;}
            if(k.name==='return'||k.name==='enter')return finish(digits||String(selected+1));
            if(k.name==='escape')return finish('q');
            if(k.name==='backspace'){digits=digits.slice(0,-1);draw();return;}
            if(/^\d$/.test(str||'')){digits=(digits+str).slice(0,2);draw();return;}
            if(str==='/')return finish('s');
            if(/^[npgsflrq]$/i.test(str||''))return finish(str.toLowerCase());
        };
        process.stdin.setRawMode(true);process.stdin.on('keypress',key);abort.signal.addEventListener('abort',cancel,{once:true});process.stdin.resume();draw();
    });
}
async function run(db){
    const rl=createInterface({input:process.stdin,output:process.stdout});
    const abort=new AbortController();rl.on('close',()=>abort.abort());rl.on('SIGINT',()=>rl.close());
    const ask=async prompt=>(await rl.question(prompt,{signal:abort.signal})).trim();
    const options={page:1,size:10,filter:'all',search:'',website:'',feed:'',host:''};
    try{while(!abort.signal.aborted){
        const result=await pagePosts(db,options);options.page=result.page;
        const choice=(await selectPage(rl,result,options,abort)).toLowerCase();
        if(choice==='q')break;
        if(choice==='n')options.page++;else if(choice==='p')options.page--;else if(choice==='g'){const n=Number(await ask('Page: '));if(Number.isSafeInteger(n)&&n>0)options.page=n;}
        else if(choice==='s'){options.search=await ask('Title or post ID (blank clears): ');options.page=1;}
        else if(choice==='l'){const n=Number(await ask('10, 20 or 50: '));if([10,20,50].includes(n)){options.size=n;options.page=1;}}
        else if(choice==='f'){const f=await ask('all, ignored, reserved, failed, partial, queued, interrupted, no-host: ');if(Object.hasOwn(FILTERS,f))options.filter=f;options.website=await ask('Website code (blank=all): ');options.feed=await ask('Feed code (blank=all): ');options.host=await ask('Host code (blank=all): ');options.page=1;}
        else if(/^\d+$/.test(choice)&&result.rows[Number(choice)-1]){
            let index=Number(choice)-1;
            while(result.rows[index]&&!abort.signal.aborted){
                const id=result.rows[index].id;
                const p=(await db.query('SELECT * FROM posts WHERE id=$1',[id])).rows[0];
                if(!p||p.status!==(options.filter==='ignored'?'ignored':'pending')||(await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status='downloading'",[id])).rowCount){console.log('Post no longer available for manual handling.');break;}
                const links=await require('../database/repositories/links').listPostLinks(id,db);
                const groups=new Map();for(const l of links){const key=l.host_code??l.hostname;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(l);}
                const ordered=[...groups.values()].flat();redraw(paint('1;36','POST DETAILS')+'\n'+'─'.repeat(60)+'\n'+clean(p.custom_title??p.original_title)+'\n'+clean(result.rows[index].code)+'\nReservation: '+(p.manual_reserved_at?'Manual download reserved':'None')+'\nFolder: '+clean(p.folder_relative_path??'Not created')+'\n'+'─'.repeat(60));
                for(const [host,items] of groups){console.log(paint('1;36',clean(host)));for(const l of items)console.log(`  [${ordered.indexOf(l)+1}] ${paint(['dead','disabled'].includes(l.status)?'31':'32',clean(l.status))} ${clean(l.url)}`);}
                if(p.status==='ignored'){
                    console.log('Ignore reason: '+clean(p.ignore_reason));
                    const action=(await ask('[T] Restore [O] Original [N/P] Post [B] Back: ')).toLowerCase();
                    try{
                        if(action==='b')break;
                        if(action==='n'||action==='p'){index+=action==='n'?1:-1;continue;}
                        if(action==='o')await openTarget(p.current_url??p.original_url);
                        if(action==='t'&&(await ask('Restore to pending? (y/N): ')).toLowerCase()==='y'){await require('./eligibility').restorePost(id);break;}
                    }catch(e){console.log('Action failed: '+clean(e.message));await ask('Press Enter to continue: ');}
                    continue;
                }
                const c=(await ask('[O] Original [H] Host links [C] Create/open folder [M] Complete [I] Ignore [U] Release reservation [N/P] Post [B] Back: ')).toLowerCase();
                try{
                    if(c==='b')break;
                    if(c==='n'||c==='p'){index+=c==='n'?1:-1;continue;}
                    if(c==='i'){
                        const reasonChoice=await ask('1 All links dead, 2 Not interested, 3 Other reason, 4 Cancel: ');
                        const reason=reasonChoice==='1'?'dead-links':reasonChoice==='2'?'not-interested':reasonChoice==='3'?'other':null;
                        if(!reason)continue;
                        const reasonMessage=reason==='other'?await ask('Reason details: '):undefined;
                        if((await ask('Ignore this post? (y/N): ')).toLowerCase()==='y'){await require('../database/repositories/history').ignorePost({postId:id,reason,reasonMessage});break;}
                    }else if(c==='u'){if((await ask('Release reservation? (y/N): ')).toLowerCase()==='y')await reserve(id,false);}
                    else if(c==='o')await openTarget(p.current_url??p.original_url);
                    else if(c==='h'){const host=await ask('Host name/code shown above: ');const available=(groups.get(host)??[]).filter(l=>!['dead','disabled'].includes(l.status));if(available.length){available.forEach(l=>safeUrl(l.url));await reserve(id,true);for(const l of available)await openTarget(l.url);}}
                    else if(c==='c')await openTarget(await createFolder(id),'folder');
                    else if(c==='m'){
                        if(!p.folder_relative_path){const action=await ask('1 Create/open folder, 2 Complete without folder, 3 Cancel: ');if(action==='1'){await openTarget(await createFolder(id),'folder');continue;}if(action!=='2')continue;}
                        if((await ask('Confirm entire post downloaded? (y/N): ')).toLowerCase()==='y'){await require('../database/repositories/completion').completeManualPost(id);console.log('Marked completed.');break;}
                    }else if(/^\d+$/.test(c)&&ordered[Number(c)-1]){const l=ordered[Number(c)-1];if(['dead','disabled'].includes(l.status))console.log('Link unavailable.');else {safeUrl(l.url);await reserve(id,true);await openTarget(l.url);}}
                }catch(e){console.log('Action failed: '+clean(e.message));await ask('Press Enter to continue: ');}
            }
        }
    }}catch(e){if(!abort.signal.aborted)throw e;}finally{rl.close();}
}
module.exports={run,pagePosts,queryParts,safeUrl,renderPage,fit};
