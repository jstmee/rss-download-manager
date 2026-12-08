const { test } = require('node:test');
const assert = require('node:assert/strict');
const { diskBufferBytes, requireDiskSpace } = require('../src/downloader/diskSpace');
const G = 1024n ** 3n;
const free = n => async () => ({ bavail: n, bsize: 1n });
test('default and configurable reserve', () => {
    assert.equal(diskBufferBytes('5'), 5n*G);
    assert.equal(diskBufferBytes('0'), 0n);
    assert.throws(() => diskBufferBytes('-1'));
    assert.throws(() => diskBufferBytes('1.5'));
});
test('blocks when file fits but reserve does not', async () => {
    await assert.rejects(requireDiskSpace('.', Number(10n*G), 5n*G, free(12n*G)), {code:'DISK_FULL', retryable:false, retryAfterMs:60000});
});
test('allows exact required space', async () => {
    await requireDiskSpace('.', Number(10n*G), 5n*G, free(15n*G));
});
test('resume checks remaining bytes; snapshot copy requires total bytes', async () => {
    await requireDiskSpace('.', Number(2n*G), 5n*G, free(7n*G));
    await assert.rejects(requireDiskSpace('.', Number(5n*G), 5n*G, free(7n*G)), {code:'DISK_FULL'});
});
test('filesystem inspection failure never permits download', async () => {
    await assert.rejects(requireDiskSpace('.', 1, 0n, async()=>{throw Error('offline');}), /offline/);
});
