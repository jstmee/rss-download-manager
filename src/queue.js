const config = require("../config.json");

const { setTimeout: sleep } = require("node:timers/promises");

const { loadPosts, savePosts } = require("./storage.js");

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

const { getPostAllLinks, classifyLinks } = require("./links.js");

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
  if (config.downloadMode !== "auto" || config.preferredHost !== "cloudfam") {
    return false;
  }

  const links = classifyLinks(getPostAllLinks(post)).supported.cloudfam ?? [];

  if (links.length === 0) {
    console.log("\nNo Cloudfam links. Deferred for manual processing.");
    return false;
  }

  downloadController = new AbortController();

  try {
    const {
      downloadMultipart,
    } = require("./downloader/multipartDownloader.js");

    console.log("\nStarting automatic download...");

    const directory = createDownloadFolder(post);

    const result = await downloadMultipart(links, directory, {
      signal: downloadController.signal,
    });

    if (!isRunning) {
      return false;
    }

    const latestPost = loadPosts().find(
      (item) => item.uniqueId === post.uniqueId,
    );

    if (!latestPost || latestPost.status !== "pending") {
      return true;
    }

    const latestLinks =
      classifyLinks(getPostAllLinks(latestPost)).supported.cloudfam ?? [];

    const downloadedLinks = new Set(
      result.files.map((file) => new URL(file.sourceUrl).href),
    );

    if (
      latestPost.folderName !== post.folderName ||
      latestLinks.some((link) => !downloadedLinks.has(new URL(link).href))
    ) {
      console.log("\nPost changed during downloading.");
      return false;
    }

    const inspection = inspectDownloadFolder(latestPost);

    if (!inspection.ready) {
      console.log("\nDownload folder verification failed.");
      return false;
    }

    const completion = safelyCompleteDownload(
      post.uniqueId,
      inspection,
      "automatic",
    );

    if (completion.action === "completed") {
      console.log("\nPost automatically completed.");
      return true;
    }

    return completion.action === "not-pending";
  } catch (error) {
    if (downloadController.signal.aborted) {
      return false;
    }

    if (error.name === "TimeoutError") {
      console.log("\nCloudfam did not initiate the download in time.");
    } else {
      console.log("\nAutomatic download failed:", error.code ?? error.name);
    }

    console.log("Switching to manual mode.");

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

      const nextPost = getNextPost(posts, skippedPosts);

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
        const automaticallyCompleted = await tryAutomaticDownload(post);

        if (!isRunning) {
          break;
        }

        if (!automaticallyCompleted) {
          skippedPosts.add(post.uniqueId);

          console.log("\nDeferred for manual processing later.");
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
