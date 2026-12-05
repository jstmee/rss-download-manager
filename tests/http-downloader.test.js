
const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    parseContentRange
} = require("../src/downloader/httpDownloader");

test("Parse valid Content-Range", () => {
    assert.deepEqual(
        parseContentRange("bytes 6000-9999/10000"),
        {
            start: 6000,
            end: 9999,
            total: 10000
        }
    );
});

test("Parse large file Content-Range", () => {
    assert.deepEqual(
        parseContentRange(
            "bytes 3221225472-5368709119/5368709120"
        ),
        {
            start: 3221225472,
            end: 5368709119,
            total: 5368709120
        }
    );
});

test("Reject missing Content-Range", () => {
    assert.throws(
        () => parseContentRange(null),
        /Invalid Content-Range/
    );
});

test("Reject malformed Content-Range", () => {
    assert.throws(
        () => parseContentRange("invalid"),
        /Invalid Content-Range/
    );
});

test("Reject reversed byte range", () => {
    assert.throws(
        () => parseContentRange("bytes 900-500/1000"),
        /Invalid byte range/
    );
});

test("Reject range exceeding total size", () => {
    assert.throws(
        () => parseContentRange("bytes 0-1000/1000"),
        /Invalid byte range/
    );
});

test("Reject unknown total size", () => {
    assert.throws(
        () => parseContentRange("bytes 0-999/*"),
        /Invalid Content-Range/
    );
});

test("Accept single-byte range", () => {
    assert.deepEqual(
        parseContentRange("bytes 0-0/1"),
        {
            start: 0,
            end: 0,
            total: 1
        }
    );
});
