const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { recoverStagedFile, copyPartialSnapshot } = require('../../src/worker/stagedRecovery');
const { saveMetadata } = require('../../src/downloader/downloadMetadata');
async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rss-recovery-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const relative = 'job-1/12345678-1234-1234-1234-123456789abc/file-2/test.zip';
    const dest = path.join(root, relative);
    const link = { url: 'https://cloudfam.io/synthetic' };
    const file = { id: '2', job_id: '1', status: 'partial', file_name: 'test.zip', expected_bytes: '4', downloaded_bytes: '4', etag: '"test"', partial_storage_location_id: '3', partial_relative_path: relative };
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, 'test');
    await saveMetadata(dest, { sourceUrl: link.url, fileName: file.file_name, totalBytes: 4, etag: file.etag });
    return { file, link, staging: { id: '3', root_path: root }, dest };
}
test('Recovery reuses a fully staged file', async t => {
    const {file,link,staging,dest} = await fixture(t);
    const result = await recoverStagedFile(file,link,staging);
    assert.equal(result.filePath,dest); assert.equal(result.size,4);
});
test('Recovery rejects truncated staged file', async t => {
    const {file,link,staging,dest} = await fixture(t);
    await fs.truncate(dest,2);
    await assert.rejects(recoverStagedFile(file,link,staging), {code:'PILOT_RECOVERY_REQUIRED'});
});
test('Recovery rejects mismatched source identity', async t => {
    const {file,staging} = await fixture(t);
    await assert.rejects(recoverStagedFile(file,{url:'https://cloudfam.io/other'},staging), {code:'PILOT_RECOVERY_REQUIRED'});
});
test('Recovery rejects paths belonging to another job', async t => {
    const {file,link,staging} = await fixture(t);
    file.job_id='99';
    await assert.rejects(recoverStagedFile(file,link,staging), {code:'PILOT_RECOVERY_REQUIRED'});
});
test('Recovery distinguishes untouched and completed records', async () => {
    assert.equal(await recoverStagedFile({downloaded_bytes:'0'}, {}, {}),null);
    assert.deepEqual(await recoverStagedFile({status:'completed'}, {}, {}),{completed:true});
});

test('Partial recovery copies into independent staging directory', async t => {
    const {file,link,staging,dest} = await fixture(t);
    await fs.rename(dest, `${dest}.part`);
    await fs.truncate(`${dest}.part`, 2);
    file.downloaded_bytes = '1';
    const recovered = await recoverStagedFile(file,link,staging,{allowPartial:true});
    assert.equal(recovered.partial,true);
    const directory = await fs.mkdtemp(path.join(staging.root_path,'new-'));
    const copied = await copyPartialSnapshot(recovered,directory);
    await fs.appendFile(`${copied}.part`,'xx');
    assert.equal((await fs.stat(`${dest}.part`)).size,2);
    assert.equal((await fs.stat(`${copied}.part`)).size,4);
});
test('Partial recovery rejects disk progress below database checkpoint', async t => {
    const {file,link,staging,dest} = await fixture(t);
    await fs.rename(dest, `${dest}.part`);
    await fs.truncate(`${dest}.part`,2);
    await assert.rejects(recoverStagedFile(file,link,staging,{allowPartial:true}),{code:'PILOT_RECOVERY_REQUIRED'});
});
