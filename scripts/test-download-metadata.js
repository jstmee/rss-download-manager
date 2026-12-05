
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

const {
    getMetadataPath,
    loadMetadata,
    saveMetadata,
    removeMetadata
} = require("../src/downloader/downloadMetadata");

async function main() {
    const root = path.resolve(
        __dirname,
        "../test-downloads"
    );

    await fs.mkdir(root, {
        recursive: true
    });

    const testDir = await fs.mkdtemp(
        path.join(root, "metadata-")
    );

    const destination = path.join(
        testDir,
        "example.zip"
    );

    const details = {
        sourceUrl: "https://cloudfam.io/EXAMPLE",
        fileName: "example.zip",
        totalBytes: 5368709120,
        etag: '"example-etag"'
    };

    console.log("Testing missing metadata...");

    const missing = await loadMetadata(destination);

    assert.equal(missing, null);

    console.log("PASS");

    console.log("\nTesting metadata creation...");

    const saved = await saveMetadata(
        destination,
        details
    );

    console.log(saved);
    console.log("PASS");

    console.log("\nTesting metadata loading...");

    const loaded = await loadMetadata(destination);

    assert.deepEqual(loaded, saved);

    console.log("PASS");

    console.log("\nTesting metadata update...");

    const updated = await saveMetadata(
        destination,
        details
    );

    assert.equal(
        updated.createdAt,
        saved.createdAt
    );

    console.log("PASS");

    console.log("\nTesting changed ETag rejection...");

    await assert.rejects(
        () => saveMetadata(destination, {
            ...details,
            etag: '"changed-etag"'
        }),
        /metadata mismatch/
    );

    console.log("PASS");

    console.log("\nTesting corrupted metadata...");

    await fs.writeFile(
        getMetadataPath(destination),
        "{invalid json",
        "utf8"
    );

    await assert.rejects(
        () => loadMetadata(destination),
        SyntaxError
    );

    console.log("PASS");

    console.log("\nTesting metadata removal...");

    await removeMetadata(destination);

    const removed = await loadMetadata(destination);

    assert.equal(removed, null);

    console.log("PASS");

    console.log("\nAll metadata tests passed!");
}

main().catch(error => {
    console.error("Error:", error.message);
    process.exitCode = 1;
});
