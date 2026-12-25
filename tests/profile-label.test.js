const test=require('node:test');
const assert=require('node:assert/strict');
const {activeProfile}=require('../src/ui/profileLabel');
const {renderHelp}=require('../src/management/helpVisual');
test('profile comes from loaded environment, not database naming',()=>{
 assert.equal(activeProfile({RSS_PROFILE:'fresh-testing',PGDATABASE:'unrelated'},()=>{throw Error()}),'fresh-testing');
});
test('standalone profile reflects current file and legacy main default',()=>{
 assert.equal(activeProfile({},()=>({RSS_PROFILE:'testing'})),'testing');
 assert.equal(activeProfile({},()=>({})),'main');
 assert.equal(activeProfile({},()=>{throw Error()}),'unknown');
});
test('test and invalid profile labels are safe',()=>{
 assert.equal(activeProfile({NODE_ENV:'test',RSS_PROFILE:'main'}),'test');
 assert.equal(activeProfile({RSS_PROFILE:'bad\x1b[2J'}),'unknown');
});
test('help keeps canonical command prefix and sanitizes full reference',()=>{
 const text=renderHelp('extra\x1b[2J');
 assert.match(text,/npm run manage --/);assert.match(text,/manual-queue/);assert.ok(!text.includes('\x1b'));
});
