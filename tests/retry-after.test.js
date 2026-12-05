
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    parseRetryAfter
} = require("../src/downloader/retryAfter");

const {
    classifyHttpError
} = require("../src/downloader/httpErrors");

const now = Date.UTC(2026, 11, 3, 12, 59, 0);

const cases = [
    ["30", 30000],
    ["120", 120000],
    ["0", 0],
    [" 10 ", 10000],
    ["-10", null],
    ["2.5", null],
    ["1e3", null],
    ["invalid", null],
    ["", null],
    [null, null],
    [undefined, null],
    ["99999999999999999999", Infinity],
    ["Thu, 03 Dec 2026 13:00:00 GMT", 60000],
    ["Thu, 03 Dec 2026 12:58:00 GMT", 0],
    ["Thu, 03 Dec 2026 12:59:00 GMT", 0]
];

for (const [input, expected] of cases) {

    test(`Parse Retry-After: ${input}`, () => {

        assert.equal(
            parseRetryAfter(input, now),
            expected
        );
    });
}

test("HTTP 429 preserves Retry-After delay", () => {

    const headers = new Headers({
        "Retry-After": "30"
    });

    const error = classifyHttpError(429, headers);

    assert.equal(error.code, "RATE_LIMITED");
    assert.equal(error.retryable, true);
    assert.equal(error.retryAfterMs, 30000);
});

test("HTTP 429 handles missing Retry-After", () => {

    const error = classifyHttpError(
        429,
        new Headers()
    );

    assert.equal(error.retryAfterMs, null);
});
