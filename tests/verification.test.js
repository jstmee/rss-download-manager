const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { createVerification } = require('../src/worker/verification');
test('manual mode switches to automatic for session', async () => {
 const input = new PassThrough(), output = new PassThrough(), controller = new AbortController();
 const v = createVerification({ env: {}, input, output, stop: () => controller.abort() });
 const pending = v.pause('Before', controller.signal); input.write('a\n'); await pending;
 assert.equal(v.mode, 'automatic'); await v.pause('After', controller.signal);
});
test('manual pause aborts on shutdown', async () => {
 const input = new PassThrough(), output = new PassThrough(), controller = new AbortController();
 const v = createVerification({ env: {}, input, output, stop: () => controller.abort() });
 const pending = v.pause('Before', controller.signal); controller.abort(); await assert.rejects(pending, {name:'AbortError'});
});
test('delayed mode defaults to 60 seconds', async () => {
 let ms; const v = createVerification({env:{WORKER_DOWNLOAD_MODE:'delayed'},output:new PassThrough(),wait:async n=>{ms=n;}});
 await v.pause('After',new AbortController().signal); assert.equal(ms,60000);
});
test('successive prompts retain their own labels without cursor escapes', async () => {
 const input = new PassThrough(), output = new PassThrough(), controller = new AbortController();
 input.isTTY = output.isTTY = true;
 let text = ''; output.on('data', chunk => { text += chunk; });
 const v = createVerification({env:{},input,output,stop:()=>controller.abort()});
 const before = v.pause('Before download',controller.signal); input.write('\n'); await before;
 output.write('\nDownloaded: example.zip\n');
 const after = v.pause('After download',controller.signal); input.write('\n'); await after;
 assert.match(text,/Before download[^\n]*\nDownloaded: example.zip\nAfter download/);
 assert.ok(!text.includes('\x1b'));
});
