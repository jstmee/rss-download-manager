const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { locateFile, interactiveImport } = require('../src/management/interactiveImport');
const root = path.resolve('downloads');
const locations = [{id:1,root_path:root}];
test('locates registered file',()=>assert.deepEqual(locateFile(path.join(root,'post','a.zip'),locations),{storageId:'1',relativePath:'post/a.zip'}));
test('rejects sibling and relative paths',()=>{assert.throws(()=>locateFile(root+'-other/a.zip',locations));assert.throws(()=>locateFile('a.zip',locations));});
for(const confirm of ['y','n']) test('interactive confirmation '+confirm,async()=>{
 const answers=['1',path.join(root,'a.zip'),confirm]; const calls=[];
 const db={query:async sql=>({rows:sql.includes('download_files')?[{id:15,file_name:'a.zip',status:'partial',expected_bytes:10,downloaded_bytes:5}]:locations})};
 await interactiveImport('12',db,{ask:async()=>answers.shift(),print:()=>{},run:async args=>{calls.push(args);return {fileName:'a.zip',size:10,sha256:'test'};}});
 assert.equal(calls.length,confirm==='y'?2:1); assert.deepEqual(calls[0],['12','15','1','a.zip']); if(confirm==='y') assert.equal(calls[1].at(-1),'confirm');
});
