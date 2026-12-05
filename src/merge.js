const { getPostAllLinks, classifyLinks } = require("./links.js");

function getAllLinks(groupedLinks) {
  return Object.values(groupedLinks ?? {}).flat();
}

function findNewLinks(oldLinks, fetchedLinks) {
  const existingLinks = new Set(getAllLinks(oldLinks));

  const incomingLinks = getAllLinks(fetchedLinks);

  return [...new Set(incomingLinks)].filter((link) => !existingLinks.has(link));
}

function mergeGroupedLinks(oldLinks, fetchedLinks) {
  const merged = Object.create(null);

  const sources = [oldLinks ?? {}, fetchedLinks ?? {}];

  for (const source of sources) {
    for (const [host, links] of Object.entries(source)) {
      if (!Object.hasOwn(merged, host)) {
        merged[host] = [];
      }

      merged[host] = [...new Set([...merged[host], ...links])];
    }
  }

  return merged;
}

function mergeAllLinks(existing, incoming) {
  return [
    ...new Set([...getPostAllLinks(existing), ...getPostAllLinks(incoming)]),
  ];
}

function mergePosts(savedPosts, fetchedPosts) {
  const postMap = new Map();

  let duplicatesRemoved = 0;
  let newCount = 0;
  let existingCount = 0;
  let updatedCount = 0;
  let reactivatedCount = 0;

  const statusPriority = {
    pending: 0,
    ignored: 1,
    completed: 2,
  };

  for (const post of savedPosts) {
    if (postMap.has(post.uniqueId)) {
      duplicatesRemoved++;

      const existing = postMap.get(post.uniqueId);

      const existingPriority = statusPriority[existing.status] ?? 0;

      const incomingPriority = statusPriority[post.status] ?? 0;

      const preferred = incomingPriority > existingPriority ? post : existing;

      const allLinks = mergeAllLinks(existing, post);

      postMap.set(post.uniqueId, {
        ...preferred,

        allLinks: allLinks,

        links: classifyLinks(allLinks).supported,
      });

      continue;
    }

    postMap.set(post.uniqueId, post);
  }

  for (const post of fetchedPosts) {
    if (!postMap.has(post.uniqueId)) {
      postMap.set(post.uniqueId, post);

      newCount++;

      continue;
    }

    existingCount++;

    const existing = postMap.get(post.uniqueId);

    const existingAllLinks = getPostAllLinks(existing);

    const incomingAllLinks = getPostAllLinks(post);

    const knownLinks = new Set(existingAllLinks);

    const newLinks = incomingAllLinks.filter((link) => !knownLinks.has(link));
    const sourceFeeds = [
      ...new Set([
        ...(existing.sourceFeeds ?? []),
        ...(post.sourceFeeds ?? []),
      ]),
    ];

    const hasNewSourceFeeds =
      sourceFeeds.length > (existing.sourceFeeds ?? []).length;
    const hasMissingMetadata =
      (!existing.title && Boolean(post.title)) ||
      (!existing.publishedAt && Boolean(post.publishedAt)) ||
      (!existing.description && Boolean(post.description)) ||
      (!existing.discoveredAt && Boolean(post.discoveredAt));

    if (
      newLinks.length === 0 &&
      !hasMissingMetadata &&
      !hasNewSourceFeeds &&
      !(!existing.feedCode && post.feedCode)
    ) {
      continue;
    }

    const newSupportedLinks = classifyLinks(newLinks).supported;

    const hasNewDownloadLinks =
      Object.values(newSupportedLinks).flat().length > 0;

    const allLinks = [...new Set([...existingAllLinks, ...incomingAllLinks])];

    const updated = {
      ...existing,

      sourceFeed: existing.sourceFeed ?? post.sourceFeed,

      feedCode: existing.feedCode ?? post.feedCode,

      sourceFeeds,

      title: existing.title || post.title,

      publishedAt: existing.publishedAt ?? post.publishedAt,

      discoveredAt: existing.discoveredAt ?? post.discoveredAt,

      allLinks: allLinks,

      links: classifyLinks(allLinks).supported,

      description: post.description || existing.description,

      updatedAt: new Date().toISOString(),
    };

    updatedCount++;

    if (
      existing.status === "ignored" &&
      existing.ignoreReason === "dead-links" &&
      hasNewDownloadLinks
    ) {
      updated.status = "pending";

      updated.ignoredAt = null;

      updated.ignoreReason = null;

      updated.reactivatedAt = new Date().toISOString();

      reactivatedCount++;
    }

    postMap.set(post.uniqueId, updated);
  }

  const posts = [...postMap.values()];

  return {
    posts,
    newCount,
    existingCount,
    duplicatesRemoved,
    updatedCount,
    reactivatedCount,
  };
}

module.exports = {
  mergePosts,
  findNewLinks,
  mergeGroupedLinks,
};
