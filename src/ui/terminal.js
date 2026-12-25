const {activeProfile}=require('./profileLabel');
const {createInterface}=require('node:readline/promises');
const {emitKeypressEvents}=require('node:readline');
const clean=value=>String(value??'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
const tty=()=>Boolean(process.stdin.isTTY&&process.stdout.isTTY);
const paint=(code,value)=>tty()&&!process.env.NO_COLOR?`\x1b[${code}m${value}\x1b[0m`:value;
function fit(value,width){const chars=Array.from(clean(value));return chars.length>width?chars.slice(0,Math.max(0,width-1)).join('')+'…':chars.join('')+' '.repeat(Math.max(0,width-chars.length));}
const rule=(width=process.stdout.columns||100)=>'─'.repeat(Math.max(10,Math.min(width-1,120)));
const heading=name=>paint('1;36','RSS DOWNLOAD MANAGER / '+clean(name).toUpperCase())+'\nActive profile: '+paint('32',activeProfile());
function status(value){const s=clean(value);return paint(/failed|dead|error/i.test(s)?'31':/completed|downloaded/i.test(s)?'32':/partial|ignored|no_preferred|interrupted/i.test(s)?'33':'36',s);}
function redraw(text){if(tty())process.stdout.write('\x1b[2J\x1b[H');console.log(text);}
async function select(rl,draw,count,signal,extraKeys=""){
 if(signal.aborted)return 'q';
 let selected=0;
 emitKeypressEvents(process.stdin);
 const listeners=process.stdin.listeners('keypress');
 for(const l of listeners)process.stdin.removeListener('keypress',l);
 const previous=process.stdin.isRaw;
 return new Promise((resolve,reject)=>{
  let done=false;
  function finish(value,error){if(done)return;done=true;process.stdin.removeListener('keypress',key);signal.removeEventListener('abort',cancel);process.stdin.setRawMode(Boolean(previous));for(const l of listeners)process.stdin.on('keypress',l);if(!signal.aborted)rl.resume();error?reject(error):resolve(value);}
  const cancel=()=>finish('q');
  function key(str,k={}){if(k.ctrl&&k.name==='c'||k.name==='escape')return finish('q');if(['up','down'].includes(k.name)){selected=Math.max(0,Math.min(count-1,selected+(k.name==='up'?-1:1)));try{draw(selected);}catch(e){finish(null,e);}return;}if(k.name==='return'||k.name==='enter')return finish(count?selected:'r');if(str==='/')return finish('s');if(str && str.length===1 && ('npqrs'+extraKeys).includes(str.toLowerCase()))finish(str.toLowerCase());}
  try{process.stdin.setRawMode(true);process.stdin.on('keypress',key);signal.addEventListener('abort',cancel,{once:true});process.stdin.resume();draw(selected);}catch(e){finish(null,e);}
 });
}
function restoreTerminal(input=process.stdin,output=process.stdout,raw=false){
 if(input.isTTY&&typeof input.setRawMode==='function'&&Boolean(input.isRaw)!==raw)input.setRawMode(raw);
 if(output.isTTY)output.write('\x1b[0m\x1b[?25h');
}
async function session(fn){const raw=Boolean(process.stdin.isRaw);const rl=createInterface({input:process.stdin,output:process.stdout});const abort=new AbortController();rl.on('close',()=>abort.abort());rl.on('SIGINT',()=>rl.close());try{return await fn(rl,abort.signal);}catch(e){if(!abort.signal.aborted)throw e;}finally{try{rl.close();}finally{restoreTerminal(process.stdin,process.stdout,raw);}}}
module.exports={clean,tty,paint,fit,rule,heading,status,redraw,select,session,restoreTerminal};
