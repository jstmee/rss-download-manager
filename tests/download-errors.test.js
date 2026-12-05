
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    DownloadError
} = require("../src/downloader/downloadErrors");

test("DownloadError extends Error", () => {
    const error = new DownloadError("Test error");

    assert.ok(error instanceof Error);
    assert.ok(error instanceof DownloadError);
    assert.equal(error.name, "DownloadError");
    assert.equal(error.message, "Test error");
});

test("Default errors are not retryable", () => {
    const error = new DownloadError("Unknown error");

    assert.equal(error.code, "DOWNLOAD_ERROR");
    assert.equal(error.retryable, false);
    assert.equal(error.renewUrl, false);
    assert.equal(error.statusCode, null);
    assert.equal(error.retryAfterMs, null);
});

test("Network errors can be retryable", () => {
    const error = new DownloadError("Connection lost", {
        code: "NETWORK_ERROR",
        retryable: true
    });

    assert.equal(error.code, "NETWORK_ERROR");
    assert.equal(error.retryable, true);
    assert.equal(error.renewUrl, false);
});

test("Rejected signed URL can request renewal", () => {
    const error = new DownloadError("Access denied", {
        code: "SIGNED_URL_REJECTED",
        retryable: true,
        renewUrl: true,
        statusCode: 403
    });

    assert.equal(error.retryable, true);
    assert.equal(error.renewUrl, true);
    assert.equal(error.statusCode, 403);
});

test("Retry delay is preserved", () => {
    const error = new DownloadError("Rate limited", {
        code: "RATE_LIMITED",
        retryable: true,
        statusCode: 429,
        retryAfterMs: 30000
    });

    assert.equal(error.retryAfterMs, 30000);
    assert.equal(error.statusCode, 429);
});

test("Original error cause is preserved", () => {
    const original = new Error("Socket closed");

    const error = new DownloadError("Download failed", {
        code: "NETWORK_ERROR",
        retryable: true,
        cause: original
    });

    assert.equal(error.cause, original);
});

test("Permanent errors remain non-retryable", () => {
    const error = new DownloadError("Remote file changed", {
        code: "ETAG_MISMATCH",
        retryable: false
    });

    assert.equal(error.retryable, false);
    assert.equal(error.renewUrl, false);
});
