const fs = require('node:fs/promises');
const path = require('node:path');
const { loadMetadata } = require('../downloader/downloadMetadata');

// Only recover finished transfers. Never reopen a previous claim's writable partial.
async function recoverStagedFile(file, link, staging) {
    const reject = () => { throw Object.assign(new Error('Existing file requires safe recovery.'), { code: 'PILOT_RECOVERY_REQUIRED' }); };
    if (file.status === 'completed') return { completed: true };
    if (!file.partial_relative_path) {
        if (Number(file.downloaded_bytes) === 0 && !file.file_name && !file.etag) return null;
        return reject();
    }
    if (String(file.partial_storage_location_id) !== String(staging.id)) return reject();
    const parts = file.partial_relative_path.split('/');
    if (parts.length !== 4 || parts[0] !== `job-${file.job_id}` ||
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
    if (!stat?.isFile() || stat.isSymbolicLink()) return reject();
    const sidecar = await fs.lstat(`${destination}.part.json`);
    if (!sidecar.isFile() || sidecar.isSymbolicLink()) return reject();
    const meta = await loadMetadata(destination);
    if (!meta || meta.sourceUrl !== link.url || meta.fileName !== file.file_name ||
        meta.etag !== file.etag || String(meta.totalBytes) !== String(file.expected_bytes) ||
        stat.size !== meta.totalBytes || Number(file.downloaded_bytes) > stat.size) return reject();
    return { filePath: destination, fileName: meta.fileName, size: stat.size, etag: meta.etag,
        relativePath: file.partial_relative_path };
}
module.exports = { recoverStagedFile };
