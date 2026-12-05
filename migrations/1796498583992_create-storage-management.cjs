exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE storage_locations (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,

            machine_id TEXT NOT NULL,

            storage_type TEXT NOT NULL DEFAULT 'local',

            purpose TEXT NOT NULL DEFAULT 'downloads',

            root_path TEXT NOT NULL,

            volume_identifier TEXT,

            enabled BOOLEAN NOT NULL DEFAULT TRUE,

            availability_status TEXT NOT NULL DEFAULT 'unknown',

            total_bytes BIGINT,
            available_bytes BIGINT,

            last_checked_at TIMESTAMPTZ,
            last_error TEXT,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT storage_locations_code_format
                CHECK (code ~ '^[a-z0-9-]{1,50}$'),

            CONSTRAINT storage_locations_valid_type
                CHECK (storage_type IN (
                    'local',
                    'external',
                    'network',
                    'server'
                )),

            CONSTRAINT storage_locations_valid_purpose
                CHECK (purpose IN (
                    'downloads',
                    'staging',
                    'archive',
                    'backup',
                    'general'
                )),

            CONSTRAINT storage_locations_valid_availability
                CHECK (availability_status IN (
                    'unknown',
                    'online',
                    'offline',
                    'error'
                )),

            CONSTRAINT storage_locations_root_unique
                UNIQUE (machine_id, root_path),

            CONSTRAINT storage_locations_root_not_empty
                CHECK (BTRIM(root_path) <> ''),

            CONSTRAINT storage_locations_machine_not_empty
                CHECK (BTRIM(machine_id) <> ''),

            CONSTRAINT storage_locations_valid_total_bytes
                CHECK (total_bytes >= 0),

            CONSTRAINT storage_locations_valid_available_bytes
                CHECK (available_bytes >= 0),

            CONSTRAINT storage_locations_valid_capacity
                CHECK (
                    total_bytes IS NULL
                    OR available_bytes IS NULL
                    OR available_bytes <= total_bytes
                )
        );

        ALTER TABLE posts
            ADD COLUMN storage_location_id BIGINT
                REFERENCES storage_locations(id)
                ON DELETE RESTRICT,

            ADD COLUMN folder_relative_path TEXT,

            ADD CONSTRAINT posts_storage_path_pair
                CHECK (
                    (storage_location_id IS NULL)
                    =
                    (folder_relative_path IS NULL)
                );

        ALTER TABLE download_files
            ADD COLUMN storage_location_id BIGINT
                REFERENCES storage_locations(id)
                ON DELETE RESTRICT,

            ADD COLUMN relative_path TEXT,

            ADD COLUMN partial_storage_location_id BIGINT
                REFERENCES storage_locations(id)
                ON DELETE RESTRICT,

            ADD COLUMN partial_relative_path TEXT,

            ADD COLUMN storage_status TEXT NOT NULL
                DEFAULT 'unknown',

            ADD CONSTRAINT download_files_storage_path_pair
                CHECK (
                    (storage_location_id IS NULL)
                    =
                    (relative_path IS NULL)
                ),

            ADD CONSTRAINT download_files_partial_path_pair
                CHECK (
                    (partial_storage_location_id IS NULL)
                    =
                    (partial_relative_path IS NULL)
                ),

            ADD CONSTRAINT download_files_valid_storage_status
                CHECK (storage_status IN (
                    'unknown',
                    'available',
                    'missing',
                    'unavailable',
                    'invalid'
                ));

        CREATE INDEX posts_storage_location_idx
            ON posts (storage_location_id);

        CREATE INDEX download_files_storage_location_idx
            ON download_files (storage_location_id);

        CREATE INDEX download_files_partial_location_idx
            ON download_files (partial_storage_location_id);

        CREATE INDEX download_files_storage_path_idx
            ON download_files (
                storage_location_id,
                relative_path
            );

        CREATE TABLE storage_operations (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            operation_token UUID NOT NULL UNIQUE
                DEFAULT gen_random_uuid(),

            post_id BIGINT
                REFERENCES posts(id)
                ON DELETE RESTRICT,

            download_file_id BIGINT
                REFERENCES download_files(id)
                ON DELETE RESTRICT,

            operation_type TEXT NOT NULL,

            status TEXT NOT NULL DEFAULT 'prepared',

            source_storage_location_id BIGINT NOT NULL
                REFERENCES storage_locations(id)
                ON DELETE RESTRICT,

            source_relative_path TEXT NOT NULL,

            destination_storage_location_id BIGINT NOT NULL
                REFERENCES storage_locations(id)
                ON DELETE RESTRICT,

            destination_relative_path TEXT NOT NULL,

            expected_bytes BIGINT,

            expected_sha256 TEXT,

            operation_details JSONB NOT NULL
                DEFAULT '{}'::jsonb,

            last_error_code TEXT,
            last_error_message TEXT,

            started_at TIMESTAMPTZ,
            completed_at TIMESTAMPTZ,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT storage_operations_valid_type
                CHECK (operation_type IN (
                    'promote_file',
                    'move_file',
                    'rename_file',
                    'move_folder',
                    'rename_folder',
                    'copy_file',
                    'copy_folder'
                )),

            CONSTRAINT storage_operations_valid_status
                CHECK (status IN (
                    'prepared',
                    'in_progress',
                    'filesystem_completed',
                    'committed',
                    'failed',
                    'cancelled'
                )),

            CONSTRAINT storage_operations_has_target
                CHECK (
                    post_id IS NOT NULL
                    OR download_file_id IS NOT NULL
                ),

            CONSTRAINT storage_operations_valid_size
                CHECK (expected_bytes >= 0),

            CONSTRAINT storage_operations_valid_sha256
                CHECK (
                    expected_sha256 IS NULL
                    OR expected_sha256 ~ '^[a-f0-9]{64}$'
                ),

            CONSTRAINT storage_operations_distinct_paths
                CHECK (
                    source_storage_location_id
                        <> destination_storage_location_id
                    OR source_relative_path
                        <> destination_relative_path
                ),

            CONSTRAINT storage_operations_valid_details
                CHECK (
                    jsonb_typeof(operation_details) = 'object'
                ),

            CONSTRAINT storage_operations_valid_completion
                CHECK (
                    status <> 'committed'
                    OR completed_at IS NOT NULL
                )
        );

        CREATE INDEX storage_operations_recovery_idx
            ON storage_operations (status, created_at)
            WHERE status IN (
                'prepared',
                'in_progress',
                'filesystem_completed',
                'failed'
            );

        CREATE INDEX storage_operations_post_idx
            ON storage_operations (post_id);

        CREATE INDEX storage_operations_file_idx
            ON storage_operations (download_file_id);

        CREATE INDEX storage_operations_source_idx
            ON storage_operations (source_storage_location_id);

        CREATE INDEX storage_operations_destination_idx
            ON storage_operations (
                destination_storage_location_id
            );
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE storage_operations;

        DROP INDEX download_files_storage_path_idx;
        DROP INDEX download_files_partial_location_idx;
        DROP INDEX download_files_storage_location_idx;
        DROP INDEX posts_storage_location_idx;

        ALTER TABLE download_files
            DROP CONSTRAINT download_files_storage_path_pair,
            DROP CONSTRAINT download_files_partial_path_pair,
            DROP CONSTRAINT download_files_valid_storage_status,
            DROP COLUMN storage_location_id,
            DROP COLUMN relative_path,
            DROP COLUMN partial_storage_location_id,
            DROP COLUMN partial_relative_path,
            DROP COLUMN storage_status;

        ALTER TABLE posts
            DROP CONSTRAINT posts_storage_path_pair,
            DROP COLUMN storage_location_id,
            DROP COLUMN folder_relative_path;

        DROP TABLE storage_locations;
    `);
};