
const config = require("../config.json");

const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    processAllFeeds
} = require("./feedProcessor.js");

const {
    displaySummary
} = require("./display.js");

const logger = require("./logger.js");


let isRunning = false;

let monitorController = null;


// =====================================
// STOP MONITORING
// =====================================

function stopMonitoring() {
    monitorController?.abort();
}


// =====================================
// START MONITORING
// =====================================

async function startMonitoring(
    onInitialScanComplete = () => {}
) {
    if (isRunning) {
        return;
    }

    const intervalMinutes =
        config.checkIntervalMinutes;

    if (
        !Number.isFinite(intervalMinutes) ||
        intervalMinutes <= 0 ||
        intervalMinutes * 60 * 1000 > 2147483647
    ) {
        throw new Error(
            "Invalid checking interval"
        );
    }

    const intervalMs =
        intervalMinutes * 60 * 1000;

    isRunning = true;

    monitorController =
        new AbortController();

    const signal =
        monitorController.signal;

    let checkCount = 0;

    try {
        logger.info(
            "RSS monitoring started."
        );

        logger.info(
            "Checking interval:",
            intervalMinutes,
            "minutes"
        );

        while (!signal.aborted) {
            checkCount++;

            logger.info(
                "=============================="
            );

            logger.info(
                "RSS Check:",
                checkCount
            );

            logger.info(
                "Started At:",
                new Date().toLocaleString()
            );

            try {
                const summary =
                    await processAllFeeds(signal);

                signal.throwIfAborted();

                displaySummary(summary);

            } catch (error) {
                if (signal.aborted) {
                    break;
                }

                logger.error(
                    "RSS check failed:",
                    error.message
                );
            }

            if (signal.aborted) {
                break;
            }

            if (checkCount === 1) {
                logger.info(
                    "Initial RSS scan completed."
                );

                onInitialScanComplete();
            }

            if (signal.aborted) {
                break;
            }

            const nextCheck = new Date(
                Date.now() + intervalMs
            );

            logger.info(
                "Next RSS Check:",
                nextCheck.toLocaleString()
            );

            await sleep(
                intervalMs,
                undefined,
                { signal }
            );
        }

    } catch (error) {
        if (!signal.aborted) {
            throw error;
        }

    } finally {
        monitorController = null;

        isRunning = false;

        logger.info(
            "RSS monitoring stopped."
        );
    }
}


module.exports = {
    startMonitoring,
    stopMonitoring
};
