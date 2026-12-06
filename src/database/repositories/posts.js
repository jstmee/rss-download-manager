const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");

async function upsertPost(
    post,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => upsertPost(post, client)
        );
    }

    const {
        websiteId,
        feedId,
        externalPostId,
        uniqueId,
        title,
        url,
        description = null,
        publishedAt = null
    } = post;

    const insertResult = await db.query(
        `
        INSERT INTO posts (
            website_id,
            canonical_feed_id,
            external_post_id,
            unique_id,
            original_title,
            original_url,
            description,
            published_at
        )
        VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8
        )

        ON CONFLICT (
            website_id,
            external_post_id
        )
        DO NOTHING

        RETURNING *
        `,
        [
            websiteId,
            feedId,
            externalPostId,
            uniqueId,
            title,
            url,
            description,
            publishedAt
        ]
    );

    const isNew = insertResult.rowCount === 1;

    let savedPost;

    if (isNew) {
        savedPost = insertResult.rows[0];
    } else {
        const updateResult = await db.query(
            `
            UPDATE posts
            SET
                last_seen_at = GREATEST(
                    last_seen_at,
                    NOW()
                ),
                updated_at = NOW()
            WHERE website_id = $1
              AND external_post_id = $2

            RETURNING *
            `,
            [
                websiteId,
                externalPostId
            ]
        );

        savedPost = updateResult.rows[0];
    }

    if (!savedPost) {
        throw new Error(
            "Unable to register post."
        );
    }

    await associatePostWithFeed(
        savedPost.id,
        feedId,
        websiteId,
        db
    );

    if (isNew) {
        await db.query(
            `
            INSERT INTO post_status_history (
                post_id,
                previous_status,
                new_status,
                change_source,
                reason_code
            )
            VALUES (
                $1,
                NULL,
                'pending',
                'rss',
                'NEW_POST'
            )
            `,
            [savedPost.id]
        );
    }

    return {
        post: savedPost,
        isNew
    };
}

async function associatePostWithFeed(
    postId,
    feedId,
    websiteId,
    db = pool
) {
    const result = await db.query(
        `
        INSERT INTO post_feeds (
            post_id,
            feed_id,
            website_id
        )
        VALUES ($1, $2, $3)

        ON CONFLICT (post_id, feed_id)
        DO UPDATE SET
            last_seen_at = GREATEST(
                post_feeds.last_seen_at,
                NOW()
            )

        RETURNING *
        `,
        [
            postId,
            feedId,
            websiteId
        ]
    );

    return result.rows[0];
}

async function getPostById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM posts
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function getPostByUniqueId(
    uniqueId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM posts
        WHERE unique_id = $1
        `,
        [uniqueId]
    );

    return result.rows[0] || null;
}

async function getPostByExternalId(
    websiteId,
    externalPostId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM posts
        WHERE website_id = $1
          AND external_post_id = $2
        `,
        [
            websiteId,
            externalPostId
        ]
    );

    return result.rows[0] || null;
}

async function listPosts(
    {
        status = null,
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    const validStatuses = [
        "pending",
        "completed",
        "ignored"
    ];

    if (
        status !== null &&
        !validStatuses.includes(status)
    ) {
        throw new Error(
            "Invalid post status."
        );
    }

    if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 1000
    ) {
        throw new Error(
            "Limit must be between 1 and 1000."
        );
    }

    if (
        !Number.isSafeInteger(offset) ||
        offset < 0
    ) {
        throw new Error(
            "Invalid offset."
        );
    }

    const result = await db.query(
        `
        SELECT
            p.*,
            w.code AS website_code,
            f.code AS feed_code,

            COALESCE(
                p.custom_title,
                p.original_title
            ) AS display_title

        FROM posts AS p

        JOIN websites AS w
            ON w.id = p.website_id

        JOIN feeds AS f
            ON f.id = p.canonical_feed_id

        WHERE (
            $1::TEXT IS NULL
            OR p.status = $1
        )

        ORDER BY
            p.published_at ASC NULLS LAST,
            p.id ASC

        LIMIT $2
        OFFSET $3
        `,
        [
            status,
            limit,
            offset
        ]
    );

    return result.rows;
}

async function listPostFeeds(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            f.*,
            pf.first_seen_at,
            pf.last_seen_at,

            (
                f.id = p.canonical_feed_id
            ) AS is_canonical

        FROM post_feeds AS pf

        JOIN feeds AS f
            ON f.id = pf.feed_id

        JOIN posts AS p
            ON p.id = pf.post_id

        WHERE pf.post_id = $1

        ORDER BY
            is_canonical DESC,
            pf.first_seen_at,
            f.id
        `,
        [postId]
    );

    return result.rows;
}

async function setCustomTitle(
    postId,
    customTitle,
    db = pool
) {
    if (customTitle !== null) {
        if (
            typeof customTitle !== "string" ||
            customTitle.trim() === ""
        ) {
            throw new Error(
                "Custom title must be a non-empty string or null."
            );
        }

        customTitle = customTitle.trim();
    }

    const result = await db.query(
        `
        UPDATE posts
        SET
            custom_title = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [
            postId,
            customTitle
        ]
    );

    return result.rows[0] || null;
}

async function countPostsByStatus(
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            COUNT(*) AS total,

            COUNT(*) FILTER (
                WHERE status = 'pending'
            ) AS pending,

            COUNT(*) FILTER (
                WHERE status = 'completed'
            ) AS completed,

            COUNT(*) FILTER (
                WHERE status = 'ignored'
            ) AS ignored

        FROM posts
        `
    );

    return result.rows[0];
}

module.exports = {
    upsertPost,
    associatePostWithFeed,
    getPostById,
    getPostByUniqueId,
    getPostByExternalId,
    listPosts,
    listPostFeeds,
    setCustomTitle,
    countPostsByStatus
};