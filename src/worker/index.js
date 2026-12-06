const pool = require("../database/pool");
const { randomUUID } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const { runStagingPilot } = require("./stagingPilot");
const { loadWorkerConfig } = require("./config");
const { initializeStorage, refreshStorage } = require("./storageRegistry");

async function main() {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
        const config = loadWorkerConfig();
        const workerId = `${config.machineId}-${randomUUID()}`;
        console.log(`Download worker: ${workerId}`);
        let locations = await initializeStorage(config);
        if (process.argv.includes("--stage-one")) {
            await runStagingPilot({ config, workerId, locations, signal: controller.signal });
            return;
        }
        console.log("Foundation mode: no download jobs will be claimed.");
        let previous = null;
        while (!controller.signal.aborted) {
            const state = locations.map(location => `${location.purpose}: ${location.enabled ? location.availability_status : "disabled"} (ID ${location.id})`).join(" | ");
            if (state !== previous) console.log(state);
            previous = state;
            await sleep(Math.max(30000, config.pollIntervalMs), undefined, { signal: controller.signal });
            locations = await refreshStorage(locations);
        }
    } catch (error) {
        if (!(controller.signal.aborted && error.name === "AbortError")) {
            console.error("Worker failed:", error.message);
            process.exitCode = 1;
        }
    } finally {
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        await pool.end();
        console.log("Download worker stopped.");
    }
}

main().catch(error => {
    console.error("Worker shutdown failed:", error.message);
    process.exitCode = 1;
});
