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
async function lockPending(postId,db) {
    const p=await db.query('SELECT status FROM posts WHERE id=$1 FOR UPDATE',[postId]);
    if(p.rows[0]?.status!=='pending') throw new Error('Only pending posts are eligible.');
    const j=await db.query("SELECT id FROM download_jobs WHERE post_id=$1 AND status='downloading' FOR UPDATE",[postId]);
    if(j.rowCount) throw new Error('Stop the automatic download first.');
}
async function registerFolder(options,db=null) {
    const {postId,storageLocationId,machineId}=options;
    const location=await storage.getStorageLocationById(storageLocationId,db||undefined);
    if(!machineId || !location || !location.enabled || location.machine_id!==machineId || !['downloads','general'].includes(location.purpose)) throw new Error('Invalid local storage.');
    const relative=storage.normalizeRelativePath(options.relativePath);
    let current=path.resolve(location.root_path);
    for(const segment of ['',...relative.split('/')]) {
        current=path.join(current,segment);
        const stat=await fs.lstat(current);
        if(!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Expected a regular directory.');
    }
    const files=[];
    async function walk(rel) {
        for(const entry of await fs.readdir(path.join(location.root_path,rel),{withFileTypes:true})) {
            const child=rel+'/'+entry.name;
            if(entry.isSymbolicLink()) throw new Error('Symbolic links are not supported.');
            if(entry.isDirectory()) await walk(child);
            else if(entry.isFile()) {
                if(/\.part(?:\.json)?$/i.test(entry.name)) throw new Error('Incomplete download file.');
                files.push(await inspectFile(location.root_path,child));
            } else throw new Error('Unsupported file type.');
        }
    }
    await walk(relative);
    if(!files.length) throw new Error('Folder contains no files.');
    const save=async client=>{
        await lockPending(postId,client);
        const results=[];
        for(const file of files) results.push(await completion.registerManualFile({postId,storageLocationId,...file},client));
        return {totalFiles:files.length,newFiles:results.filter(x=>x.isNew).length};
    };
    return db?save(db):withTransaction(save);
}
async function completeVerified(postId,machineId,db=null) {
    const save=async client=>{
        const post=await client.query('SELECT status FROM posts WHERE id=$1 FOR UPDATE',[postId]);
        if(post.rows[0]?.status==='completed') return completion.completeManualPost(postId,client);
        await lockPending(postId,client);
        const files=(await storage.listPostFiles(postId,client)).filter(f=>f.status==='completed');
        if(!files.length) throw new Error('No completed files registered.');
        for(const file of files) {
            const locations=await storage.listFileLocations(file.id,client);
            let valid=false;
            for(const loc of locations.filter(l=>l.status==='available' && l.storage_enabled && l.machine_id===machineId)) {
                try {
                    const actual=await inspectFile(loc.root_path,loc.relative_path);
                    if(String(actual.size)===String(file.expected_bytes) && file.sha256 && actual.sha256===file.sha256) {valid=true;break;}
                } catch {}
            }
            if(!valid) throw new Error('File verification failed: '+file.id);
        }
        return completion.completeManualPost(postId,client);
    };
    return db?save(db):withTransaction(save);
}
module.exports={inspectFile,registerManual,registerFolder,completeVerified};
