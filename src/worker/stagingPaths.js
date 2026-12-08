const fs = require('node:fs/promises');
const path = require('node:path');

function validJobFolder(name, jobId) {
    const id = String(jobId);
    if (!/^[1-9]\d*$/.test(id) || typeof name !== 'string') return false;
    if (name === `job-${id}`) return true;
    const suffix = `_job-${id}`;
    return name.endsWith(suffix) && name.length > suffix.length &&
        Buffer.byteLength(name, 'utf8') <= 150 && !/[<>:"/\\|?*\x00-\x1f]/.test(name) &&
        !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name) && !/^[. ]/.test(name);
}
function makeJobFolder(post, jobId) {
    const base = require('../folders').generateFolderName({website:post.website_code,feedCode:post.feed_code,postId:post.external_post_id,title:post.original_title});
    const name = `${base}_job-${jobId}`;
    if (!validJobFolder(name,jobId)) throw Error('Invalid staging job folder');
    return name;
}
async function ensureJobFolder(root, name, post, jobId) {
    if (!validJobFolder(name,jobId)) throw Error('Invalid staging job folder');
    const directory = path.join(root,name);
    for (const dir of [root,directory]) {
        if (dir === directory) await fs.mkdir(dir).catch(e=>{if(e.code!=='EEXIST') throw e;});
        const stat = await fs.lstat(dir);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe staging directory');
    }
    return directory;
}
async function removeJobInfoIfEmpty(root,name,jobId) {
    if (!validJobFolder(name,jobId)) return;
    const dir=path.join(root,name);
    const entries=await fs.readdir(dir);
    if(entries.length!==1 || entries[0]!=='post-info.json') return;
    const file=path.join(dir,entries[0]);
    const stat=await fs.lstat(file);
    if(!stat.isFile() || stat.isSymbolicLink() || stat.size>65536) return;
    const info=JSON.parse(await fs.readFile(file,'utf8'));
    if(info.version===1 && info.jobId===String(jobId)) await fs.unlink(file);
}
module.exports={validJobFolder,makeJobFolder,ensureJobFolder,removeJobInfoIfEmpty};
