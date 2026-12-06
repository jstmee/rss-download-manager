const { test } = require('node:test');
const assert = require('node:assert/strict');
const { describeDownloadFailure } = require('../../src/worker/downloadFailure');
const { DownloadError } = require('../../src/downloader/downloadErrors');
test('Worker identifies browser timeout without leaking signed URL', () => {
    const error = Object.assign(new Error('https://example.com/?secret=private'), {name:'TimeoutError'});
    const result = describeDownloadFailure(error);
    assert.equal(result.errorCode, 'BROWSER_TIMEOUT');
    assert.ok(!JSON.stringify(result).includes('private'));
});
test('Worker preserves rate limit code and delay but holds retry', () => {
    const result = describeDownloadFailure(new DownloadError('secret', {code:'RATE_LIMITED', retryable:true, retryAfterMs:120000}));
    assert.equal(result.errorCode,'RATE_LIMITED');
    assert.equal(result.retryAfterMs,120000);
    assert.equal(result.retryable,false);
    assert.ok(!JSON.stringify(result).includes('secret'));
});
test('Worker identifies disk full', () => {
    assert.equal(describeDownloadFailure({code:'ENOSPC'}).errorCode,'DISK_FULL');
});
test('Worker identifies shutdown regardless of underlying error', () => {
    const result = describeDownloadFailure({code:'NETWORK_ERROR'}, {interrupted:true});
    assert.equal(result.errorCode,'DOWNLOAD_CANCELLED');
    assert.equal(result.interrupted,true);
});
test('Worker rejects unsafe error code and invalid retry delay', () => {
    const result = describeDownloadFailure({code:'https://secret',retryAfterMs:Infinity});
    assert.equal(result.errorCode,'PILOT_DOWNLOAD_FAILED');
    assert.equal(result.retryAfterMs,0);
});
