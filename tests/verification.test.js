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
