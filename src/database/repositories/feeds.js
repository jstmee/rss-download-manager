const pool = require("../pool");

async function upsertFeed(
    {
        websiteId,
        code,
        url,
        name = null,
        checkIntervalSeconds = 300
    },
    db = pool
) {
    const result = await db.query(
        `
        INSERT INTO feeds (
            website_id,
            code,
            url,
            name,
            check_interval_seconds
        )
        VALUES ($1, $2, $3, $4, $5)

        ON CONFLICT (website_id, code)
        DO UPDATE SET
            url = EXCLUDED.url,
            name = EXCLUDED.name,
            check_interval_seconds =
                EXCLUDED.check_interval_seconds,
            updated_at = NOW()

        RETURNING *
        `,
        [
            websiteId,
            code,
            url,
            name,
            checkIntervalSeconds
        ]
    );

    return result.rows[0];
}

async function getFeedById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM feeds
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function getFeedByUrl(
    url,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM feeds
        WHERE url = $1
        `,
        [url]
    );

    return result.rows[0] || null;
}

async function listFeeds(db = pool) {
    const result = await db.query(
        `
        SELECT
            f.*,
            w.code AS website_code,
            w.name AS website_name
        FROM feeds AS f
        JOIN websites AS w
            ON w.id = f.website_id
        ORDER BY w.code, f.code
        `
    );

    return result.rows;
}

async function getDueFeeds(db = pool) {
    const result = await db.query(
        `
        SELECT
            f.*,
            w.code AS website_code
        FROM feeds AS f
        JOIN websites AS w
            ON w.id = f.website_id
        WHERE f.enabled = TRUE
          AND f.next_check_at <= NOW()
        ORDER BY f.next_check_at, f.id
        `
    );

    return result.rows;
}

async function setFeedEnabled(
    id,
    enabled,
    db = pool
) {
    if (typeof enabled !== "boolean") {
        throw new TypeError(
            "Feed enabled must be a boolean."
        );
    }

    const result = await db.query(
        `
        UPDATE feeds
        SET
            enabled = $2,
            next_check_at = CASE
                WHEN $2 = TRUE THEN NOW()
                ELSE next_check_at
            END,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, enabled]
    );

    return result.rows[0] || null;
}

async function markFeedSuccess(
    id,
    db = pool
) {
    const result = await db.query(
        `
        UPDATE feeds
        SET
            last_checked_at = NOW(),
            last_success_at = NOW(),
            next_check_at = NOW() +
                check_interval_seconds *
                INTERVAL '1 second',
            consecutive_failures = 0,
            last_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function markFeedFailure(
    id,
    errorMessage,
    db = pool
) {
    const result = await db.query(
        `
        UPDATE feeds
        SET
            last_checked_at = NOW(),
            next_check_at = NOW() +
                check_interval_seconds *
                INTERVAL '1 second',
            consecutive_failures =
                consecutive_failures + 1,
            last_error = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, errorMessage]
    );

    return result.rows[0] || null;
}

module.exports = {
    upsertFeed,
    getFeedById,
    getFeedByUrl,
    listFeeds,
    getDueFeeds,
    setFeedEnabled,
    markFeedSuccess,
    markFeedFailure
};