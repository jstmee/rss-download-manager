
const path = require("node:path");
const fs = require("node:fs/promises");

const {
    launchBrowser
} = require("../src/downloader/browser");

const {
    downloadFile
} = require("../src/downloader/httpDownloader");

async function main() {
    const url = process.argv[2];

    if (!url) {
        throw new Error(
            "Please provide a Cloudfam URL."
        );
    }

    const parsedUrl = new URL(url);

    if (
        parsedUrl.protocol !== "https:" ||
        parsedUrl.hostname !== "cloudfam.io"
    ) {
        throw new Error("Invalid Cloudfam URL.");
    }

    const context = await launchBrowser(true);

    let directUrl;
    let fileName;

    try {
        const page = context.pages()[0]
            || await context.newPage();

        console.log(
            "Obtaining authorized download URL..."
        );

        const downloadPromise = page.waitForEvent(
            "download",
            { timeout: 60000 }
        );

        const navigationPromise = page.goto(url, {
            waitUntil: "domcontentloaded"
        }).catch(error => {
            const message = error.message;

            if (
                !message.includes("ERR_ABORTED") &&
                !message.includes("Download is starting")
            ) {
                throw error;
            }
        });

        const [download] = await Promise.all([
            downloadPromise,
            navigationPromise
        ]);

        directUrl = download.url();

        fileName = path.basename(
            download.suggestedFilename()
        );

        if (
            !fileName ||
            fileName === "." ||
            fileName === ".." ||
            /[<>:"/\\|?*\x00-\x1F]/.test(fileName) ||
            /[. ]$/.test(fileName) ||
            /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(fileName)
        ) {
            throw new Error("Unsafe filename.");
        }

        await download.cancel();

    } finally {
        await context.close();
    }

    console.log("Browser closed.");

    const downloadDir = path.resolve(
        __dirname,
        "../test-downloads"
    );

    await fs.mkdir(downloadDir, {
        recursive: true
    });

    const runDir = await fs.mkdtemp(
        path.join(downloadDir, "native-")
    );

    const destination = path.join(
        runDir,
        fileName
    );

    const result = await downloadFile(
        directUrl,
        destination
    );

    console.log("\n--- Download Result ---");

    console.log("Filename:", result.fileName);
    console.log("Path:", result.filePath);
    console.log("Size:", result.size, "bytes");
    console.log("ETag:", result.etag);
}

main().catch(error => {
    console.error(
        "Download error type:",
        error.name
    );

    if (error.code) {
        console.error("Error code:", error.code);
    }

    process.exitCode = 1;
});
