const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    renewJobLease
} = require("../database/repositories/downloads");


const DEFAULT_HEARTBEAT_INTERVAL_MS = 30000;

const DEFAULT_LEASE_SECONDS = 120;


function createClaimLostError(cause) {
    const error = new Error(
        "Download worker ownership could not be confirmed.",
        { cause }
    );

    error.code = "DOWNLOAD_CLAIM_LOST";

    return error;
}


function startJobHeartbeat(
    {
        jobId,
        claimToken,
        intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
        leaseSeconds = DEFAULT_LEASE_SECONDS,
        signal
    }
) {
    if (
        !Number.isSafeInteger(intervalMs) ||
        intervalMs < 1000
    ) {
        throw new Error(
            "Invalid heartbeat interval."
        );
    }

    if (
        !Number.isInteger(leaseSeconds) ||
        leaseSeconds < 10 ||
        leaseSeconds > 3600
    ) {
        throw new Error(
            "Invalid lease duration."
        );
    }

    if (
        intervalMs > leaseSeconds * 1000 / 3
    ) {
        throw new Error(
            "Heartbeat interval is too long for the lease."
        );
    }

    const stopController =
        new AbortController();

    const ownershipController =
        new AbortController();

    const heartbeatSignal = signal
        ? AbortSignal.any([
            stopController.signal,
            signal
        ])
        : stopController.signal;

    const workerSignal = signal
        ? AbortSignal.any([
            ownershipController.signal,
            signal
        ])
        : ownershipController.signal;

    let ownershipError = null;


    async function runHeartbeat() {
        while (!heartbeatSignal.aborted) {
            try {
                const renewed =
                    await renewJobLease(
                        jobId,
                        claimToken,
                        leaseSeconds
                    );

                if (!renewed) {
                    throw createClaimLostError();
                }

                await sleep(
                    intervalMs,
                    undefined,
                    {
                        signal: heartbeatSignal
                    }
                );

            } catch (error) {
                if (heartbeatSignal.aborted) {
                    return;
                }

                ownershipError =
                    error.code === "DOWNLOAD_CLAIM_LOST"
                        ? error
                        : createClaimLostError(error);

                ownershipController.abort(
                    ownershipError
                );

                return;
            }
        }
    }


    const finished = runHeartbeat();


    async function stop() {
        stopController.abort();

        await finished;
    }


    function getError() {
        return ownershipError;
    }


    function assertOwnership() {
        workerSignal.throwIfAborted();
    }


    return {
        signal: workerSignal,
        stop,
        getError,
        assertOwnership
    };
}


module.exports = {
    startJobHeartbeat
};