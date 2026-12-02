
function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return "0 B";
    }

    const units = [
        "B",
        "KiB",
        "MiB",
        "GiB",
        "TiB"
    ];

    const index = Math.max(
        0,
        Math.min(
            Math.floor(
                Math.log(bytes) / Math.log(1024)
            ),
            units.length - 1
        )
    );

    const value = bytes / Math.pow(1024, index);

    return `${value.toFixed(2)} ${units[index]}`;
}

function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) {
        return "--";
    }

    seconds = Math.ceil(seconds);

    const hours = Math.floor(seconds / 3600);

    const minutes = Math.floor(
        (seconds % 3600) / 60
    );

    const remainingSeconds = seconds % 60;

    return [
        hours,
        minutes,
        remainingSeconds
    ]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function createProgressTracker(
    totalBytes,
    initialBytes = 0
) {
    const startTime = Date.now();

    let downloadedBytes = initialBytes;
    let lastUpdate = 0;

    function update(chunkSize, force = false) {
        downloadedBytes += chunkSize;

        const now = Date.now();

        if (!force && now - lastUpdate < 1000) {
            return;
        }

        lastUpdate = now;

        const elapsedSeconds = Math.max(
            (now - startTime) / 1000,
            0.001
        );

        const sessionBytes =
            downloadedBytes - initialBytes;

        const speed =
            sessionBytes / elapsedSeconds;

        const percentage = totalBytes > 0
            ? Math.min(
                downloadedBytes / totalBytes * 100,
                100
            )
            : null;

        const remainingBytes = Math.max(
            totalBytes - downloadedBytes,
            0
        );

        const eta = totalBytes > 0 && speed > 0
            ? remainingBytes / speed
            : Infinity;

        const percentageText = percentage === null
            ? "--%"
            : `${percentage.toFixed(2)}%`;

        const totalText = totalBytes > 0
            ? formatBytes(totalBytes)
            : "Unknown";

        const message =
            `${percentageText} | ` +
            `${formatBytes(downloadedBytes)} / ` +
            `${totalText} | ` +
            `${formatBytes(speed)}/s | ` +
            `ETA: ${formatTime(eta)}`;

        if (process.stdout.isTTY) {
            process.stdout.clearLine(0);
            process.stdout.cursorTo(0);
            process.stdout.write(message);
        } else {
            console.log(message);
        }
    }

    function finish() {
        update(0, true);

        if (process.stdout.isTTY) {
            process.stdout.write("\n");
        }
    }

    return {
        update,
        finish
    };
}

module.exports = {
    formatBytes,
    formatTime,
    createProgressTracker
};
