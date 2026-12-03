
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    classifyNetworkError
} = require("../src/downloader/networkErrors");

const {
    DownloadError
} = require("../src/downloader/downloadErrors");

const cases = [
    ["ECONNRESET", "NETWORK_ERROR", false],
    ["ECONNREFUSED", "NETWORK_ERROR", false],
    ["ENOTFOUND", "NETWORK_ERROR", false],
    ["UND_ERR_SOCKET", "NETWORK_ERROR", false],
    ["EAI_AGAIN", "NETWORK_ERROR", true],
    ["ETIMEDOUT", "NETWORK_ERROR", true],
    ["UND_ERR_CONNECT_TIMEOUT", "NETWORK_ERROR", true],
    ["UND_ERR_HEADERS_TIMEOUT", "NETWORK_ERROR", true],
    ["UND_ERR_BODY_TIMEOUT", "NETWORK_ERROR", true],
    ["ENOSPC", "DISK_FULL", false],
    ["EACCES", "PERMISSION_DENIED", false],
    ["EPERM", "PERMISSION_DENIED", false],
    ["ABORT_ERR", "DOWNLOAD_CANCELLED", false],
    ["UND_ERR_ABORTED", "DOWNLOAD_CANCELLED", false],
    ["SOME_UNKNOWN_CODE", "UNKNOWN_ERROR", false]
];

for (const [code, expectedCode, retryable] of cases) {

    test(`Correctly classify ${code}`, () => {

        const originalError = new Error("Test error");

        originalError.code = code;

        const error = classifyNetworkError(
            originalError
        );

        assert.ok(error instanceof DownloadError);

        assert.equal(error.code, expectedCode);

        assert.equal(error.retryable, retryable);

        assert.equal(error.cause, originalError);
    });
}

test("Detect nested Fetch network error", () => {

    const cause = new Error("Connection reset");

    cause.code = "ECONNRESET";

    const originalError = new TypeError(
        "fetch failed",
        { cause }
    );

    const error = classifyNetworkError(originalError);

    assert.equal(error.code, "NETWORK_ERROR");
    assert.equal(error.retryable, false);
});

test("Detect AbortError by name", () => {

    const originalError = new Error("Cancelled");

    originalError.name = "AbortError";

    const error = classifyNetworkError(originalError);

    assert.equal(error.code, "DOWNLOAD_CANCELLED");
    assert.equal(error.retryable, false);
});

test("Preserve existing DownloadError", () => {

    const originalError = new DownloadError(
        "Signed URL rejected",
        {
            code: "SIGNED_URL_REJECTED",
            retryable: true,
            renewUrl: true
        }
    );

    const error = classifyNetworkError(originalError);

    assert.equal(error, originalError);
});

test("Do not retry programming errors", () => {

    const originalError = new TypeError(
        "Cannot read properties of undefined"
    );

    const error = classifyNetworkError(originalError);

    assert.equal(error.code, "UNKNOWN_ERROR");
    assert.equal(error.retryable, false);
});

test("Do not retry TLS certificate errors", () => {

    const cause = new Error("Certificate expired");

    cause.code = "CERT_HAS_EXPIRED";

    const originalError = new TypeError(
        "fetch failed",
        { cause }
    );

    const error = classifyNetworkError(originalError);

    assert.equal(error.retryable, false);
});
