const { validJobFolder } = require('./stagingPaths');
const fs = require('node:fs/promises');
const path = require('node:path');
const { loadMetadata } = require('../downloader/downloadMetadata');

// Only recover finished transfers. Never reopen a previous claim's writable partial.
async function recoverStagedFile(file, link, staging, { allowPartial = false } = {}) {
    const reject = () => { throw Object.assign(new Error('Existing file requires safe recovery.'), { code: 'PILOT_RECOVERY_REQUIRED' }); };
    if (file.status === 'completed') return { completed: true };
    if (!file.partial_relative_path) {
        if (Number(file.downloaded_bytes) === 0 && !file.file_name && !file.etag) return null;
        return reject();
    }
    if (String(file.partial_storage_location_id) !== String(staging.id)) return reject();
    const parts = file.partial_relative_path.split('/');
    if (parts.length !== 4 || !validJobFolder(parts[0], file.job_id) ||
        !/^[0-9a-f-]{36}$/i.test(parts[1]) || parts[2] !== `file-${file.id}` ||
        parts[3] !== file.file_name || !parts[3] || /[\\/:\x00-\x1f]/.test(parts[3]) ||
        ['.', '..'].includes(parts[3])) return reject();
    let current = staging.root_path;
    for (const part of ['', ...parts.slice(0, 3)]) {
        current = path.join(current, part);
        const stat = await fs.lstat(current);
        if (!stat.isDirectory() || stat.isSymbolicLink()) return reject();
    }
    const destination = path.join(current, parts[3]);
    const stat = await fs.lstat(destination).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) return reject();
    const sidecar = await fs.lstat(`${destination}.part.json`);
    if (!sidecar.isFile() || sidecar.isSymbolicLink()) return reject();
    const meta = await loadMetadata(destination);
    if (!meta || meta.sourceUrl !== link.url || meta.fileName !== file.file_name ||
        meta.etag !== file.etag || String(meta.totalBytes) !== String(file.expected_bytes) ||
        !Number.isSafeInteger(Number(file.downloaded_bytes))) return reject();
    if (!stat && allowPartial) {
        const partial = await fs.lstat(`${destination}.part`);
        if (!partial.isFile() || partial.isSymbolicLink() || partial.size <= 0 ||
            partial.size > meta.totalBytes || partial.size < Number(file.downloaded_bytes)) return reject();
        return { partial: true, filePath: destination, fileName: meta.fileName, size: partial.size, etag: meta.etag, totalBytes: meta.totalBytes };
    }
    if (!stat || stat.size !== meta.totalBytes || Number(file.downloaded_bytes) > stat.size) return reject();
    return { filePath: destination, fileName: meta.fileName, size: stat.size, etag: meta.etag,
        relativePath: file.partial_relative_path };
}
async function copyPartialSnapshot(recovered, directory, signal) {
    signal?.throwIfAborted();
    const source = `${recovered.filePath}.part`;
    const destination = path.join(directory, recovered.fileName);
    const before = await fs.lstat(source, { bigint: true });
    if (!before.isFile() || before.size !== BigInt(recovered.size)) throw new Error('Partial changed before recovery');
    await fs.copyFile(source, `${destination}.part`, require('node:fs').constants.COPYFILE_EXCL);
    const after = await fs.lstat(source, { bigint: true });
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw new Error('Partial changed during recovery');
    signal?.throwIfAborted();
    const meta = await loadMetadata(recovered.filePath);
    if (!meta || meta.etag !== recovered.etag || meta.totalBytes !== recovered.totalBytes || meta.fileName !== recovered.fileName) throw new Error('Partial metadata changed');
    await require('../downloader/downloadMetadata').saveMetadata(destination, meta);
    return destination;
}
module.exports = { recoverStagedFile, copyPartialSnapshot };
