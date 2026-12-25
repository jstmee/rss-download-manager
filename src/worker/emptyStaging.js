const fs = require('node:fs/promises');
const path = require('node:path');
const { validJobFolder } = require('./stagingPaths');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Caller must own the worker lock or hold both service locks for a full sweep.
async function pruneEmptyStaging(root, { jobId, claimToken, preview = false } = {}) {
    const st = await fs.lstat(root);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error('Unsafe staging root');
    let removed = 0;
    async function visit(dir, depth) {
        const stat = await fs.lstat(dir);
        if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
        const entries = await fs.readdir(dir, {withFileTypes:true});
        let empty = true;
        for (const e of entries) {
            const allowed = depth === 1 ? uuid.test(e.name) && (!claimToken || e.name === claimToken) : depth === 2 ? /^file-[1-9]\d*$/.test(e.name) : false;
            if (!allowed || !e.isDirectory() || e.isSymbolicLink() || !await visit(path.join(dir,e.name),depth+1)) empty = false;
        }
        if (!empty) return false;
        if (!preview) {
            try { await fs.rmdir(dir); } catch(e) { if (['ENOTEMPTY','EEXIST','ENOENT'].includes(e.code)) return false; throw e; }
        }
        removed++;
        return true;
    }
    for (const e of await fs.readdir(root,{withFileTypes:true})) {
        const id = /(?:^|_)job-([1-9]\d*)$/.exec(e.name)?.[1];
        if (!id || (jobId != null && String(jobId)!==id) || !validJobFolder(e.name,id) || !e.isDirectory() || e.isSymbolicLink()) continue;
        await visit(path.join(root,e.name),1);
    }
    return removed;
}
module.exports = {pruneEmptyStaging};
