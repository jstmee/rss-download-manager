exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE posts (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            website_id BIGINT NOT NULL
                REFERENCES websites(id) ON DELETE RESTRICT,

            canonical_feed_id BIGINT NOT NULL,

            external_post_id TEXT NOT NULL,
            unique_id TEXT NOT NULL UNIQUE,

            original_title TEXT NOT NULL,
            custom_title TEXT,

            original_url TEXT NOT NULL,
            description TEXT,

            published_at TIMESTAMPTZ,

            status TEXT NOT NULL DEFAULT 'pending',

            ignore_reason TEXT,
            ignored_at TIMESTAMPTZ,

            completion_method TEXT,
            completed_at TIMESTAMPTZ,

            first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT posts_website_external_id_unique
                UNIQUE (website_id, external_post_id),

            CONSTRAINT posts_valid_status
                CHECK (status IN (
                    'pending',
                    'completed',
                    'ignored'
                )),

            CONSTRAINT posts_valid_completion_method
                CHECK (completion_method IN (
                    'manual',
                    'automatic'
                )),

            CONSTRAINT posts_external_id_not_empty
                CHECK (BTRIM(external_post_id) <> ''),

            CONSTRAINT posts_unique_id_not_empty
                CHECK (BTRIM(unique_id) <> ''),

            CONSTRAINT posts_original_title_not_empty
                CHECK (BTRIM(original_title) <> ''),

            CONSTRAINT posts_custom_title_not_empty
                CHECK (
                    custom_title IS NULL
                    OR BTRIM(custom_title) <> ''
                ),

            CONSTRAINT posts_valid_seen_dates
                CHECK (last_seen_at >= first_seen_at)
        );

        ALTER TABLE feeds
            ADD CONSTRAINT feeds_id_website_unique
            UNIQUE (id, website_id);

        ALTER TABLE posts
            ADD CONSTRAINT posts_canonical_feed_fkey
            FOREIGN KEY (canonical_feed_id, website_id)
            REFERENCES feeds(id, website_id)
            ON DELETE RESTRICT;

        CREATE TABLE post_feeds (
            post_id BIGINT NOT NULL
                REFERENCES posts(id) ON DELETE RESTRICT,

            feed_id BIGINT NOT NULL
                REFERENCES feeds(id) ON DELETE RESTRICT,

            first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            PRIMARY KEY (post_id, feed_id),

            CONSTRAINT post_feeds_valid_seen_dates
                CHECK (last_seen_at >= first_seen_at)
        );

        CREATE INDEX posts_pending_idx
            ON posts (published_at, id)
            WHERE status = 'pending';

        CREATE INDEX posts_status_idx
            ON posts (status);

        CREATE INDEX posts_canonical_feed_idx
            ON posts (canonical_feed_id);

        CREATE INDEX post_feeds_feed_idx
            ON post_feeds (feed_id, post_id);
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE post_feeds;
        DROP TABLE posts;

        ALTER TABLE feeds
            DROP CONSTRAINT feeds_id_website_unique;
    `);
};