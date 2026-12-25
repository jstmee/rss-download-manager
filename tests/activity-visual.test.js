const test = require('node:test');
const assert = require('node:assert/strict');
const { activityLine } = require('../src/ui/activity');
const { progressBar } = require('../src/downloader/downloadProgress');
test('activity log is timestamped and sanitizes terminal controls', () => {
    assert.equal(activityLine('RSS', 'feed\n\x1b[2J', {now:new Date('2026-01-01T12:00:00Z')}), '[12:00:00 UTC] [RSS] [INFO] feed  [2J');
});
test('color only adds SGR sequences when explicitly enabled', () => {
    assert.match(activityLine('FILE','done',{color:true,level:'success'}), /^\x1b\[32m.*\x1b\[0m done$/);
});
test('progress bar handles bounds and unknown totals', () => {
    assert.equal(progressBar(50,10),'[#####-----]');
    assert.equal(progressBar(120,4),'[####]');
    assert.equal(progressBar(-1,4),'[----]');
    assert.equal(progressBar(null),'');
});
