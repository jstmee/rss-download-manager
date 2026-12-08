const pool=require('../database/pool');
const {execute}=require('./commands');
const {interactiveCatalog}=require('./interactiveCatalog');
const {withTransaction}=require('../database/transaction');
async function main(){
    try {
        const args=process.argv.slice(2);
        if(args.length===1 && args[0] === "manual-queue") { await require("./manualQueue").run(pool); return; }
        const result=args[0] === "redownload" ? await require("./redownload").run(args.slice(1)) : ["mark-transferred","mark-removed","transfers"].includes(args[0]) ? await require("./externalStorage").run(args,pool) : args[0] === "import-file" ? (args.length===2 ? await require("./interactiveImport").interactiveImport(args[1],pool) : await require("./importFile").run(args.slice(1),pool)) : args[0] === "cleanup-staging" ? await require("./cleanupStaging").run(args.slice(1),pool) : args.length===1 && ['add-website','add-feed'].includes(args[0])
            ? await interactiveCatalog(args[0], argv=>execute(argv,pool), (website,feed)=>withTransaction(async db=>{
                await execute(website,db);
                const row=await require('../database/repositories/websites').getWebsiteByCode(website[1],db);
                return execute(['add-feed',String(row.id),...feed],db);
            })) : await execute(args,pool);
        if(Array.isArray(result)) console.table(result);
        else if(typeof result==='string') console.log(result);
        else console.log(JSON.stringify(result,null,2));
    } catch(error){
        console.error('Management command failed:',error.message);
        process.exitCode=1;
    } finally { await pool.end(); }
}
main();
