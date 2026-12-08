const fs = require('node:fs/promises');
const { DownloadError } = require('./downloadErrors');
const GIB = 1024n ** 3n;
function diskBufferBytes(raw = process.env.WORKER_DISK_BUFFER_GIB ?? '5') {
    if (!/^\d+$/.test(String(raw)) || BigInt(raw) > 1024n) throw new Error('WORKER_DISK_BUFFER_GIB must be an integer from 0 to 1024.');
    return BigInt(raw) * GIB;
}
async function requireDiskSpace(directory, remainingBytes, bufferBytes, statfs = fs.statfs) {
    if (!Number.isSafeInteger(remainingBytes) || remainingBytes < 0 || typeof bufferBytes !== 'bigint' || bufferBytes < 0n) throw new Error('Invalid disk space requirement.');
    const stats = await statfs(directory, { bigint: true });
    const available = stats.bavail * stats.bsize;
    const required = BigInt(remainingBytes) + bufferBytes;
    if (available < required) {
        const gib = n => (Number(n) / Number(GIB)).toFixed(2);
        console.log(`Insufficient disk space: available ${gib(available)} GiB; required ${gib(required)} GiB (including ${gib(bufferBytes)} GiB buffer); additional ${gib(required-available)} GiB needed.`);
        throw new DownloadError('Insufficient disk space before download.', { code: 'DISK_FULL', retryAfterMs: 60000 });
    }
}
module.exports = { diskBufferBytes, requireDiskSpace };
