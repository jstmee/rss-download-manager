const path = require("node:path");

const PROJECT_ROOT = path.resolve(
    __dirname,
    "../.."
);

function readInteger(name, defaultValue, min, max) {
    const raw = process.env[name];

    const value = raw === undefined
        ? defaultValue
        : Number(raw);

    if (
        !Number.isSafeInteger(value) ||
        value < min ||
        value > max
    ) {
        throw new Error(
            `${name} must be an integer between ${min} and ${max}`
        );
    }

    return value;
}

function readDirectory(name, defaultValue) {
    const value = process.env[name] ?? defaultValue;

    if (!value.trim()) {
        throw new Error(`${name} cannot be empty`);
    }

    const directory = path.resolve(
        PROJECT_ROOT,
        value
    );

    if (directory === path.parse(directory).root) {
        throw new Error(
            `${name} cannot point to a filesystem root`
        );
    }

    return directory;
}

function isInside(parent, child) {
    const relative = path.relative(parent, child);

    return (
        relative === "" ||
        (
            relative !== ".." &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative)
        )
    );
}

function loadWorkerConfig() {
    const machineId = (
        process.env.WORKER_MACHINE_ID ?? ""
    ).trim();

    if (!/^[a-z0-9][a-z0-9-]{0,49}$/.test(machineId)) {
        throw new Error(
            "Invalid WORKER_MACHINE_ID"
        );
    }

    const pollIntervalMs = readInteger(
        "WORKER_POLL_INTERVAL_MS",
        5000,
        1000,
        60000
    );

    const leaseSeconds = readInteger(
        "WORKER_LEASE_SECONDS",
        120,
        30,
        3600
    );

    const heartbeatIntervalMs = readInteger(
        "WORKER_HEARTBEAT_INTERVAL_MS",
        30000,
        1000,
        120000
    );

    if (
        heartbeatIntervalMs >
        leaseSeconds * 1000 / 3
    ) {
        throw new Error(
            "Heartbeat interval must not exceed one-third of the lease duration"
        );
    }

    const downloadDirectory = readDirectory(
        "WORKER_DOWNLOAD_DIRECTORY",
        "./downloads"
    );

    const stagingDirectory = readDirectory(
        "WORKER_STAGING_DIRECTORY",
        "./downloads-staging"
    );

    if (
        isInside(downloadDirectory, stagingDirectory) ||
        isInside(stagingDirectory, downloadDirectory)
    ) {
        throw new Error(
            "Download and staging directories must be separate"
        );
    }

    return Object.freeze({
        machineId,
        pollIntervalMs,
        leaseSeconds,
        heartbeatIntervalMs,
        downloadDirectory,
        stagingDirectory
    });
}

module.exports = {
    loadWorkerConfig
};