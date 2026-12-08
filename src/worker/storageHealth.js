const fs = require("node:fs/promises");
const { constants } = require("node:fs");

async function inspectStorage(directory) {
    try {
        const stats = await fs.lstat(directory);

        if (!stats.isDirectory()) {
            throw new Error(
                "Storage path is not a directory"
            );
        }

        await fs.access(
            directory,
            constants.R_OK | constants.W_OK
        );

        const filesystem = await fs.statfs(
            directory,
            { bigint: true }
        );

        return {
            available: true,
            directory,
            totalBytes: (
                filesystem.blocks * filesystem.bsize
            ).toString(),
            availableBytes: (
                filesystem.bavail * filesystem.bsize
            ).toString(),
            error: null
        };
    } catch (error) {
        return {
            available: false,
            directory,
            totalBytes: null,
            availableBytes: null,
            error: error.code ?? error.message
        };
    }
}

module.exports = {
    inspectStorage
};