const {
    withRetryableTransaction
} = require("../transaction");

const {
    upsertPost
} = require("../repositories/posts");

const {
    upsertPostLinks
} = require("../repositories/links");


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
        links = []
    },
    db = null
) {
    if (!Array.isArray(links)) {
        throw new TypeError(
            "Post links must be an array."
        );
    }

    if (!db) {
        return withRetryableTransaction(
            client => ingestRssPost(
                {
                    websiteId,
                    feedId,
                    externalPostId,
                    uniqueId,
                    title,
                    url,
                    description,
                    publishedAt,
                    links
                },
                client
            )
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
            publishedAt
        },
        db
    );

    const linkResult = await upsertPostLinks(
        saved.post.id,
        links,
        db
    );

    return {
        post: saved.post,
        isNew: saved.isNew,

        totalLinks: linkResult.totalLinks,

        newLinks: linkResult.newLinks,

        existingLinks: linkResult.existingLinks,

        newSupportedLinks:
            linkResult.newSupportedLinks,

        newlyRecognizedLinks:
            linkResult.newlyRecognizedLinks
    };
}


module.exports = {
    ingestRssPost
};