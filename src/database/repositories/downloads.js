const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");

const {
    randomUUID
} = require("node:crypto");


const DEFAULT_LEASE_SECONDS = 120;

const DEFAULT_RETRY_DELAY_MS = 300000;


function validateLeaseSeconds(seconds) {
    if (
        !Number.isInteger(seconds) ||
        seconds < 10 ||
        seconds > 3600
    ) {
        throw new Error(
            "Invalid worker lease duration."
        );
    }
}


async function createDownloadJob(
    {
        postId,
        hostId = null,
        priority = 100
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => createDownloadJob(
                {
                    postId,
                    hostId,
                    priority
                },
                client
            )
        );
    }

    const postResult = await db.query(
        `
        SELECT id, status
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

    if (post.status !== "pending") {
        throw new Error(
            "Only pending posts can receive download jobs."
        );
    }

    const existing = await getActiveDownloadJob(
        postId,
        db
    );

    if (existing) {
        return {
            job: existing,
            isNew: false
        };
    }

    const result = await db.query(
        `
        INSERT INTO download_jobs (
            post_id,
            host_id,
            status,
            priority
        )
        VALUES (
            $1,
            $2,
            CASE
                WHEN $2::BIGINT IS NULL
                    THEN 'no_preferred_host'
                ELSE 'queued'
            END,
            $3
        )
        RETURNING *
        `,
        [
            postId,
            hostId,
            priority
        ]
    );

    return {
        job: result.rows[0],
        isNew: true
    };
}


async function getDownloadJobById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM download_jobs
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}


async function getActiveDownloadJob(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM download_jobs
        WHERE post_id = $1
          AND status NOT IN (
              'completed',
              'cancelled'
          )
        `,
        [postId]
    );

    return result.rows[0] || null;
}


async function listDownloadJobs(
    {
        status = null,
        limit = 100,
        offset = 0
    } = {},
    db = pool
) {
    const validStatuses = [
        "queued",
        "no_preferred_host",
        "downloading",
        "partial",
        "failed",
        "interrupted",
        "completed",
        "cancelled"
    ];

    if (
        status !== null &&
        !validStatuses.includes(status)
    ) {
        throw new Error(
            "Invalid download job status."
        );
    }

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
        SELECT
            dj.*,
            p.unique_id,
            p.original_title,
            p.published_at,
            h.code AS host_code

        FROM download_jobs AS dj

        JOIN posts AS p
            ON p.id = dj.post_id

        LEFT JOIN hosts AS h
            ON h.id = dj.host_id

        WHERE (
            $1::TEXT IS NULL
            OR dj.status = $1
        )

        ORDER BY
            p.published_at ASC NULLS LAST,
            dj.id ASC

        LIMIT $2
        OFFSET $3
        `,
        [status, limit, offset]
    );

    return result.rows;
}


async function assignJobHost(
    jobId,
    hostId,
    db = pool
) {
    const result = await db.query(
        `
        UPDATE download_jobs AS dj

        SET
            host_id = $2,
            status = 'queued',
            retry_mode = NULL,
            next_retry_at = NULL,
            updated_at = NOW()

        FROM posts AS p, hosts AS h

        WHERE dj.id = $1
          AND p.id = dj.post_id
          AND p.status = 'pending'
          AND h.id = $2
          AND h.enabled = TRUE
          AND h.automatic_download_enabled = TRUE
          AND dj.status = 'no_preferred_host'

        RETURNING dj.*
        `,
        [jobId, hostId]
    );

    return result.rows[0] || null;
}


async function claimNextDownloadJob(
    workerId,
    {
        leaseSeconds = DEFAULT_LEASE_SECONDS
    } = {},
    db = pool
) {
    if (
        typeof workerId !== "string" ||
        workerId.trim() === ""
    ) {
        throw new Error(
            "Worker ID is required."
        );
    }

    validateLeaseSeconds(leaseSeconds);

    const claimToken = randomUUID();

    const result = await db.query(
        `
        WITH candidate AS (
            SELECT dj.id

            FROM download_jobs AS dj

            JOIN posts AS p
                ON p.id = dj.post_id

            JOIN hosts AS h
                ON h.id = dj.host_id

            WHERE p.status = 'pending'
              AND h.enabled = TRUE
              AND h.automatic_download_enabled = TRUE

              AND (
                  dj.status = 'queued'

                  OR (
                      dj.status IN (
                          'partial',
                          'failed',
                          'interrupted'
                      )

                      AND dj.retry_mode = 'automatic'

                      AND (
                          dj.next_retry_at IS NULL
                          OR dj.next_retry_at <= NOW()
                      )
                  )
              )

            ORDER BY
                dj.priority ASC,
                p.published_at ASC NULLS LAST,
                dj.id ASC

            LIMIT 1

            FOR UPDATE OF dj SKIP LOCKED
        )

        UPDATE download_jobs AS dj

        SET
            status = 'downloading',
            worker_id = $1,
            claim_token = $2,
            claimed_at = NOW(),
            heartbeat_at = NOW(),

            lease_expires_at =
                NOW() + $3 * INTERVAL '1 second',

            started_at = COALESCE(
                dj.started_at,
                NOW()
            ),

            retry_mode = NULL,
            next_retry_at = NULL,
            updated_at = NOW()

        FROM candidate

        WHERE dj.id = candidate.id

        RETURNING dj.*
        `,
        [
            workerId,
            claimToken,
            leaseSeconds
        ]
    );

    return result.rows[0] || null;
}


async function renewJobLease(
    jobId,
    claimToken,
    leaseSeconds = DEFAULT_LEASE_SECONDS,
    db = pool
) {
    validateLeaseSeconds(leaseSeconds);

    const result = await db.query(
        `
        UPDATE download_jobs

        SET
            heartbeat_at = NOW(),

            lease_expires_at =
                NOW() + $3 * INTERVAL '1 second',

            updated_at = NOW()

        WHERE id = $1
          AND claim_token = $2
          AND status = 'downloading'
          AND lease_expires_at > NOW()

        RETURNING *
        `,
        [
            jobId,
            claimToken,
            leaseSeconds
        ]
    );

    return result.rows[0] || null;
}


async function requireActiveClaim(
    jobId,
    claimToken,
    db
) {
    const result = await db.query(
        `
        SELECT *

        FROM download_jobs

        WHERE id = $1
          AND claim_token = $2
          AND status = 'downloading'
          AND lease_expires_at > NOW()

        FOR UPDATE
        `,
        [
            jobId,
            claimToken
        ]
    );

    if (result.rowCount !== 1) {
        const error = new Error(
            "Download job claim is no longer valid."
        );

        error.code = "DOWNLOAD_CLAIM_LOST";

        throw error;
    }

    return result.rows[0];
}


async function ensureDownloadFile(
    {
        jobId,
        claimToken,
        postLinkId
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => ensureDownloadFile(
                {
                    jobId,
                    claimToken,
                    postLinkId
                },
                client
            )
        );
    }

    const job = await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const result = await db.query(
        `
        INSERT INTO download_files (
            job_id,
            post_id,
            post_link_id,
            acquisition_method
        )

        SELECT
            $1,
            $2,
            pl.id,
            'automatic'

        FROM post_links AS pl

        WHERE pl.id = $3
          AND pl.post_id = $2
          AND pl.host_id = $4
          AND pl.status IN (
              'unknown',
              'available'
          )

        ON CONFLICT (job_id, post_link_id)

        DO UPDATE SET
            updated_at = NOW()

        RETURNING *
        `,
        [
            jobId,
            job.post_id,
            postLinkId,
            job.host_id
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Link is not eligible for this download job."
        );
    }

    return result.rows[0];
}


async function listDownloadFiles(
    jobId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            df.*,
            pl.url AS source_url

        FROM download_files AS df

        LEFT JOIN post_links AS pl
            ON pl.id = df.post_link_id

        WHERE df.job_id = $1

        ORDER BY df.id
        `,
        [jobId]
    );

    return result.rows;
}


async function updateFileProgress(
    {
        jobId,
        claimToken,
        fileId,
        downloadedBytes,
        expectedBytes = null,
        fileName = null,
        etag = null
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => updateFileProgress(
                {
                    jobId,
                    claimToken,
                    fileId,
                    downloadedBytes,
                    expectedBytes,
                    fileName,
                    etag
                },
                client
            )
        );
    }

    await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const result = await db.query(
        `
        UPDATE download_files

        SET
            downloaded_bytes = $3,

            expected_bytes = COALESCE(
                expected_bytes,
                $4
            ),

            file_name = COALESCE(
                file_name,
                $5
            ),

            etag = COALESCE(
                etag,
                $6
            ),

            status = 'downloading',

            started_at = COALESCE(
                started_at,
                NOW()
            ),

            updated_at = NOW()

        WHERE id = $1
          AND job_id = $2

          AND status NOT IN (
              'completed',
              'cancelled'
          )

          AND $3 >= downloaded_bytes

          AND (
              $4::BIGINT IS NULL
              OR expected_bytes IS NULL
              OR expected_bytes = $4
          )

          AND (
              $5::TEXT IS NULL
              OR file_name IS NULL
              OR file_name = $5
          )

          AND (
              $6::TEXT IS NULL
              OR etag IS NULL
              OR etag = $6
          )

        RETURNING *
        `,
        [
            fileId,
            jobId,
            downloadedBytes,
            expectedBytes,
            fileName,
            etag
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Invalid file progress or changed file identity."
        );
    }

    return result.rows[0];
}


async function startDownloadAttempt(
    {
        jobId,
        claimToken,
        fileId = null,
        bytesBefore = 0
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => startDownloadAttempt(
                {
                    jobId,
                    claimToken,
                    fileId,
                    bytesBefore
                },
                client
            )
        );
    }

    const job = await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const result = await db.query(
        `
        INSERT INTO download_attempts (
            job_id,
            download_file_id,
            worker_id,
            attempt_number,
            bytes_before
        )

        SELECT
            $1,
            $2,
            $3,

            COALESCE(
                MAX(attempt_number),
                0
            ) + 1,

            $4

        FROM download_attempts

        WHERE job_id = $1

        RETURNING *
        `,
        [
            jobId,
            fileId,
            job.worker_id,
            bytesBefore
        ]
    );

    return result.rows[0];
}


async function finishDownloadAttempt(
    {
        jobId,
        claimToken,
        attemptId,
        status,
        errorCode = null,
        errorMessage = null,
        httpStatus = null,
        retryable = null,
        retryAfterMs = null,
        bytesAfter = null
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => finishDownloadAttempt(
                {
                    jobId,
                    claimToken,
                    attemptId,
                    status,
                    errorCode,
                    errorMessage,
                    httpStatus,
                    retryable,
                    retryAfterMs,
                    bytesAfter
                },
                client
            )
        );
    }

    const validStatuses = [
        "succeeded",
        "failed",
        "interrupted",
        "cancelled"
    ];

    if (!validStatuses.includes(status)) {
        throw new Error(
            "Invalid attempt completion status."
        );
    }

    await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const result = await db.query(
        `
        UPDATE download_attempts

        SET
            status = $3,
            error_code = $4,
            error_message = $5,
            http_status = $6,
            retryable = $7,
            retry_after_ms = $8,
            bytes_after = $9,
            finished_at = NOW()

        WHERE id = $1
          AND job_id = $2
          AND status = 'running'

        RETURNING *
        `,
        [
            attemptId,
            jobId,
            status,
            errorCode,
            errorMessage,
            httpStatus,
            retryable,
            retryAfterMs,
            bytesAfter
        ]
    );

    return result.rows[0] || null;
}


async function listDownloadAttempts(
    jobId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM download_attempts
        WHERE job_id = $1
        ORDER BY attempt_number DESC
        `,
        [jobId]
    );

    return result.rows;
}


async function failDownloadJob(
    {
        jobId,
        claimToken,
        errorCode = null,
        errorMessage = null,
        retryable = false,
        retryAfterMs = 0,
        interrupted = false
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => failDownloadJob(
                {
                    jobId,
                    claimToken,
                    errorCode,
                    errorMessage,
                    retryable,
                    retryAfterMs,
                    interrupted
                },
                client
            )
        );
    }

    if (
        typeof retryable !== "boolean" ||
        typeof interrupted !== "boolean" ||
        !Number.isSafeInteger(retryAfterMs) ||
        retryAfterMs < 0
    ) {
        throw new Error(
            "Invalid retry settings."
        );
    }

    await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    await db.query(
        `
        UPDATE download_files

        SET
            status = CASE
                WHEN $2::BOOLEAN
                    THEN 'interrupted'
                WHEN downloaded_bytes > 0
                    THEN 'partial'
                ELSE 'failed'
            END,

            last_error_code = $3,
            last_error_message = $4,
            updated_at = NOW()

        WHERE job_id = $1
          AND status = 'downloading'
        `,
        [
            jobId,
            interrupted,
            errorCode,
            errorMessage
        ]
    );

    await db.query(
        `
        UPDATE download_attempts

        SET
            status = CASE
                WHEN $2::BOOLEAN
                    THEN 'interrupted'
                ELSE 'failed'
            END,

            error_code = $3,
            error_message = $4,
            retryable = $5,
            retry_after_ms = $6,
            finished_at = NOW()

        WHERE job_id = $1
          AND status = 'running'
        `,
        [
            jobId,
            interrupted,
            errorCode,
            errorMessage,
            retryable,
            retryAfterMs
        ]
    );

    const retryDelay = Math.max(
        DEFAULT_RETRY_DELAY_MS,
        retryAfterMs
    );

    const result = await db.query(
        `
        UPDATE download_jobs AS dj

        SET
            status = CASE
                WHEN $2::BOOLEAN
                    THEN 'interrupted'

                WHEN EXISTS (
                    SELECT 1
                    FROM download_files AS df
                    WHERE df.job_id = dj.id
                      AND (
                          df.status = 'completed'
                          OR df.downloaded_bytes > 0
                      )
                )
                    THEN 'partial'

                ELSE 'failed'
            END,

            retry_mode = CASE
                WHEN $3::BOOLEAN
                    THEN 'automatic'
                ELSE 'manual'
            END,

            next_retry_at = CASE
                WHEN $3::BOOLEAN
                    THEN NOW() +
                        $4 * INTERVAL '1 millisecond'
                ELSE NULL
            END,

            automatic_retry_count =
                automatic_retry_count +
                CASE
                    WHEN $3::BOOLEAN THEN 1
                    ELSE 0
                END,

            last_error_code = $5,
            last_error_message = $6,

            worker_id = NULL,
            claim_token = NULL,
            claimed_at = NULL,
            heartbeat_at = NULL,
            lease_expires_at = NULL,

            updated_at = NOW()

        WHERE dj.id = $1

        RETURNING dj.*
        `,
        [
            jobId,
            interrupted,
            retryable,
            retryDelay,
            errorCode,
            errorMessage
        ]
    );

    return result.rows[0];
}


async function requestJobRetry(
    jobId,
    db = pool
) {
    const result = await db.query(
        `
        UPDATE download_jobs AS dj

        SET
            status = 'queued',
            retry_mode = NULL,
            next_retry_at = NULL,
            updated_at = NOW()

        FROM posts AS p

        WHERE dj.id = $1
          AND p.id = dj.post_id
          AND p.status = 'pending'
          AND dj.host_id IS NOT NULL

          AND dj.status IN (
              'failed',
              'partial',
              'interrupted'
          )

        RETURNING dj.*
        `,
        [jobId]
    );

    return result.rows[0] || null;
}


async function recoverExpiredJobs(
    db = null
) {
    if (!db) {
        return withTransaction(
            client => recoverExpiredJobs(client)
        );
    }

    const result = await db.query(
        `
        UPDATE download_jobs

        SET
            status = 'interrupted',
            retry_mode = 'automatic',
            next_retry_at = NOW(),

            last_error_code =
                'WORKER_LEASE_EXPIRED',

            last_error_message =
                'Download worker lease expired',

            worker_id = NULL,
            claim_token = NULL,
            claimed_at = NULL,
            heartbeat_at = NULL,
            lease_expires_at = NULL,

            updated_at = NOW()

        WHERE status = 'downloading'
          AND lease_expires_at <= NOW()

        RETURNING *
        `
    );

    const jobs = result.rows;

    if (jobs.length === 0) {
        return [];
    }

    const jobIds = jobs.map(
        job => job.id
    );

    await db.query(
        `
        UPDATE download_files

        SET
            status = 'interrupted',
            last_error_code =
                'WORKER_LEASE_EXPIRED',
            updated_at = NOW()

        WHERE job_id = ANY($1::BIGINT[])
          AND status = 'downloading'
        `,
        [jobIds]
    );

    await db.query(
        `
        UPDATE download_attempts

        SET
            status = 'interrupted',
            error_code =
                'WORKER_LEASE_EXPIRED',
            retryable = TRUE,
            finished_at = NOW()

        WHERE job_id = ANY($1::BIGINT[])
          AND status = 'running'
        `,
        [jobIds]
    );

    return jobs;
}


async function getDownloadJobProgress(
    jobId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            COUNT(*) AS total_files,

            COUNT(*) FILTER (
                WHERE status = 'completed'
            ) AS completed_files,

            COUNT(*) FILTER (
                WHERE status = 'failed'
            ) AS failed_files,

            COUNT(*) FILTER (
                WHERE status <> 'completed'
                  AND downloaded_bytes > 0
            ) AS partial_files,

            COALESCE(
                SUM(downloaded_bytes),
                0
            ) AS downloaded_bytes,

            COALESCE(
                SUM(downloaded_bytes)
                FILTER (
                    WHERE status = 'completed'
                ),
                0
            ) AS completed_bytes,

            COALESCE(
                SUM(downloaded_bytes)
                FILTER (
                    WHERE status <> 'completed'
                ),
                0
            ) AS partial_bytes,

            COALESCE(
                SUM(expected_bytes),
                0
            ) AS known_expected_bytes,

            COUNT(*) FILTER (
                WHERE expected_bytes IS NULL
            ) AS unknown_size_files

        FROM download_files

        WHERE job_id = $1
        `,
        [jobId]
    );

    return result.rows[0];
}


module.exports = {
    createDownloadJob,
    getDownloadJobById,
    getActiveDownloadJob,
    listDownloadJobs,
    assignJobHost,
    claimNextDownloadJob,
    renewJobLease,
    requireActiveClaim,
    ensureDownloadFile,
    listDownloadFiles,
    updateFileProgress,
    startDownloadAttempt,
    finishDownloadAttempt,
    listDownloadAttempts,
    failDownloadJob,
    requestJobRetry,
    recoverExpiredJobs,
    getDownloadJobProgress
};