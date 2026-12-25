const {pruneEmptyStaging}=require('../worker/emptyStaging');
const {loadWorkerConfig}=require('../worker/config');
const {cleanupCompletedJob}=require('../worker/stagingCleanup');
const path=require('node:path');
async function run(args,pool){
    if(args.length>1 || (args.length===1 && args[0]!=='confirm')) throw Error('Usage: cleanup-staging [confirm]');
    const config=loadWorkerConfig();
    const client=await pool.connect();
    try {
        for(const key of [1,2]) {
            if(!(await client.query('SELECT pg_try_advisory_lock(73001,$1) AS locked',[key])).rows[0].locked) throw Error('Stop RSS monitor and worker first');
        }
        const {rows}=await client.query("SELECT * FROM storage_locations WHERE machine_id=$1 AND purpose IN ('downloads','staging') AND enabled",[config.machineId]);
        if(rows.length!==2 || rows.some(r=>path.resolve(r.root_path)!== (r.purpose==='staging'?config.stagingDirectory:config.downloadDirectory))) throw Error('Registered storage does not match active configuration');
        if(rows.some(r=>r.availability_status!=='online')) throw Error('Storage is not online');
        const preview=args.length===0;
        const result=await cleanupCompletedJob(null,rows,undefined,preview);
        const emptyDirectories=await pruneEmptyStaging(config.stagingDirectory,{preview});
        return {preview,...result,emptyDirectories,note:preview?'No files deleted. Metadata alongside existing archives is not counted until archive removal.':'Only verified committed staging copies and matching metadata cleaned.'};
    } finally {client.release(true);}
}
module.exports={run};
