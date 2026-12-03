
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    classifyHttpError
} = require("../src/downloader/httpErrors");

const {
    DownloadError
} = require("../src/downloader/downloadErrors");

const cases = [
    [401, "SIGNED_URL_REJECTED", true, true],
    [403, "SIGNED_URL_REJECTED", true, true],
    [404, "FILE_NOT_FOUND", false, false],
    [408, "REQUEST_TIMEOUT", true, false],
    [412, "PRECONDITION_FAILED", false, false],
    [416, "INVALID_RANGE", false, false],
    [429, "RATE_LIMITED", true, false],
    [500, "SERVER_ERROR", false, false],
    [502, "SERVER_ERROR", false, false],
    [503, "SERVER_ERROR", false, false],
    [504, "SERVER_ERROR", false, false],
    [418, "UNEXPECTED_HTTP_STATUS", false, false]
];

for (const [
    statusCode,
    code,
    retryable,
    renewUrl
] of cases) {

    test(`Correctly classify HTTP ${statusCode}`, () => {

        const error = classifyHttpError(statusCode);

        assert.ok(error instanceof DownloadError);

        assert.equal(error.statusCode, statusCode);

        assert.equal(error.code, code);

        assert.equal(error.retryable, retryable);

        assert.equal(error.renewUrl, renewUrl);
    });
}
