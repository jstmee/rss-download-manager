
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const {
    Readable,
    Transform
} = require("node:stream");

const {
    pipeline
} = require("node:stream/promises");

const {
    createProgressTracker,
    formatBytes
} = require("./downloadProgress");

const {
    loadMetadata,
    saveMetadata,
    removeMetadata
} = require("./downloadMetadata");

async function getFileStats(filePath) {
    try {
        return await fsp.stat(filePath);

    } catch (error) {
        if (error.code === "ENOENT") {
            return null;
        }

        throw error;
    }
}

function parseContentRange(value) {
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
        value || ""
    );

    if (!match) {
        throw new Error("Invalid Content-Range header.");
    }

    const start = Number(match[1]);
    const end = Number(match[2]);
    const total = Number(match[3]);

    if (
        ![start, end, total].every(Number.isSafeInteger) ||
        start < 0 ||
        end < start ||
        end >= total
    ) {
        throw new Error("Invalid byte range.");
    }

    return {
        start,
        end,
        total
    };
}

function getContentLength(response) {
    const value = response.headers.get(
        "content-length"
    );

    if (!value || !/^\d+$/.test(value)) {
        throw new Error("Missing or invalid Content-Length.");
    }

    const size = Number(value);

    if (!Number.isSafeInteger(size) || size <= 0) {
        throw new Error("Invalid content length.");
    }

    return size;
}

async function finalizeDownload(
    tempPath,
    finalPath,
    metadata
) {
    const stats = await fsp.stat(tempPath);

    if (stats.size !== metadata.totalBytes) {
        throw new Error("Downloaded file size mismatch.");
    }

    await fsp.link(tempPath, finalPath);

    await fsp.unlink(tempPath);

    await removeMetadata(finalPath);

    console.log("Download completed!");

    return {
        filePath: finalPath,
        fileName: path.basename(finalPath),
        size: stats.size,
        etag: metadata.etag
    };
}

async function downloadFile(
    url,
    destination,
    options = {}
) {
    const {
        sourceUrl,
        signal
    } = options;

    if (!sourceUrl) {
        throw new Error("Original source URL is required.");
    }

    const parsedUrl = new URL(url);

    if (parsedUrl.protocol !== "https:") {
        throw new Error("Only HTTPS downloads are supported.");
    }

    const finalPath = path.resolve(destination);
    const tempPath = `${finalPath}.part`;
    const fileName = path.basename(finalPath);

    await fsp.mkdir(
        path.dirname(finalPath),
        { recursive: true }
    );

    const finalStats = await getFileStats(finalPath);

    if (finalStats) {
        throw new Error("Destination file already exists.");
    }

    const partialStats = await getFileStats(tempPath);

    let metadata = await loadMetadata(finalPath);

    if (partialStats && !partialStats.isFile()) {
        throw new Error("Partial path is not a file.");
    }

    if (partialStats && !metadata) {
        throw new Error("Partial file has no metadata.");
    }

    if (metadata) {
        if (
            metadata.sourceUrl !== sourceUrl ||
            metadata.fileName !== fileName
        ) {
            throw new Error("Download identity mismatch.");
        }
    }

    const initialBytes = partialStats?.size || 0;

    if (
        metadata &&
        initialBytes > metadata.totalBytes
    ) {
        throw new Error("Partial file exceeds expected size.");
    }

    const isResume = initialBytes > 0;

    const headers = {
        "Accept-Encoding": "identity"
    };

    if (isResume) {
        const rangeStart =
            initialBytes === metadata.totalBytes
                ? initialBytes - 1
                : initialBytes;

        headers.Range = `bytes=${rangeStart}-`;

        headers["If-Match"] = metadata.etag;

        console.log(
            "Existing partial data:",
            formatBytes(initialBytes)
        );
    }

    let response;

    try {
        response = await fetch(url, {
            method: "GET",
            redirect: "error",
            headers,
            signal
        });

        const expectedStatus = isResume ? 206 : 200;

        if (
            response.status !== expectedStatus ||
            !response.body
        ) {
            throw new Error(
                `Unexpected HTTP status: ${response.status}`
            );
        }

        const encoding = response.headers.get(
            "content-encoding"
        );

        if (encoding && encoding !== "identity") {
            throw new Error("Unexpected content encoding.");
        }

        const etag = response.headers.get("etag");

        if (
            !etag ||
            !/^"[\x21\x23-\x7E\x80-\xFF]*"$/.test(etag)
        ) {
            throw new Error("Missing or invalid strong ETag.");
        }

        const contentLength = getContentLength(response);

        let totalBytes;

        if (isResume) {
            const range = parseContentRange(
                response.headers.get("content-range")
            );

            const expectedStart =
                initialBytes === metadata.totalBytes
                    ? initialBytes - 1
                    : initialBytes;

            if (
                range.start !== expectedStart ||
                range.total !== metadata.totalBytes ||
                range.end !== range.total - 1 ||
                contentLength !== range.end - range.start + 1
            ) {
                throw new Error("Resume byte range mismatch.");
            }

            if (etag !== metadata.etag) {
                throw new Error("Remote file has changed.");
            }

            totalBytes = range.total;

        } else {
            totalBytes = contentLength;
        }

        metadata = await saveMetadata(finalPath, {
            sourceUrl,
            fileName,
            totalBytes,
            etag
        });

        if (
            partialStats &&
            initialBytes === totalBytes
        ) {
            await response.body.cancel();

            return await finalizeDownload(
                tempPath,
                finalPath,
                metadata
            );
        }

        const tracker = createProgressTracker(
            totalBytes,
            initialBytes
        );

        let receivedBytes = 0;

        const progressStream = new Transform({
            transform(chunk, encoding, callback) {
                receivedBytes += chunk.length;

                if (
                    initialBytes + receivedBytes >
                    totalBytes
                ) {
                    return callback(
                        new Error("Received too many bytes.")
                    );
                }

                tracker.update(chunk.length);

                callback(null, chunk);
            }
        });

        console.log(
            isResume ? "Resuming:" : "Downloading:",
            fileName
        );

        await pipeline(
            Readable.fromWeb(response.body),
            progressStream,
            fs.createWriteStream(tempPath, {
                flags: partialStats ? "a" : "wx"
            }),
            { signal }
        );

        tracker.finish();

        return await finalizeDownload(
            tempPath,
            finalPath,
            metadata
        );

    } catch (error) {
        console.log(
            "\nDownload stopped. Existing partial data is preserved."
        );

        throw error;

    } finally {
        if (response?.body && !response.body.locked) {
            await response.body.cancel().catch(() => {});
        }
    }
}

module.exports = {
    downloadFile,
    parseContentRange
};
