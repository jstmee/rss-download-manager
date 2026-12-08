const test=require('node:test');
const assert=require('node:assert/strict');
const {registerInteractive}=require('../src/management/interactiveCatalog');
function fixture(answers,websites=[]){const calls=[];return {calls,options:{ask:async()=>{assert.ok(answers.length);return answers.shift();},show:()=>{},execute:async args=>{calls.push(args);return args[0]==='websites'?websites:args;}}};}
test('existing website and default interval',async()=>{const f=fixture(['https://example.com/rss','latest','','y'],[{id:'7',code:'example',primary_domain:'example.com'}]);assert.deepEqual(await registerInteractive('add-feed',f.options),['add-feed','7','latest','https://example.com/rss','300']);});
test('new website returns atomic registration plan',async()=>{const f=fixture(['https://example.com/rss','example','Example','latest','60','y']);assert.deepEqual(await registerInteractive('add-feed',f.options),{newWebsite:['add-website','example','Example','example.com'],feedArgs:['latest','https://example.com/rss','60']});assert.equal(f.calls.length,1);});
test('cancel writes nothing',async()=>{const f=fixture(['example','Example','example.com','n']);assert.equal(await registerInteractive('add-website',f.options),'Cancelled.');assert.equal(f.calls.length,0);});
test('invalid interval rejected before write',async()=>{const f=fixture(['https://example.com/rss','latest','0'],[{id:'7',primary_domain:'example.com'}]);await assert.rejects(registerInteractive('add-feed',f.options),/Invalid interval/);assert.equal(f.calls.length,1);});
test('credential URL rejected',async()=>{const f=fixture(['https://user:pass@example.com/rss']);await assert.rejects(registerInteractive('add-feed',f.options),/Invalid feed URL/);assert.equal(f.calls.length,0);});
