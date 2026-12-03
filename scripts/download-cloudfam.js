
const path = require("node:path");

const {
    downloadCloudfam
} = require("../src/downloader/cloudfamDownloader");

async function main() {

    const sourceUrl = process.argv[2];

    const downloadDirectory = path.resolve(
        process.argv[3] || "./downloads"
    );

    if (!sourceUrl) {

        console.log(
            'Usage: node scripts/download-cloudfam.js "URL" "FOLDER"'
        );

        process.exitCode = 1;
        return;
    }

    const controller = new AbortController();

    function cancelDownload() {

        console.log("\nCancellation requested...");

        controller.abort();
    }

    process.once("SIGINT", cancelDownload);

    try {

        console.log("\n--- CLOUDFAM DOWNLOADER ---");

        console.log("Destination:", downloadDirectory);

        const result = await downloadCloudfam(
            sourceUrl,
            downloadDirectory,
            {
                signal: controller.signal,
                retries: 5,
                maxUrlRenewals: 2
            }
        );

        console.log("\n--- DOWNLOAD SUCCESSFUL ---");

        console.log("Filename:", result.fileName);
        console.log("Path:", result.filePath);
        console.log("Size:", result.size, "bytes");

    } catch (error) {

        if (controller.signal.aborted) {

            console.log("\nDownload cancelled.");
            console.log("Existing partial data is retained.");

            process.exitCode = 130;

        } else {

            console.error("\nDownload failed.");

            console.error(
                "Error code:",
                error.code || "UNKNOWN_ERROR"
            );

            process.exitCode = 1;
        }

    } finally {

        process.removeListener(
            "SIGINT",
            cancelDownload
        );
    }
}

main().catch(() => {
    console.error("Unexpected application failure.");
    process.exitCode = 1;
});
