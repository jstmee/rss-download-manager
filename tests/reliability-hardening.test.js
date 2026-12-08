const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allowJobRetry } = require('../src/worker/retryPolicy');
const { unavailablePage } = require('../src/downloader/cloudfam');
const { describeDownloadFailure } = require('../src/worker/downloadFailure');
test('Browser timeout retry budget is bounded by persisted count', () => {
    for (const count of [0, 4, 5, 9]) assert.equal(allowJobRetry({retryable:true,errorCode:'BROWSER_TIMEOUT',automaticRetryCount:count}),count<5);
});
test('Shutdown and disk recovery are not blocked by browser retry budget', () => {
    for (const errorCode of ['DOWNLOAD_CANCELLED','DISK_FULL']) assert.equal(allowJobRetry({retryable:true,errorCode,automaticRetryCount:99}),true);
    assert.equal(allowJobRetry({retryable:false,errorCode:'FILE_GONE',automaticRetryCount:0}),false);
});
test('HTTP 410 and 404 are permanent failures', () => {
    for (const [status,code] of [[410,'FILE_GONE'],[404,'FILE_NOT_FOUND']]) {
        const failure = describeDownloadFailure(unavailablePage(status));
        assert.equal(failure.errorCode,code); assert.equal(failure.retryable,false);
    }
});
test('Only matching soft 410 error page is classified as gone', () => {
    assert.equal(unavailablePage(200,'410 Gone\nThis file is currently unavailable').code,'FILE_GONE');
    assert.equal(unavailablePage(200,'410 Gone'),null);
    assert.equal(unavailablePage(503,'This file is currently unavailable'),null);
});
