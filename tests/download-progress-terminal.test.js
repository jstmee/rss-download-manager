const test = require('node:test');
const assert = require('node:assert/strict');
const {createProgressTracker} = require('../src/downloader/downloadProgress');
test('progress prints complete lines without cursor movement', t => {
 const log = t.mock.method(console, 'log', () => {});
 const tracker = createProgressTracker(100);
 tracker.update(50, true);
 tracker.update(50, true);
 tracker.finish();
 assert.equal(log.mock.calls.length, 3);
 assert.match(log.mock.calls[0].arguments[0], /^50\.00%/);
 assert.match(log.mock.calls[2].arguments[0], /^100\.00%/);
 assert.ok(log.mock.calls.every(c => !/[\x1b\r]/.test(c.arguments[0])));
});
