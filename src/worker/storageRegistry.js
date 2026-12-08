const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { withTransaction } = require("../database/transaction");
const { registerStorageLocation, updateStorageAvailability } = require("../database/repositories/storage");
const { inspectStorage } = require("./storageHealth");

function storageCode(machineId, purpose) {
    const hash = createHash("sha256").update(machineId).digest("hex").slice(0, 24);
    return `${purpose}-${hash}`;
}

async function initializeStorage(config) {
    const definitions = [
        { purpose: "downloads", directory: config.downloadDirectory },
        { purpose: "staging", directory: config.stagingDirectory }
    ];
    // Register immutable identities before creating directories.
    const locations = await withTransaction(async db => {
        const result = [];
        for (const { purpose, directory } of definitions) {
            result.push(await registerStorageLocation({
                code: storageCode(config.machineId, purpose),
                name: `${config.machineId} ${purpose}`,
                machineId: config.machineId,
                rootPath: directory,
                storageType: "local",
                purpose
            }, db));
        }
        return result;
    });
    for (const location of locations) {
        if (!location.enabled) continue;
        // Only initialize missing directories on the project's own volume.
        const directory = location.root_path;
        if (path.parse(directory).root.toLowerCase() === path.parse(__dirname).root.toLowerCase()) {
            try { await fs.mkdir(directory, { recursive: true }); }
            catch { /* inspectStorage records the failure below. */ }
        }
    }
    return refreshStorage(locations);
}

async function refreshStorage(locations) {
    const result = [];
    for (const location of locations) {
        const health = await inspectStorage(location.root_path);
        const updated = await updateStorageAvailability(location.id, {
            status: health.available ? "online" : health.error === "ENOENT" ? "offline" : "error",
            totalBytes: health.totalBytes,
            availableBytes: health.availableBytes,
            errorMessage: health.error
        });
        if (!updated) throw new Error("Storage location no longer exists");
        result.push(updated);
    }
    return result;
}

module.exports = { initializeStorage, refreshStorage };
