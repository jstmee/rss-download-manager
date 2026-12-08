const pool = require("../database/pool");

const {
    loadMonitorConfig
} = require("./config");

const {
    runScheduler
} = require("./scheduler");

const {
    processFeed
} = require("./processor");

const {
    acquireMonitorLock
} = require("./monitorLock");


const shutdownController =
    new AbortController();


function requestShutdown(reason) {
    if (shutdownController.signal.aborted) {
        return;
    }

    console.log(
        `\n${reason}. Stopping RSS monitor...`
    );

    shutdownController.abort();
}


async function main() {
    const onSigint = () =>
        requestShutdown("SIGINT received");

    const onSigterm = () =>
        requestShutdown("SIGTERM received");

    process.on("SIGINT", onSigint);

    process.on("SIGTERM", onSigterm);

    const onMessage = message => { if (message === "shutdown") requestShutdown("Supervisor requested shutdown"); };
    const onDisconnect = () => requestShutdown("Supervisor disconnected");
    if (process.connected) {
        process.on("message", onMessage);
        process.on("disconnect", onDisconnect);
    }
    let monitorLock = null;

    try {
        const config = loadMonitorConfig();

        monitorLock = await acquireMonitorLock({
            onLost: error => {
                console.error(
                    "RSS monitor lock connection lost:",
                    error.code || error.name
                );

                process.exitCode = 1;

                requestShutdown(
                    "Database lock connection lost"
                );
            }
        });

        shutdownController.signal
            .throwIfAborted();

        const result = await pool.query(`
            SELECT
                current_database() AS database,
                current_user AS username
        `);

        const database = result.rows[0];

        console.log(
            "\nRSS Download Manager - RSS Monitor"
        );

        console.log(
            "=================================="
        );

        console.log(
            `Database: ${database.database}`
        );

        console.log(
            `Database user: ${database.username}`
        );

        console.log(
            `Scheduler polling: ${config.pollIntervalMs / 1000} seconds`
        );

        console.log(
            `Fetch timeout: ${config.fetchTimeoutMs / 1000} seconds`
        );

        console.log(
            `Concurrent feeds: ${config.maxConcurrentFeeds}`
        );

        console.log(
            `Maximum posts per feed: ${config.maxPostsPerFeed}`
        );

        console.log(
            `Maximum response: ${config.maxResponseBytes / 1024 / 1024} MiB`
        );

        console.log(
            "\nRSS monitor lock acquired."
        );

        console.log(
            "RSS monitor configuration loaded successfully."
        );

        await runScheduler({
            config,

            signal: shutdownController.signal,

            processFeed: (feed, { signal }) =>
                processFeed(
                    feed,
                    {
                        config,
                        signal
                    }
                )
        });

    } finally {
        try {
            if (monitorLock) {
                await monitorLock.release();
            }

        } finally {
            process.removeListener(
                "SIGINT",
                onSigint
            );

            process.removeListener(
                "SIGTERM",
                onSigterm
            );

            process.removeListener("message", onMessage);
            process.removeListener("disconnect", onDisconnect);
            if (process.connected) process.disconnect();
            await pool.end();
        }
    }
}


main().catch(error => {
    console.error(
        "RSS monitor failed:",
        error.message
    );

    process.exitCode = 1;
});