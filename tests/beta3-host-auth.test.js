const test=require('node:test');const assert=require('node:assert/strict');
const {parsePriority,validateAutomaticHost}=require('../src/management/hostSettings');
const {parseArgs}=require('../scripts/auth');
const visual=require('../src/management/catalogVisual');
test('priority validates PostgreSQL integer range',()=>{assert.equal(parsePriority('0'),0);assert.equal(parsePriority('100'),100);for(const v of ['','-1','1.5','2147483648','1e2'])assert.throws(()=>parsePriority(v));});
test('only supported host can enable automatic downloads',()=>{assert.doesNotThrow(()=>validateAutomaticHost({code:'cloudfam'}));assert.throws(()=>validateAutomaticHost({code:'other'}));});
test('host UI maps automatic toggle',()=>{assert.deepEqual(visual.action('hosts',{id:1,automatic_download_enabled:false},'a'),['enable-auto-host','1']);assert.deepEqual(visual.action('hosts',{id:1,automatic_download_enabled:true},'a'),['disable-auto-host','1']);});
test('authentication URL validation',()=>{assert.equal(parseArgs(['cloudfam']),null);assert.equal(parseArgs(['cloudfam','https://cloudfam.io/example']),'https://cloudfam.io/example');for(const url of ['https://cloudfam.io/','http://cloudfam.io/','https://cloudfam.io.evil.test/','https://user@cloudfam.io/','https://cloudfam.io/?key=secret'])assert.throws(()=>parseArgs(['cloudfam',url]));});
