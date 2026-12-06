const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createBackupManager } = require('../../src/database/backup');
async function fixture(t, fail = false) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rss-backup-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const env = { PGHOST:'localhost', PGPORT:'5432', PGUSER:'rss_test', PGDATABASE:'rss_download_manager_test', PGPASSWORD:'synthetic' };
    const run = async (program,args) => {
        assert.ok(!args.includes(env.PGPASSWORD));
        if (program === 'pg_dump') await fs.writeFile(args.at(-1), 'synthetic archive');
        else if (fail) throw new Error('Invalid archive');
    };
    return { root, manager: createBackupManager({root,env,run}) };
}
test('Backup manager publishes verified backup and lists it', async t => {
    const {manager} = await fixture(t);
    const result = await manager.create();
    assert.deepEqual(await manager.verify(result.id), result);
    assert.deepEqual(await manager.list(), [result]);
});
test('Backup manager detects corruption and rejects traversal', async t => {
    const {root,manager} = await fixture(t);
    const result = await manager.create();
    await fs.writeFile(path.join(root,result.id,'database.dump'),'synthetic archivE');
    await assert.rejects(manager.verify(result.id), /checksum/);
    await assert.rejects(manager.verify('../outside'), /Invalid backup ID/);
});
test('Backup manager does not publish failed archive', async t => {
    const {root,manager} = await fixture(t,true);
    await assert.rejects(manager.create(), /Invalid archive/);
    assert.deepEqual(await manager.list(), []);
    assert.deepEqual(await fs.readdir(root), []);
});
