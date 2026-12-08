const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateValue,updateText}=require('../scripts/config');
test('download modes validated',()=>{assert.equal(validateValue('download-mode','automatic').value,'automatic');assert.throws(()=>validateValue('download-mode','bad'));});
test('delay bounds and injection',()=>{assert.equal(validateValue('download-delay','60').value,'60');for(const v of ['0','3601','1.5','60\nPGUSER=x'])assert.throws(()=>validateValue('download-delay',v));});
test('protected settings rejected',()=>{for(const k of ['PGPASSWORD','download-directory','__proto__'])assert.throws(()=>validateValue(k,'x'));});
test('preserves unrelated settings and removes duplicate definitions',()=>{assert.equal(updateText('# comment\r\nPGPASSWORD="a#b"\r\nWORKER_DOWNLOAD_MODE=manual\r\nWORKER_DOWNLOAD_MODE=delayed\r\n','WORKER_DOWNLOAD_MODE','automatic'),'# comment\nPGPASSWORD="a#b"\nWORKER_DOWNLOAD_MODE=automatic\n');});
test('rejects unusual existing syntax',()=>{assert.throws(()=>updateText('WORKER_DOWNLOAD_MODE="manual\nmore"','WORKER_DOWNLOAD_MODE','automatic'));});
