const { activity, banner } = require("../ui/activity");
const { createVerification } = require("./verification");
const pool = require("../database/pool");
const { randomUUID } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const { cleanupCompletedJob } = require("./stagingCleanup");
const { recoverBeforeWork } = require("./recoveryCycle");
const { runWorkerCycle, runWorkerLoop } = require("./unifiedWorker");
const { runStagingPilot } = require("./stagingPilot");
const { loadWorkerConfig } = require("./config");
const { initializeStorage, refreshStorage } = require("./storageRegistry");

async function main() {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    const onMessage = message => { if (message === "shutdown") stop(); };
    if (process.connected) {
        process.on("message", onMessage);
        process.on("disconnect", stop);
    }
    try {
        const config = loadWorkerConfig();
        const verification = createVerification({ stop });

        const workerId = `${config.machineId}-${randomUUID()}`;
        banner("Download worker", { Database: process.env.PGDATABASE, Worker: workerId, Verification: verification.mode, "Polling (ms)": config.pollIntervalMs, Downloads: config.downloadDirectory, Staging: config.stagingDirectory, Shutdown: "Ctrl+C" });
        let locations = await initializeStorage(config);
        if (process.argv.includes("--stage-one")) {
            const result = await runStagingPilot({ config, workerId, locations, signal: controller.signal, verification });
            if (result.status === "failed" && !controller.signal.aborted) process.exitCode = 1;
            return;
        }
        if (process.argv.includes("--unified-one") || process.argv.includes("--unified-loop")) {
            const client = await pool.connect();
            let locked = false;
            try {
                locked = (await client.query("SELECT pg_try_advisory_lock(73001,2) AS locked")).rows[0].locked;
                if (!locked) throw new Error("Another unified worker is running");
                const cleanupMode = process.env.WORKER_STAGING_CLEANUP ?? 'automatic';
                if (!['automatic','manual'].includes(cleanupMode)) throw Error('Invalid staging cleanup mode');
                if (cleanupMode === 'automatic') {
                    try { await cleanupCompletedJob(null, locations, controller.signal); }
                    catch { console.warn('Startup staging cleanup deferred.'); }
                }
                const options = { config, workerId, locations, signal: controller.signal, verification };
                const cycle = async opts => {
                    const recovered = await recoverBeforeWork(opts);
                    const result = recovered || await runWorkerCycle(opts);
                    if (cleanupMode === "automatic" && result.status === "completed" && result.jobId && !opts.signal.aborted) {
                        try { await cleanupCompletedJob(result.jobId, opts.locations, opts.signal); }
                        catch { console.warn("Staging cleanup deferred."); }
                    }
                    if (result.status === "completed") activity("WORKER", `Job ${result.jobId} completed`, "success");
                    return result;
                };
                if (process.argv.includes("--unified-one")) {
                    const result = await cycle(options);
                    if (result.status === "failed") process.exitCode = 1;
                } else await runWorkerLoop(options, { cycle });
            } finally {
                // Discard the dedicated session to release its advisory lock.
                client.release(true);
            }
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
        process.removeListener("message", onMessage);
        process.removeListener("disconnect", stop);
        if (process.connected) process.disconnect();
        await pool.end();
        console.log("Download worker stopped.");
    }
}

main().catch(error => {
    console.error("Worker shutdown failed:", error.message);
    process.exitCode = 1;
});
