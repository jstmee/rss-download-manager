
const path = require("node:path");
const fs = require("node:fs/promises");
const assert = require("node:assert/strict");

const {
    launchBrowser
} = require("../src/downloader/browser");

const {
    downloadFile
} = require("../src/downloader/httpDownloader");

const {
    loadMetadata
} = require("../src/downloader/downloadMetadata");

const {
    formatBytes
} = require("../src/downloader/downloadProgress");

async function obtainDownloadDetails(sourceUrl) {
    const context = await launchBrowser(true);

    try {
        const page =
            context.pages()[0] ||
            await context.newPage();

        const downloadPromise = page.waitForEvent(
            "download",
            { timeout: 60000 }
        );

        const navigationPromise = page.goto(
            sourceUrl,
            { waitUntil: "domcontentloaded" }
        ).catch(error => {
            if (
                !error.message.includes("ERR_ABORTED") &&
                !error.message.includes("Download is starting")
            ) {
                throw error;
            }
        });

        const [download] = await Promise.all([
            downloadPromise,
            navigationPromise
        ]);

        const directUrl = download.url();

        const fileName = path.basename(
            download.suggestedFilename()
        );

        await download.cancel();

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

        return {
            directUrl,
            fileName
        };

    } finally {
        await context.close();
    }
}

async function assertMissing(filePath) {
    await assert.rejects(
        () => fs.stat(filePath),
        { code: "ENOENT" }
    );
}

async function main() {
    const input = process.argv[2];

    if (!input) {
        throw new Error("Please provide a Cloudfam URL.");
    }

    const parsedUrl = new URL(input);

    if (
        parsedUrl.protocol !== "https:" ||
        parsedUrl.hostname !== "cloudfam.io" ||
        parsedUrl.username ||
        parsedUrl.password ||
        parsedUrl.search ||
        parsedUrl.hash
    ) {
        throw new Error("Invalid Cloudfam URL.");
    }

    const sourceUrl = parsedUrl.href;

    const root = path.resolve(
        __dirname,
        "../test-downloads"
    );

    await fs.mkdir(root, {
        recursive: true
    });

    const testDir = await fs.mkdtemp(
        path.join(root, "resume-")
    );

    console.log("\n--- PHASE 1: Obtain signed URL ---");

    const first = await obtainDownloadDetails(
        sourceUrl
    );

    const destination = path.join(
        testDir,
        first.fileName
    );

    const partialPath = `${destination}.part`;

    console.log("\n--- PHASE 2: Interrupt download ---");

    const controller = new AbortController();

    const timer = setTimeout(() => {
        console.log("\nSimulating interruption...");
        controller.abort();
    }, 5000);

    let interrupted = false;

    try {
        await downloadFile(
            first.directUrl,
            destination,
            {
                sourceUrl,
                signal: controller.signal
            }
        );

    } catch (error) {
        if (error.name !== "AbortError") {
            throw error;
        }

        interrupted = true;

        console.log("Download interrupted as expected.");

    } finally {
        clearTimeout(timer);
    }

    assert.equal(
        interrupted,
        true,
        "Download finished before interruption. Use a larger file."
    );

    console.log("\n--- PHASE 3: Verify partial data ---");

    const partialStats = await fs.stat(partialPath);

    const metadata = await loadMetadata(destination);

    assert.ok(metadata, "Metadata is missing.");

    assert.ok(
        partialStats.size > 0,
        "Partial file is empty."
    );

    assert.ok(
        partialStats.size < metadata.totalBytes,
        "File was already fully downloaded."
    );

    await assertMissing(destination);

    const savedBytes = partialStats.size;

    console.log(
        "Partial size:",
        formatBytes(savedBytes)
    );

    console.log(
        "Total size:",
        formatBytes(metadata.totalBytes)
    );

    console.log(
        "Remaining:",
        formatBytes(metadata.totalBytes - savedBytes)
    );

    console.log("\n--- PHASE 4: Obtain another signed URL ---");

    const second = await obtainDownloadDetails(
        sourceUrl
    );

    assert.equal(
        second.fileName,
        first.fileName,
        "Remote filename changed."
    );

    console.log("\n--- PHASE 5: Resume download ---");

    const result = await downloadFile(
        second.directUrl,
        destination,
        {
            sourceUrl
        }
    );

    console.log("\n--- PHASE 6: Verify completed file ---");

    const finalStats = await fs.stat(destination);

    assert.equal(
        finalStats.size,
        metadata.totalBytes
    );

    assert.equal(
        result.etag,
        metadata.etag
    );

    await assertMissing(partialPath);

    assert.equal(
        await loadMetadata(destination),
        null
    );

    console.log("\n--- RESUME TEST PASSED ---");

    console.log(
        "Final size:",
        formatBytes(finalStats.size)
    );

    console.log(
        "Previously downloaded data reused:",
        formatBytes(savedBytes)
    );

    console.log(
        "File:",
        destination
    );

    console.log("Temporary files removed.");
}

main().catch(error => {
    console.error("Error:", error.message);
    process.exitCode = 1;
});
