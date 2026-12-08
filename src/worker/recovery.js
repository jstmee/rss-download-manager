const {
    recoverExpiredJobs
} = require("../database/repositories/downloads");


async function recoverInterruptedJobs(
    {
        maxBatches = 10,
        signal
    } = {}
) {
    if (
        !Number.isInteger(maxBatches) ||
        maxBatches < 1 ||
        maxBatches > 100
    ) {
        throw new Error(
            "Invalid recovery batch limit."
        );
    }

    let recoveredCount = 0;
    let processedBatches = 0;

    for (
        let batch = 0;
        batch < maxBatches;
        batch++
    ) {
        signal?.throwIfAborted();

        const recovered =
            await recoverExpiredJobs();

        processedBatches++;

        recoveredCount += recovered.length;

        if (recovered.length < 100) {
            break;
        }
    }

    return {
        recoveredCount,
        processedBatches
    };
}


module.exports = {
    recoverInterruptedJobs
};