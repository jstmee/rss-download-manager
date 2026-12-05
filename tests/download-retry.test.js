
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    executeWithRetry
} = require("../src/downloader/downloadRetry");

const {
    DownloadError
} = require("../src/downloader/downloadErrors");

test("Successful operation runs only once", async () => {

    let attempts = 0;

    const result = await executeWithRetry(async () => {

        attempts++;

        return "success";
    });

    assert.equal(result, "success");
    assert.equal(attempts, 1);
});

test("Recover from temporary failure", async () => {

    let attempts = 0;

    const result = await executeWithRetry(async () => {

        attempts++;

        if (attempts === 1) {

            throw new DownloadError(
                "Temporary failure",
                {
                    retryable: true
                }
            );
        }

        return "success";

    }, {
        retries: 1
    });

    assert.equal(result, "success");
    assert.equal(attempts, 2);
});

test("Permanent errors are not retried", async () => {

    let attempts = 0;

    await assert.rejects(

        executeWithRetry(async () => {

            attempts++;

            throw new DownloadError(
                "Permanent failure",
                {
                    code: "ETAG_MISMATCH"
                }
            );
        }),

        {
            code: "ETAG_MISMATCH"
        }
    );

    assert.equal(attempts, 1);
});

test("Retry limit is respected", async () => {

    let attempts = 0;

    await assert.rejects(

        executeWithRetry(async () => {

            attempts++;

            throw new DownloadError(
                "Temporary failure",
                {
                    retryable: true
                }
            );

        }, {
            retries: 1
        })
    );

    assert.equal(attempts, 2);
});

test("Excessive Retry-After stops retries", async () => {

    let attempts = 0;

    await assert.rejects(

        executeWithRetry(async () => {

            attempts++;

            throw new DownloadError(
                "Rate limited",
                {
                    code: "RATE_LIMITED",
                    retryable: true,
                    retryAfterMs: 600_000
                }
            );
        }),

        {
            code: "RATE_LIMITED"
        }
    );

    assert.equal(attempts, 1);
});

test("Cancellation prevents retry attempts", async () => {

    const controller = new AbortController();

    controller.abort();

    let attempts = 0;

    await assert.rejects(

        executeWithRetry(async () => {

            attempts++;

        }, {
            signal: controller.signal
        })
    );

    assert.equal(attempts, 0);
});

test("Cancellation interrupts Retry-After waiting", async () => {

    const controller = new AbortController();

    let attempts = 0;

    const timer = setTimeout(() => {
        controller.abort();
    }, 100);

    try {

        await assert.rejects(

            executeWithRetry(async () => {

                attempts++;

                throw new DownloadError(
                    "Rate limited",
                    {
                        code: "RATE_LIMITED",
                        retryable: true,
                        retryAfterMs: 30000
                    }
                );

            }, {
                signal: controller.signal
            })
        );

        assert.equal(attempts, 1);

    } finally {

        clearTimeout(timer);
    }
});
