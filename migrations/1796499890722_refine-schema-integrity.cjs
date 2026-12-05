exports.up = (pgm) => {
    pgm.sql(`

        -- 1. Website validation

        ALTER TABLE websites
            ADD CONSTRAINT websites_name_not_empty
            CHECK (BTRIM(name) <> '');


        -- 2. Post and feed consistency

        ALTER TABLE posts
            ADD CONSTRAINT posts_id_website_unique
            UNIQUE (id, website_id);

        ALTER TABLE post_feeds
            ADD COLUMN website_id BIGINT;

        UPDATE post_feeds AS pf
        SET website_id = p.website_id
        FROM posts AS p
        WHERE pf.post_id = p.id;

        ALTER TABLE post_feeds
            ALTER COLUMN website_id SET NOT NULL;

        ALTER TABLE post_feeds
            ADD CONSTRAINT post_feeds_post_website_fkey
            FOREIGN KEY (post_id, website_id)
            REFERENCES posts (id, website_id)
            ON DELETE RESTRICT;

        ALTER TABLE post_feeds
            ADD CONSTRAINT post_feeds_feed_website_fkey
            FOREIGN KEY (feed_id, website_id)
            REFERENCES feeds (id, website_id)
            ON DELETE RESTRICT;


        -- 3. Ensure canonical feed membership

        INSERT INTO post_feeds (
            post_id,
            feed_id,
            website_id,
            first_seen_at,
            last_seen_at
        )
        SELECT
            id,
            canonical_feed_id,
            website_id,
            first_seen_at,
            last_seen_at
        FROM posts
        ON CONFLICT (post_id, feed_id)
        DO NOTHING;

        ALTER TABLE posts
            ADD CONSTRAINT posts_canonical_membership_fkey
            FOREIGN KEY (id, canonical_feed_id)
            REFERENCES post_feeds (post_id, feed_id)
            DEFERRABLE INITIALLY DEFERRED;


        -- 4. Support manually acquired files

        ALTER TABLE download_files
            ALTER COLUMN post_link_id DROP NOT NULL,
            ALTER COLUMN job_id DROP NOT NULL;

        ALTER TABLE download_files
            ADD CONSTRAINT download_files_post_id_fkey
            FOREIGN KEY (post_id)
            REFERENCES posts (id)
            ON DELETE RESTRICT;

        ALTER TABLE download_files
            ADD COLUMN acquisition_method TEXT
            NOT NULL DEFAULT 'automatic';

        ALTER TABLE download_files
            ADD CONSTRAINT download_files_valid_acquisition
            CHECK (
                acquisition_method IN (
                    'automatic',
                    'manual',
                    'imported'
                )
            );

        ALTER TABLE download_files
            ADD CONSTRAINT download_files_automatic_source
            CHECK (
                acquisition_method <> 'automatic'
                OR (
                    job_id IS NOT NULL
                    AND post_link_id IS NOT NULL
                )
            );

        ALTER TABLE download_files
            ADD CONSTRAINT download_files_id_post_unique
            UNIQUE (id, post_id);


        -- 5. Support multiple physical file copies

        CREATE TABLE file_locations (
            id BIGINT GENERATED ALWAYS AS IDENTITY
                PRIMARY KEY,

            download_file_id BIGINT NOT NULL
                REFERENCES download_files(id)
                ON DELETE RESTRICT,

            storage_location_id BIGINT NOT NULL
                REFERENCES storage_locations(id)
                ON DELETE RESTRICT,

            relative_path TEXT NOT NULL,

            is_primary BOOLEAN NOT NULL DEFAULT FALSE,

            status TEXT NOT NULL DEFAULT 'unknown',

            last_verified_at TIMESTAMPTZ,

            last_error TEXT,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT file_locations_path_not_empty
                CHECK (BTRIM(relative_path) <> ''),

            CONSTRAINT file_locations_valid_status
                CHECK (
                    status IN (
                        'unknown',
                        'available',
                        'missing',
                        'unavailable',
                        'invalid'
                    )
                ),

            CONSTRAINT file_locations_path_unique
                UNIQUE (
                    storage_location_id,
                    relative_path
                )
        );

        CREATE INDEX file_locations_file_idx
            ON file_locations (download_file_id);

        CREATE UNIQUE INDEX file_locations_primary_idx
            ON file_locations (download_file_id)
            WHERE is_primary = TRUE;


        -- 6. Preserve existing file locations

        INSERT INTO file_locations (
            download_file_id,
            storage_location_id,
            relative_path,
            is_primary,
            status,
            last_verified_at
        )
        SELECT
            id,
            storage_location_id,
            relative_path,
            TRUE,
            storage_status,
            last_verified_at
        FROM download_files
        WHERE storage_location_id IS NOT NULL
          AND relative_path IS NOT NULL;


        -- 7. Remove duplicated location information

        ALTER TABLE download_files
            DROP CONSTRAINT download_files_storage_path_pair,
            DROP CONSTRAINT download_files_valid_storage_status;

        ALTER TABLE download_files
            DROP COLUMN storage_location_id,
            DROP COLUMN relative_path,
            DROP COLUMN storage_status;


        -- 8. Storage operation consistency

        ALTER TABLE storage_operations
            ADD CONSTRAINT storage_operations_file_post_fkey
            FOREIGN KEY (download_file_id, post_id)
            REFERENCES download_files (id, post_id)
            ON DELETE RESTRICT;

    `);
};

exports.down = () => {
    throw new Error(
        "This migration cannot be automatically reversed " +
        "because multiple file locations may exist. " +
        "Restore a verified database backup instead."
    );
};