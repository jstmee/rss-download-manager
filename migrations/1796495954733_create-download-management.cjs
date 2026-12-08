exports.up = (pgm) => {
    pgm.sql(`
        CREATE TABLE download_jobs (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            post_id BIGINT NOT NULL
                REFERENCES posts(id) ON DELETE RESTRICT,

            host_id BIGINT
                REFERENCES hosts(id) ON DELETE RESTRICT,

            status TEXT NOT NULL DEFAULT 'queued',

            priority INTEGER NOT NULL DEFAULT 100,

            retry_mode TEXT,
            next_retry_at TIMESTAMPTZ,

            automatic_retry_count INTEGER NOT NULL DEFAULT 0,

            last_error_code TEXT,
            last_error_message TEXT,

            worker_id TEXT,
            claim_token UUID,
            claimed_at TIMESTAMPTZ,
            heartbeat_at TIMESTAMPTZ,
            lease_expires_at TIMESTAMPTZ,

            started_at TIMESTAMPTZ,
            completed_at TIMESTAMPTZ,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT download_jobs_valid_status
                CHECK (status IN (
                    'queued',
                    'no_preferred_host',
                    'downloading',
                    'partial',
                    'failed',
                    'interrupted',
                    'completed',
                    'cancelled'
                )),

            CONSTRAINT download_jobs_valid_retry_mode
                CHECK (retry_mode IN (
                    'automatic',
                    'manual'
                )),

            CONSTRAINT download_jobs_valid_priority
                CHECK (priority >= 0),

            CONSTRAINT download_jobs_valid_retry_count
                CHECK (automatic_retry_count >= 0),

            CONSTRAINT download_jobs_valid_claim
                CHECK (
                    (
                        status = 'downloading'
                        AND worker_id IS NOT NULL
                        AND claim_token IS NOT NULL
                        AND claimed_at IS NOT NULL
                        AND heartbeat_at IS NOT NULL
                        AND lease_expires_at IS NOT NULL
                    )
                    OR
                    (
                        status <> 'downloading'
                        AND worker_id IS NULL
                        AND claim_token IS NULL
                        AND claimed_at IS NULL
                        AND heartbeat_at IS NULL
                        AND lease_expires_at IS NULL
                    )
                ),

            CONSTRAINT download_jobs_valid_lease
                CHECK (
                    lease_expires_at IS NULL
                    OR lease_expires_at > heartbeat_at
                )
        );

        CREATE UNIQUE INDEX download_jobs_active_post_idx
            ON download_jobs (post_id)
            WHERE status NOT IN ('completed', 'cancelled');

        CREATE INDEX download_jobs_queued_idx
            ON download_jobs (priority, created_at, id)
            WHERE status = 'queued';

        CREATE INDEX download_jobs_retry_idx
            ON download_jobs (next_retry_at, priority, id)
            WHERE retry_mode = 'automatic'
                AND status IN (
                    'partial',
                    'failed',
                    'interrupted'
                );

        CREATE INDEX download_jobs_expired_lease_idx
            ON download_jobs (lease_expires_at)
            WHERE status = 'downloading';

        CREATE INDEX download_jobs_post_idx
            ON download_jobs (post_id);

        CREATE INDEX download_jobs_host_idx
            ON download_jobs (host_id);

        ALTER TABLE download_jobs
            ADD CONSTRAINT download_jobs_id_post_unique
            UNIQUE (id, post_id);

        ALTER TABLE post_links
            ADD CONSTRAINT post_links_id_post_unique
            UNIQUE (id, post_id);

        CREATE TABLE download_files (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            job_id BIGINT NOT NULL,
            post_id BIGINT NOT NULL,
            post_link_id BIGINT NOT NULL,

            file_name TEXT,

            status TEXT NOT NULL DEFAULT 'pending',

            expected_bytes BIGINT,
            downloaded_bytes BIGINT NOT NULL DEFAULT 0,

            etag TEXT,
            sha256 TEXT,
            blake3 TEXT,

            last_error_code TEXT,
            last_error_message TEXT,

            started_at TIMESTAMPTZ,
            completed_at TIMESTAMPTZ,
            last_verified_at TIMESTAMPTZ,

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            CONSTRAINT download_files_job_fkey
                FOREIGN KEY (job_id, post_id)
                REFERENCES download_jobs(id, post_id)
                ON DELETE RESTRICT,

            CONSTRAINT download_files_link_fkey
                FOREIGN KEY (post_link_id, post_id)
                REFERENCES post_links(id, post_id)
                ON DELETE RESTRICT,

            CONSTRAINT download_files_job_link_unique
                UNIQUE (job_id, post_link_id),

            CONSTRAINT download_files_id_job_unique
                UNIQUE (id, job_id),

            CONSTRAINT download_files_valid_status
                CHECK (status IN (
                    'pending',
                    'downloading',
                    'partial',
                    'failed',
                    'interrupted',
                    'completed',
                    'cancelled'
                )),

            CONSTRAINT download_files_valid_expected_bytes
                CHECK (expected_bytes > 0),

            CONSTRAINT download_files_valid_downloaded_bytes
                CHECK (downloaded_bytes >= 0),

            CONSTRAINT download_files_valid_progress
                CHECK (
                    expected_bytes IS NULL
                    OR downloaded_bytes <= expected_bytes
                ),

            CONSTRAINT download_files_valid_completion
                CHECK (
                    status <> 'completed'
                    OR (
                        file_name IS NOT NULL
                        AND expected_bytes IS NOT NULL
                        AND downloaded_bytes = expected_bytes
                        AND completed_at IS NOT NULL
                    )
                ),

            CONSTRAINT download_files_valid_sha256
                CHECK (
                    sha256 IS NULL
                    OR sha256 ~ '^[a-f0-9]{64}$'
                ),

            CONSTRAINT download_files_valid_blake3
                CHECK (
                    blake3 IS NULL
                    OR blake3 ~ '^[a-f0-9]{64}$'
                )
        );

        CREATE INDEX download_files_job_status_idx
            ON download_files (job_id, status);

        CREATE INDEX download_files_post_idx
            ON download_files (post_id);

        CREATE INDEX download_files_link_idx
            ON download_files (post_link_id);

        CREATE INDEX download_files_sha256_idx
            ON download_files (sha256)
            WHERE sha256 IS NOT NULL;

        CREATE INDEX download_files_blake3_idx
            ON download_files (blake3)
            WHERE blake3 IS NOT NULL;

        CREATE TABLE download_attempts (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

            job_id BIGINT NOT NULL
                REFERENCES download_jobs(id)
                ON DELETE RESTRICT,

            download_file_id BIGINT,

            worker_id TEXT,

            attempt_number INTEGER NOT NULL,

            status TEXT NOT NULL DEFAULT 'running',

            error_code TEXT,
            error_message TEXT,

            http_status INTEGER,
            retryable BOOLEAN,
            retry_after_ms BIGINT,

            bytes_before BIGINT NOT NULL DEFAULT 0,
            bytes_after BIGINT,

            started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            finished_at TIMESTAMPTZ,

            CONSTRAINT download_attempts_file_fkey
                FOREIGN KEY (download_file_id, job_id)
                REFERENCES download_files(id, job_id)
                ON DELETE RESTRICT,

            CONSTRAINT download_attempts_number_unique
                UNIQUE (job_id, attempt_number),

            CONSTRAINT download_attempts_valid_number
                CHECK (attempt_number > 0),

            CONSTRAINT download_attempts_valid_status
                CHECK (status IN (
                    'running',
                    'succeeded',
                    'failed',
                    'interrupted',
                    'cancelled'
                )),

            CONSTRAINT download_attempts_valid_http_status
                CHECK (http_status BETWEEN 100 AND 599),

            CONSTRAINT download_attempts_valid_retry_after
                CHECK (retry_after_ms >= 0),

            CONSTRAINT download_attempts_valid_bytes_before
                CHECK (bytes_before >= 0),

            CONSTRAINT download_attempts_valid_bytes_after
                CHECK (bytes_after >= 0),

            CONSTRAINT download_attempts_valid_dates
                CHECK (
                    finished_at IS NULL
                    OR finished_at >= started_at
                ),

            CONSTRAINT download_attempts_valid_finish
                CHECK (
                    (status = 'running' AND finished_at IS NULL)
                    OR
                    (status <> 'running' AND finished_at IS NOT NULL)
                )
        );

        CREATE INDEX download_attempts_job_idx
            ON download_attempts (job_id, started_at DESC);

        CREATE INDEX download_attempts_file_idx
            ON download_attempts (download_file_id);
    `);
};

exports.down = (pgm) => {
    pgm.sql(`
        DROP TABLE download_attempts;
        DROP TABLE download_files;
        DROP TABLE download_jobs;

        ALTER TABLE post_links
            DROP CONSTRAINT post_links_id_post_unique;
    `);
};