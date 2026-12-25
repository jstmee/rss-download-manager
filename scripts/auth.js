const readline=require('node:readline/promises');
function parseArgs(args){
    if(args[0]!=='cloudfam'||args.length>2) throw Error('Usage: npm run auth -- cloudfam [HTTPS_CLOUDFAM_URL]');
    if(args[1]===undefined)return null;
    const url=new URL(args[1]);
    if(url.protocol!=='https:'||url.host!=='cloudfam.io'||url.username||url.password||url.search||url.hash||url.pathname==='/') throw Error('Use an original HTTPS Cloudfam URL without credentials or query parameters.');
    return url.href;
}
async function main(args=process.argv.slice(2)){
    let url=parseArgs(args);
    if(!process.stdin.isTTY) throw Error('Authentication requires an interactive terminal.');
    const raw=Boolean(process.stdin.isRaw);
    const rl=readline.createInterface({input:process.stdin,output:process.stdout});
    let context;
    const controller=new AbortController();
    const stop=()=>controller.abort();
    process.on('SIGINT',stop);process.on('SIGTERM',stop);rl.on('SIGINT',stop);
    try{
        while(!url){
            const input=(await rl.question('Original Cloudfam file URL (blank cancels): ',{signal:controller.signal})).trim();
            if(!input)return;
            try{url=parseArgs(['cloudfam',input]);}catch{console.log('Enter a valid HTTPS Cloudfam file URL, not the homepage.');}
        }
        console.log('Stop all download workers and other Cloudfam browser sessions before continuing.');
        if((await rl.question('Continue? [y/N]: ',{signal:controller.signal})).trim().toLowerCase()!=='y')return;
        context=await require('../src/downloader/browser').launchBrowser(false);
        const watch=page=>page.on('download',download=>{download.cancel().catch(()=>{});console.log('Test download cancelled; no file saved by this command.');});
        context.on('page',watch);context.pages().forEach(watch);
        const page=context.pages()[0]||await context.newPage();
        try{await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});}catch{console.log('Navigation did not finish. Continue in the visible browser if available.');}
        console.log('Enter your premium key in the browser if requested.');
        console.log('If needed, open an authorized Cloudfam file link in the browser.');
        await rl.question('Press Enter after finishing authentication: ',{signal:controller.signal});
        console.log('Closing browser. Authentication has not been independently verified.');
    }finally{
        try{rl.close();}finally{require('../src/ui/terminal').restoreTerminal(process.stdin,process.stdout,raw);}
        process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);
        if(context)await context.close();
    }
}
if(require.main===module)main().catch(e=>{console.error(e.name==='AbortError'?'Authentication cancelled.':'Authentication failed. Check that Chromium is installed and no other worker/browser is using the profile.');process.exitCode=1;});
module.exports={parseArgs};
