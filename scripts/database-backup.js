const path = require('node:path');
const dotenv = require('dotenv');
const { createBackupManager } = require('../src/database/backup');
async function main() {
    const [command, id, target, ...extra] = process.argv.slice(2);
    if (extra.length || !['create','list','verify','restore','prune','daily'].includes(command) || (command === 'restore' ? !id || !target : target || (command === 'verify' ? !id : command === 'prune' ? !!id && id !== 'confirm' : !!id))) throw new Error('Usage: database-backup.js create|list|verify BACKUP_ID|restore BACKUP_ID RECOVERY_DATABASE');
    if (process.env.NODE_ENV === 'test') throw new Error('Backup CLI is disabled in test mode');
    const root = path.resolve(__dirname, '..');
    const { parsed, error } = dotenv.config({ path: path.join(root, '.env'), quiet: true });
    if (error) throw new Error('Cannot load .env');
    const env = { ...process.env };
    for (const key of ['PGHOST','PGPORT','PGUSER','PGDATABASE','PGPASSWORD']) {
        if (!parsed[key]) throw new Error(`Missing ${key} in .env`);
        env[key] = parsed[key];
    }
    if (!/^[a-zA-Z0-9_]+$/.test(env.PGDATABASE) || env.PGDATABASE === 'rss_download_manager_test') throw new Error('Invalid backup database');
    delete env.PGSERVICE;
    delete env.PGSERVICEFILE;
    const manager = createBackupManager({ root: parsed.DB_BACKUP_DIRECTORY ? path.resolve(root, parsed.DB_BACKUP_DIRECTORY) : path.join(root, 'backups', 'database'), env });
    const keep = Number(parsed.DB_BACKUP_KEEP || '7');
    if (['prune','daily'].includes(command) && (!Number.isSafeInteger(keep) || keep < 1)) throw new Error('Invalid DB_BACKUP_KEEP');
    if (command === 'daily') {
        console.log(JSON.stringify(await manager.create(), null, 2));
        console.log(JSON.stringify(await manager.prune({keep, apply:true}), null, 2));
    } else if (command === 'prune') console.log(JSON.stringify(await manager.prune({keep, apply:id === 'confirm'}), null, 2));
    else if (command === 'restore') console.log(JSON.stringify(await manager.restore(id, target), null, 2));
    else if (command === 'list' && require('../src/ui/terminal').tty()) {
        const v=require('./settingsVisual');
        await v.browse('Database backups',async()=> (await manager.list()).map(row=>({...row,label:`${row.createdAt||row.id} | ${row.database||row.status} | ${row.size??'?'} bytes`})),async(row,rl)=>{
            await v.details('Backup details',row,rl);
            if(/^v$/i.test(await rl.question('V Verify | Enter Back: '))){await v.details('Verified backup',await manager.verify(row.id),rl);await rl.question('Enter Back: ');}
        },{c:{label:'Create backup',run:async rl=>{if(await v.confirm(rl)){await v.details('Backup created',await manager.create(),rl);await rl.question('Enter Back: ');}}}});
    } else if (command === 'list') console.table(await manager.list());
    else console.log(JSON.stringify(await (command === 'create' ? manager.create() : manager.verify(id)), null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
