const ui = require('../src/ui/terminal');
const {activeProfile}=require('../src/ui/profileLabel');
const heading=title=>ui.paint('1;36','RSS DOWNLOAD MANAGER / '+ui.clean(title).toUpperCase())+'\nActive profile: '+ui.paint('32',activeProfile({NODE_ENV:process.env.NODE_ENV}));
function render(title, rows, selected, offset, footer) {
 return [heading(title),ui.rule(),...rows.slice(offset,offset+10).map((r,i)=> (i===selected?ui.paint('36','❯ '):'  ')+ui.clean(r.label)),ui.rule(),`Page ${Math.floor(offset/10)+1}/${Math.max(1,Math.ceil(rows.length/10))}`,footer].join('\n');
}
async function browse(title, load, detail, actions={}) {
 return ui.session(async (rl,signal)=>{
 let offset=0;
 while(!signal.aborted){const rows=await load();offset=Math.min(offset,Math.max(0,Math.floor((rows.length-1)/10)*10));
 const key=await ui.select(rl,i=>ui.redraw(render(title,rows,i,offset,'↑/↓ Select | Enter Details | N/P Page | R Refresh | Q Quit '+Object.keys(actions).map(k=>k.toUpperCase()+' '+actions[k].label).join(' | '))),Math.min(10,rows.length-offset),signal,Object.keys(actions).join(''));
 if(key==='q'||signal.aborted)return;if(key==='n'){if(offset+10<rows.length)offset+=10;continue;}if(key==='p'){offset=Math.max(0,offset-10);continue;}
 try{if(typeof key==='number')await detail(rows[offset+key],rl,signal);else if(actions[key])await actions[key].run(rl,signal);}catch(e){console.log(ui.clean(e.code||e.message));if(!signal.aborted)await rl.question('Enter to continue: ');}
 }
 });
}
async function details(title, values, rl){ui.redraw([heading(title),ui.rule(),...Object.entries(values).map(([k,v])=>ui.clean(k)+': '+ui.clean(v))].join('\n'));}
const confirm=async rl=>/^y(es)?$/i.test((await rl.question('Confirm? [y/N]: ')).trim());
module.exports={render,browse,details,confirm};
