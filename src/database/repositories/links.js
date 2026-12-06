const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");

function normalizeLink(url) {
    if (typeof url !== "string") {
        throw new TypeError(
            "Link must be a string."
        );
    }

    const normalizedUrl = url.trim();

    let parsed;

    try {
        parsed = new URL(normalizedUrl);
    } catch {
        throw new Error(
            "Invalid download link."
        );
    }

    if (
        parsed.protocol !== "http:" &&
        parsed.protocol !== "https:"
    ) {
        throw new Error(
            "Unsupported link protocol."
        );
    }

    if (
        parsed.username ||
        parsed.password
    ) {
        throw new Error(
            "Links containing credentials are not allowed."
        );
    }

    return {
        url: normalizedUrl,

        hostname: parsed.hostname
            .toLowerCase()
            .replace(/\.$/, "")
    };
}

async function lockLinkForManagement(
    linkId,
    db
) {
    const postResult = await db.query(
        `
        SELECT p.id, p.status

        FROM posts AS p

        JOIN post_links AS pl
            ON pl.post_id = p.id

        WHERE pl.id = $1

        FOR UPDATE OF p
        `,
        [linkId]
    );

    if (postResult.rowCount !== 1) {
        return null;
    }

    const post = postResult.rows[0];

    const activeJob = await db.query(
        `
        SELECT id

        FROM download_jobs

        WHERE post_id = $1
          AND status = 'downloading'

        FOR UPDATE
        `,
        [post.id]
    );

    if (activeJob.rowCount > 0) {
        const error = new Error(
            "Cannot modify link eligibility while downloading."
        );

        error.code = "POST_DOWNLOAD_ACTIVE";

        throw error;
    }

    const linkResult = await db.query(
        `
        SELECT *

        FROM post_links

        WHERE id = $1

        FOR UPDATE
        `,
        [linkId]
    );

    return linkResult.rows[0] || null;
}

async function lockPostForLinkUpdate(postId, db) {
    const result = await db.query(
        `
        SELECT id, status
        FROM posts
        WHERE id = $1
        FOR UPDATE
        `,
        [postId]
    );

    if (result.rowCount !== 1) {
        throw new Error("Post not found.");
    }

    return result.rows[0];
}

async function upsertPostLink(
    {
        postId,
        url,
        position = 0
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => upsertPostLink(
                {
                    postId,
                    url,
                    position
                },
                client
            )
        );
    }

    await lockPostForLinkUpdate(postId, db);

    const normalized = normalizeLink(url);

    if (
        !Number.isInteger(position) ||
        position < 0 ||
        position > 2147483647
    ) {
        throw new Error(
            "Invalid link position."
        );
    }

    const insertResult = await db.query(
        `
        INSERT INTO post_links (
            post_id,
            host_id,
            url,
            hostname,
            position
        )
        VALUES (
            $1,
            (
                SELECT host_id
                FROM host_domains
                WHERE domain = $2
            ),
            $3,
            $2,
            $4
        )

        ON CONFLICT (post_id, url)
        DO NOTHING

        RETURNING *
        `,
        [
            postId,
            normalized.hostname,
            normalized.url,
            position
        ]
    );

    const isNew = insertResult.rowCount === 1;

    if (isNew) {
        return {
            link: insertResult.rows[0],
            isNew: true,
            becameSupported: false
        };
    }

    const existingResult = await db.query(
        `
        SELECT *
        FROM post_links
        WHERE post_id = $1
          AND url = $2
        FOR UPDATE
        `,
        [
            postId,
            normalized.url
        ]
    );

    const existingLink =
        existingResult.rows[0];

    if (!existingLink) {
        throw new Error(
            "Unable to locate existing link."
        );
    }

    const updateResult = await db.query(
        `
        UPDATE post_links
        SET
            host_id = (
                SELECT host_id
                FROM host_domains
                WHERE domain = $2
            ),
            last_seen_at = GREATEST(
                last_seen_at,
                NOW()
            ),
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [
            existingLink.id,
            normalized.hostname
        ]
    );

    const savedLink =
        updateResult.rows[0];

    return {
        link: savedLink,
        isNew: false,

        becameSupported:
            existingLink.host_id === null &&
            savedLink.host_id !== null
    };
}

async function upsertPostLinks(
    postId,
    urls,
    db = null
) {
    if (!Array.isArray(urls)) {
        throw new TypeError(
            "Links must be an array."
        );
    }

    if (!db) {
        return withTransaction(
            client => upsertPostLinks(
                postId,
                urls,
                client
            )
        );
    }

    const uniqueLinks = new Map();

    for (
        let position = 0;
        position < urls.length;
        position++
    ) {
        const normalized =
            normalizeLink(urls[position]);

        if (!uniqueLinks.has(normalized.url)) {
            uniqueLinks.set(
                normalized.url,
                position
            );
        }
    }

    const result = {
        totalLinks: uniqueLinks.size,
        newLinks: [],
        existingLinks: [],
        newSupportedLinks: [],
        newlyRecognizedLinks: []
    };

    for (
        const [url, position]
        of uniqueLinks
    ) {
        const saved = await upsertPostLink(
            {
                postId,
                url,
                position
            },
            db
        );

        if (saved.isNew) {
            result.newLinks.push(
                saved.link
            );

            if (saved.link.host_id !== null) {
                result.newSupportedLinks.push(
                    saved.link
                );
            }
        } else {
            result.existingLinks.push(
                saved.link
            );
        }

        if (saved.becameSupported) {
            result.newlyRecognizedLinks.push(
                saved.link
            );
        }
    }

    return result;
}

async function getLinkById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM post_links
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function listPostLinks(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            pl.*,
            h.code AS host_code,
            h.name AS host_name,
            h.enabled AS host_enabled,
            h.automatic_download_enabled

        FROM post_links AS pl

        LEFT JOIN hosts AS h
            ON h.id = pl.host_id

        WHERE pl.post_id = $1

        ORDER BY
            pl.position,
            pl.id
        `,
        [postId]
    );

    return result.rows;
}

async function listLinksByHost(
    postId,
    hostCode,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            pl.*,
            h.code AS host_code

        FROM post_links AS pl

        JOIN hosts AS h
            ON h.id = pl.host_id

        WHERE pl.post_id = $1
          AND h.code = $2

        ORDER BY
            pl.position,
            pl.id
        `,
        [
            postId,
            hostCode
        ]
    );

    return result.rows;
}

async function listAutomaticLinks(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            pl.*,
            h.code AS host_code,
            h.priority AS host_priority

        FROM post_links AS pl

        JOIN hosts AS h
            ON h.id = pl.host_id

        WHERE pl.post_id = $1

          AND h.enabled = TRUE

          AND h.automatic_download_enabled
              = TRUE

          AND pl.status IN (
              'unknown',
              'available'
          )

        ORDER BY
            h.priority,
            pl.position,
            pl.id
        `,
        [postId]
    );

    return result.rows;
}

async function listUnknownDomains(
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            hostname,
            COUNT(*) AS link_count,

            COUNT(
                DISTINCT post_id
            ) AS post_count

        FROM post_links

        WHERE host_id IS NULL

        GROUP BY hostname

        ORDER BY
            link_count DESC,
            hostname
        `
    );

    return result.rows;
}

async function markLinkAvailable(
    id,
    db = pool
) {
    const result = await db.query(
        `
        UPDATE post_links
        SET
            status = 'available',
            failure_count = 0,
            last_checked_at = NOW(),
            last_error_code = NULL,
            last_error_message = NULL,
            updated_at = NOW()

        WHERE id = $1
          AND status <> 'disabled'

        RETURNING *
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function recordLinkFailure(
    id,
    {
        errorCode = null,
        errorMessage = null,
        permanent = false
    },
    db = pool
) {
    if (typeof permanent !== "boolean") {
        throw new TypeError(
            "Permanent must be a boolean."
        );
    }

    const result = await db.query(
        `
        UPDATE post_links
        SET
            status = CASE
                WHEN $2 = TRUE
                    THEN 'dead'
                ELSE status
            END,

            failure_count =
                failure_count + 1,

            last_checked_at = NOW(),
            last_error_code = $3,
            last_error_message = $4,
            updated_at = NOW()

        WHERE id = $1
          AND status <> 'disabled'

        RETURNING *
        `,
        [
            id,
            permanent,
            errorCode,
            errorMessage
        ]
    );

    return result.rows[0] || null;
}

async function restoreLink(
    linkId,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => restoreLink(
                linkId,
                client
            )
        );
    }

    const link = await lockLinkForManagement(
        linkId,
        db
    );

    if (!link) {
        return null;
    }

    const result = await db.query(
        `
        UPDATE post_links

        SET
            status = 'unknown',

            failure_count = 0,

            last_error_code = NULL,
            last_error_message = NULL,
            last_checked_at = NULL,

            updated_at = clock_timestamp()

        WHERE id = $1

        RETURNING *
        `,
        [linkId]
    );

    return result.rows[0] || null;
}

async function disableLink(
    linkId,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => disableLink(
                linkId,
                client
            )
        );
    }

    const link = await lockLinkForManagement(
        linkId,
        db
    );

    if (!link) {
        return null;
    }

    const result = await db.query(
        `
        UPDATE post_links

        SET
            status = 'disabled',
            updated_at = clock_timestamp()

        WHERE id = $1

        RETURNING *
        `,
        [linkId]
    );

    return result.rows[0] || null;
}

async function refreshHostMappings(
    db = pool
) {
    const result = await db.query(
        `
        UPDATE post_links AS pl
        SET
            host_id = hd.host_id,
            updated_at = NOW()

        FROM host_domains AS hd

        WHERE pl.hostname = hd.domain
          AND pl.host_id IS NULL

        RETURNING pl.*
        `
    );

    return result.rows;
}

module.exports = {
    normalizeLink,
    upsertPostLink,
    upsertPostLinks,
    getLinkById,
    listPostLinks,
    listLinksByHost,
    listAutomaticLinks,
    listUnknownDomains,
    markLinkAvailable,
    recordLinkFailure,
    restoreLink,
    disableLink,
    refreshHostMappings
};