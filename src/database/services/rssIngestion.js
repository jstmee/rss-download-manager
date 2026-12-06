const { withRetryableTransaction } = require("../transaction");

const { upsertPost } = require("../repositories/posts");

const { upsertPostLinks } = require("../repositories/links");

const { recordPostStatusHistory } = require("../repositories/history");

const { trackPostUrl } = require("./postUrlTracking");

const {
  getEligibleAutomaticLinks,
  planDownloadJob,
} = require("./downloadJobPlanner");

// =====================================
// REACTIVATE ELIGIBLE IGNORED POST
// =====================================

async function reactivatePostIfEligible(postId, linkResult, db) {
  const hasNewSupportedLinks =
    linkResult.newSupportedLinks.length > 0 ||
    linkResult.newlyRecognizedLinks.length > 0;

  if (!hasNewSupportedLinks) {
    return null;
  }

  const result = await db.query(
    `
        UPDATE posts

        SET
            status = 'pending',

            ignore_reason = NULL,

            ignored_at = NULL,

            updated_at = clock_timestamp()

        WHERE id = $1

          AND status = 'ignored'

          AND ignore_reason = 'dead-links'

        RETURNING *
        `,
    [postId],
  );

  if (result.rowCount === 0) {
    return null;
  }

  const post = result.rows[0];

  await recordPostStatusHistory(
    {
      postId,

      previousStatus: "ignored",

      newStatus: "pending",

      changeSource: "rss",

      reasonCode: "NEW_SUPPORTED_LINKS",

      reasonMessage: "Post reactivated after discovering new supported links.",

      details: {
        previousIgnoreReason: "dead-links",

        newSupportedLinks: linkResult.newSupportedLinks.length,

        newlyRecognizedLinks: linkResult.newlyRecognizedLinks.length,
      },
    },
    db,
  );

  return post;
}

// =====================================
// INGEST RSS POST
// =====================================

async function ingestRssPost(
  {
    websiteId,
    feedId,
    externalPostId,
    uniqueId,
    title,
    url,
    description = null,
    publishedAt = null,
    links = [],
  },
  db = null,
) {
  if (!Array.isArray(links)) {
    throw new TypeError("Post links must be an array.");
  }

  if (!db) {
    return withRetryableTransaction((client) =>
      ingestRssPost(
        {
          websiteId,
          feedId,
          externalPostId,
          uniqueId,
          title,
          url,
          description,
          publishedAt,
          links,
        },
        client,
      ),
    );
  }

  const saved = await upsertPost(
    {
      websiteId,
      feedId,
      externalPostId,
      uniqueId,
      title,
      url,
      description,
      publishedAt,
    },
    db,
  );

  await trackPostUrl(
    {
        postId: saved.post.id,
        websiteId,
        url
    },
    db
);

  const previousEligibleLinks = await getEligibleAutomaticLinks(
    saved.post.id,
    db,
  );

  const linkResult = await upsertPostLinks(saved.post.id, links, db);

  const reactivatedPost = await reactivatePostIfEligible(
    saved.post.id,
    linkResult,
    db,
  );

  const currentPost = reactivatedPost || saved.post;

  const jobResult = await planDownloadJob(
    {
      post: currentPost,

      previousEligibleLinks,

      reactivated: reactivatedPost !== null,
    },
    db,
  );

  return {
    post: currentPost,

    downloadJob: jobResult.job,

    jobAction: jobResult.action,

    isNew: saved.isNew,

    reactivated: reactivatedPost !== null,

    totalLinks: linkResult.totalLinks,

    newLinks: linkResult.newLinks,

    existingLinks: linkResult.existingLinks,

    newSupportedLinks: linkResult.newSupportedLinks,

    newlyRecognizedLinks: linkResult.newlyRecognizedLinks,
  };
}

module.exports = {
  ingestRssPost,
};
