const {
    normalizeDomain
} = require("../repositories/websiteDomains");


async function trackPostUrl({
    postId,
    websiteId,
    url
}, db) {
    const parsedUrl = new URL(url);

    if (
        parsedUrl.protocol !== "https:" &&
        parsedUrl.protocol !== "http:"
    ) {
        throw new Error("Invalid post URL protocol.");
    }

    if (parsedUrl.username || parsedUrl.password) {
        throw new Error("Invalid post URL.");
    }

    const domain = normalizeDomain(
        parsedUrl.hostname
    );

    const result = await db.query(
        `
        SELECT
            w.primary_domain,
            EXISTS (
                SELECT 1
                FROM website_domains d
                WHERE d.website_id = w.id
                AND d.domain = $2
            ) AS known_domain

        FROM websites w

        WHERE w.id = $1
        `,
        [websiteId, domain]
    );

    const website = result.rows[0];

    if (!website) {
        throw new Error("Website not found.");
    }

    if (!website.known_domain) {
        return {
            updated: false,
            reason: "UNREGISTERED_DOMAIN"
        };
    }

    await db.query(
        `
        INSERT INTO post_url_history (
            post_id,
            url
        )
        VALUES ($1, $2)

        ON CONFLICT (post_id, url)
        DO UPDATE SET
            last_seen_at = NOW()
        `,
        [postId, parsedUrl.href]
    );

    if (domain !== website.primary_domain) {
        return {
            updated: false,
            reason: "HISTORICAL_DOMAIN"
        };
    }

    const updated = await db.query(
        `
        UPDATE posts

        SET current_url = $2,
            updated_at = NOW()

        WHERE id = $1
        AND website_id = $3
        AND current_url IS DISTINCT FROM $2

        RETURNING id
        `,
        [
            postId,
            parsedUrl.href,
            websiteId
        ]
    );

    return {
        updated: updated.rowCount > 0,
        reason: null
    };
}


module.exports = {
    trackPostUrl
};