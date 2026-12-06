// Await each checkpoint: no overlapping writes or detached promises.
function createProgressCheckpoint(report, { intervalMs = 2000, now = Date.now } = {}) {
    let last = -Infinity;
    return async (snapshot, force = false) => {
        if (!report) return;
        if (!force && now() - last < intervalMs) return;
        await report(snapshot);
        last = now();
    };
}
module.exports = { createProgressCheckpoint };
