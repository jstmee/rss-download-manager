const { setTimeout: sleep } = require('node:timers/promises');

// Dependencies are injectable so tests never need a premium browser session.
async function runWorkerCycle(options, dependencies = {}) {
    const { signal } = options;
    signal.throwIfAborted();
    const stage = dependencies.stage || require('./stagingPilot').runStagingPilot;
    const promote = dependencies.promote || require('./promotePilot').promoteStagedJob;
    const result = await stage(options);
    if (result.status !== 'staged') return result;
    // The staged job is durable and manually held. If shutdown occurs here,
    // leave it intact for explicit promotion rather than download it again.
    if (signal.aborted) return result;
    const promoted = await promote(result.jobId, {
        config: options.config, locations: options.locations, signal
    });
    return { ...promoted, jobId: result.jobId };
}

async function runWorkerLoop(options, dependencies = {}) {
    const refresh = dependencies.refresh || require('./storageRegistry').refreshStorage;
    const cycle = dependencies.cycle || runWorkerCycle;
    const wait = dependencies.wait || sleep;
    let locations = options.locations;
    let idle = false;
    const log = dependencies.log || console.log;
    while (!options.signal.aborted) {
        locations = await refresh(locations);
        if (locations.length === 2 && locations.every(l => l.enabled &&
            l.availability_status === 'online' && BigInt(l.available_bytes ?? 0) > 0n)) {
            const result = await cycle({ ...options, locations, quietIdle: true });
            if (result?.status === 'idle') {
                if (!idle) log('No eligible download jobs. Waiting for new jobs...');
                idle = true;
            } else idle = false;
        } else idle = false;
        if (!options.signal.aborted) {
            await wait(options.config.pollIntervalMs, undefined, { signal: options.signal });
        }
    }
}
module.exports = { runWorkerCycle, runWorkerLoop };
