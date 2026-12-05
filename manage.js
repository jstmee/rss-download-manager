const { getStagingDirectory } = require("./src/staging.js");

const { loadFileManifest } = require("./src/fileManifest.js");


const { acquireLock, releaseLock } = require("./src/lock.js");

const { initializeStorage } = require("./src/storage.js");

const path = require("node:path");

const METADATA_DIRECTORY = path.resolve(
  __dirname,
  "data/manifests"
);
const config = require("./config.json");

const { loadManifest } = require("./src/downloader/downloadManifest.js");

const {
  createCLI,
  askConfirmation,
  askIgnoreReason,
  closeCLI,
} = require("./src/cli.js");

const {
  displayDownloadLinks,
  displayUnknownLinks,
} = require("./src/display.js");

const { classifyLinks, getPostAllLinks } = require("./src/links.js");

const {
  resolvePostId,
  findPost,
  completePost,
  restorePost,
  ignorePost,
  searchPosts,
  listPosts,
  getStats,
} = require("./src/postManager.js");

const {
  requestDownloadRetry,
  getDownloadStatus,
  summarizeDownloadStatuses,
  formatDownloadStatus,
  reconcileDownloadProgress,
  updateDownloadStatus,
} = require("./src/downloadStatus.js");

function displayHelp() {
  console.log(`
RSS Download Manager - Post Management

Usage:
    node manage.js <command> [argument]

Commands:

    complete <URL or ID>
        Mark a post as completed.

    restore <URL or ID>
        Restore a post to pending.

    retry <URL or ID>
        Request a retry for a failed or interrupted download.

    ignore <URL or ID>
        Ignore a specific post.

    info <URL or ID>
        Display saved post information.

    verify <URL or ID>
        Compare saved download records with files on disk.

    verify-save <URL or ID>
        Verify files and save verified byte counts.

    search <query>
        Search posts.

        list [status]
        List posts by status.

        Available statuses:
            all
            pending
            completed
            ignored
            not_started
            no_preferred_host
            downloading
            partial
            failed
            interrupted

    stats
        Display storage statistics.

    help
        Display available commands.

IMPORTANT:
Stop the main application before running
commands that modify posts.json.
`);
}

function displayPostList(posts) {
  if (posts.length === 0) {
    console.log("No matching posts found.");

    return;
  }

  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];

    console.log("\n" + (i + 1) + ".");

    console.log("Title:", post.title || "Untitled");

    console.log("ID:", post.uniqueId);

    console.log("Status:", post.status);

    if (post.status === "pending") {
      const download = getDownloadStatus(post);

      console.log("Download Status:", download.status);

      console.log(
        "Completed Files:",
        `${download.completedFiles}/${download.totalFiles}`,
      );

      console.log("Failed Files:", download.failedFiles);

      console.log("Last Error:", download.lastError ?? "None");
    }

    console.log("URL:", post.url);
  }

  console.log("\nTotal Results:", posts.length);
}

function displayPostInfo(post) {
  console.log("\n========== POST INFORMATION ==========");

  console.log("Title:", post.title || "Untitled");

  console.log("Unique ID:", post.uniqueId);

  console.log("Website:", post.website);

  console.log("Post ID:", post.postId);

  console.log("URL:", post.url);

  console.log("Status:", post.status);

  console.log("Published:", post.publishedAt);

  console.log("Discovered:", post.discoveredAt);

  console.log("Registered:", post.registeredAt ?? null);

  console.log("Completed:", post.completedAt);

  console.log("Completion Method:", post.completionMethod);

  console.log("Ignored At:", post.ignoredAt);

  console.log("Ignore Reason:", post.ignoreReason);

  console.log("Folder:", post.folderName);

  if (post.download || post.status === "pending") {
    console.log("\n---------- DOWNLOAD INFORMATION ----------");

    console.log(formatDownloadStatus(post));
  }

  const allLinks = getPostAllLinks(post);

  const classified = classifyLinks(allLinks);

  console.log("\n---------- SUPPORTED LINKS ----------");

  displayDownloadLinks(classified.supported);

  displayUnknownLinks(post);

  console.log("======================================");
}

function displayStats() {
  const stats = getStats();

  const downloadStats = summarizeDownloadStatuses(listPosts("all"));

  console.log("\n========== STORAGE STATISTICS ==========");

  console.log("Total Posts:", stats.total);

  console.log("Pending Posts:", stats.pending);

  console.log("Completed Posts:", stats.completed);

  console.log("Ignored Posts:", stats.ignored);

  console.log("Other Statuses:", stats.other);

  console.log("\nPending Download Breakdown:");

  console.log("Not Started:", downloadStats.not_started);

  console.log("No Preferred Host:", downloadStats.no_preferred_host);

  console.log("Downloading:", downloadStats.downloading);

  console.log("Partial:", downloadStats.partial);

  console.log("Failed:", downloadStats.failed);

  console.log("Interrupted:", downloadStats.interrupted);

  console.log("Unknown:", downloadStats.unknown);

  console.log("\nCompletion Methods:");

  console.log("Manual:", stats.completionMethods.manual);

  console.log("Automatic:", stats.completionMethods.automatic);

  console.log("Previous:", stats.completionMethods.previous);

  console.log("External:", stats.completionMethods.external);

  console.log("Other:", stats.completionMethods.other);

  console.log("\nIgnore Reasons:");

  console.log("Dead Links:", stats.ignoreReasons["dead-links"]);

  console.log("Not Interested:", stats.ignoreReasons["not-interested"]);

  console.log("Other:", stats.ignoreReasons.other);

  console.log("========================================");
}

async function handleComplete(rl, identifier) {
  const post = findPost(identifier);

  if (post) {
    console.log("Post found.");

    console.log("Title:", post.title || "Untitled");

    console.log("Current Status:", post.status);

    if (post.status === "completed") {
      console.log("Post is already completed.");

      return;
    }
  } else {
    if (!/^https?:\/\//i.test(identifier.trim())) {
      throw new Error("Provide the original URL to register an unknown post.");
    }

    console.log("Post not found in storage.");

    console.log("Unique ID:", resolvePostId(identifier));

    console.log("A new completion record will be created.");
  }

  const confirmed = await askConfirmation(rl, "Mark this post as completed?");

  if (!confirmed) {
    console.log("Operation cancelled.");

    return;
  }

  const result = completePost(identifier);

  if (result.action === "created") {
    console.log("New completion record created.");
  } else if (result.action === "updated") {
    console.log("Post successfully marked as completed.");
  } else {
    console.log("Post is already completed.");
  }
}

async function handleRestore(rl, identifier) {
  const post = findPost(identifier);

  if (!post) {
    throw new Error("Post not found.");
  }

  console.log("Title:", post.title || "Untitled");

  console.log("Current Status:", post.status);

  if (post.status === "pending") {
    console.log("Post is already pending.");

    return;
  }

  const confirmed = await askConfirmation(rl, "Restore this post to pending?");

  if (!confirmed) {
    console.log("Operation cancelled.");

    return;
  }

  restorePost(identifier);

  console.log("Post restored successfully.");
}

async function handleIgnore(rl, identifier) {
  const post = findPost(identifier);

  if (!post) {
    throw new Error("Post not found.");
  }

  console.log("Title:", post.title || "Untitled");

  console.log("Current Status:", post.status);

  if (post.status === "completed") {
    throw new Error("Restore the completed post before ignoring it.");
  }

  if (post.status === "ignored") {
    console.log("Post is already ignored.");

    return;
  }

  const reason = await askIgnoreReason(rl);

  if (reason === null) {
    console.log("Operation cancelled.");

    return;
  }

  const confirmed = await askConfirmation(rl, "Ignore this post?");

  if (!confirmed) {
    console.log("Operation cancelled.");

    return;
  }

  ignorePost(identifier, reason);

  console.log("Post ignored successfully.");
}

async function main() {
  async function handleVerify(identifier, saveProgress = false) {
    const post = findPost(identifier);

    if (!post) {
      throw new Error("Post not found.");
    }

    if (!post.folderName) {
      throw new Error("No folder assigned to this post.");
    }

    const root = path.resolve(config.downloadDirectory);

    const directory = path.resolve(root, post.folderName);

    const relative = path.relative(root, directory);

    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new Error("Invalid folder path.");
    }

    const usesStaging = post.storageLayout === "staging-v1";

    const manifest = usesStaging
      ? await loadFileManifest(METADATA_DIRECTORY, post.uniqueId)
      : await loadManifest(directory);

    const partialDirectory = usesStaging
      ? getStagingDirectory(root, post.uniqueId)
      : directory;

    const progress = await reconcileDownloadProgress(
      directory,
      manifest.files,
      partialDirectory,
    );

    console.log("Storage layout:", usesStaging ? "staging-v1" : "legacy");

    console.log("\n========== FILE VERIFICATION ==========");

    console.log(
      "Saved completed files:",
      getDownloadStatus(post).completedFiles,
    );

    console.log("Verified completed files:", progress.completedFiles);

    console.log("Completed bytes:", progress.completedBytes);

    console.log("Partial files:", progress.partialFiles);

    console.log("Partial bytes:", progress.partialBytes);

    console.log("Missing files:", progress.missingFiles);

    console.log("Invalid files:", progress.invalidFiles);

    console.log("Empty partial files:", progress.emptyPartialFiles);

    console.log(
      "Unverifiable partial files:",
      progress.unverifiablePartialFiles,
    );

    console.log("Verified at:", progress.lastVerifiedAt);
    if (saveProgress) {
      if (post.status !== "pending") {
        throw new Error("Only pending records can be updated.");
      }

      if (
        progress.missingFiles > 0 ||
        progress.invalidFiles > 0 ||
        progress.unverifiablePartialFiles > 0
      ) {
        throw new Error(
          "Verification found inconsistencies. Saved progress was not changed.",
        );
      }

      updateDownloadStatus(post.uniqueId, {
        completedBytes: progress.completedBytes,
        partialFiles: progress.partialFiles,
        partialBytes: progress.partialBytes,
        lastVerifiedAt: progress.lastVerifiedAt,
      });

      console.log("\nVerified byte counts saved successfully.");
    }

    console.log("=======================================");
  }
  initializeStorage();

  const command = process.argv[2]?.toLowerCase() ?? "help";

  const argument = process.argv.slice(3).join(" ").trim();

  let rl = null;

  try {
    switch (command) {
      case "complete":
        if (!argument) {
          throw new Error("Provide a post URL or unique ID.");
        }

        rl = createCLI();

        await handleComplete(rl, argument);

        break;

      case "restore":
        if (!argument) {
          throw new Error("Provide a post URL or unique ID.");
        }

        rl = createCLI();

        await handleRestore(rl, argument);

        break;

      case "ignore":
        if (!argument) {
          throw new Error("Provide a post URL or unique ID.");
        }

        rl = createCLI();

        await handleIgnore(rl, argument);

        break;

      case "retry": {
        if (!argument) {
          throw new Error("Provide a post URL or unique ID.");
        }

        const post = findPost(argument);

        if (!post) {
          throw new Error("Post not found.");
        }

        requestDownloadRetry(post.uniqueId);

        console.log("Retry requested successfully.");

        break;
      }

      case "verify":
      case "verify-save": {
        if (!argument) {
          throw new Error("Provide a post URL or unique ID.");
        }

        await handleVerify(argument, command === "verify-save");

        break;
      }
      case "info": {
        if (!argument) {
          throw new Error("Provide a post URL or unique ID.");
        }

        const post = findPost(argument);

        if (!post) {
          throw new Error("Post not found.");
        }

        displayPostInfo(post);

        break;
      }

      case "search":
        if (!argument) {
          throw new Error("Provide a search query.");
        }

        displayPostList(searchPosts(argument));

        break;

      case "list": {
        const status = argument.toLowerCase() || "all";

        const downloadStatuses = [
          "not_started",
          "no_preferred_host",
          "downloading",
          "partial",
          "failed",
          "interrupted",
        ];

        if (downloadStatuses.includes(status)) {
          const posts = listPosts("pending").filter(
            (post) => getDownloadStatus(post).status === status,
          );

          displayPostList(posts);
        } else {
          displayPostList(listPosts(status));
        }

        break;
      }

      case "stats":
        displayStats();

        break;

      case "help":
        displayHelp();

        break;

      default:
        throw new Error("Unknown command. Use help.");
    }
  } finally {
    if (rl) {
      closeCLI(rl);
    }
  }
}

async function runManagement() {
  acquireLock("post-management");

  try {
    await main();
  } finally {
    releaseLock();
  }
}

runManagement().catch((error) => {
  console.error("Error:", error.message);

  process.exitCode = 1;
});
