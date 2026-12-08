const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    getDueFeeds
} = require("../database/repositories/feeds");


async function runScheduler({
    config,
    processFeed,
    signal
}) {
    if (typeof processFeed !== "function") {
        throw new TypeError(
            "processFeed must be a function."
        );
    }

    console.log("\nRSS scheduler started.");

    while (!signal?.aborted) {
        try {
            const dueFeeds = await getDueFeeds();

            signal?.throwIfAborted();

            const selectedFeeds = dueFeeds.slice(
                0,
                config.maxConcurrentFeeds
            );

            if (selectedFeeds.length > 0) {
                console.log(
                    `Processing ${selectedFeeds.length} due feed(s).`
                );

                const results =
                    await Promise.allSettled(
                        selectedFeeds.map(
                            async feed => {
                                signal?.throwIfAborted();

                                return processFeed(
                                    feed,
                                    { signal }
                                );
                            }
                        )
                    );

                for (
                    let i = 0;
                    i < results.length;
                    i++
                ) {
                    const result = results[i];

                    if (
                        result.status === "rejected" &&
                        !signal?.aborted
                    ) {
                        console.error(
                            `Feed ${selectedFeeds[i].id} processing failed.`,
                            result.reason?.code ||
                            "FEED_PROCESSING_ERROR"
                        );
                    }
                }
            }

        } catch (error) {
            if (signal?.aborted) {
                break;
            }

            console.error(
                "RSS scheduler cycle failed:",
                error.code || error.name
            );
        }

        try {
            await sleep(
                config.pollIntervalMs,
                undefined,
                { signal }
            );

        } catch (error) {
            if (signal?.aborted) {
                break;
            }

            throw error;
        }
    }

    console.log("RSS scheduler stopped.");
}


module.exports = {
    runScheduler
};