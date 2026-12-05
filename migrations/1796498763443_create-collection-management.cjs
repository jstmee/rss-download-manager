exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE collections (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            name TEXT NOT NULL,
            description TEXT,
            notes TEXT,

            merged_into_id BIGINT
                REFERENCES collections(id)
                ON DELETE RESTRICT,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT collections_name_not_empty
                CHECK (BTRIM(name) <> ''),

            CONSTRAINT collections_no_self_merge
                CHECK (merged_into_id <> id)
        );

        CREATE UNIQUE INDEX collections_name_unique_idx
            ON collections (LOWER(BTRIM(name)))
            WHERE merged_into_id IS NULL;

        CREATE INDEX collections_merged_into_idx
            ON collections (merged_into_id);

        CREATE TABLE collection_posts (
            collection_id BIGINT NOT NULL
                REFERENCES collections(id)
                ON DELETE RESTRICT,

            post_id BIGINT NOT NULL
                REFERENCES posts(id)
                ON DELETE RESTRICT,

            notes TEXT,

            assignment_method TEXT NOT NULL DEFAULT 'manual',

            assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            PRIMARY KEY (collection_id, post_id),

            CONSTRAINT collection_posts_valid_method
                CHECK (assignment_method IN (
                    'manual',
                    'accepted_suggestion',
                    'imported'
                ))
        );

        CREATE INDEX collection_posts_post_idx
            ON collection_posts (post_id, collection_id);

        CREATE TABLE collection_aliases (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            collection_id BIGINT NOT NULL
                REFERENCES collections(id)
                ON DELETE RESTRICT,

            alias TEXT NOT NULL,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT collection_aliases_not_empty
                CHECK (BTRIM(alias) <> '')
        );

        CREATE UNIQUE INDEX collection_aliases_unique_idx
            ON collection_aliases (
                collection_id,
                LOWER(BTRIM(alias))
            );

        CREATE INDEX collection_aliases_search_idx
            ON collection_aliases (LOWER(BTRIM(alias)));

        CREATE TABLE collection_suggestions (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            collection_id BIGINT NOT NULL
                REFERENCES collections(id)
                ON DELETE RESTRICT,

            post_id BIGINT NOT NULL
                REFERENCES posts(id)
                ON DELETE RESTRICT,

            matching_method TEXT NOT NULL,

            confidence NUMERIC(5, 4),

            reason TEXT,

            evidence JSONB NOT NULL DEFAULT '{}'::jsonb,

            status TEXT NOT NULL DEFAULT 'pending',

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            reviewed_at TIMESTAMPTZ,

            CONSTRAINT collection_suggestions_unique
                UNIQUE (collection_id, post_id),

            CONSTRAINT collection_suggestions_valid_method
                CHECK (BTRIM(matching_method) <> ''),

            CONSTRAINT collection_suggestions_valid_confidence
                CHECK (
                    confidence >= 0
                    AND confidence <= 1
                ),

            CONSTRAINT collection_suggestions_valid_status
                CHECK (status IN (
                    'pending',
                    'accepted',
                    'rejected'
                )),

            CONSTRAINT collection_suggestions_valid_evidence
                CHECK (jsonb_typeof(evidence) = 'object'),

            CONSTRAINT collection_suggestions_valid_review
                CHECK (
                    (
                        status = 'pending'
                        AND reviewed_at IS NULL
                    )
                    OR
                    (
                        status IN ('accepted', 'rejected')
                        AND reviewed_at IS NOT NULL
                    )
                )
        );

        CREATE INDEX collection_suggestions_pending_idx
            ON collection_suggestions (
                confidence DESC NULLS LAST,
                created_at,
                id
            )
            WHERE status = 'pending';

        CREATE INDEX collection_suggestions_post_idx
            ON collection_suggestions (post_id);
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE collection_suggestions;
        DROP TABLE collection_aliases;
        DROP TABLE collection_posts;
        DROP TABLE collections;
    `);
};