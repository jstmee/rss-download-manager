const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const path = require('node:path');
const storage = require('../database/repositories/storage');
const completion = require('../database/repositories/completion');
const {withTransaction} = require('../database/transaction');
async function inspectFile(root, relative) {
    const normalized = storage.normalizeRelativePath(relative);
    let current = path.resolve(root);
    const rootStat = await fs.lstat(current);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Invalid storage root.');
    for (const segment of normalized.split('/')) {
        current = path.join(current, segment);
        const stat = await fs.lstat(current);
        if (stat.isSymbolicLink()) throw new Error('Symbolic links are not supported.');
    }
    const real = await fs.realpath(current);
    if (path.relative(await fs.realpath(root), real).startsWith('..'+path.sep)) throw new Error('File outside storage root.');
    const handle = await fs.open(current,'r');
    try {
        const before = await handle.stat();
        if (!before.isFile() || !Number.isSafeInteger(before.size) || before.size <= 0) throw new Error('Expected a nonempty regular file.');
        const hash = createHash('sha256');
        for await (const chunk of handle.createReadStream({autoClose:false})) hash.update(chunk);
        const after = await handle.stat();
        const named = await fs.lstat(current);
        if (before.size!==after.size || before.mtimeMs!==after.mtimeMs || before.ctimeMs!==after.ctimeMs || named.ino!==after.ino || named.dev!==after.dev || named.isSymbolicLink()) throw new Error('File changed during verification.');
        return {relativePath:normalized,fileName:normalized.split('/').at(-1),size:after.size,sha256:hash.digest('hex')};
    } finally { await handle.close(); }
}
async function registerManual({postId,storageLocationId,relativePath,machineId},db=null) {
    if (!machineId) throw new Error('WORKER_MACHINE_ID is required.');
    const location = await storage.getStorageLocationById(storageLocationId,db||undefined);
    if (!location || !location.enabled || location.machine_id!==machineId || !['downloads','general'].includes(location.purpose)) throw new Error('Storage must be enabled local-machine download or general storage.');
    const file = await inspectFile(location.root_path,relativePath);
    const save = async client => {
        const result = await completion.registerManualFile({postId,storageLocationId,...file},client);
        return {fileId:result.file.id,isNew:result.isNew,...file};
    };
    return db ? save(db) : withTransaction(save);
}
module.exports={inspectFile,registerManual};
