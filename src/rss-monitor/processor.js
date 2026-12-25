const { activity } = require("../ui/activity");
const cheerio = require("cheerio");

const { parseRSS } = require("../rss");

const { fetchRss } = require("./fetcher");

const { ingestRssPost } = require("../database/services/rssIngestion");

const {
  markFeedSuccess,
  markFeedFailure,
} = require("../database/repositories/feeds");

// =====================================
// EXTRACT RSS ITEMS
// =====================================

function extractRssItems(xml) {
  if (/<!DOCTYPE\b/i.test(xml)) {
    throw new Error("RSS documents containing DOCTYPE are unsupported.");
  }

  const data = parseRSS(xml);

  const channel = data?.rss?.channel;

  if (!channel || typeof channel !== "object" || Array.isArray(channel)) {
    throw new Error("Invalid or unsupported RSS feed.");
  }

  const items = channel.item ?? [];

  if (!Array.isArray(items)) {
    throw new Error("Invalid RSS item structure.");
  }

  return items;
}

// =====================================
// NORMALIZE PUBLICATION DATE
// =====================================

function normalizeDate(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date.toISOString();
}

// =====================================
// EXTRACT DOWNLOAD LINKS
// =====================================

function extractPostLinks(description) {
  const $ = cheerio.load(description);

  const links = new Set();

  $("a[href]").each((index, element) => {
    const href = $(element).attr("href")?.trim();

    if (!href) {
      return;
    }

    try {
      const url = new URL(href);

      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      ) {
        return;
      }

      links.add(href);
    } catch {
      // Ignore malformed URLs.
    }
  });

  return [...links];
}

// =====================================
// NORMALIZE RSS POST
// =====================================

function normalizeRssPost(item, feed) {
  if (!item || typeof item !== "object" || typeof item.link !== "string") {
    throw new Error("RSS item has no valid post URL.");
  }

  const originalUrl = item.link.trim();

  const url = new URL(originalUrl);

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("Unsupported post URL.");
  }

  const match = url.pathname.match(/\/topic\/(\d+)(?:-([^/]+))?\/?$/);

  if (!match) {
    throw new Error("Unable to extract external post ID.");
  }

  const externalPostId = match[1];

  const title = typeof item.title === "string" ? item.title.trim() : "";

  if (!title) {
    throw new Error("RSS post has no title.");
  }

  const description =
    typeof item.description === "string" ? item.description : "";

  return {
    websiteId: feed.website_id,

    feedId: feed.id,

    externalPostId,

    uniqueId: `${feed.website_id}_${externalPostId}`,

    title,

    url: originalUrl,

    description,

    publishedAt: normalizeDate(item.pubDate),

    links: extractPostLinks(description),
  };
}

// =====================================
// SELECT LATEST RSS ITEMS
// =====================================

function selectLatestItems(items, limit) {
  return [...items]
    .sort((first, second) => {
      const firstDate = Date.parse(first?.pubDate);

      const secondDate = Date.parse(second?.pubDate);

      const firstTime = Number.isFinite(firstDate) ? firstDate : -Infinity;

      const secondTime = Number.isFinite(secondDate) ? secondDate : -Infinity;

      if (firstTime === secondTime) {
        return 0;
      }

      return secondTime > firstTime ? 1 : -1;
    })
    .slice(0, limit);
}

// =====================================
// PROCESS SINGLE FEED
// =====================================

async function processFeed(feed, { config, signal }) {
  const summary = {
    feedId: feed.id,

    fetchedItems: 0,

    selectedItems: 0,

    processedPosts: 0,

    newPosts: 0,

    existingPosts: 0,

    reactivatedPosts: 0,

    createdJobs: 0,

    assignedJobs: 0,

    requeuedJobs: 0,

    unchangedJobs: 0,

    newLinks: 0,

    newSupportedLinks: 0,

    newlyRecognizedLinks: 0,

    failedItems: 0,
  };

  try {
    signal?.throwIfAborted();

    const response = await fetchRss(feed.url, {
      timeoutMs: config.fetchTimeoutMs,

      maxResponseBytes: config.maxResponseBytes,

      signal,
    });

    signal?.throwIfAborted();

    const items = extractRssItems(response.xml);

    summary.fetchedItems = items.length;

    const selectedItems = selectLatestItems(items, config.maxPostsPerFeed);

    summary.selectedItems = selectedItems.length;

    for (const item of selectedItems) {
      signal?.throwIfAborted();

      let postData;

      try {
        postData = normalizeRssPost(item, feed);
      } catch {
        summary.failedItems++;

        console.error(`Feed ${feed.id}: invalid RSS item skipped.`);

        continue;
      }

      const result = await ingestRssPost(postData);

      summary.processedPosts++;

      if (result.isNew) {
        summary.newPosts++;
      } else {
        summary.existingPosts++;
      }

      if (result.reactivated) {
        summary.reactivatedPosts++;
      }

      switch (result.jobAction) {
        case "created":
          summary.createdJobs++;
          break;

        case "host_assigned":
          summary.assignedJobs++;
          break;

        case "requeued":
          summary.requeuedJobs++;
          break;

        case "unchanged":
          summary.unchangedJobs++;
          break;
      }

      summary.newLinks += result.newLinks.length;

      summary.newSupportedLinks += result.newSupportedLinks.length;

      summary.newlyRecognizedLinks += result.newlyRecognizedLinks.length;
    }

    signal?.throwIfAborted();

    if (summary.failedItems > 0) {
      throw new Error(
        `Feed contains ${summary.failedItems} invalid selected item(s).`,
      );
    }

    await markFeedSuccess(feed.id);

    activity("RSS",
      `Feed ${feed.code}: ` +
        `${summary.newPosts} new posts, ` +
        `${summary.existingPosts} existing posts, ` +
        `${summary.reactivatedPosts} reactivated posts, ` +
        `${summary.newLinks} new links.`,
    );

    activity("RSS",
      `Feed ${feed.code} | Download jobs: ` +
        `${summary.createdJobs} created, ` +
        `${summary.assignedJobs} host assigned, ` +
        `${summary.requeuedJobs} requeued, ` +
        `${summary.unchangedJobs} unchanged.`,
    );

    return summary;
  } catch (error) {
    if (signal?.aborted) {
      signal.throwIfAborted();
    }

    const errorCode = error.code || "RSS_PROCESSING_ERROR";

    try {
      await markFeedFailure(feed.id, errorCode);
    } catch (databaseError) {
      console.error(
        `Unable to record feed ${feed.id} failure:`,
        databaseError.code || databaseError.name,
      );
    }

    throw error;
  }
}

module.exports = {
  extractRssItems,
  normalizeDate,
  extractPostLinks,
  normalizeRssPost,
  selectLatestItems,
  processFeed,
};
