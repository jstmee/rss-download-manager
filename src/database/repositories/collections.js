const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");


function normalizeName(name) {
    if (
        typeof name !== "string" ||
        name.trim() === ""
    ) {
        throw new Error(
            "Collection name cannot be empty."
        );
    }

    return name.trim();
}


function validatePagination(limit, offset) {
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
}


async function createCollection(
    {
        name,
        description = null,
        notes = null
    },
    db = pool
) {
    const result = await db.query(
        `
        INSERT INTO collections (
            name,
            description,
            notes
        )
        VALUES ($1, $2, $3)

        RETURNING *
        `,
        [
            normalizeName(name),
            description,
            notes
        ]
    );

    return result.rows[0];
}


async function getCollectionById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM collections
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}


async function getCollectionByName(
    name,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM collections

        WHERE LOWER(BTRIM(name)) =
            LOWER(BTRIM($1))

          AND merged_into_id IS NULL
        `,
        [normalizeName(name)]
    );

    return result.rows[0] || null;
}


async function requireActiveCollection(
    id,
    db
) {
    const result = await db.query(
        `
        SELECT *
        FROM collections

        WHERE id = $1
          AND merged_into_id IS NULL

        FOR UPDATE
        `,
        [id]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Active collection not found."
        );
    }

    return result.rows[0];
}


async function listCollections(
    {
        includeMerged = false,
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    validatePagination(limit, offset);

    const result = await db.query(
        `
        SELECT
            c.*,

            (
                SELECT COUNT(*)
                FROM collection_posts AS cp
                WHERE cp.collection_id = c.id
            ) AS post_count

        FROM collections AS c

        WHERE (
            $1::BOOLEAN = TRUE
            OR c.merged_into_id IS NULL
        )

        ORDER BY LOWER(c.name), c.id

        LIMIT $2
        OFFSET $3
        `,
        [
            includeMerged,
            limit,
            offset
        ]
    );

    return result.rows;
}


async function renameCollection(
    id,
    name,
    db = pool
) {
    const result = await db.query(
        `
        UPDATE collections

        SET
            name = $2,
            updated_at = NOW()

        WHERE id = $1
          AND merged_into_id IS NULL

        RETURNING *
        `,
        [
            id,
            normalizeName(name)
        ]
    );

    return result.rows[0] || null;
}


async function updateCollectionDetails(
    id,
    {
        description,
        notes
    },
    db = pool
) {
    const result = await db.query(
        `
        UPDATE collections

        SET
            description = CASE
                WHEN $2::BOOLEAN
                    THEN $3::TEXT
                ELSE description
            END,

            notes = CASE
                WHEN $4::BOOLEAN
                    THEN $5::TEXT
                ELSE notes
            END,

            updated_at = NOW()

        WHERE id = $1
          AND merged_into_id IS NULL

        RETURNING *
        `,
        [
            id,
            description !== undefined,
            description ?? null,
            notes !== undefined,
            notes ?? null
        ]
    );

    return result.rows[0] || null;
}


async function assignPostToCollection(
    {
        collectionId,
        postId,
        notes = null
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => assignPostToCollection(
                {
                    collectionId,
                    postId,
                    notes
                },
                client
            )
        );
    }

    await requireActiveCollection(
        collectionId,
        db
    );

    const result = await db.query(
        `
        INSERT INTO collection_posts (
            collection_id,
            post_id,
            notes,
            assignment_method
        )

        VALUES ($1, $2, $3, 'manual')

        ON CONFLICT (
            collection_id,
            post_id
        )

        DO NOTHING

        RETURNING *
        `,
        [
            collectionId,
            postId,
            notes
        ]
    );

    if (result.rowCount === 1) {
        return {
            membership: result.rows[0],
            isNew: true
        };
    }

    const existing = await db.query(
        `
        SELECT *
        FROM collection_posts

        WHERE collection_id = $1
          AND post_id = $2
        `,
        [collectionId, postId]
    );

    return {
        membership: existing.rows[0],
        isNew: false
    };
}


async function assignPostsToCollection(
    collectionId,
    postIds,
    db = null
) {
    if (!Array.isArray(postIds)) {
        throw new TypeError(
            "Post IDs must be an array."
        );
    }

    if (!db) {
        return withTransaction(
            client => assignPostsToCollection(
                collectionId,
                postIds,
                client
            )
        );
    }

    await requireActiveCollection(
        collectionId,
        db
    );

    const uniqueIds = [
        ...new Set(postIds.map(String))
    ];

    const result = await db.query(
        `
        INSERT INTO collection_posts (
            collection_id,
            post_id,
            assignment_method
        )

        SELECT
            $1,
            ids.post_id,
            'manual'

        FROM UNNEST(
            $2::BIGINT[]
        ) AS ids(post_id)

        ON CONFLICT (
            collection_id,
            post_id
        )

        DO NOTHING

        RETURNING *
        `,
        [
            collectionId,
            uniqueIds
        ]
    );

    return {
        requestedCount: uniqueIds.length,
        assignedCount: result.rowCount,
        existingCount:
            uniqueIds.length - result.rowCount,
        memberships: result.rows
    };
}


async function removePostsFromCollection(
    collectionId,
    postIds,
    db = null
) {
    if (!Array.isArray(postIds)) {
        throw new TypeError(
            "Post IDs must be an array."
        );
    }

    if (!db) {
        return withTransaction(
            client => removePostsFromCollection(
                collectionId,
                postIds,
                client
            )
        );
    }

    await requireActiveCollection(
        collectionId,
        db
    );

    const result = await db.query(
        `
        DELETE FROM collection_posts

        WHERE collection_id = $1
          AND post_id = ANY($2::BIGINT[])

        RETURNING *
        `,
        [
            collectionId,
            postIds
        ]
    );

    return {
        removedCount: result.rowCount,
        memberships: result.rows
    };
}


async function removePostFromCollection(
    collectionId,
    postId,
    db = null
) {
    const result =
        await removePostsFromCollection(
            collectionId,
            [postId],
            db
        );

    return result.removedCount === 1;
}


async function updateMembershipNotes(
    collectionId,
    postId,
    notes,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => updateMembershipNotes(
                collectionId,
                postId,
                notes,
                client
            )
        );
    }

    await requireActiveCollection(
        collectionId,
        db
    );

    const result = await db.query(
        `
        UPDATE collection_posts

        SET
            notes = $3,
            updated_at = NOW()

        WHERE collection_id = $1
          AND post_id = $2

        RETURNING *
        `,
        [
            collectionId,
            postId,
            notes
        ]
    );

    return result.rows[0] || null;
}


async function listCollectionPosts(
    collectionId,
    {
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    validatePagination(limit, offset);

    const result = await db.query(
        `
        SELECT
            p.*,

            COALESCE(
                p.custom_title,
                p.original_title
            ) AS display_title,

            w.code AS website_code,

            cp.notes AS membership_notes,
            cp.assignment_method,
            cp.assigned_at

        FROM collection_posts AS cp

        JOIN posts AS p
            ON p.id = cp.post_id

        JOIN websites AS w
            ON w.id = p.website_id

        WHERE cp.collection_id = $1

        ORDER BY
            p.published_at ASC NULLS LAST,
            p.id ASC

        LIMIT $2
        OFFSET $3
        `,
        [
            collectionId,
            limit,
            offset
        ]
    );

    return result.rows;
}


async function listPostCollections(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            c.*,
            cp.notes AS membership_notes,
            cp.assignment_method,
            cp.assigned_at

        FROM collection_posts AS cp

        JOIN collections AS c
            ON c.id = cp.collection_id

        WHERE cp.post_id = $1
          AND c.merged_into_id IS NULL

        ORDER BY LOWER(c.name), c.id
        `,
        [postId]
    );

    return result.rows;
}


async function listUnassignedPosts(
    {
        status = null,
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    validatePagination(limit, offset);

    if (
        status !== null &&
        ![
            "pending",
            "completed",
            "ignored"
        ].includes(status)
    ) {
        throw new Error(
            "Invalid post status."
        );
    }

    const result = await db.query(
        `
        SELECT
            p.*,
            w.code AS website_code,

            COALESCE(
                p.custom_title,
                p.original_title
            ) AS display_title

        FROM posts AS p

        JOIN websites AS w
            ON w.id = p.website_id

        WHERE NOT EXISTS (
            SELECT 1

            FROM collection_posts AS cp

            JOIN collections AS c
                ON c.id = cp.collection_id

            WHERE cp.post_id = p.id
              AND c.merged_into_id IS NULL
        )

        AND (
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


async function addCollectionAlias(
    collectionId,
    alias,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => addCollectionAlias(
                collectionId,
                alias,
                client
            )
        );
    }

    await requireActiveCollection(
        collectionId,
        db
    );

    const normalized = normalizeName(alias);

    const result = await db.query(
        `
        INSERT INTO collection_aliases (
            collection_id,
            alias
        )

        VALUES ($1, $2)

        ON CONFLICT (
            collection_id,
            LOWER(BTRIM(alias))
        )

        DO NOTHING

        RETURNING *
        `,
        [
            collectionId,
            normalized
        ]
    );

    if (result.rowCount === 1) {
        return result.rows[0];
    }

    const existing = await db.query(
        `
        SELECT *
        FROM collection_aliases

        WHERE collection_id = $1

          AND LOWER(BTRIM(alias)) =
              LOWER(BTRIM($2))
        `,
        [
            collectionId,
            normalized
        ]
    );

    return existing.rows[0];
}


async function listCollectionAliases(
    collectionId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM collection_aliases

        WHERE collection_id = $1

        ORDER BY LOWER(alias), id
        `,
        [collectionId]
    );

    return result.rows;
}


async function removeCollectionAlias(
    collectionId,
    aliasId,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => removeCollectionAlias(
                collectionId,
                aliasId,
                client
            )
        );
    }

    await requireActiveCollection(
        collectionId,
        db
    );

    const result = await db.query(
        `
        DELETE FROM collection_aliases

        WHERE id = $1
          AND collection_id = $2
        `,
        [
            aliasId,
            collectionId
        ]
    );

    return result.rowCount === 1;
}


async function searchCollections(
    searchText,
    {
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    validatePagination(limit, offset);

    const search = normalizeName(searchText);

    const result = await db.query(
        `
        SELECT c.*

        FROM collections AS c

        WHERE c.merged_into_id IS NULL

          AND (
              STRPOS(
                  LOWER(c.name),
                  LOWER($1)
              ) > 0

              OR STRPOS(
                  LOWER(
                      COALESCE(c.description, '')
                  ),
                  LOWER($1)
              ) > 0

              OR STRPOS(
                  LOWER(
                      COALESCE(c.notes, '')
                  ),
                  LOWER($1)
              ) > 0

              OR EXISTS (
                  SELECT 1

                  FROM collection_aliases AS ca

                  WHERE ca.collection_id = c.id

                    AND STRPOS(
                        LOWER(ca.alias),
                        LOWER($1)
                    ) > 0
              )
          )

        ORDER BY LOWER(c.name), c.id

        LIMIT $2
        OFFSET $3
        `,
        [
            search,
            limit,
            offset
        ]
    );

    return result.rows;
}


async function getCollectionStats(
    collectionId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            c.id AS collection_id,

            COUNT(p.id) AS total_posts,

            COUNT(p.id) FILTER (
                WHERE p.status = 'pending'
            ) AS pending_posts,

            COUNT(p.id) FILTER (
                WHERE p.status = 'completed'
            ) AS completed_posts,

            COUNT(p.id) FILTER (
                WHERE p.status = 'ignored'
            ) AS ignored_posts,

            MIN(p.published_at)
                AS earliest_post,

            MAX(p.published_at)
                AS latest_post

        FROM collections AS c

        LEFT JOIN collection_posts AS cp
            ON cp.collection_id = c.id

        LEFT JOIN posts AS p
            ON p.id = cp.post_id

        WHERE c.id = $1

        GROUP BY c.id
        `,
        [collectionId]
    );

    return result.rows[0] || null;
}


async function mergeCollections(
    sourceCollectionId,
    targetCollectionId,
    db = null
) {
    if (
        String(sourceCollectionId) ===
        String(targetCollectionId)
    ) {
        throw new Error(
            "Cannot merge a collection into itself."
        );
    }

    if (!db) {
        return withTransaction(
            client => mergeCollections(
                sourceCollectionId,
                targetCollectionId,
                client
            )
        );
    }

    const locked = await db.query(
        `
        SELECT *

        FROM collections

        WHERE id = ANY($1::BIGINT[])
          AND merged_into_id IS NULL

        ORDER BY id

        FOR UPDATE
        `,
        [[
            sourceCollectionId,
            targetCollectionId
        ]]
    );

    if (locked.rowCount !== 2) {
        throw new Error(
            "Both collections must exist and be active."
        );
    }

    const source = locked.rows.find(
        collection =>
            String(collection.id) ===
            String(sourceCollectionId)
    );

    const target = locked.rows.find(
        collection =>
            String(collection.id) ===
            String(targetCollectionId)
    );

    const memberships = await db.query(
        `
        INSERT INTO collection_posts (
            collection_id,
            post_id,
            notes,
            assignment_method,
            assigned_at
        )

        SELECT
            $2,
            post_id,
            notes,
            assignment_method,
            assigned_at

        FROM collection_posts

        WHERE collection_id = $1

        ON CONFLICT (
            collection_id,
            post_id
        )

        DO UPDATE SET

            notes = CASE

                WHEN EXCLUDED.notes IS NULL
                    THEN collection_posts.notes

                WHEN collection_posts.notes IS NULL
                    THEN EXCLUDED.notes

                WHEN collection_posts.notes =
                    EXCLUDED.notes
                    THEN collection_posts.notes

                ELSE
                    collection_posts.notes ||
                    E'\\n\\n' ||
                    EXCLUDED.notes
            END,

            assigned_at = LEAST(
                collection_posts.assigned_at,
                EXCLUDED.assigned_at
            ),

            updated_at = NOW()

        RETURNING post_id
        `,
        [
            sourceCollectionId,
            targetCollectionId
        ]
    );

    await db.query(
        `
        INSERT INTO collection_aliases (
            collection_id,
            alias
        )

        SELECT
            $2,
            alias

        FROM collection_aliases

        WHERE collection_id = $1

        ON CONFLICT (
            collection_id,
            LOWER(BTRIM(alias))
        )

        DO NOTHING
        `,
        [
            sourceCollectionId,
            targetCollectionId
        ]
    );

    await addCollectionAlias(
        targetCollectionId,
        source.name,
        db
    );

    const removed = await db.query(
        `
        DELETE FROM collection_posts

        WHERE collection_id = $1
        `,
        [sourceCollectionId]
    );

    await db.query(
        `
        UPDATE collections

        SET
            merged_into_id = $2,
            updated_at = NOW()

        WHERE id = $1
        `,
        [
            sourceCollectionId,
            targetCollectionId
        ]
    );

    return {
        sourceCollectionId: source.id,
        targetCollectionId: target.id,
        sourceCollectionName: source.name,
        targetCollectionName: target.name,
        processedMemberships:
            memberships.rowCount,
        removedSourceMemberships:
            removed.rowCount
    };
}


module.exports = {
    createCollection,
    getCollectionById,
    getCollectionByName,
    listCollections,
    renameCollection,
    updateCollectionDetails,
    assignPostToCollection,
    assignPostsToCollection,
    removePostFromCollection,
    removePostsFromCollection,
    updateMembershipNotes,
    listCollectionPosts,
    listPostCollections,
    listUnassignedPosts,
    addCollectionAlias,
    listCollectionAliases,
    removeCollectionAlias,
    searchCollections,
    getCollectionStats,
    mergeCollections
};