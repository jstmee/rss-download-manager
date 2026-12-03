
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const METADATA_VERSION = 1;

function getMetadataPath(destination) {
    return `${path.resolve(destination)}.part.json`;
}

function validateMetadata(metadata) {
    if (
        !metadata ||
        typeof metadata !== "object" ||
        Array.isArray(metadata)
    ) {
        throw new Error("Invalid download metadata.");
    }

    if (metadata.version !== METADATA_VERSION) {
        throw new Error("Unsupported metadata version.");
    }

    if (
        typeof metadata.sourceUrl !== "string" ||
        !metadata.sourceUrl
    ) {
        throw new Error("Invalid source URL.");
    }

    const sourceUrl = new URL(metadata.sourceUrl);

    if (
        sourceUrl.protocol !== "https:" ||
        sourceUrl.username ||
        sourceUrl.password ||
        sourceUrl.search ||
        sourceUrl.hash
    ) {
        throw new Error("Invalid original source URL.");
    }

    if (
        typeof metadata.fileName !== "string" ||
        !metadata.fileName
    ) {
        throw new Error("Invalid filename.");
    }

    if (
        !Number.isSafeInteger(metadata.totalBytes) ||
        metadata.totalBytes <= 0
    ) {
        throw new Error("Invalid total file size.");
    }

    if (
        typeof metadata.etag !== "string" ||
        !metadata.etag.trim() ||
        metadata.etag.startsWith("W/")
    ) {
        throw new Error("Invalid or weak ETag.");
    }

    return metadata;
}

async function loadMetadata(destination) {
    const metadataPath = getMetadataPath(destination);

    let content;

    try {
        content = await fs.readFile(
            metadataPath,
            "utf8"
        );

    } catch (error) {
        if (error.code === "ENOENT") {
            return null;
        }

        throw error;
    }

    const metadata = JSON.parse(content);

    return validateMetadata(metadata);
}

async function saveMetadata(destination, details) {
    const metadataPath = getMetadataPath(destination);

    const existing = await loadMetadata(destination);

    const now = new Date().toISOString();

    const metadata = {
        version: METADATA_VERSION,
        sourceUrl: details.sourceUrl,
        fileName: details.fileName,
        totalBytes: details.totalBytes,
        etag: details.etag,
        createdAt: existing?.createdAt || now,
        updatedAt: now
    };

    validateMetadata(metadata);

    if (existing) {
        const identityFields = [
            "sourceUrl",
            "fileName",
            "totalBytes",
            "etag"
        ];

        for (const field of identityFields) {
            if (existing[field] !== metadata[field]) {
                throw new Error(
                    `Download metadata mismatch: ${field}`
                );
            }
        }
    }

    await fs.mkdir(
        path.dirname(metadataPath),
        { recursive: true }
    );

    const tempPath =
        `${metadataPath}.${randomUUID()}.tmp`;

    try {
        await fs.writeFile(
            tempPath,
            JSON.stringify(metadata, null, 4),
            {
                encoding: "utf8",
                flag: "wx"
            }
        );

        await fs.rename(tempPath, metadataPath);

    } finally {
        await fs.rm(tempPath, {
            force: true
        });
    }

    return metadata;
}

async function removeMetadata(destination) {
    const metadataPath = getMetadataPath(destination);

    await fs.rm(metadataPath, {
        force: true
    });
}

module.exports = {
    getMetadataPath,
    validateMetadata,
    loadMetadata,
    saveMetadata,
    removeMetadata
};
