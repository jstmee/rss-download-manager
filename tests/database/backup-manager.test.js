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
test('Restore verifies archive and targets only recovery database', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rss-restore-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const env = { PGHOST:'localhost', PGPORT:'5432', PGUSER:'rss_app', PGDATABASE:'rss_download_manager_dev', PGPASSWORD:'synthetic' };
    const calls = [];
    const manager = createBackupManager({root,env,run:async (program,args,childEnv) => {
        calls.push({program,args,childEnv});
        if (program === 'pg_dump') await fs.writeFile(args.at(-1),'synthetic archive');
    }});
    const {id} = await manager.create();
    await assert.rejects(manager.restore(id,env.PGDATABASE), /Invalid recovery/);
    await assert.rejects(manager.restore(id,'rss_download_manager_test'), /Invalid recovery/);
    const target = 'rss_download_manager_recovery_check';
    const result = await manager.restore(id,target);
    assert.equal(result.restoredTo,target);
    assert.equal(calls.at(-1).childEnv.PGDATABASE,target);
    assert.ok(calls.at(-1).args.includes('--single-transaction'));
    assert.ok(!calls.at(-1).args.includes('--clean'));
    assert.ok(!calls.at(-1).args.includes('--create'));
    assert.ok(!calls.at(-1).args.includes(env.PGPASSWORD));
    await fs.writeFile(path.join(root,id,'database.dump'),'corrupted');
    const count = calls.length;
    await assert.rejects(manager.restore(id,target), /checksum/);
    assert.equal(calls.length,count);
});
test('Backup lock rejects overlapping operations', async t => {
    const {root,manager} = await fixture(t);
    await fs.mkdir(path.join(root,'.backup-lock'));
    await assert.rejects(manager.create(), /locked/);
    await fs.rmdir(path.join(root,'.backup-lock'));
    await manager.create();
});
test('Retention previews and preserves newest verified backup', async t => {
    const {root,manager} = await fixture(t);
    await manager.create(); await manager.create(); await manager.create();
    const before = await manager.list();
    const preview = await manager.prune({keep:1});
    assert.equal(preview.candidates.length,2);
    assert.equal((await manager.list()).length,3);
    await manager.prune({keep:1,apply:true});
    assert.deepEqual(await manager.list(),[before[0]]);
    await assert.rejects(manager.prune({keep:0}), /Invalid retention/);
});
test('Retention preserves corrupted and unmanaged backups', async t => {
    const {root,manager} = await fixture(t);
    const bad = await manager.create();
    await fs.writeFile(path.join(root,bad.id,'database.dump'),'corrupt');
    await fs.writeFile(path.join(root,'initial-backup.dump'),'manual');
    await manager.create();
    await manager.prune({keep:1,apply:true});
    assert.equal((await manager.list()).length,2);
    assert.equal(await fs.readFile(path.join(root,'initial-backup.dump'),'utf8'),'manual');
});
