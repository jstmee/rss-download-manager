const { displayUnknownLinks } = require("./display.js");

const { getPostAllLinks, classifyLinks } = require("./links.js");

const { loadPosts, savePosts } = require("./storage.js");

const { inspectDownloadFolder, openDownloadFolder } = require("./folders.js");

const { askConfirmation, askIgnoreReason } = require("./cli.js");

// Permanently mark a post as completed

function markPostCompleted(uniqueId, method) {
  const posts = loadPosts();

  const post = posts.find((item) => item.uniqueId === uniqueId);

  if (!post) {
    throw new Error("Post not found in storage");
  }

  if (post.status === "completed") {
    return false;
  }

  post.status = "completed";

  post.completedAt = new Date().toISOString();

  post.completionMethod = method;

  savePosts(posts);

  return true;
}

function safelyCompleteDownload(
  uniqueId,
  initialInspection,
  method = "manual",
) {
  const posts = loadPosts();

  const post = posts.find((item) => item.uniqueId === uniqueId);

  if (!post) {
    throw new Error("Post not found in storage");
  }

  if (post.status !== "pending") {
    return {
      action: "not-pending",
    };
  }

  if (!post.folderName) {
    return {
      action: "no-folder",
    };
  }

  if (!initialInspection?.ready) {
    return {
      action: "invalid-initial-inspection",
    };
  }

  const inspection = inspectDownloadFolder(post);

  if (!inspection.exists) {
    return {
      action: "folder-missing",
      inspection,
    };
  }

  if (!inspection.ready) {
    return {
      action: "folder-not-ready",
      inspection,
    };
  }

  const currentFiles = new Set(inspection.completedFiles);

  const missingFiles = initialInspection.completedFiles.filter(
    (file) => !currentFiles.has(file),
  );

  if (missingFiles.length > 0) {
    return {
      action: "files-missing",
      missingFiles,
      inspection,
    };
  }

  post.status = "completed";

  post.completedAt = new Date().toISOString();

  post.completionMethod = method;

  if (method === "automatic" && post.download) {
    post.download = {
      ...post.download,
      status: "completed",
      completedFiles: post.download.totalFiles,
      failedFiles: 0,
      lastError: null,
      retryRequired: false,
      retryMode: null,
      nextRetryAt: null,
      automaticRetryCount: 0,
    };
  }

  post.ignoredAt = null;

  post.ignoreReason = null;

  savePosts(posts);

  return {
    action: "completed",
    inspection,
  };
}

function getNewSupportedLinks(displayedPost, latestPost) {
  const displayedLinks = new Set(getPostAllLinks(displayedPost));

  const latestLinks = getPostAllLinks(latestPost);

  const newLinks = latestLinks.filter((link) => !displayedLinks.has(link));

  const classified = classifyLinks(newLinks);

  return Object.values(classified.supported).flat();
}

function markPostIgnored(uniqueId, reason) {
  const validReasons = new Set(["dead-links", "not-interested", "other"]);

  if (!validReasons.has(reason)) {
    throw new Error("Invalid ignore reason");
  }

  const posts = loadPosts();

  const post = posts.find((item) => item.uniqueId === uniqueId);

  if (!post) {
    throw new Error("Post not found in storage");
  }

  if (post.status !== "pending") {
    return false;
  }

  post.status = "ignored";

  post.ignoredAt = new Date().toISOString();

  post.ignoreReason = reason;

  savePosts(posts);

  return true;
}

function safelyIgnorePost(displayedPost, reason) {
  const validReasons = new Set(["dead-links", "not-interested", "other"]);

  if (!validReasons.has(reason)) {
    throw new Error("Invalid ignore reason");
  }

  const posts = loadPosts();

  const latestPost = posts.find(
    (post) => post.uniqueId === displayedPost.uniqueId,
  );

  if (!latestPost) {
    throw new Error("Post not found in storage");
  }

  if (latestPost.status !== "pending") {
    return {
      action: "not-pending",
      newLinks: [],
    };
  }

  if (reason === "dead-links") {
    const newLinks = getNewSupportedLinks(displayedPost, latestPost);

    if (newLinks.length > 0) {
      return {
        action: "new-links",
        newLinks,
      };
    }
  }

  latestPost.status = "ignored";

  latestPost.ignoredAt = new Date().toISOString();

  latestPost.ignoreReason = reason;

  savePosts(posts);

  return {
    action: "ignored",
    newLinks: [],
  };
}

async function handleIgnore(rl, post) {
  const reason = await askIgnoreReason(rl);

  if (reason === null) {
    console.log("Ignore operation cancelled.");

    return "stay";
  }

  const confirmed = await askConfirmation(
    rl,
    "Do you want to ignore this post?",
  );

  if (!confirmed) {
    console.log("Ignore operation cancelled.");

    return "stay";
  }

  const result = safelyIgnorePost(post, reason);

  if (result.action === "new-links") {
    console.log("\nNew download links were discovered.");

    console.log("Ignore operation cancelled.");

    console.log("\nNew links:");

    for (const link of result.newLinks) {
      console.log("- " + link);
    }

    console.log("\nRefreshing the current post...");

    return "refresh";
  }

  if (result.action === "not-pending") {
    console.log("Post is no longer pending.");

    return "next";
  }

  console.log("Post marked as ignored.");

  console.log("Reason:", reason);

  return "next";
}

function displayInspectionProblems(inspection) {
  for (const entry of inspection.unsafeEntries ?? []) {
    console.log("Unsafe entry: " + entry);
  }

  for (const error of inspection.errors ?? []) {
    console.log("Inspection error: " + error);
  }
}

// Command D

async function handleDownloaded(rl, post) {
  if (!post.folderName) {
    console.log("No download folder assigned.");

    return "stay";
  }

  const inspection = inspectDownloadFolder(post);

  displayInspectionProblems(inspection);

  if (!inspection.exists) {
    console.log("Download folder does not exist.");

    return "stay";
  }

  console.log("\nDownload Folder Inspection");

  console.log("Total Files:", inspection.totalFiles);

  console.log("Completed Files:", inspection.completedFiles.length);

  console.log("Incomplete Files:", inspection.incompleteFiles.length);

  if (inspection.incompleteFiles.length > 0) {
    console.log("\nIncomplete files detected:");

    for (const file of inspection.incompleteFiles) {
      console.log("- " + file);
    }
  }

  if (!inspection.ready) {
    console.log("\nDownload folder is not ready.");

    return "stay";
  }

  const confirmed = await askConfirmation(
    rl,
    "Have you downloaded all required files?",
  );

  if (!confirmed) {
    console.log("Completion cancelled.");

    return "stay";
  }

  // FINAL DOWNLOAD VERIFICATION

  console.log("\nPerforming final folder inspection...");

  const result = safelyCompleteDownload(post.uniqueId, inspection);

  if (result.inspection) {
    displayInspectionProblems(result.inspection);
  }

  switch (result.action) {
    case "completed":
      console.log("Final inspection passed.");

      console.log("Post marked as downloaded.");

      return "next";

    case "not-pending":
      console.log("Post is no longer pending.");

      return "next";

    case "no-folder":
      console.log("Download folder is no longer assigned.");

      break;

    case "folder-missing":
      console.log("Download folder no longer exists.");

      break;

    case "folder-not-ready":
      console.log("Download folder is no longer ready.");

      for (const file of result.inspection.incompleteFiles) {
        console.log("Incomplete: " + file);
      }

      break;

    case "files-missing":
      console.log("Previously inspected files are missing:");

      for (const file of result.missingFiles) {
        console.log("- " + file);
      }

      break;

    case "invalid-initial-inspection":
      console.log("Initial inspection was invalid.");

      break;

    default:
      throw new Error("Unexpected completion result");
  }

  console.log("\nCompletion cancelled.");

  console.log("Post remains pending.");

  return "stay";
}

// Command A

async function handleAlreadyDownloaded(rl, post) {
  const confirmed = await askConfirmation(
    rl,
    "Have you already downloaded this post?",
  );

  if (!confirmed) {
    console.log("Completion cancelled.");

    return "stay";
  }

  const updated = markPostCompleted(post.uniqueId, "previous");

  if (updated) {
    console.log("Post marked as previously downloaded.");
  } else {
    console.log("Post was already completed.");
  }

  return "next";
}

// Command S

function handleSkip(post, skippedPosts) {
  skippedPosts.add(post.uniqueId);

  console.log("Post skipped for the current session.");

  return "next";
}

// Command F

function handleOpenFolder(post) {
  if (!post.folderName) {
    console.log("No download folder assigned.");

    return "stay";
  }

  try {
    openDownloadFolder(post);

    console.log("Opening download folder...");
  } catch (error) {
    console.log("Cannot open download folder:", error.message);
  }

  return "stay";
}

function handleShowLinks(post) {
  const posts = loadPosts();

  const latestPost = posts.find((item) => item.uniqueId === post.uniqueId);

  displayUnknownLinks(latestPost ?? post);

  return "stay";
}

// Central command handler

async function handleCommand(rl, command, post, skippedPosts) {
  switch (command) {
    case "D":
      return await handleDownloaded(rl, post);

    case "A":
      return await handleAlreadyDownloaded(rl, post);

    case "S":
      return handleSkip(post, skippedPosts);

    case "I":
      return await handleIgnore(rl, post);

    case "L":
      return handleShowLinks(post);

    case "F":
      return handleOpenFolder(post);

    case "Q":
      console.log("Quit requested.");

      return "quit";

    default:
      console.log("Unknown command.");

      return "stay";
  }
}

// Export public functions

module.exports = {
  handleCommand,
  markPostCompleted,
  markPostIgnored,
  getNewSupportedLinks,
  safelyIgnorePost,
  safelyCompleteDownload,
};
