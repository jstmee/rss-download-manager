const ui = require('../ui/terminal');
const pageSize = 10;
function render(kind, rows, offset, search, selected, more) {
    const width = Math.max(15, (process.stdout.columns || 100) - 30);
    return [ui.heading(kind), ui.rule(), `Page ${offset / pageSize + 1} | Search: ${ui.clean(search) || '—'}`,
        ...rows.map((r,i) => `${i === selected ? '❯' : ' '} ${ui.fit(r.name || r.display_title || r.original_title || r.post_code, width)} ${ui.clean(r.post_code || `ID ${r.id}`)} ${ui.status(r.status || '')}`),
        ...(!rows.length ? ['No records.'] : []), ui.rule(),
        `↑/↓ Select | Enter Details | N/P Page${more ? ' (more available)' : ''} | R Refresh | Q Back`,
        kind === 'collections' ? '/ Search | A Create | U Unassigned' : ''].join('\n');
}
function actionArgs(key,id,value) {
    const commands = {r:'rename-collection',n:'collection-notes',d:'collection-description',a:'add-alias',x:'remove-alias'};
    if(commands[key]) return [commands[key],String(id),value];
    if(key==='m') return ['merge-collections',String(id),value,'confirm'];
    if(key==='s'||key==='u') return [key==='s'?'assign-collection':'remove-collection-posts',String(id),...value.trim().split(/\s+/).filter(Boolean)];
    return null;
}
async function browse(db,execute,initial='collections') {
    return ui.session(async (rl,signal)=>{
        const run=args=>execute(args,db);
        const ask=q=>rl.question(q,{signal});
        const pause=()=>ask('Press Enter to return: ');
        async function safe(fn){try{await fn();}catch(e){if(signal.aborted)throw e;console.log(ui.clean(e.message));await pause();}}
        async function change(args){if((await ask('Confirm? [y/N]: ')).trim().toLowerCase()!=='y')return;await run(args);console.log('Operation completed.');await pause();}
        async function list(kind,id){let offset=0,search='';while(!signal.aborted){
            const args=kind==='collections'&&search?['search-collections',search]:kind==='collection-posts'?[kind,String(id)]:[kind];
            const records=await run([...args,String(pageSize+1),String(offset)]);
            const more=records.length>pageSize,rows=records.slice(0,pageSize);
            if(!rows.length&&offset){offset=Math.max(0,offset-pageSize);continue;}
            const choice=await ui.select(rl,i=>ui.redraw(render(kind,rows,offset,search,i,more)),rows.length,signal,kind==='collections'?'au':'');
            if(choice==='q')return;
            if(choice==='n'&&more)offset+=pageSize;
            if(choice==='p')offset=Math.max(0,offset-pageSize);
            if(choice==='s'&&kind==='collections'){search=(await ask('Search name or alias: ')).trim();offset=0;}
            if(choice==='a'&&kind==='collections')await safe(async()=>change(['create-collection',(await ask('Collection name: ')).trim()]));
            if(choice==='u'&&kind==='collections')await list('unassigned');
            if(typeof choice==='number')await safe(async()=>{const row=rows[choice];if(kind==='collections')await detail(row.id);else{ui.redraw(ui.heading('post details')+'\n'+ui.clean(await run(['topic',row.post_code])));if(kind==='unassigned'){const target=(await ask('Collection ID to assign (Enter Back): ')).trim();if(target)await change(['assign-collection',target,String(row.id)]);}else await pause();}});
        }}
        async function detail(id){while(!signal.aborted){const {collection:c,stats,aliases}=await run(['collection-info',String(id)]);
            ui.redraw([ui.heading('collection details'),ui.rule(),`ID: ${c.id} | ${ui.clean(c.name)}`,`Description: ${ui.clean(c.description||'—')}`,`Notes: ${ui.clean(c.notes||'—')}`,...Object.entries(stats||{}).map(([k,v])=>`${ui.clean(k)}: ${ui.clean(v)}`),...aliases.map(a=>`Alias ${a.id}: ${ui.clean(a.alias||a.name||a.normalized_alias)}`),ui.rule(),'P Posts | R Rename | N Notes | D Description | A Add alias | X Remove alias','S Assign posts | U Remove posts | M Merge into another collection | B Back'].join('\n'));
            const key=(await ask('Action: ')).trim().toLowerCase();if(!key||key==='b'||key==='q')return;if(key==='p'){await list('collection-posts',id);continue;}
            const prompts={r:'New name',n:'Notes',d:'Description',a:'Alias',x:'Alias ID',s:'Post IDs or codes (space separated)',u:'Post IDs or codes (space separated)',m:'Target collection ID'};
            if(prompts[key])await safe(async()=>{const value=await ask(prompts[key]+': ');const args=actionArgs(key,id,value);if(args)await change(args);});if(key==='m')return;
        }}
        await list(initial);
    });
}
module.exports={render,actionArgs,browse};
