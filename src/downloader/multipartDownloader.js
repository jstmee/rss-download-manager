const { loadMetadata, removeMetadata } = require("./downloadMetadata.js");

const { verifyTransactionFile } = require("../storageTransaction.js");

const fs = require("node:fs/promises");
const path = require("node:path");

const { validateSourceUrl } = require("./cloudfam");

const { downloadCloudfam } = require("./cloudfamDownloader");

const {
  loadManifest,
  saveManifest,
  findCompletedFile,
  recordCompletedFile,
  validateManifest,
} = require("./downloadManifest");

const { withDownloadLock } = require("./downloadLock");

const { DownloadError } = require("./downloadErrors");

const { createStagingDirectory } = require("../staging.js");

const { loadFileManifest } = require("../fileManifest.js");

const {
  commitStoredFile,
  recoverStoredTransactions,
} = require("../storageTransaction.js");

function normalizeLinks(links) {
  if (!Array.isArray(links) || links.length === 0) {
    throw new Error("At least one download link is required.");
  }

  const normalizedLinks = links.map(validateSourceUrl);

  return [...new Set(normalizedLinks)];
}

async function verifyCompletedFile(directory, record) {
  const filePath = path.resolve(directory, record.fileName);

  let stats;

  try {
    stats = await fs.lstat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }

    throw error;
  }

  return stats.isFile() && stats.size === record.size;
}

async function downloadMultipart(links, downloadDirectory, options = {}) {
  const { signal, retries = 5, maxUrlRenewals = 2, onProgress } = options;

  const sourceUrls = normalizeLinks(links);

  const directory = path.resolve(downloadDirectory);

  return withDownloadLock(
    directory,

    async (operationSignal) => {
      let manifest = await loadManifest(directory);

      const results = [];

      let downloadedCount = 0;
      let skippedCount = 0;

      for (let index = 0; index < sourceUrls.length; index++) {
        operationSignal.throwIfAborted();

        const sourceUrl = sourceUrls[index];

        console.log(`\n--- FILE ${index + 1}/${sourceUrls.length} ---`);

        const existing = findCompletedFile(manifest, sourceUrl);

        if (existing) {
          const valid = await verifyCompletedFile(directory, existing);

          if (!valid) {
            throw new DownloadError(
              "Previously completed file is missing or invalid.",
              {
                code: "COMPLETED_FILE_INVALID",
              },
            );
          }

          console.log("Already downloaded:", existing.fileName);

          results.push({
            ...existing,
            filePath: path.join(directory, existing.fileName),
            skipped: true,
          });

          skippedCount++;

          await onProgress?.({
            totalFiles: sourceUrls.length,
            completedFiles: downloadedCount + skippedCount,
          });

          continue;
        }

        const result = await downloadCloudfam(
          sourceUrl,

          directory,

          {
            signal: operationSignal,
            retries,
            maxUrlRenewals,
          },
        );

        manifest = recordCompletedFile(manifest, sourceUrl, result);

        await saveManifest(directory, manifest);

        downloadedCount++;

        results.push({
          ...result,
          sourceUrl,
          skipped: false,
        });

        console.log("Completion record saved.");
        await onProgress?.({
          totalFiles: sourceUrls.length,
          completedFiles: downloadedCount + skippedCount,
        });
      }

      operationSignal.throwIfAborted();

      return {
        status: "completed",
        directory,
        totalFiles: sourceUrls.length,
        downloadedCount,
        skippedCount,
        totalBytes: results.reduce((total, file) => total + file.size, 0),
        files: results,
      };
    },

    {
      signal,
    },
  );
}

async function recoverCompletedStagingFiles({
  stagingDirectory,
  destinationDirectory,
  metadataDirectory,
  transactionDirectory,
  recordId,
  sourceUrls,
}) {
  const entries = await fs.readdir(stagingDirectory, { withFileTypes: true });

  const expectedLinks = new Set(sourceUrls);

  let manifest = validateManifest(
    await loadFileManifest(metadataDirectory, recordId),
  );

  let recoveredCount = 0;

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".part.json")) {
      continue;
    }

    const fileName = entry.name.slice(0, -10);

    if (
      !fileName ||
      fileName === "." ||
      fileName === ".." ||
      /[<>:"/\\|?*\x00-\x1F]/.test(fileName)
    ) {
      throw new Error("Invalid staging filename.");
    }

    const sourcePath = path.join(stagingDirectory, fileName);

    const metadata = await loadMetadata(sourcePath);

    if (!metadata) {
      continue;
    }

    if (metadata.fileName !== fileName) {
      throw new Error("Staging metadata mismatch.");
    }

    if (!expectedLinks.has(metadata.sourceUrl)) {
      continue;
    }

    const existing = findCompletedFile(manifest, metadata.sourceUrl);

    let sourceStats;

    try {
      sourceStats = await fs.lstat(sourcePath);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }

      sourceStats = null;
    }

    if (existing) {
      if (
        existing.fileName !== fileName ||
        existing.size !== metadata.totalBytes ||
        existing.etag !== metadata.etag
      ) {
        throw new Error("Completed staging record mismatch.");
      }

      const destination = path.join(destinationDirectory, fileName);

      const valid = await verifyTransactionFile(
        destination,
        existing.size,
        existing.sha256,
      );

      if (!valid) {
        throw new Error("Completed destination file is missing.");
      }

      if (sourceStats) {
        throw new Error("Unexpected duplicate staging file.");
      }

      await removeMetadata(sourcePath);

      continue;
    }

    if (!sourceStats) {
      continue;
    }

    if (!sourceStats.isFile() || sourceStats.size !== metadata.totalBytes) {
      throw new Error("Invalid completed staging file.");
    }

    const partialPath = `${sourcePath}.part`;

    let partialStats;

    try {
      partialStats = await fs.lstat(partialPath, { bigint: true });
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }

      partialStats = null;
    }

    if (partialStats) {
      const finalStats = await fs.lstat(sourcePath, { bigint: true });

      const sameFile =
        partialStats.isFile() &&
        finalStats.isFile() &&
        partialStats.ino !== 0n &&
        partialStats.ino === finalStats.ino &&
        partialStats.dev === finalStats.dev;

      if (!sameFile) {
        throw new Error("Conflicting partial and staging files.");
      }

      await fs.unlink(partialPath);
    }

    await commitStoredFile({
      transactionDirectory,
      metadataDirectory,
      recordId,
      sourcePath,
      destinationDirectory,
      expectedSize: metadata.totalBytes,
      sourceUrl: metadata.sourceUrl,
      etag: metadata.etag,
    });

    await removeMetadata(sourcePath);

    manifest = validateManifest(
      await loadFileManifest(metadataDirectory, recordId),
    );

    recoveredCount++;

    console.log("Recovered completed staging file:", fileName);
  }

  return recoveredCount;
}

async function downloadWithStaging(links, downloadDirectory, options = {}) {
  const {
    recordId,
    downloadRoot,
    metadataDirectory,
    transactionDirectory,
    signal,
    retries = 5,
    maxUrlRenewals = 2,
    onProgress,
  } = options;

  const sourceUrls = normalizeLinks(links);

  const directory = path.resolve(downloadDirectory);

  const stagingDirectory = await createStagingDirectory(downloadRoot, recordId);

  return withDownloadLock(
    stagingDirectory,

    async (operationSignal) => {
      await recoverStoredTransactions({
        transactionDirectory,
        metadataDirectory,
        recordId,
        stagingDirectory,
        destinationDirectory: directory,
      });
      await recoverCompletedStagingFiles({
        stagingDirectory,
        destinationDirectory: directory,
        metadataDirectory,
        transactionDirectory,
        recordId,
        sourceUrls,
      });
      let manifest = validateManifest(
        await loadFileManifest(metadataDirectory, recordId),
      );

      const results = [];

      let downloadedCount = 0;
      let skippedCount = 0;

      for (const sourceUrl of sourceUrls) {
        operationSignal.throwIfAborted();

        const existing = findCompletedFile(manifest, sourceUrl);

        if (existing) {
          const valid = await verifyCompletedFile(directory, existing);

          if (!valid) {
            throw new DownloadError("Previously completed file is invalid.", {
              code: "COMPLETED_FILE_INVALID",
            });
          }

          results.push({
            ...existing,
            filePath: path.join(directory, existing.fileName),
            skipped: true,
          });

          skippedCount++;
        } else {
          const result = await downloadCloudfam(sourceUrl, stagingDirectory, {
            signal: operationSignal,
            retries,
            maxUrlRenewals,
            retainMetadata: true,
          });

          const committed = await commitStoredFile({
            transactionDirectory,
            metadataDirectory,
            recordId,
            sourcePath: result.filePath,
            destinationDirectory: directory,
            expectedSize: result.size,
            sourceUrl,
            etag: result.etag,
          });

          await removeMetadata(result.filePath);

          manifest = validateManifest(
            await loadFileManifest(metadataDirectory, recordId),
          );

          results.push({
            ...committed,
            sourceUrl,
            etag: result.etag,
            skipped: false,
          });

          downloadedCount++;
        }

        await onProgress?.({
          totalFiles: sourceUrls.length,
          completedFiles: downloadedCount + skippedCount,
        });
      }

      operationSignal.throwIfAborted();

      return {
        status: "completed",
        directory,
        totalFiles: sourceUrls.length,
        downloadedCount,
        skippedCount,
        totalBytes: results.reduce((total, file) => total + file.size, 0),
        files: results,
      };
    },

    { signal },
  );
}

module.exports = {
  normalizeLinks,
  verifyCompletedFile,
  downloadMultipart,
  downloadWithStaging,
  recoverCompletedStagingFiles,
};
