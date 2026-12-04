const config = require("../config.json");

const { setTimeout: sleep } = require("node:timers/promises");

const { loadPosts, savePosts } = require("./storage.js");

const {
  getCloudfamLinks,
  getDownloadStatus,
  updateDownloadStatus,
  isAutomaticEligible,
  createRetrySchedule,
  reconcileDownloadProgress,
} = require("./downloadStatus.js");

const { loadManifest } = require("./downloader/downloadManifest.js");

const fs = require("node:fs/promises");
const path = require("node:path");
const { getStagingDirectory } = require("./staging.js");
const { loadFileManifest } = require("./fileManifest.js");
const METADATA_DIRECTORY = path.resolve(__dirname, "../data/manifests");
const TRANSACTION_DIRECTORY = path.resolve(__dirname, "../data/transactions");

const {
  assignFolderName,
  createDownloadFolder,
  inspectDownloadFolder,
} = require("./folders.js");

const {
  displayQueueStats,
  displayPost,
  displayCommands,
} = require("./display.js");

const { askCommand } = require("./cli.js");

const { handleCommand, safelyCompleteDownload } = require("./commands.js");

const EMPTY_QUEUE_WAIT_MS = 5000;

let isRunning = false;

let sleepController = null;

let downloadController = null;

// Determine sorting timestamp

function getPostTimestamp(post) {
  const dates = [post.publishedAt, post.discoveredAt];

  for (const value of dates) {
    if (!value) {
      continue;
    }

    const timestamp = Date.parse(value);

    if (Number.isFinite(timestamp)) {
      return timestamp;
    }
  }

  return Number.MAX_SAFE_INTEGER;
}

// Generate the pending queue

function getPendingPosts(posts, skippedPosts) {
  const pendingPosts = posts.filter((post) => {
    return post.status === "pending" && !skippedPosts.has(post.uniqueId);
  });

  pendingPosts.sort((a, b) => {
    const timeA = getPostTimestamp(a);

    const timeB = getPostTimestamp(b);

    if (timeA !== timeB) {
      return timeA - timeB;
    }

    return a.uniqueId.localeCompare(b.uniqueId);
  });

  return pendingPosts;
}

// Select the oldest eligible post

function getNextPost(posts, skippedPosts) {
  const pendingPosts = getPendingPosts(posts, skippedPosts);

  return pendingPosts[0] ?? null;
}

// Prepare a post for downloading

function preparePost(uniqueId) {
  const posts = loadPosts();

  const post = posts.find(
    (item) => item.uniqueId === uniqueId
  );

  if (!post) {
    throw new Error("Post not found in storage");
  }

  if (post.status !== "pending") {
    return null;
  }

  if (!post.folderName) {
    post.folderName = assignFolderName(post, posts);

    savePosts(posts);
  }

  return post;
}


async function recoverStartupDownloads() {
  const {
    recoverStoredTransactions,
  } = require("./storageTransaction.js");

  const {
    recoverCompletedStagingFiles,
  } = require("./downloader/multipartDownloader.js");

  const {
    withDownloadLock,
  } = require("./downloader/downloadLock.js");

  const posts = loadPosts();

  const downloadRoot = path.resolve(
    config.downloadDirectory
  );

  const summary = {
    checked: 0,
    recovered: 0,
    completed: 0,
    failed: 0,
  };

  for (const post of posts) {
    if (
      post.status !== "pending" ||
      post.storageLayout !== "staging-v1" ||
      !post.folderName
    ) {
      continue;
    }

    summary.checked++;

    try {
      const directory = path.resolve(
        downloadRoot,
        post.folderName
      );

      if (path.dirname(directory) !== downloadRoot) {
        throw new Error("Invalid download folder.");
      }

      const stagingDirectory = getStagingDirectory(
        downloadRoot,
        post.uniqueId
      );

      const sourceUrls = getCloudfamLinks(post);

      if (sourceUrls.length === 0) {
        continue;
      }

      let stagingExists = true;

      try {
        const stats = await fs.lstat(stagingDirectory);

        if (!stats.isDirectory()) {
          throw new Error("Invalid staging directory.");
        }
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }

        stagingExists = false;
      }

      const recoveryOptions = {
        transactionDirectory: TRANSACTION_DIRECTORY,
        metadataDirectory: METADATA_DIRECTORY,
        recordId: post.uniqueId,
        stagingDirectory,
        destinationDirectory: directory,
      };

      if (stagingExists) {
        await withDownloadLock(
          stagingDirectory,
          async (signal) => {
            signal.throwIfAborted();

            await recoverStoredTransactions(
              recoveryOptions
            );

            await recoverCompletedStagingFiles({
              ...recoveryOptions,
              sourceUrls,
            });

            signal.throwIfAborted();
          }
        );
      } else {
        await recoverStoredTransactions(
          recoveryOptions
        );
      }

      const manifest = await loadFileManifest(
        METADATA_DIRECTORY,
        post.uniqueId
      );

      const expectedLinks = new Set(sourceUrls);

      const records = manifest.files.filter(
        (file) =>
          expectedLinks.has(file.sourceUrl) &&
          file.status === "completed"
      );

      const progress = await reconcileDownloadProgress(
        directory,
        records,
        stagingDirectory
      );

      if (
        progress.missingFiles > 0 ||
        progress.invalidFiles > 0 ||
        progress.unverifiablePartialFiles > 0
      ) {
        throw new Error(
          "Stored download files require inspection."
        );
      }

      updateDownloadStatus(post.uniqueId, {
        totalFiles: sourceUrls.length,
        completedFiles: progress.completedFiles,
        completedBytes: progress.completedBytes,
        partialFiles: progress.partialFiles,
        partialBytes: progress.partialBytes,
        lastVerifiedAt: progress.lastVerifiedAt,
      });

      summary.recovered++;

      const completedLinks = new Set(
        records.map((file) => file.sourceUrl)
      );

      const allCompleted = sourceUrls.every(
        (url) => completedLinks.has(url)
      );

      if (
        allCompleted &&
        progress.completedFiles === sourceUrls.length &&
        progress.partialFiles === 0 &&
        progress.emptyPartialFiles === 0
      ) {
        const latestPost = loadPosts().find(
          (item) => item.uniqueId === post.uniqueId
        );

        if (!latestPost || latestPost.status !== "pending") {
          continue;
        }

        const inspection = await inspectDownloadFolder(
          latestPost
        );

        if (inspection.ready) {
          await safelyCompleteDownload(
            post.uniqueId,
            inspection,
            "automatic"
          );

          const savedPost = loadPosts().find(
            (item) => item.uniqueId === post.uniqueId
          );

          if (savedPost?.status === "completed") {
            summary.completed++;
          }
        }
      }
    } catch (error) {
      summary.failed++;

      updateDownloadStatus(post.uniqueId, {
        status: "failed",
        lastError: "STARTUP_RECOVERY_FAILED",
        retryRequired: true,
        retryMode: "manual",
        nextRetryAt: null,
      });

      console.error(
        "Startup recovery failed:",
        post.uniqueId,
        error.code ?? error.name
      );
    }
  }

  return summary;
}

async function selectStorageLayout(post, directory) {
  if (["legacy", "staging-v1"].includes(post.storageLayout)) {
    return post.storageLayout;
  }
  let layout;
  try {
    const stats = await fs.lstat(directory);
    if (!stats.isDirectory()) throw new Error("Invalid download directory");
    layout = "legacy";
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    layout = "staging-v1";
  }
  const posts = loadPosts();
  const current = posts.find(item => item.uniqueId === post.uniqueId);
  if (!current || current.status !== "pending") {
    throw new Error("Post no longer pending");
  }
  current.storageLayout = layout;
  savePosts(posts);
  return layout;
}

async function tryAutomaticDownload(post) {
  const links = getCloudfamLinks(post);

  if (links.length === 0) {
    updateDownloadStatus(post.uniqueId, {
      status: "no_preferred_host",
      totalFiles: 0,
      completedFiles: 0,
      failedFiles: 0,
      lastError: null,
      retryRequired: false,
      retryMode: null,
      nextRetryAt: null,
      attemptedLinks: [],
    });

    console.log("\nNo Cloudfam links. Deferred for manual processing.");

    return false;
  }

  downloadController = new AbortController();

  let directory = null;
  let storageLayout = null;
  let partialDirectory = null;

  let completedFiles = 0;

  try {
    const {
      downloadMultipart,
      downloadWithStaging,
    } = require("./downloader/multipartDownloader.js");

    const downloadRoot = path.resolve(config.downloadDirectory);
    directory = path.resolve(downloadRoot, post.folderName);
    if (path.dirname(directory) !== downloadRoot) {
      throw new Error("Invalid download folder path");
    }
    storageLayout = await selectStorageLayout(post, directory);
    partialDirectory = storageLayout === "staging-v1"
      ? getStagingDirectory(downloadRoot, post.uniqueId)
      : directory;
    const downloader = storageLayout === "staging-v1"
      ? downloadWithStaging : downloadMultipart;

    updateDownloadStatus(post.uniqueId, {
      status: "downloading",
      totalFiles: links.length,
      failedFiles: 0,
      lastError: null,
      retryRequired: false,
      retryMode: null,
      nextRetryAt: null,
      attemptedLinks: links,
      lastAttemptAt: new Date().toISOString(),
    });

    console.log("\nStarting automatic download...");

    const result = await downloader(links, directory, {
      recordId: post.uniqueId,
      downloadRoot,
      metadataDirectory: METADATA_DIRECTORY,
      transactionDirectory: TRANSACTION_DIRECTORY,
      signal: downloadController.signal,

      onProgress(progress) {
        completedFiles = progress.completedFiles;

        updateDownloadStatus(post.uniqueId, {
          status: "downloading",
          totalFiles: progress.totalFiles,
          completedFiles,
        });
      },
    });

    const latestPost = loadPosts().find(
      (item) => item.uniqueId === post.uniqueId,
    );

    if (!latestPost || latestPost.status !== "pending") {
      return true;
    }

    const latestLinks = getCloudfamLinks(latestPost);

    const downloadedLinks = new Set(result.files.map((file) => file.sourceUrl));

    if (
      latestPost.folderName !== post.folderName ||
      latestLinks.some((link) => !downloadedLinks.has(new URL(link).href))
    ) {
      updateDownloadStatus(post.uniqueId, {
        status: "partial",
        completedFiles,
        retryRequired: true,
        lastError: "POST_CHANGED",
      });

      return false;
    }

    const inspection = inspectDownloadFolder(latestPost);

    if (!inspection.ready) {
      throw new Error("FOLDER_VERIFICATION_FAILED");
    }

    updateDownloadStatus(post.uniqueId, {
      status: "downloading",
      completedFiles: links.length,
      completedBytes: result.totalBytes,
      partialFiles: 0,
      partialBytes: 0,
      failedFiles: 0,
      lastError: null,
      retryRequired: false,
      retryMode: null,
      nextRetryAt: null,
    });

    const completion = safelyCompleteDownload(
      post.uniqueId,
      inspection,
      "automatic",
    );

    if (completion.action === "completed") {
      console.log("\nPost automatically completed.");

      return true;
    }

    if (completion.action === "not-pending") {
      return true;
    }

    throw new Error("POST_COMPLETION_FAILED");
  } catch (error) {
    let hasPartialFile = false;

    let reconciled = {};

    if (directory && storageLayout) {
      try {
        const manifest = storageLayout === "staging-v1"
          ? await loadFileManifest(METADATA_DIRECTORY, post.uniqueId)
          : await loadManifest(directory);
        const expectedLinks = new Set(links.map(link => new URL(link).href));
        const records = manifest.files.filter(file => expectedLinks.has(file.sourceUrl));
        const progress = await reconcileDownloadProgress(directory, records, partialDirectory);
        completedFiles = progress.completedFiles;
        hasPartialFile = progress.partialFiles > 0 || progress.emptyPartialFiles > 0 || progress.unverifiablePartialFiles > 0;
        reconciled = {
          partialFiles: progress.partialFiles,
          partialBytes: progress.partialBytes,
          completedBytes: progress.completedBytes,
          lastVerifiedAt: progress.lastVerifiedAt,
        };
      } catch {
        console.log("Unable to reconcile download progress.");
      }
    }

    const cancelled = downloadController.signal.aborted;

    const errorCode = cancelled
      ? "DOWNLOAD_CANCELLED"
      : error.name === "TimeoutError"
        ? "DOWNLOAD_TIMEOUT"
        : (error.code ?? "DOWNLOAD_FAILED");

    const latestPost = loadPosts().find(
      (item) => item.uniqueId === post.uniqueId,
    );

    const previousDownload = getDownloadStatus(latestPost ?? post);

    const retrySchedule = cancelled
      ? {
          retryRequired: true,
          retryMode: "automatic",
          nextRetryAt: null,
          automaticRetryCount: previousDownload.automaticRetryCount,
        }
      : createRetrySchedule(
          {
            code: errorCode,
            cause: error.cause,
            retryAfterMs: error.retryAfterMs,
          },
          previousDownload.automaticRetryCount,
        );

    updateDownloadStatus(post.uniqueId, {
      status: completedFiles > 0 || hasPartialFile ? "partial" : "failed",

      completedFiles,

      failedFiles: cancelled || completedFiles === links.length ? 0 : 1,

      lastError: errorCode,

      ...reconciled,
      ...retrySchedule,
    });

    console.log("\nAutomatic download stopped:", errorCode);

    if (retrySchedule.retryMode === "automatic") {
      if (retrySchedule.nextRetryAt) {
        console.log(
          "Next automatic retry:",
          new Date(retrySchedule.nextRetryAt).toLocaleString(),
        );
      } else {
        console.log("Download will resume after restarting.");
      }
    } else {
      console.log("Manual retry required.");
    }

    return false;
  } finally {
    downloadController = null;
  }
}

// Process commands for one post

async function processPost(rl, post, skippedPosts) {
  displayPost(post);

  while (isRunning) {
    displayCommands();

    const command = await askCommand(rl);

    if (!isRunning) {
      return "quit";
    }

    const action = await handleCommand(rl, command, post, skippedPosts);

    if (action === "next") {
      return "next";
    }

    if (action === "quit") {
      return "quit";
    }

    if (action === "refresh") {
      const latestPost = loadPosts().find(
        (item) => item.uniqueId === post.uniqueId,
      );

      if (!latestPost || latestPost.status !== "pending") {
        return "next";
      }

      post = latestPost;

      console.log("\nPost information refreshed.");

      displayPost(post);
    }
  }

  return "quit";
}

// Request queue shutdown

function stopQueue() {
  isRunning = false;

  sleepController?.abort();

  downloadController?.abort();
}

// Main queue processing loop

async function startQueue(rl) {
  if (isRunning) {
    return;
  }

  if (config.processingOrder !== "oldest") {
    throw new Error("Unsupported processing order");
  }

  if (config.emptyQueueBehavior !== "wait") {
    throw new Error("Unsupported empty queue behavior");
  }

  if (config.skippedPostsBehavior !== "skip-session") {
    throw new Error("Unsupported skipped posts behavior");
  }

  isRunning = true;

  const skippedPosts = new Set();

  let waitingMessageShown = false;

  console.log(
    "\nDownload queue started. Mode:",
    config.downloadMode ?? "manual",
  );

  try {
    while (isRunning) {
      const posts = loadPosts();

      const eligiblePosts =
        config.downloadMode === "auto"
          ? posts.filter(isAutomaticEligible)
          : posts;

      const nextPost = getNextPost(
        eligiblePosts,
        config.downloadMode === "auto" ? new Set() : skippedPosts,
      );

      if (!nextPost) {
        if (!waitingMessageShown) {
          console.log("\nNo eligible pending posts.");

          console.log("Waiting for new posts...");

          console.log("Press Ctrl+C to stop.");

          waitingMessageShown = true;
        }

        sleepController = new AbortController();

        try {
          await sleep(EMPTY_QUEUE_WAIT_MS, undefined, {
            signal: sleepController.signal,
          });
        } catch (error) {
          if (error.name !== "AbortError") {
            throw error;
          }
        } finally {
          sleepController = null;
        }

        continue;
      }

      waitingMessageShown = false;

      const post = preparePost(nextPost.uniqueId);

      if (!post) {
        continue;
      }

      displayQueueStats(loadPosts());

      console.log("Skipped This Session:", skippedPosts.size);
      if (config.downloadMode === "auto") {
        await tryAutomaticDownload(post);

        if (!isRunning) {
          break;
        }

        continue;
      }
      const action = await processPost(rl, post, skippedPosts);

      if (action === "quit") {
        stopQueue();

        break;
      }
    }
  } finally {
    isRunning = false;

    console.log("\nDownload queue stopped.");
  }
}

// Export public functions

module.exports = {
  getPendingPosts,
  getNextPost,
  preparePost,
  startQueue,
  stopQueue,
  recoverStartupDownloads,
};
