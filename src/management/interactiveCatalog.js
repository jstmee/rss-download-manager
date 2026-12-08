const {createInterface}=require('node:readline/promises');

async function registerInteractive(command,{ask,execute,show=console.log}) {
    const required=async prompt=>{const value=(await ask(prompt)).trim(); if(!value) throw new Error('Required value missing; registration cancelled.'); return value;};
    const websiteArgs=async domain=>['add-website',await required('Website code: '),await required('Website name: '),domain||await required('Primary domain (hostname only): ')];
    if(command==='add-website') {
        const args=await websiteArgs();
        if((await ask('Create website? [y/N]: ')).trim().toLowerCase()!=='y') return 'Cancelled.';
        return execute(args);
    }
    const url=new URL(await required('RSS URL: '));
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash) throw new Error('Invalid feed URL.');
    const websites=await execute(['websites']);
    const matching=websites.filter(w=>w.primary_domain===url.hostname);
    let websiteId, newWebsite;
    if(matching.length) {
        show(matching.map(w=>`${w.id}: ${w.code} (${w.name})`).join('\n'));
        websiteId=matching.length===1?String(matching[0].id):await required('Website ID: ');
        if(!matching.some(w=>String(w.id)===websiteId)) throw new Error('Invalid website selection.');
        show(`Selected website ID: ${websiteId}`);
    } else {
        show(`No website registered for ${url.hostname}.`);
        newWebsite=await websiteArgs(url.hostname);
        if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newWebsite[1])||newWebsite[1].length>30) throw new Error('Invalid website code.');
    }
    const code=await required('Feed code: ');
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code)||code.length>20) throw new Error('Invalid feed code.');
    const seconds=(await ask('Check interval in seconds [300]: ')).trim()||'300';
    if(!/^\d+$/.test(seconds)||Number(seconds)<1||Number(seconds)>2147483647) throw new Error('Invalid interval.');
    show(`Feed: ${code} | ${url.href} | every ${seconds} seconds`);
    if((await ask('Save registration? [y/N]: ')).trim().toLowerCase()!=='y') return 'Cancelled.';
    if(newWebsite) return {newWebsite,feedArgs:[code,url.href,seconds]};
    return execute(['add-feed',websiteId,code,url.href,seconds]);
}
async function interactiveCatalog(command,execute,createBoth){
    if(!process.stdin.isTTY||!process.stdout.isTTY) throw new Error('Interactive registration requires a terminal. Supply command arguments instead.');
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try {
        const result=await registerInteractive(command,{ask:q=>rl.question(q),execute});
        return result?.newWebsite?await createBoth(result.newWebsite,result.feedArgs):result;
    } finally {rl.close();}
}
module.exports={registerInteractive,interactiveCatalog};
