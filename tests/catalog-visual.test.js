const test=require('node:test');const assert=require('node:assert/strict');const v=require('../src/management/catalogVisual');
test('catalog searches domains and codes case insensitively',()=>{const rows=[{code:'a',domains:['example.org']},{code:'b',domains:[]}];assert.deepEqual(v.filtered('hosts',rows,'EXAMPLE'),[rows[0]]);});
test('catalog detail sanitizes controls',()=>{assert.ok(!v.detail('feeds',{url:'a\x1b[2J'}).includes('\x1b'));});
test('catalog toggles use existing commands and IDs',()=>{assert.deepEqual(v.action('feeds',{id:7,enabled:true},'e'),['disable-feed','7']);assert.deepEqual(v.action('hosts',{id:8,enabled:false},'e'),['enable-host','8']);assert.equal(v.action('websites',{id:1},'e'),null);});
test('empty and populated catalog render',()=>{assert.match(v.render('hosts',[],0,0,'',0,80),/No matching/);assert.match(v.render('feeds',[{code:'test',enabled:true}],1,0,'',0,80),/❯.*test.*Enabled/);});
