/**
 *
 * handle everything related to displaying information in CMD.
 *
 *
 */
const config = require("../config.json");

const { getDownloadFolder } = require("./folders.js");

const logger = require("./logger.js");

const {
  getOrderedHosts,
  getPostAllLinks,
  classifyLinks,
} = require("./links.js");

function displayDownloadLinks(groupedLinks) {
  const hosts = getOrderedHosts(groupedLinks);

  if (hosts.length === 0) {
    console.log("No supported download links found.");
    return;
  }

  for (const host of hosts) {
    const links = groupedLinks[host];

    const preferredLabel = host === config.preferredHost ? " (Preferred)" : "";

    console.log(`\n${host.toUpperCase()}${preferredLabel}`);

    console.log(`Total Links: ${links.length}`);

    for (let i = 0; i < links.length; i++) {
      console.log(`${i + 1}. ${links[i]}`);
    }
  }
}

function displayUnknownLinks(post) {
  const allLinks = getPostAllLinks(post);

  const { unknown } = classifyLinks(allLinks);

  const hosts = Object.keys(unknown).sort();

  console.log("\n========== OTHER LINKS ==========");

  if (hosts.length === 0) {
    console.log("No unrecognized links found.");

    console.log("=================================");

    return;
  }

  let totalLinks = 0;

  for (const host of hosts) {
    const links = unknown[host];

    console.log("\n" + host);

    console.log("Total Links:", links.length);

    for (let i = 0; i < links.length; i++) {
      console.log(`${i + 1}. ${links[i]}`);
    }

    totalLinks += links.length;
  }

  console.log("\n---------------------------------");

  console.log("Total Unknown Hosts:", hosts.length);

  console.log("Total Unknown Links:", totalLinks);

  console.log("=================================");
}

function displaySummary(summary) {
  logger.info("========== SUMMARY ==========");

  logger.info("Successful Feeds:", summary.successfulFeeds);

  logger.info("Failed Feeds:", summary.failedFeeds);

  logger.info("Fetched Posts:", summary.fetchedCount);

  logger.info("Processed Posts:", summary.processedCount);

  logger.info("Failed Items:", summary.failedItems);

  logger.info("New Posts:", summary.newCount);

  logger.info("Existing Posts:", summary.existingCount);

  logger.info("Duplicates Removed:", summary.duplicatesRemoved);
  logger.info("Updated Posts:", summary.updatedCount);

  logger.info("Reactivated Posts:", summary.reactivatedCount);

  logger.info("Total Saved Posts:", summary.totalSaved);

  logger.info("=============================");
}

function displayQueueStats(posts) {
  const pendingCount = posts.filter((post) => post.status === "pending").length;

  const completedCount = posts.filter(
    (post) => post.status === "completed",
  ).length;

  const ignoredCount = posts.filter((post) => post.status === "ignored").length;

  console.log("====================================");

  console.log("Pending Posts:", pendingCount);

  console.log("Completed Posts:", completedCount);

  console.log("Ignored Posts:", ignoredCount);

  console.log("Total Posts:", posts.length);

  console.log("====================================");
}

function formatDate(value) {
  if (!value) {
    return "Unknown";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return date.toLocaleString("en-IN");
}

function displayPost(post) {
  console.log("\n====================================");

  console.log("CURRENT POST");

  console.log("====================================");

  console.log("Title:", post.title || "Untitled");

  console.log("Website:", post.website);

  console.log("Post ID:", post.postId);

  console.log("Published:", formatDate(post.publishedAt));

  console.log("Discovered:", formatDate(post.discoveredAt));

  console.log("\nPost URL:");

  console.log(post.url);

  console.log("\n---------- DOWNLOAD LINKS ----------");

  const allLinks = getPostAllLinks(post);

  const classified = classifyLinks(allLinks);

  displayDownloadLinks(classified.supported);

  const unknownCount = Object.values(classified.unknown).flat().length;

  console.log("\nOther unrecognized links:", unknownCount);

  if (unknownCount > 0) {
    console.log("Press L to view other links.");
  }

  console.log("\n---------- DOWNLOAD FOLDER ---------");

  if (post.folderName) {
    console.log(getDownloadFolder(post));
  } else {
    console.log("Folder not assigned yet.");
  }

  console.log("====================================");
}

function displayCommands() {
    console.log("\nAvailable Commands:");

    console.log("[D] Downloaded");

    console.log("[A] Already downloaded previously");

    console.log("[S] Skip for this session");

    console.log("[I] Ignore post");

    console.log("[L] Show other links");

    console.log("[F] Open download folder");

    console.log("[Q] Quit");
}

module.exports = {
    displayDownloadLinks,
    displayUnknownLinks,
    displaySummary,
    displayQueueStats,
    displayPost,
    displayCommands
};
