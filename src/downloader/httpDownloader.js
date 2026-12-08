const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { fetch } = require("undici");
const { createHttpAgent } = require("./httpAgent");

const { requireDiskSpace } = require("./diskSpace");
const { DownloadError } = require("./downloadErrors");
const { classifyHttpError } = require("./httpErrors");
const { classifyNetworkError } = require("./networkErrors");

const { createProgressCheckpoint } = require("./progressCheckpoint");
const { Readable, Transform } = require("node:stream");

const { pipeline } = require("node:stream/promises");

const { createProgressTracker, formatBytes } = require("./downloadProgress");

const {
  loadMetadata,
  saveMetadata,
  removeMetadata,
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
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value || "");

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
    total,
  };
}

function getContentLength(response) {
  const value = response.headers.get("content-length");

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
  metadata,
  retainMetadata = false,
) {
  const stats = await fsp.stat(tempPath);

  if (stats.size !== metadata.totalBytes) {
    throw new DownloadError("Downloaded file size mismatch.", {
      code: "FILE_SIZE_MISMATCH",
    });
  }

  await fsp.link(tempPath, finalPath);

  await fsp.unlink(tempPath);

  if (!retainMetadata) {
    await removeMetadata(finalPath);
  }

  console.log("Download completed!");

  return {
    filePath: finalPath,
    fileName: path.basename(finalPath),
    size: stats.size,
    etag: metadata.etag,
  };
}

async function downloadFile(url, destination, options = {}, dependencies = {}) {
  const { sourceUrl, signal, retainMetadata = false, onProgress, diskBufferBytes } = options;
  const checkpoint = createProgressCheckpoint(onProgress);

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

  await fsp.mkdir(path.dirname(finalPath), { recursive: true });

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
    if (metadata.sourceUrl !== sourceUrl || metadata.fileName !== fileName) {
      throw new Error("Download identity mismatch.");
    }
  }

  const initialBytes = partialStats?.size || 0;

  if (metadata && initialBytes > metadata.totalBytes) {
    throw new Error("Partial file exceeds expected size.");
  }

  const isResume = initialBytes > 0;

  const headers = {
    "Accept-Encoding": "identity",
  };

  if (isResume) {
    const rangeStart =
      initialBytes === metadata.totalBytes ? initialBytes - 1 : initialBytes;

    headers.Range = `bytes=${rangeStart}-`;

    headers["If-Match"] = metadata.etag;

    console.log("Existing partial data:", formatBytes(initialBytes));
  }

  const httpAgent = (dependencies.createHttpAgent || createHttpAgent)();

  let response;

  try {
    response = await fetch(url, {
      method: "GET",
      redirect: "error",
      headers,
      signal,
      dispatcher: httpAgent,
    });

    const expectedStatus = isResume ? 206 : 200;

    if (response.status !== expectedStatus) {
      throw classifyHttpError(response.status, response.headers);
    }

    if (!response.body) {
      throw new DownloadError("Response body is missing.", {
        code: "MISSING_RESPONSE_BODY",
      });
    }

    const encoding = response.headers.get("content-encoding");

    if (encoding && encoding !== "identity") {
      throw new Error("Unexpected content encoding.");
    }

    const etag = response.headers.get("etag");

    if (!etag || !/^"[\x21\x23-\x7E\x80-\xFF]*"$/.test(etag)) {
      throw new Error("Missing or invalid strong ETag.");
    }

    const contentLength = getContentLength(response);

    let totalBytes;

    if (isResume) {
      const range = parseContentRange(response.headers.get("content-range"));

      const expectedStart =
        initialBytes === metadata.totalBytes ? initialBytes - 1 : initialBytes;

      if (
        range.start !== expectedStart ||
        range.total !== metadata.totalBytes ||
        range.end !== range.total - 1 ||
        contentLength !== range.end - range.start + 1
      ) {
        throw new DownloadError("Resume byte range mismatch.", {
          code: "RANGE_MISMATCH",
        });
      }

      if (etag !== metadata.etag) {
        throw new DownloadError("Remote file has changed.", {
          code: "ETAG_MISMATCH",
        });
      }

      totalBytes = range.total;
    } else {
      totalBytes = contentLength;
    }

    if (diskBufferBytes !== undefined) {
      await requireDiskSpace(path.dirname(finalPath), totalBytes - initialBytes, diskBufferBytes);
      signal?.throwIfAborted();
    }

    metadata = await saveMetadata(finalPath, {
      sourceUrl,
      fileName,
      totalBytes,
      etag,
    });

    const snapshot = downloadedBytes => ({ fileName, totalBytes, etag, downloadedBytes });
    await checkpoint(snapshot(initialBytes), true);

    if (partialStats && initialBytes === totalBytes) {
      await response.body.cancel();

      return await finalizeDownload(
        tempPath,
        finalPath,
        metadata,
        retainMetadata,
      );
    }

    const tracker = createProgressTracker(totalBytes, initialBytes);

    let receivedBytes = 0;

    const output = fs.createWriteStream(tempPath, { flags: partialStats ? "a" : "wx" });
    const progressStream = new Transform({
      transform(chunk, encoding, callback) {
        receivedBytes += chunk.length;

        if (initialBytes + receivedBytes > totalBytes) {
          return callback(new Error("Received too many bytes."));
        }

        tracker.update(chunk.length);

        checkpoint(snapshot(initialBytes + output.bytesWritten)).then(
          () => callback(null, chunk), callback
        );
      },
    });

    console.log(isResume ? "Resuming:" : "Downloading:", fileName);

    await pipeline(
      Readable.fromWeb(response.body),
      progressStream,
      output,
      { signal },
    );

    await checkpoint(snapshot(initialBytes + output.bytesWritten), true);
    tracker.finish();

    return await finalizeDownload(
      tempPath,
      finalPath,
      metadata,
      retainMetadata,
    );
  } catch (error) {
    console.log("\nDownload stopped. Existing partial data is preserved.");

    if (signal?.aborted || error?.name === "AbortError") {
      throw error;
    }

    throw classifyNetworkError(error);
  } finally {
    try {
      if (response?.body && !response.body.locked) {
        await response.body.cancel().catch(() => {});
      }
    } finally {
      await httpAgent.destroy();
    }
  }
}

module.exports = {
  downloadFile,
  parseContentRange,
};
