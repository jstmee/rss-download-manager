const config = require("../config.json");

const { setTimeout: sleep } = require("node:timers/promises");

const { loadPosts, savePosts } = require("./storage.js");

const {
  getCloudfamLinks,
  getDownloadStatus,
  updateDownloadStatus,
  isAutomaticEligible,
} = require("./downloadStatus.js");

const { loadManifest } = require("./downloader/downloadManifest.js");

const fs = require("node:fs/promises");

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

  const post = posts.find((item) => item.uniqueId === uniqueId);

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

  createDownloadFolder(post);

  return post;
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
      attemptedLinks: [],
    });

    console.log("\nNo Cloudfam links. Deferred for manual processing.");

    return false;
  }

  downloadController = new AbortController();

  let directory = null;

  let completedFiles = 0;

  try {
    const {
      downloadMultipart,
    } = require("./downloader/multipartDownloader.js");

    directory = createDownloadFolder(post);

    updateDownloadStatus(post.uniqueId, {
      status: "downloading",
      totalFiles: links.length,
      failedFiles: 0,
      lastError: null,
      retryRequired: false,
      attemptedLinks: links,
      lastAttemptAt: new Date().toISOString(),
    });

    console.log("\nStarting automatic download...");

    const result = await downloadMultipart(links, directory, {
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
      failedFiles: 0,
      lastError: null,
      retryRequired: false,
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

    if (directory) {
      try {
        const manifest = await loadManifest(directory);

        const expectedLinks = new Set(links.map((link) => new URL(link).href));

        completedFiles = manifest.files.filter((file) =>
          expectedLinks.has(file.sourceUrl),
        ).length;

        const entries = await fs.readdir(directory, { withFileTypes: true });

        hasPartialFile = entries.some(
          (entry) => entry.isFile() && entry.name.endsWith(".part"),
        );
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

    updateDownloadStatus(post.uniqueId, {
      status: completedFiles > 0 || hasPartialFile ? "partial" : "failed",

      completedFiles,

      failedFiles: cancelled || completedFiles === links.length ? 0 : 1,

      lastError: errorCode,

      retryRequired: true,
    });

    console.log("\nAutomatic download stopped:", errorCode);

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
};
