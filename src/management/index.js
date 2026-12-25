const pool=require('../database/pool');
const {execute}=require('./commands');
const {interactiveCatalog}=require('./interactiveCatalog');
const {withTransaction}=require('../database/transaction');
async function main(){
    try {
        const args=process.argv.slice(2);
        const visual=require("./visual");
        const ui=require("../ui/terminal");
        const json=args.includes("--json");
        if(json)args.splice(args.indexOf("--json"),1);
        if(json&&args[0]==="manual-queue")throw Error("Manual queue requires interactive output.");
        if(!json&&ui.tty()&&args.length===1&&visual.lists.includes(args[0])){await visual.browse(pool,args[0],execute);return;}
        if(!json&&ui.tty()&&args.length===1&&args[0]==="stats"){await visual.dashboard(pool,execute);return;}
        if(!json&&ui.tty()&&args.length===1&&['collections','unassigned'].includes(args[0])){
            await require('./collectionsVisual').browse(pool,execute,args[0]);return;
        }
        const catalogVisual=require('./catalogVisual');
        if(!json&&ui.tty()&&args.length===1&&catalogVisual.lists.includes(args[0])){
            await catalogVisual.browse(pool,args[0],execute,(website,feed)=>withTransaction(async db=>{
                await execute(website,db);
                const row=await require('../database/repositories/websites').getWebsiteByCode(website[1],db);
                return execute(['add-feed',String(row.id),...feed],db);
            }));return;
        }
        if(json&&args[0]==="topic"&&!args.includes("--details"))args.push("--details");
        if(args.length===1 && args[0] === "manual-queue") { await require("./manualQueue").run(pool); return; }
        const result=args[0] === "redownload" ? await require("./redownload").run(args.slice(1)) : ["mark-transferred","mark-removed","transfers"].includes(args[0]) ? await require("./externalStorage").run(args,pool) : args[0] === "import-file" ? (args.length===2 ? await require("./interactiveImport").interactiveImport(args[1],pool) : await require("./importFile").run(args.slice(1),pool)) : args[0] === "cleanup-staging" ? await require("./cleanupStaging").run(args.slice(1),pool) : args.length===1 && ['add-website','add-feed'].includes(args[0])
            ? await interactiveCatalog(args[0], argv=>execute(argv,pool), (website,feed)=>withTransaction(async db=>{
                await execute(website,db);
                const row=await require('../database/repositories/websites').getWebsiteByCode(website[1],db);
                return execute(['add-feed',String(row.id),...feed],db);
            })) : await execute(args,pool);
        if(json) console.log(JSON.stringify(result,null,2));
        else if(ui.tty()&&(!args.length||args[0]==="help")) console.log(require("./helpVisual").renderHelp(result));
        else if(ui.tty()&&args[0]==="topic"&&typeof result==="string")console.log(visual.renderDetail(result));
        else if(ui.tty()&&args[0]==="info"&&result?.post){console.log(visual.renderDetail(await execute(["topic",result.post.post_code],pool)));console.log("Full history and metadata: repeat with --json");}
        else if(Array.isArray(result)) console.table(result);
        else if(typeof result==='string') console.log(result);
        else console.log(JSON.stringify(result,null,2));
    } catch(error){
        console.error('Management command failed:',require('../ui/terminal').clean(error.message));
        if(require('../ui/terminal').tty()) console.error('Command reference: npm run manage -- help');
        process.exitCode=1;
    } finally { await pool.end(); }
}
main();
