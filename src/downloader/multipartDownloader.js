
const fs = require("node:fs/promises");
const path = require("node:path");

const {
    validateSourceUrl
} = require("./cloudfam");

const {
    downloadCloudfam
} = require("./cloudfamDownloader");

const {
    loadManifest,
    saveManifest,
    findCompletedFile,
    recordCompletedFile
} = require("./downloadManifest");

const {
    withDownloadLock
} = require("./downloadLock");

const {
    DownloadError
} = require("./downloadErrors");


function normalizeLinks(links) {

    if (!Array.isArray(links) || links.length === 0) {

        throw new Error(
            "At least one download link is required."
        );
    }

    const normalizedLinks = links.map(
        validateSourceUrl
    );

    return [...new Set(normalizedLinks)];
}


async function verifyCompletedFile(
    directory,
    record
) {

    const filePath = path.resolve(
        directory,
        record.fileName
    );

    let stats;

    try {

        stats = await fs.lstat(filePath);

    } catch (error) {

        if (error.code === "ENOENT") {
            return false;
        }

        throw error;
    }

    return (
        stats.isFile() &&
        stats.size === record.size
    );
}


async function downloadMultipart(
    links,
    downloadDirectory,
    options = {}
) {

    const {
        signal,
        retries = 5,
        maxUrlRenewals = 2
    } = options;

    const sourceUrls = normalizeLinks(links);

    const directory = path.resolve(
        downloadDirectory
    );

    return withDownloadLock(

        directory,

        async operationSignal => {

            let manifest = await loadManifest(
                directory
            );

            const results = [];

            let downloadedCount = 0;
            let skippedCount = 0;

            for (
                let index = 0;
                index < sourceUrls.length;
                index++
            ) {

                operationSignal.throwIfAborted();

                const sourceUrl = sourceUrls[index];

                console.log(
                    `\n--- FILE ${index + 1}/${sourceUrls.length} ---`
                );

                const existing = findCompletedFile(
                    manifest,
                    sourceUrl
                );

                if (existing) {

                    const valid = await verifyCompletedFile(
                        directory,
                        existing
                    );

                    if (!valid) {

                        throw new DownloadError(
                            "Previously completed file is missing or invalid.",
                            {
                                code: "COMPLETED_FILE_INVALID"
                            }
                        );
                    }

                    console.log(
                        "Already downloaded:",
                        existing.fileName
                    );

                    results.push({
                        ...existing,
                        filePath: path.join(
                            directory,
                            existing.fileName
                        ),
                        skipped: true
                    });

                    skippedCount++;

                    continue;
                }

                const result = await downloadCloudfam(

                    sourceUrl,

                    directory,

                    {
                        signal: operationSignal,
                        retries,
                        maxUrlRenewals
                    }
                );

                manifest = recordCompletedFile(
                    manifest,
                    sourceUrl,
                    result
                );

                await saveManifest(
                    directory,
                    manifest
                );

                downloadedCount++;

                results.push({
                    ...result,
                    sourceUrl,
                    skipped: false
                });

                console.log(
                    "Completion record saved."
                );
            }

            operationSignal.throwIfAborted();

            return {
                status: "completed",
                directory,
                totalFiles: sourceUrls.length,
                downloadedCount,
                skippedCount,
                totalBytes: results.reduce(
                    (total, file) => total + file.size,
                    0
                ),
                files: results
            };
        },

        {
            signal
        }
    );
}


module.exports = {
    normalizeLinks,
    verifyCompletedFile,
    downloadMultipart
};
