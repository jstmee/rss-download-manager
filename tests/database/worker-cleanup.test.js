const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {cleanupCommittedCopy}=require('../../src/worker/stagingCleanup');
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rss-cleanup-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const staging=path.join(root,'staging'), downloads=path.join(root,'downloads');
 const row={job_id:'1',download_file_id:'2',file_name:'a.zip',source_relative_path:'job-1/12345678-1234-1234-1234-123456789abc/file-2/a.zip',destination_relative_path:'a.zip',expected_bytes:3,expected_sha256:createHash('sha256').update('abc').digest('hex')};
 const source=path.join(staging,row.source_relative_path),dest=path.join(downloads,'a.zip');
 await fs.mkdir(path.dirname(source),{recursive:true});await fs.mkdir(downloads);await fs.writeFile(source,'abc');await fs.link(source,dest);
 return {row,source,dest,run:()=>cleanupCommittedCopy(row,staging,downloads)};
}
test('Cleanup removes only verified staging hardlink and is repeatable',async t=>{const f=await fixture(t);assert.equal(await f.run(),'removed');assert.equal(await fs.readFile(f.dest,'utf8'),'abc');assert.equal(await f.run(),'absent');});
test('Cleanup preserves source when permanent file is missing',async t=>{const f=await fixture(t);await fs.unlink(f.dest);await assert.rejects(f.run());assert.equal(await fs.readFile(f.source,'utf8'),'abc');});
test('Cleanup rejects different inode even with identical bytes',async t=>{const f=await fixture(t);await fs.unlink(f.dest);await fs.writeFile(f.dest,'abc');await assert.rejects(f.run());assert.equal(await fs.readFile(f.source,'utf8'),'abc');});
test('Cleanup rejects hash mismatch',async t=>{const f=await fixture(t);f.row.expected_sha256='0'.repeat(64);await assert.rejects(f.run());assert.equal(await fs.readFile(f.source,'utf8'),'abc');});
