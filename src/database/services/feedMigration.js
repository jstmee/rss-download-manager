const {
    withTransaction
} = require("../transaction");

const {
    addWebsiteDomain,
    normalizeDomain
} = require("../repositories/websiteDomains");


function validateFeedUrl(value) {
    const url = new URL(value);

    if (
        url.protocol !== "https:" &&
        url.protocol !== "http:"
    ) {
        throw new Error("Invalid RSS URL protocol.");
    }

    if (url.username || url.password || url.hash) {
        throw new Error("Invalid RSS URL.");
    }

    return url;
}


async function migrateWebsiteDomain({
    websiteCode,
    newDomain,
    feeds
}) {
    const domain = normalizeDomain(newDomain);

    if (!Array.isArray(feeds) || feeds.length === 0) {
        throw new Error("Feed mappings are required.");
    }

    return withTransaction(async db => {
        const websiteResult = await db.query(
            `
            SELECT *
            FROM websites
            WHERE code = $1
            FOR UPDATE
            `,
            [websiteCode]
        );

        const website = websiteResult.rows[0];

        if (!website) {
            throw new Error("Website not found.");
        }

        const feedResult = await db.query(
            `
            SELECT *
            FROM feeds
            WHERE website_id = $1
            ORDER BY id
            FOR UPDATE
            `,
            [website.id]
        );

        const existingFeeds = feedResult.rows;

        const mappings = new Map();

        for (const feed of feeds) {
            if (mappings.has(feed.code)) {
                throw new Error("Duplicate feed mapping.");
            }

            const url = validateFeedUrl(feed.url);

            if (url.hostname !== domain) {
                throw new Error(
                    "Feed URL does not match new domain."
                );
            }

            mappings.set(feed.code, url.href);
        }

        if (
            mappings.size !== existingFeeds.length ||
            existingFeeds.some(
                feed => !mappings.has(feed.code)
            )
        ) {
            throw new Error(
                "Provide new URLs for every existing feed."
            );
        }

        for (const feed of existingFeeds) {
            const oldUrl = validateFeedUrl(feed.url);

            await addWebsiteDomain(
                website.id,
                oldUrl.hostname,
                db
            );
        }

        await addWebsiteDomain(
            website.id,
            domain,
            db
        );

        const changes = [];

        for (const feed of existingFeeds) {
            const newUrl = mappings.get(feed.code);

            await db.query(
                `
                UPDATE feeds
                SET url = $2,
                    next_check_at = NOW(),
                    last_error = NULL,
                    consecutive_failures = 0,
                    updated_at = NOW()
                WHERE id = $1
                `,
                [feed.id, newUrl]
            );

            changes.push({
                feedId: feed.id,
                code: feed.code,
                oldUrl: feed.url,
                newUrl
            });
        }

        await db.query(
            `
            UPDATE websites
            SET primary_domain = $2,
                updated_at = NOW()
            WHERE id = $1
            `,
            [website.id, domain]
        );

        return {
            websiteId: website.id,
            websiteCode,
            previousDomain: website.primary_domain,
            currentDomain: domain,
            feeds: changes
        };
    });
}


module.exports = {
    validateFeedUrl,
    migrateWebsiteDomain
};