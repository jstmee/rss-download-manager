const { test } = require('node:test');
const assert = require('node:assert/strict');
const { describeDownloadFailure } = require('../../src/worker/downloadFailure');
const { DownloadError } = require('../../src/downloader/downloadErrors');
test('Browser initialization failure is distinct and does not expose raw details', () => {
    const result = describeDownloadFailure(new DownloadError('secret', {code:'BROWSER_START_FAILED'}));
    assert.equal(result.errorCode,'BROWSER_START_FAILED');
    assert.equal(result.retryable,false);
    assert.ok(!JSON.stringify(result).includes('secret'));
});
test('Generic wrapper preserves known nested network failure', () => {
    const result = describeDownloadFailure(new DownloadError('secret', {code:'UNKNOWN_ERROR', cause:{cause:{code:'ECONNRESET'}}}));
    assert.equal(result.errorCode,'ECONNRESET');
    assert.equal(result.retryable,true);
});
test('Generic wrapper preserves unsafe destination rejection', () => {
    const result = describeDownloadFailure(new DownloadError('secret', {code:'UNKNOWN_ERROR', cause:{code:'UNSAFE_DOWNLOAD_DESTINATION'}}));
    assert.equal(result.errorCode,'UNSAFE_DOWNLOAD_DESTINATION');
    assert.equal(result.retryable,false);
});
test('Cyclic causes terminate and shutdown takes precedence', () => {
    const error = new DownloadError('secret',{code:'UNKNOWN_ERROR'}); error.cause = error;
    assert.equal(describeDownloadFailure(error).errorCode,'UNKNOWN_ERROR');
    assert.equal(describeDownloadFailure(error,{interrupted:true}).errorCode,'DOWNLOAD_CANCELLED');
});
