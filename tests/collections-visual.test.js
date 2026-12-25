const test=require('node:test');
const assert=require('node:assert/strict');
const {render,actionArgs}=require('../src/management/collectionsVisual');
test('collection browser renders names and page',()=>{const text=render('collections',[{id:1,name:'Example'}],10,'ex',0,true);assert.match(text,/Example/);assert.match(text,/Page 2/);assert.match(text,/❯/);});
test('bulk assignment preserves post codes',()=>assert.deepEqual(actionArgs('s',3,'site_12  site_13'),['assign-collection','3','site_12','site_13']));
test('merge uses existing confirmed command',()=>assert.deepEqual(actionArgs('m',3,'4'),['merge-collections','3','4','confirm']));
test('terminal control characters are removed',()=>assert.ok(!render('collections',[{id:1,name:'\x1b[2J'}],0,'',0,false).includes('\x1b')));
