
const config = require("../config.json");

const logger = require("./logger.js");

const {
    fetchRSS,
    parseRSS
} = require("./rss.js");

const {
    extractAllPosts
} = require("./post.js");

const {
    mergePosts
} = require("./merge.js");

const {
    loadPosts,
    savePosts
} = require("./storage.js");


// =====================================
// PROCESS SINGLE RSS FEED
// =====================================

async function processFeed(url, signal) {
    signal?.throwIfAborted();

    logger.info("\nFetching RSS:", url);

    const xml = await fetchRSS(
        url,
        signal
    );

    signal?.throwIfAborted();

    const data = parseRSS(xml);

    const channel = data?.rss?.channel;

    if (
        channel === null ||
        typeof channel !== "object" ||
        Array.isArray(channel)
    ) {
        throw new Error(
            "Invalid or unsupported RSS feed"
        );
    }

    const items = channel.item ?? [];

    if (!Array.isArray(items)) {
        throw new Error(
            "Invalid RSS item structure"
        );
    }

    const fetchedPosts =
        extractAllPosts(items);

    const savedPosts = loadPosts();

    const result = mergePosts(
        savedPosts,
        fetchedPosts
    );

    signal?.throwIfAborted();

    if (
        result.newCount > 0 ||
        result.duplicatesRemoved > 0 ||
        result.updatedCount > 0
    ) {
        savePosts(result.posts);
    }

    return {
        fetchedCount: items.length,

        processedCount: fetchedPosts.length,

        failedItems:
            items.length - fetchedPosts.length,

        newCount: result.newCount,

        existingCount: result.existingCount,

        duplicatesRemoved:
            result.duplicatesRemoved,

        updatedCount: result.updatedCount,

        reactivatedCount:
            result.reactivatedCount,

        totalSaved: result.posts.length
    };
}


// =====================================
// PROCESS ALL RSS FEEDS
// =====================================

async function processAllFeeds(signal) {
    const summary = {
        successfulFeeds: 0,

        failedFeeds: 0,

        fetchedCount: 0,

        processedCount: 0,

        failedItems: 0,

        newCount: 0,

        existingCount: 0,

        duplicatesRemoved: 0,

        updatedCount: 0,

        reactivatedCount: 0
    };

    for (const url of config.rssFeeds) {
        signal?.throwIfAborted();

        try {
            const result = await processFeed(
                url,
                signal
            );

            summary.successfulFeeds++;

            summary.fetchedCount +=
                result.fetchedCount;

            summary.processedCount +=
                result.processedCount;

            summary.failedItems +=
                result.failedItems;

            summary.newCount +=
                result.newCount;

            summary.existingCount +=
                result.existingCount;

            summary.duplicatesRemoved +=
                result.duplicatesRemoved;

            summary.updatedCount +=
                result.updatedCount;

            summary.reactivatedCount +=
                result.reactivatedCount;

            logger.info(
                "Fetched Posts:",
                result.fetchedCount
            );

            logger.info(
                "New Posts:",
                result.newCount
            );

            logger.info(
                "Existing Posts:",
                result.existingCount
            );

            logger.info(
                "Failed Items:",
                result.failedItems
            );

            logger.info(
                "Updated Posts:",
                result.updatedCount
            );

            logger.info(
                "Total Saved:",
                result.totalSaved
            );

        } catch (error) {
            if (signal?.aborted) {
                throw signal.reason;
            }

            summary.failedFeeds++;

            logger.error(
                "Failed to process feed:",
                url
            );

            logger.error(
                "Reason:",
                error.message
            );
        }
    }

    signal?.throwIfAborted();

    summary.totalSaved =
        loadPosts().length;

    return summary;
}


module.exports = {
    processFeed,
    processAllFeeds
};
