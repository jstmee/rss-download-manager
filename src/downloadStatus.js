const { loadPosts, savePosts } = require("./storage.js");

const { classifyLinks, getPostAllLinks } = require("./links.js");

function getCloudfamLinks(post) {
  const links = classifyLinks(getPostAllLinks(post)).supported.cloudfam ?? [];

  return [...new Set(links)];
}

const fs = require("node:fs/promises");
const path = require("node:path");

function getDownloadStatus(post) {
  return {
    status: "not_started",
    host: "cloudfam",
    totalFiles: 0,
    completedFiles: 0,
    failedFiles: 0,
    lastError: null,
    retryRequired: false,
    retryMode: null,
    nextRetryAt: null,
    automaticRetryCount: 0,
    attemptedLinks: [],
    lastAttemptAt: null,
    lastInterruptedAt: null,
    lastRetryRequestedAt: null,
    partialFiles: 0,
    partialBytes: 0,
    completedBytes: 0,
    lastVerifiedAt: null,
    ...post.download,
  };
}

function updateDownloadStatus(uniqueId, changes) {
  const posts = loadPosts();

  const post = posts.find((item) => item.uniqueId === uniqueId);

  if (!post || post.status !== "pending") {
    return null;
  }

  post.download = {
    ...getDownloadStatus(post),
    ...changes,
  };

  savePosts(posts);

  return post.download;
}

function hasNewCloudfamLinks(post) {
  const previousLinks = new Set(getDownloadStatus(post).attemptedLinks);

  return getCloudfamLinks(post).some((link) => !previousLinks.has(link));
}

const AUTOMATIC_RETRY_DELAY_MS = 5 * 60 * 1000;

const TEMPORARY_ERROR_CODES = new Set([
  "NETWORK_ERROR",
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTUNREACH",
  "EHOSTDOWN",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
  "REQUEST_TIMEOUT",
  "SERVER_ERROR",
  "RATE_LIMITED",
  "SIGNED_URL_REJECTED",
  "DOWNLOAD_CANCELLED",
  "PROCESS_INTERRUPTED",
  "DOWNLOAD_FOLDER_LOCKED",
]);

function isTemporaryDownloadError(error) {
  const visited = new Set();

  let current = error;

  while (current && typeof current === "object") {
    if (visited.has(current)) {
      break;
    }

    visited.add(current);

    if (TEMPORARY_ERROR_CODES.has(current.code)) {
      return true;
    }

    current = current.cause;
  }

  return false;
}

function createRetrySchedule(error, previousCount = 0) {
  const automatic = isTemporaryDownloadError(error);

  if (!automatic) {
    return {
      retryRequired: true,
      retryMode: "manual",
      nextRetryAt: null,
      automaticRetryCount: previousCount,
    };
  }

  const serverDelay =
    Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0
      ? error.retryAfterMs
      : 0;

  const delay = Math.max(AUTOMATIC_RETRY_DELAY_MS, serverDelay);

  return {
    retryRequired: true,
    retryMode: "automatic",
    nextRetryAt: new Date(Date.now() + delay).toISOString(),
    automaticRetryCount: previousCount + 1,
  };
}

function isAutomaticEligible(post) {
  if (post.status !== "pending") {
    return false;
  }

  const download = getDownloadStatus(post);

  if (hasNewCloudfamLinks(post)) {
    return true;
  }

  if (download.retryRequired) {
    if (download.retryMode !== "automatic") {
      return false;
    }

    if (!download.nextRetryAt) {
      return true;
    }

    const retryTime = Date.parse(download.nextRetryAt);

    return Number.isFinite(retryTime) && Date.now() >= retryTime;
  }

  return download.status === "not_started";
}

function recoverInterruptedDownloads() {
  const posts = loadPosts();

  let recoveredCount = 0;

  for (const post of posts) {
    if (post.status !== "pending") {
      continue;
    }

    const download = getDownloadStatus(post);

    if (download.status !== "downloading") {
      continue;
    }

    post.download = {
      ...download,
      status: "interrupted",
      retryRequired: true,
      retryMode: "automatic",
      nextRetryAt: null,
      lastError: "PROCESS_INTERRUPTED",
      lastInterruptedAt: new Date().toISOString(),
    };

    recoveredCount++;
  }

  if (recoveredCount > 0) {
    savePosts(posts);
  }

  return recoveredCount;
}

function requestDownloadRetry(uniqueId) {
  const posts = loadPosts();

  const post = posts.find((item) => item.uniqueId === uniqueId);

  if (!post) {
    throw new Error("Post not found.");
  }

  if (post.status !== "pending") {
    throw new Error("Only pending posts can be retried.");
  }

  const download = getDownloadStatus(post);

  if (!["failed", "partial", "interrupted"].includes(download.status)) {
    throw new Error("Post is not in a retryable state.");
  }

  post.download = {
    ...download,
    status: "not_started",
    retryRequired: false,
    retryMode: null,
    nextRetryAt: null,
    automaticRetryCount: 0,
    lastRetryRequestedAt: new Date().toISOString(),
  };

  savePosts(posts);

  return post;
}

async function inspectStoredFile(filePath) {
  try {
    const stats = await fs.lstat(filePath);

    if (!stats.isFile()) {
      return {
        exists: true,
        valid: false,
        size: 0,
      };
    }

    return {
      exists: true,
      valid: stats.size > 0,
      size: stats.size,
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        exists: false,
        valid: false,
        size: 0,
      };
    }

    throw error;
  }
}

async function reconcileStoredFiles(directory, records) {
  const result = {
    completedFiles: 0,
    completedBytes: 0,
    missingFiles: 0,
    invalidFiles: 0,
    lastVerifiedAt: null,
  };

  for (const record of records) {
    const fileName = record.fileName;

    if (
      typeof fileName !== "string" ||
      !fileName ||
      fileName === "." ||
      fileName === ".." ||
      /[\/\\:]/.test(fileName)
    ) {
      result.invalidFiles++;
      continue;
    }

    const filePath = path.join(directory, fileName);

    const inspection = await inspectStoredFile(filePath);

    if (!inspection.exists) {
      result.missingFiles++;
      continue;
    }

    if (!inspection.valid || inspection.size !== record.size) {
      result.invalidFiles++;
      continue;
    }

    result.completedFiles++;

    result.completedBytes += inspection.size;
  }

  result.lastVerifiedAt = new Date().toISOString();

  return result;
}

async function reconcilePartialFiles(directory) {
  const result = {
    partialFiles: 0,
    partialBytes: 0,
    emptyPartialFiles: 0,
    unverifiablePartialFiles: 0,
  };

  let entries;

  try {
    entries = await fs.readdir(directory, {
      withFileTypes: true,
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      return result;
    }

    throw error;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".part")) {
      continue;
    }

    const filePath = path.join(directory, entry.name);

    const inspection = await inspectStoredFile(filePath);

    if (!inspection.valid) {
      result.emptyPartialFiles++;
      continue;
    }

    const metadataPath = `${filePath}.json`;

    const metadataInspection = await inspectStoredFile(metadataPath);

    if (!metadataInspection.valid) {
      result.unverifiablePartialFiles++;
      continue;
    }

    let metadata;

    try {
      metadata = JSON.parse(await fs.readFile(metadataPath, "utf8"));
    } catch (error) {
      if (error instanceof SyntaxError) {
        result.unverifiablePartialFiles++;
        continue;
      }

      throw error;
    }

    if (
      !metadata ||
      !Number.isSafeInteger(metadata.totalBytes) ||
      metadata.totalBytes <= 0 ||
      inspection.size > metadata.totalBytes ||
      metadata.fileName !== entry.name.slice(0, -5)
    ) {
      result.unverifiablePartialFiles++;
      continue;
    }

    result.partialFiles++;
    result.partialBytes += inspection.size;
  }

  return result;
}

async function reconcileDownloadProgress(
  directory,
  records,
  partialDirectory = directory,
) {
  const completed = await reconcileStoredFiles(directory, records);

  const partial = await reconcilePartialFiles(partialDirectory);

  return {
    ...completed,
    ...partial,
    lastVerifiedAt: new Date().toISOString(),
  };
}

function summarizeDownloadStatuses(posts) {
  const summary = {
    total: posts.length,
    completed: 0,
    ignored: 0,
    pending: 0,
    not_started: 0,
    no_preferred_host: 0,
    downloading: 0,
    partial: 0,
    failed: 0,
    interrupted: 0,
    unknown: 0,
  };

  for (const post of posts) {
    if (post.status === "completed") {
      summary.completed++;
      continue;
    }

    if (post.status === "ignored") {
      summary.ignored++;
      continue;
    }

    if (post.status !== "pending") {
      continue;
    }

    summary.pending++;

    const download = getDownloadStatus(post);

    switch (download.status) {
      case "not_started":
      case "no_preferred_host":
      case "downloading":
      case "partial":
      case "failed":
      case "interrupted":
        summary[download.status]++;
        break;

      default:
        summary.unknown++;
    }
  }

  return summary;
}

function formatDownloadStatus(post) {
  const download = getDownloadStatus(post);

  const remainingFiles = Math.max(
    0,
    download.totalFiles - download.completedFiles,
  );

  return [
    `Post status: ${post.status}`,
    `Download status: ${download.status}`,
    `Total files: ${download.totalFiles}`,
    `Completed files: ${download.completedFiles}`,
    `Failed files: ${download.failedFiles}`,
    `Remaining files: ${remainingFiles}`,
    `Partial files: ${download.partialFiles}`,
    `Completed bytes: ${download.completedBytes}`,
    `Partial bytes: ${download.partialBytes}`,
    `Last error: ${download.lastError ?? "None"}`,
    `Retry required: ${download.retryRequired ? "Yes" : "No"}`,
    `Last verified: ${download.lastVerifiedAt ?? "Not verified"}`,
  ].join("\n");
}

module.exports = {
  getCloudfamLinks,
  getDownloadStatus,
  updateDownloadStatus,
  hasNewCloudfamLinks,
  isAutomaticEligible,
  requestDownloadRetry,
  inspectStoredFile,
  reconcileStoredFiles,
  reconcilePartialFiles,
  reconcileDownloadProgress,
  recoverInterruptedDownloads,
  summarizeDownloadStatuses,
  formatDownloadStatus,
  isTemporaryDownloadError,
  createRetrySchedule,
};
