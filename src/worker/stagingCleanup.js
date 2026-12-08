const { validJobFolder, removeJobInfoIfEmpty } = require('./stagingPaths');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');

async function safeFile(root, relative) {
    if (typeof relative !== 'string' || relative.split('/').some(p => !p || p === '.' || p === '..' || /[\\:\x00-\x1f]/.test(p))) throw new Error('Unsafe path');
    let current = path.resolve(root);
    const parts = relative.split('/');
    for (let i = -1; i < parts.length; i++) {
        if (i >= 0) current = path.join(current, parts[i]);
        const s = await fs.lstat(current, { bigint: true });
        if (s.isSymbolicLink() || (i === parts.length-1 ? !s.isFile() : !s.isDirectory())) throw new Error('Unsafe file type');
    }
    return current;
}
async function cleanupCommittedCopy(row, stagingRoot, downloadRoot, signal, preview = false) {
    signal?.throwIfAborted();
    const parts = row.source_relative_path.split('/');
    if (!validJobFolder(parts[0], row.job_id) || parts.length !== 4 || !/^[0-9a-f-]{36}$/i.test(parts[1]) || parts[2] !== `file-${row.download_file_id}` || parts[3] !== row.file_name) throw new Error('Invalid staging identity');
    let source;
    try { source = await safeFile(stagingRoot, row.source_relative_path); } catch (e) { if (e.code === 'ENOENT') return 'absent'; throw e; }
    const dest = await safeFile(downloadRoot, row.destination_relative_path);
    if (source === dest) throw new Error('Identical paths');
    const a = await fs.lstat(source,{bigint:true});
    const b = await fs.lstat(dest,{bigint:true});
    if (!a.ino || a.ino !== b.ino || a.dev !== b.dev || a.size !== BigInt(row.expected_bytes) || b.size !== a.size || a.nlink < 2n) throw new Error('Permanent hardlink not verified');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(dest,{signal})) hash.update(chunk);
    if (hash.digest('hex') !== row.expected_sha256) throw new Error('Permanent hash mismatch');
    const same = (x,y) => x.ino===y.ino && x.dev===y.dev && x.size===y.size && x.mtimeNs===y.mtimeNs && x.ctimeNs===y.ctimeNs;
    if (!same(a,await fs.lstat(source,{bigint:true})) || !same(b,await fs.lstat(dest,{bigint:true}))) throw new Error('File changed during verification');
    signal?.throwIfAborted();
    if (!preview) await fs.unlink(source);
    // Keep metadata and other claim copies for later audited cleanup.
    return 'removed';
}
async function cleanupMetadata(row, stagingRoot, downloadRoot, signal, preview = false) {
    const dest = await safeFile(downloadRoot, row.destination_relative_path);
    const stat = await fs.lstat(dest, {bigint:true});
    if (stat.size !== BigInt(row.expected_bytes)) throw Error('Final size mismatch');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(dest,{signal})) hash.update(chunk);
    if (hash.digest('hex') !== row.expected_sha256) throw Error('Final hash mismatch');
    const relative = row.source_relative_path;
    const parts = relative.split('/');
    if (parts.length !== 4 || !validJobFolder(parts[0], row.job_id) || !/^[0-9a-f-]{36}$/i.test(parts[1]) || parts[2] !== `file-${row.download_file_id}` || parts[3] !== row.file_name) throw Error('Invalid staging identity');
    let parent = path.resolve(stagingRoot);
    for (const part of ['', ...parts.slice(0,3)]) {
        parent = path.join(parent,part);
        try { const st=await fs.lstat(parent); if(!st.isDirectory() || st.isSymbolicLink()) throw Error('Unsafe staging directory'); }
        catch(e) { if(e.code==='ENOENT') return false; throw e; }
    }
    const source = path.join(stagingRoot, relative);
    // Never remove metadata alongside a partial or unverified archive.
    for (const candidate of [source, source+'.part']) {
        try { await fs.lstat(candidate); return false; } catch(e) { if(e.code !== 'ENOENT') throw e; }
    }
    let metadata;
    try { metadata = await safeFile(stagingRoot, relative+'.part.json'); }
    catch(e) { if(e.code !== 'ENOENT') throw e; }
    if (metadata) {
        const value = JSON.parse(await fs.readFile(metadata,'utf8'));
        if(value.version !== 1 || value.fileName !== row.file_name || String(value.totalBytes) !== String(row.expected_bytes) || value.etag !== row.etag || value.sourceUrl !== row.source_url) throw Error('Metadata identity mismatch');
        signal?.throwIfAborted();
        if (!preview) await fs.unlink(metadata);
    }
    if (!preview) {
        // rmdir never removes nonempty directories; only known ancestors.
        for(let i=3;i>=1;i--) {
            const dir = path.join(stagingRoot,...parts.slice(0,i));
            try {
                const st = await fs.lstat(dir);
                if (!st.isDirectory() || st.isSymbolicLink()) break;
                if (i===1) await removeJobInfoIfEmpty(stagingRoot,parts[0],row.job_id);
                await fs.rmdir(dir);
            } catch(e) { if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)) throw e; }
        }
    }
    return Boolean(metadata);
}
async function cleanupCompletedJob(jobId, locations, signal, preview = false) {
    const staging = locations.find(l=>l.purpose==='staging');
    const downloads = locations.find(l=>l.purpose==='downloads');
    if (!staging || !downloads || ![staging,downloads].every(l=>l.enabled && l.availability_status==='online')) return;
    const pool = require('../database/pool');
    const {rows} = await pool.query(`SELECT o.*, f.job_id, f.file_name, f.etag, pl.url AS source_url FROM storage_operations o
        JOIN download_files f ON f.id=o.download_file_id JOIN post_links pl ON pl.id=f.post_link_id JOIN download_jobs j ON j.id=f.job_id
        JOIN posts p ON p.id=j.post_id JOIN file_locations l ON l.download_file_id=f.id
        WHERE ($1::bigint IS NULL OR j.id=$1) AND j.status='completed' AND p.status='completed' AND f.status='completed'
        AND o.status='committed' AND o.operation_type='promote_file' AND o.source_storage_location_id=$2
        AND o.destination_storage_location_id=$3 AND l.storage_location_id=$3 AND l.is_primary
        AND l.status='available' AND l.relative_path=o.destination_relative_path
        AND f.partial_storage_location_id IS NULL AND f.partial_relative_path IS NULL
        AND NOT EXISTS (SELECT 1 FROM download_jobs a WHERE a.post_id=p.id AND a.status NOT IN ('completed','cancelled'))
        AND f.sha256=o.expected_sha256 AND f.expected_bytes=o.expected_bytes
        AND NOT EXISTS (SELECT 1 FROM storage_operations x WHERE x.download_file_id=f.id AND x.status NOT IN ('committed','cancelled'))`,[jobId,staging.id,downloads.id]);
    const report = {archives:0, metadata:0, deferred:0};
    for (const row of rows) {
        if (signal?.aborted) break;
        try {
            const result = await cleanupCommittedCopy(row,staging.root_path,downloads.root_path,signal,preview);
            if(result==='removed') report.archives++;
            if(await cleanupMetadata(row,staging.root_path,downloads.root_path,signal,preview)) report.metadata++;
        }
        catch { report.deferred++; console.warn(`Staging cleanup deferred for file ${row.download_file_id}`); }
    }
    return report;
}
module.exports = {cleanupCommittedCopy,cleanupCompletedJob,cleanupMetadata};
