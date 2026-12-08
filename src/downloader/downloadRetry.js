
const { setTimeout: sleep } = require("node:timers/promises");

const { DownloadError } = require("./downloadErrors");

async function executeWithRetry(operation, options = {}) {

    const {
        signal,
        retries = 5,
        maxRetryAfterMs = 300_000
    } = options;

    const { default: pRetry } = await import("p-retry");

    return pRetry(
        async attemptNumber => {

            signal?.throwIfAborted();

            return operation(attemptNumber);
        },
        {
            retries,
            minTimeout: 2000,
            maxTimeout: 60000,
            factor: 2,
            signal,

            shouldRetry: ({ error }) => {

                if (signal?.aborted) {
                    return false;
                }

                if (!(error instanceof DownloadError)) {
                    return false;
                }

                if (!error.retryable) {
                    return false;
                }

                if (
                    error.retryAfterMs !== null &&
                    (
                        !Number.isFinite(error.retryAfterMs) ||
                        error.retryAfterMs > maxRetryAfterMs
                    )
                ) {
                    return false;
                }

                return true;
            },

            onFailedAttempt: async ({
                error,
                attemptNumber,
                retriesLeft
            }) => {

                console.log(
                    `Attempt ${attemptNumber} failed.`
                );

                if (signal?.aborted || !(error instanceof DownloadError) || !error.retryable) {
                    console.log("Automatic attempt retry disabled.");
                    return;
                }
                if (retriesLeft === 0 || (error.retryAfterMs !== null &&
                    (!Number.isFinite(error.retryAfterMs) || error.retryAfterMs > maxRetryAfterMs))) {
                    console.log("No further immediate retries.");
                    return;
                }
                console.log(`Retries remaining: ${retriesLeft}`);

                if (
                    retriesLeft === 0 ||
                    signal?.aborted ||
                    !(error instanceof DownloadError) ||
                    !error.retryable
                ) {
                    return;
                }

                const delay = error.retryAfterMs;

                if (
                    Number.isFinite(delay) &&
                    delay > 0 &&
                    delay <= maxRetryAfterMs
                ) {

                    console.log(
                        `Server requested a ${delay / 1000}s delay.`
                    );

                    await sleep(delay, undefined, {
                        signal
                    });
                }
            }
        }
    );
}

module.exports = {
    executeWithRetry
};
