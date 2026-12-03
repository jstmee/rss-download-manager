
const config = require("./config.json");



const {
    assertValidConfig
} = require("./src/configValidator.js");

const {
    acquireLock,
    releaseLock
} = require("./src/lock.js");

const {
    initializeStorage
} = require("./src/storage.js");

const {
    recoverInterruptedDownloads
} = require("./src/downloadStatus.js");

const {
    initializeLogger
} = require("./src/logger.js");

const {
    createCLI,
    closeCLI
} = require("./src/cli.js");

const {
    startMonitoring,
    stopMonitoring
} = require("./src/monitor.js");

const {
    startQueue,
    stopQueue
} = require("./src/queue.js");


// =====================================
// MAIN APPLICATION
// =====================================

async function main() {
    initializeStorage();

    initializeLogger();

    const recoveredCount =
        recoverInterruptedDownloads();

    if (recoveredCount > 0) {
        console.log(
            "Interrupted downloads recovered:",
            recoveredCount
        );
    }

    console.log(
        "===================================="
    );

    console.log(
        "RSS Download Manager v1.0"
    );

    console.log(
        "===================================="
    );

    console.log(
        "Total RSS Feeds:",
        config.rssFeeds.length
    );

    console.log(
        "Preferred Host:",
        config.preferredHost
    );

    console.log(
        "RSS Check Interval:",
        config.checkIntervalMinutes,
        "minutes"
    );

    console.log(
        "Processing Order:",
        config.processingOrder
    );

    console.log(
        "RSS Logs: logs/rss.log"
    );

    console.log(
        "===================================="
    );


    const rl = createCLI();

    let shuttingDown = false;


    // =================================
    // SHUTDOWN HANDLER
    // =================================

    function shutdown(reason) {
        if (shuttingDown) {
            return;
        }

        shuttingDown = true;

        console.log(
            "\nShutdown requested:",
            reason
        );

        stopQueue();

        stopMonitoring();

        closeCLI(rl);
    }


    function handleSignal() {
        shutdown("Ctrl+C");
    }


    function handleClose() {
        shutdown("Terminal input closed");
    }


    rl.on("SIGINT", handleSignal);

    rl.on("close", handleClose);

    process.on("SIGINT", handleSignal);


    // =================================
    // INITIAL SCAN PROMISE
    // =================================

    let resolveInitialScan;

    const initialScanPromise =
        new Promise(resolve => {
            resolveInitialScan = resolve;
        });


    try {
        console.log(
            "\nPerforming initial RSS scan..."
        );

        console.log(
            "Please wait until all feeds are checked."
        );


        // =============================
        // START RSS MONITOR
        // =============================

        const monitorTask = startMonitoring(
            resolveInitialScan
        ).catch(error => {
            shutdown(
                "RSS monitoring failed"
            );

            throw error;
        });


        // =============================
        // START MANUAL QUEUE
        // =============================

        const queueTask = (async () => {
            await Promise.race([
                initialScanPromise,
                monitorTask
            ]);

            if (shuttingDown) {
                return;
            }

            console.log(
                "\nInitial RSS scan completed."
            );

            await startQueue(rl);

        })().then(() => {
            shutdown(
                "Manual queue stopped"
            );

        }).catch(error => {
            shutdown(
                "Manual queue failed"
            );

            throw error;
        });


        // =============================
        // WAIT FOR APPLICATION TASKS
        // =============================

        const results =
            await Promise.allSettled([
                monitorTask,
                queueTask
            ]);

        for (const result of results) {
            if (
                result.status === "rejected"
            ) {
                console.error(
                    "Application error:",
                    result.reason
                );

                process.exitCode = 1;
            }
        }

    } finally {
        shutdown("Application finished");

        process.removeListener(
            "SIGINT",
            handleSignal
        );

        rl.removeListener(
            "SIGINT",
            handleSignal
        );

        rl.removeListener(
            "close",
            handleClose
        );

        console.log(
            "\nAll application tasks stopped."
        );

        console.log(
            "Application closed."
        );
    }
}



async function runApplication() {
    assertValidConfig(config);

    acquireLock("rss-download-manager");

    try {
        await main();

    } finally {
        releaseLock();
    }
}


runApplication().catch(error => {
    console.error(
        "Fatal error:",
        error.message
    );

    process.exitCode = 1;
});

