const pool = require("../pool");


async function listFeedUrlHistory(
    feedId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            h.*,
            h.url = f.url AS is_current

        FROM feed_url_history h

        JOIN feeds f
            ON f.id = h.feed_id

        WHERE h.feed_id = $1

        ORDER BY
            is_current DESC,
            h.last_seen_at DESC
        `,
        [feedId]
    );

    return result.rows;
}


async function listPostUrlHistory(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            h.*,
            h.url = p.current_url AS is_current

        FROM post_url_history h

        JOIN posts p
            ON p.id = h.post_id

        WHERE h.post_id = $1

        ORDER BY
            is_current DESC,
            h.last_seen_at DESC
        `,
        [postId]
    );

    return result.rows;
}


module.exports = {
    listFeedUrlHistory,
    listPostUrlHistory
};