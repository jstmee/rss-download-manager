const test=require('node:test');const assert=require('node:assert/strict');const {render,confirm}=require('../scripts/settingsVisual');
test('renders selected row and page boundaries',()=>{const rows=Array.from({length:23},(_,i)=>({label:'Item '+i}));const text=render('Profiles',rows,1,10,'Q Quit');assert.match(text,/❯ Item 11/);assert.match(text,/Page 2\/3/);assert.doesNotMatch(text,/Item 20/);});
test('sanitizes terminal control characters',()=>assert.ok(!render('Settings',[{label:'\x1b[2J'}],0,0,'').includes('\x1b')));
test('confirmation defaults to no',async()=>{assert.equal(await confirm({question:async()=>''}),false);assert.equal(await confirm({question:async()=> 'y'}),true);});
