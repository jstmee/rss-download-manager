
const fs = require("node:fs/promises");
const path = require("node:path");
const writeFileAtomic = require("write-file-atomic");

const MANIFEST_VERSION = 1;
const MANIFEST_FILENAME = ".download-manifest.json";

function getManifestPath(directory) {

    return path.resolve(directory, MANIFEST_FILENAME);
}

function createManifest() {

    return {
        version: MANIFEST_VERSION,
        files: []
    };
}

function validateManifest(manifest) {

    if (
        !manifest ||
        typeof manifest !== "object" ||
        manifest.version !== MANIFEST_VERSION ||
        !Array.isArray(manifest.files)
    ) {
        throw new Error("Invalid download manifest.");
    }

    const sourceUrls = new Set();
    const fileNames = new Set();

    for (const file of manifest.files) {

        if (
            !file ||
            typeof file.sourceUrl !== "string" ||
            !file.sourceUrl ||
            typeof file.fileName !== "string" ||
            !file.fileName ||
            file.fileName === "." ||
            file.fileName === ".." ||
            /[<>:"/\\|?*\x00-\x1F]/.test(file.fileName) ||
            /[. ]$/.test(file.fileName) ||
            !Number.isSafeInteger(file.size) ||
            file.size <= 0 ||
            typeof file.etag !== "string" ||
            !file.etag ||
            file.status !== "completed"
        ) {
            throw new Error("Invalid manifest file record.");
        }

        const sourceUrl = new URL(file.sourceUrl);

        if (
            sourceUrl.protocol !== "https:" ||
            sourceUrl.username ||
            sourceUrl.password ||
            sourceUrl.search ||
            sourceUrl.hash
        ) {
            throw new Error("Invalid manifest source URL.");
        }

        const normalizedName = file.fileName.toLowerCase();

        if (
            sourceUrls.has(file.sourceUrl) ||
            fileNames.has(normalizedName)
        ) {
            throw new Error("Duplicate manifest file record.");
        }

        sourceUrls.add(file.sourceUrl);
        fileNames.add(normalizedName);
    }

    return manifest;
}

async function loadManifest(directory) {

    const manifestPath = getManifestPath(directory);

    let content;

    try {

        content = await fs.readFile(
            manifestPath,
            "utf8"
        );

    } catch (error) {

        if (error.code === "ENOENT") {
            return createManifest();
        }

        throw error;
    }

    const manifest = JSON.parse(content);

    return validateManifest(manifest);
}

async function saveManifest(directory, manifest) {

    validateManifest(manifest);

    await fs.mkdir(directory, {
        recursive: true
    });

    await writeFileAtomic(
        getManifestPath(directory),
        JSON.stringify(manifest, null, 4),
        {
            encoding: "utf8",
            fsync: true
        }
    );

    return manifest;
}

function findCompletedFile(manifest, sourceUrl) {

    return manifest.files.find(
        file => file.sourceUrl === sourceUrl
    ) || null;
}

function recordCompletedFile(
    manifest,
    sourceUrl,
    result
) {

    validateManifest(manifest);

    const existing = findCompletedFile(
        manifest,
        sourceUrl
    );

    if (existing) {

        if (
            existing.fileName !== result.fileName ||
            existing.size !== result.size ||
            existing.etag !== result.etag
        ) {
            throw new Error(
                "Completed download record mismatch."
            );
        }

        return manifest;
    }

    const record = {
        sourceUrl,
        fileName: result.fileName,
        size: result.size,
        etag: result.etag,
        status: "completed",
        completedAt: new Date().toISOString()
    };

    const updatedManifest = {
        ...manifest,
        files: [
            ...manifest.files,
            record
        ]
    };

    return validateManifest(updatedManifest);
}

module.exports = {
    getManifestPath,
    createManifest,
    validateManifest,
    loadManifest,
    saveManifest,
    findCompletedFile,
    recordCompletedFile
};
