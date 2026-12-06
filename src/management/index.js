const pool=require('../database/pool');
const {execute}=require('./commands');
async function main(){
    try {
        const result=await execute(process.argv.slice(2),pool);
        if(Array.isArray(result)) console.table(result);
        else if(typeof result==='string') console.log(result);
        else console.log(JSON.stringify(result,null,2));
    } catch(error){
        console.error('Management command failed:',error.message);
        process.exitCode=1;
    } finally { await pool.end(); }
}
main();
