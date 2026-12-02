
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
    createProgressTracker
} = require("./downloadProgress");

async function downloadFile(url, destination) {
    const parsedUrl = new URL(url);

    if (parsedUrl.protocol !== "https:") {
        throw new Error("Only HTTPS downloads are supported.");
    }

    const finalPath = path.resolve(destination);

    const tempPath = `${finalPath}.part`;

    await fsp.mkdir(
        path.dirname(finalPath),
        { recursive: true }
    );

    try {
        await fsp.access(finalPath);

        throw new Error(
            "Destination file already exists."
        );

    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    const response = await fetch(url, {
        method: "GET",
        redirect: "error",
        headers: {
            "Accept-Encoding": "identity"
        }
    });

    if (response.status !== 200 || !response.body) {
        await response.body?.cancel();

        throw new Error(
            `Download failed: HTTP ${response.status}`
        );
    }

    const encoding = response.headers.get(
        "content-encoding"
    );

    if (encoding && encoding !== "identity") {
        await response.body.cancel();

        throw new Error(
            "Unexpected content encoding."
        );
    }

    const totalBytes = Number(
        response.headers.get("content-length") || 0
    );

    const tracker = createProgressTracker(
        totalBytes
    );

    const progressStream = new Transform({
        transform(chunk, encoding, callback) {
            tracker.update(chunk.length);

            callback(null, chunk);
        }
    });

    console.log(
        "Downloading:",
        path.basename(finalPath)
    );

    try {
        await pipeline(
            Readable.fromWeb(response.body),
            progressStream,
            fs.createWriteStream(tempPath, {
                flags: "wx"
            })
        );

        tracker.finish();

        const stats = await fsp.stat(tempPath);

        if (stats.size === 0) {
            throw new Error(
                "Downloaded file is empty."
            );
        }

        if (
            totalBytes > 0 &&
            stats.size !== totalBytes
        ) {
            throw new Error(
                "Downloaded file size mismatch."
            );
        }

        await fsp.link(tempPath, finalPath);

        await fsp.unlink(tempPath);

        console.log("Download completed!");

        return {
            filePath: finalPath,
            fileName: path.basename(finalPath),
            size: stats.size,
            etag: response.headers.get("etag")
        };

    } catch (error) {
        console.log(
            "\nDownload failed. Any partial file is retained."
        );

        throw error;
    }
}

module.exports = {
    downloadFile
};
