/**
 *
 *
 * handle the construction and identification of post objects.
 *
 */

const { extractAllLinks, groupLinksByHost } = require("./links.js");

const logger = require("./logger.js");

function extractURLInfo(postURL) {
  const url = new URL(postURL);

  const website = url.hostname;

  const match = url.pathname.match(/\/topic\/(\d+)(?:-([^/]+))?\/?$/);

  const postId = match?.[1] ?? null;

  const slug = match?.[2] ?? "";

  return {
    website,
    postId,
    slug,
  };
}

function normalizeDate(dateString) {
  if (!dateString) {
    return null;
  }

  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date.toISOString();
}

function generateUniqueId(website, postId) {
  if (!website || !postId) {
    throw new Error("Cannot generate unique post ID");
  }

  return `${website.toLowerCase()}_${postId}`;
}

function extractPostInfo(item) {
  const url = item.link;

  const urlInfo = extractURLInfo(url);

  const uniqueId = generateUniqueId(urlInfo.website, urlInfo.postId);

  const description = item.description ?? "";

  const allLinks = extractAllLinks(description);

  const groupedLinks = groupLinksByHost(allLinks);

  const post = {
    uniqueId: uniqueId,
    title: item.title ?? "",
    url: url,
    website: urlInfo.website,
    postId: urlInfo.postId,
    slug: urlInfo.slug,
    publishedAt: normalizeDate(item.pubDate),
    discoveredAt: new Date().toISOString(),
    description: description,
    allLinks: allLinks,
    links: groupedLinks,
    status: "pending",
    folderName: null,
    completedAt: null,
    completionMethod: null,
    ignoredAt: null,
    ignoreReason: null,
  };

  return post;
}

function extractAllPosts(items) {
  const posts = [];

  for (const item of items) {
    try {
      const post = extractPostInfo(item);

      posts.push(post);
    } catch (error) {
      logger.error("Failed to process post:", item?.link ?? "Unknown URL");

      logger.error(error.message);
    }
  }

  return posts;
}

module.exports = {
  extractAllPosts,
  extractURLInfo,
  generateUniqueId,
};
