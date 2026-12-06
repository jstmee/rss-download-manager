const path = require('node:path');
const dotenv = require('dotenv');
const { createBackupManager } = require('../src/database/backup');
async function main() {
    const [command, id, ...extra] = process.argv.slice(2);
    if (extra.length || !['create','list','verify'].includes(command) || (command === 'verify' ? !id : !!id)) throw new Error('Usage: database-backup.js create|list|verify BACKUP_ID');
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
    const manager = createBackupManager({ root: path.join(root, 'backups', 'database'), env });
    if (command === 'list') console.table(await manager.list());
    else console.log(JSON.stringify(await (command === 'create' ? manager.create() : manager.verify(id)), null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
