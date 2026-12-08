const ui=require('../ui/terminal');
const postCommands=['pending','completed','ignored'];
const jobs={queued:'queued',failed:'failed',partial:'partial',interrupted:'interrupted',downloading:'downloading','no-host':'no_preferred_host','retry-scheduled':null};
const lists=[...postCommands,...Object.keys(jobs)];
async function page(db,command,search,offset,size){
 const post=postCommands.includes(command);
 if(!lists.includes(command))throw Error('Unknown list');
 const from=post?'FROM posts p JOIN websites w ON w.id=p.website_id':'FROM download_jobs j JOIN posts p ON p.id=j.post_id JOIN websites w ON w.id=p.website_id LEFT JOIN hosts h ON h.id=j.host_id';
 const condition=post?'p.status=$1':`(p.status='pending' OR (p.status='completed' AND j.is_redownload)) AND (($1::text IS NOT NULL AND j.status=$1) OR ($1::text IS NULL AND j.retry_mode='automatic' AND j.status IN ('failed','partial','interrupted')))`;
 const where=`WHERE ${condition} AND (strpos(lower(coalesce(p.custom_title,p.original_title)),lower($2))>0 OR strpos(lower(p.original_title),lower($2))>0 OR strpos(lower(w.code||'_'||p.external_post_id),lower($2))>0 OR $2='')`;
 const values=[post?command:jobs[command],search];
 const total=Number((await db.query(`SELECT count(*) AS n ${from} ${where}`,values)).rows[0].n);
 offset=Math.max(0,Math.min(offset,Math.max(0,Math.ceil(total/size)-1)*size));
 const rows=(await db.query(`SELECT w.code||'_'||p.external_post_id AS post_code,coalesce(p.custom_title,p.original_title) AS title,p.published_at,${post?'p.status,p.completion_method':'j.status,h.code AS provider,j.last_error_code,j.id AS job_id'} ${from} ${where} ORDER BY p.published_at ASC NULLS LAST,${post?'p.id':'j.id'} LIMIT $3 OFFSET $4`,[...values,size,offset])).rows;
 return {rows,total,offset,size};
}
function renderList(command,result,search,selected=0,width=process.stdout.columns||100){const w=Math.max(10,width-48);const lines=[ui.heading(command),ui.rule(width),`Matching: ${result.total}  Page ${Math.floor(result.offset/result.size)+1}/${Math.max(1,Math.ceil(result.total/result.size))}  Oldest first`, `Search: ${ui.clean(search)||'—'}`,ui.rule(width),`  ${ui.fit('POST TITLE',w)}  ${ui.fit('POST CODE',22)}  STATUS`];result.rows.forEach((p,i)=>lines.push(`${i===selected?'❯':' '} ${ui.fit(p.title,w)}  ${ui.fit(p.post_code,22)}  ${ui.status(p.status)}${p.completion_method?' / '+ui.clean(p.completion_method):''}`));if(!result.rows.length)lines.push('No matching posts.');return [...lines,ui.rule(width),'↑/↓ Select  Enter Details  N/P Page  / Search  R Refresh  Q Quit'].join('\n');}
function renderStats(data){const p=data.posts;const pct=Number(p.total)?100*Number(p.completed)/Number(p.total):0;const n=Math.round(pct/5);return [ui.heading('overview'),ui.rule(),`Total posts       ${ui.clean(p.total)}`,`Completed         ${ui.status(p.completed)}`,`Pending           ${ui.clean(p.pending)}`,`Ignored           ${ui.clean(p.ignored)}`,`Completion        ${'█'.repeat(n)}${'░'.repeat(20-n)} ${pct.toFixed(1)}%`,ui.rule(),'DOWNLOAD JOBS',...data.pendingJobs.map(j=>`${ui.fit(j.status,22)} ${ui.clean(j.count)}`),ui.rule()].join('\n');}
function renderDetail(value){return [ui.heading('post details'),ui.rule(),...String(value).split('\n').map(line=>/^\s*Status:/.test(line)?ui.status(line):ui.clean(line)),ui.rule()].join('\n');}
async function browse(db,command,execute){return ui.session(async(rl,signal)=>{let offset=0,search='';while(!signal.aborted){const result=await page(db,command,search,offset,10);offset=result.offset;const choice=await ui.select(rl,i=>ui.redraw(renderList(command,result,search,i)),result.rows.length,signal);if(choice==='q')break;if(choice==='n')offset+=10;if(choice==='p')offset-=10;if(choice==='s'){search=(await rl.question('Search title or post code: ',{signal})).trim();offset=0;}if(typeof choice==='number'){ui.redraw(renderDetail(await execute(['topic',result.rows[choice].post_code],db)));await rl.question('Press Enter to return: ',{signal});}}});}
async function dashboard(db,execute){return ui.session(async(rl,signal)=>{while(!signal.aborted){ui.redraw(renderStats(await execute(['stats'],db)));const answer=(await rl.question('R Refresh / Q Quit: ',{signal})).trim().toLowerCase();if(answer!=='r')break;}});}
module.exports={lists,page,renderList,renderStats,renderDetail,browse,dashboard};
