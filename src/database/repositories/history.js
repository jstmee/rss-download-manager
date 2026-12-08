const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");

const VALID_STATUSES = [
    "pending",
    "completed",
    "ignored"
];

const VALID_SOURCES = [
    "rss",
    "manual",
    "automatic",
    "recovery",
    "migration",
    "system"
];


async function recordPostStatusHistory(
    {
        postId,
        previousStatus = null,
        newStatus,
        changeSource,
        reasonCode = null,
        reasonMessage = null,
        details = {}
    },
    db = pool
) {
    if (
        !VALID_STATUSES.includes(newStatus) ||
        (
            previousStatus !== null &&
            !VALID_STATUSES.includes(previousStatus)
        )
    ) {
        throw new Error("Invalid post status.");
    }

    if (previousStatus === newStatus) {
        throw new Error(
            "Post status has not changed."
        );
    }

    if (!VALID_SOURCES.includes(changeSource)) {
        throw new Error(
            "Invalid status change source."
        );
    }

    const result = await db.query(
        `
        INSERT INTO post_status_history (
            post_id,
            previous_status,
            new_status,
            change_source,
            reason_code,
            reason_message,
            details
        )
        VALUES (
            $1, $2, $3, $4,
            $5, $6, $7::JSONB
        )
        RETURNING *
        `,
        [
            postId,
            previousStatus,
            newStatus,
            changeSource,
            reasonCode,
            reasonMessage,
            JSON.stringify(details)
        ]
    );

    return result.rows[0];
}


async function listPostStatusHistory(
    postId,
    {
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 1000 ||
        !Number.isSafeInteger(offset) ||
        offset < 0
    ) {
        throw new Error(
            "Invalid pagination values."
        );
    }

    const result = await db.query(
        `
        SELECT *
        FROM post_status_history

        WHERE post_id = $1

        ORDER BY
            changed_at DESC,
            id DESC

        LIMIT $2
        OFFSET $3
        `,
        [postId, limit, offset]
    );

    return result.rows;
}


async function ignorePost(
    {
        postId,
        reason,
        reasonMessage = null
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => ignorePost(
                {
                    postId,
                    reason,
                    reasonMessage
                },
                client
            )
        );
    }

    if (
        typeof reason !== "string" ||
        reason.trim() === ""
    ) {
        throw new Error(
            "Ignore reason is required."
        );
    }

    const postResult = await db.query(
        `
        SELECT *
        FROM posts
        WHERE id = $1
        FOR UPDATE
        `,
        [postId]
    );

    const post = postResult.rows[0];

    if (!post) {
        throw new Error("Post not found.");
    }

    if (post.status === "ignored") {
        return post;
    }

    if (post.status !== "pending") {
        throw new Error(
            "Only pending posts can be ignored."
        );
    }

    const jobs = await db.query(
        `
        SELECT *
        FROM download_jobs

        WHERE post_id = $1
          AND status NOT IN (
              'completed',
              'cancelled'
          )

        FOR UPDATE
        `,
        [postId]
    );

    if (
        jobs.rows.some(
            job => job.status === "downloading"
        )
    ) {
        throw new Error(
            "Stop the active download before ignoring this post."
        );
    }

    const result = await db.query(
        `
        UPDATE posts

        SET
            status = 'ignored',
            ignore_reason = $2,
            ignored_at = NOW(),
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [postId, reason.trim()]
    );

    await recordPostStatusHistory(
        {
            postId,
            previousStatus: post.status,
            newStatus: "ignored",
            changeSource: "manual",
            reasonCode: reason.trim(),
            reasonMessage
        },
        db
    );

    return result.rows[0];
}


async function restoreIgnoredPost(
    postId,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => restoreIgnoredPost(
                postId,
                client
            )
        );
    }

    const result = await db.query(
        `
        UPDATE posts

        SET
            status = 'pending',
            ignore_reason = NULL,
            ignored_at = NULL,
            updated_at = NOW()

        WHERE id = $1
          AND status = 'ignored'

        RETURNING *
        `,
        [postId]
    );

    if (result.rowCount !== 1) {
        return null;
    }

    await recordPostStatusHistory(
        {
            postId,
            previousStatus: "ignored",
            newStatus: "pending",
            changeSource: "manual",
            reasonCode: "POST_RESTORED"
        },
        db
    );

    return result.rows[0];
}


module.exports = {
    recordPostStatusHistory,
    listPostStatusHistory,
    ignorePost,
    restoreIgnoredPost
};