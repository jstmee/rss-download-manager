const { allowJobRetry } = require("../../worker/retryPolicy");
const pool = require("../pool");

const {
    withTransaction,
    withRetryableTransaction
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
          AND (p.status = 'pending' OR (p.status = 'completed' AND dj.is_redownload))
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
    db = null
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

    if (!db) {
        return withRetryableTransaction(
            client => claimNextDownloadJob(
                workerId,
                { leaseSeconds },
                client
            )
        );
    }

    const candidate = await db.query(
        `
        SELECT
            dj.id AS job_id,
            p.id AS post_id,
            h.id AS host_id

        FROM download_jobs AS dj

        JOIN posts AS p
            ON p.id = dj.post_id

        JOIN hosts AS h
            ON h.id = dj.host_id

        WHERE (p.status = 'pending' OR (p.status = 'completed' AND dj.is_redownload))
          AND p.manual_reserved_at IS NULL

          AND h.enabled = TRUE

          AND h.automatic_download_enabled = TRUE
          AND (h.circuit_state='closed' OR (h.circuit_state='open' AND h.circuit_until<=clock_timestamp()) OR (h.circuit_state='half_open' AND NOT EXISTS (SELECT 1 FROM download_jobs active WHERE active.claim_token=h.circuit_trial AND active.status='downloading' AND active.lease_expires_at>clock_timestamp())))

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

                      OR dj.next_retry_at
                          <= clock_timestamp()
                  )
              )
          )

        ORDER BY
            dj.priority ASC,
            p.published_at ASC NULLS LAST,
            dj.id ASC

        LIMIT 1

        FOR UPDATE OF p SKIP LOCKED
        `
    );

    if (candidate.rowCount === 0) {
        return null;
    }

    const jobId = candidate.rows[0].job_id;

    const lockedJob = await db.query(
        `
        SELECT id

        FROM download_jobs

        WHERE id = $1

        FOR UPDATE SKIP LOCKED
        `,
        [jobId]
    );

    if (lockedJob.rowCount === 0) {
        return null;
    }

    const claimToken = randomUUID();
    if (!await require('./providerHealth').reserveTrial(db,candidate.rows[0].host_id,claimToken)) return null;

    const result = await db.query(
        `
        WITH claim_time AS MATERIALIZED (
            SELECT clock_timestamp() AS ts
        )

        UPDATE download_jobs AS dj

        SET
            status = 'downloading',

            worker_id = $2,
            claim_token = $3,

            claimed_at = ct.ts,
            heartbeat_at = ct.ts,

            lease_expires_at =
                ct.ts +
                $4::INTEGER * INTERVAL '1 second',

            started_at = COALESCE(
                dj.started_at,
                ct.ts
            ),

            retry_mode = NULL,
            next_retry_at = NULL,

            updated_at = ct.ts

        FROM
            posts AS p,
            hosts AS h,
            claim_time AS ct

        WHERE dj.id = $1

          AND p.id = dj.post_id
          AND (p.status = 'pending' OR (p.status = 'completed' AND dj.is_redownload))

          AND h.id = dj.host_id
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

                      OR dj.next_retry_at <= ct.ts
                  )
              )
          )

        RETURNING dj.*
        `,
        [
            jobId,
            workerId.trim(),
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
    db = null
) {
    validateLeaseSeconds(leaseSeconds);

    if (!db) {
        return withTransaction(
            client => renewJobLease(
                jobId,
                claimToken,
                leaseSeconds,
                client
            )
        );
    }

    const locked = await db.query(
        `
        SELECT id
        FROM download_jobs

        WHERE id = $1
          AND claim_token = $2
          AND status = 'downloading'

        FOR UPDATE
        `,
        [jobId, claimToken]
    );

    if (locked.rowCount !== 1) {
        return null;
    }

    const result = await db.query(
        `
        WITH heartbeat_time AS MATERIALIZED (
            SELECT clock_timestamp() AS ts
        )

        UPDATE download_jobs AS dj

        SET
            heartbeat_at = ht.ts,

            lease_expires_at =
                ht.ts +
                $3::INTEGER * INTERVAL '1 second',

            updated_at = ht.ts

        FROM heartbeat_time AS ht

        WHERE dj.id = $1
          AND dj.claim_token = $2
          AND dj.status = 'downloading'
          AND dj.lease_expires_at > ht.ts

        RETURNING dj.*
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
    if (!db || db === pool) {
        throw new Error(
            "An active transaction client is required."
        );
    }

    const locked = await db.query(
        `
        SELECT *
        FROM download_jobs

        WHERE id = $1
          AND claim_token = $2
          AND status = 'downloading'

        FOR UPDATE
        `,
        [jobId, claimToken]
    );

    if (locked.rowCount === 1) {
        const result = await db.query(
            `
            SELECT *

            FROM download_jobs

            WHERE id = $1
              AND claim_token = $2
              AND status = 'downloading'
              AND lease_expires_at >
                  clock_timestamp()
            `,
            [jobId, claimToken]
        );

        if (result.rowCount === 1) {
            return result.rows[0];
        }
    }

    const error = new Error(
        "Download worker no longer owns this job."
    );

    error.code = "DOWNLOAD_CLAIM_LOST";

    throw error;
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

    if (job.selected_link_ids && !job.selected_link_ids.map(String).includes(String(postLinkId))) throw new Error('Link is outside the selected redownload scope.');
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

    const activeJob = await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    retryable = allowJobRetry({ retryable, interrupted, errorCode, automaticRetryCount: activeJob.automatic_retry_count });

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
        errorCode === "DISK_FULL" ? 60000 : DEFAULT_RETRY_DELAY_MS,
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
                    WHEN $3::BOOLEAN AND $5 <> 'DISK_FULL' THEN 1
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
    db = null
) {
    if (!db) {
        return withRetryableTransaction(
            client => requestJobRetry(
                jobId,
                client
            )
        );
    }

    const postResult = await db.query(
        `
        SELECT p.id, p.status, dj.is_redownload

        FROM posts AS p

        JOIN download_jobs AS dj
            ON dj.post_id = p.id

        WHERE dj.id = $1

        FOR UPDATE OF p
        `,
        [jobId]
    );

    if (postResult.rowCount !== 1) {
        return null;
    }

    if (postResult.rows[0].status !== "pending" && !(postResult.rows[0].status === "completed" && postResult.rows[0].is_redownload)) {
        return null;
    }

    const result = await db.query(
        `
        UPDATE download_jobs

        SET
            status = 'queued',

            retry_mode = NULL,
            next_retry_at = NULL,

            last_error_code = NULL,
            last_error_message = NULL,

            updated_at = clock_timestamp()

        WHERE id = $1

          AND host_id IS NOT NULL

          AND status IN (
              'failed',
              'partial',
              'interrupted'
          )

        RETURNING *
        `,
        [jobId]
    );

    return result.rows[0] || null;
}


async function recoverExpiredJobs(db = null) {
    if (!db) {
        return withRetryableTransaction(
            client => recoverExpiredJobs(client)
        );
    }

    const candidates = await db.query(
        `
        SELECT dj.id

        FROM download_jobs AS dj

        WHERE dj.status = 'downloading'

          AND dj.lease_expires_at
              <= clock_timestamp()

        ORDER BY dj.id ASC

        LIMIT 100

        FOR UPDATE OF dj SKIP LOCKED
        `
    );

    if (candidates.rowCount === 0) {
        return [];
    }

    const jobIds = candidates.rows.map(
        job => job.id
    );

    const recovered = await db.query(
        `
        UPDATE download_jobs

        SET
            status = 'interrupted',

            retry_mode = 'automatic',

            next_retry_at = clock_timestamp(),

            last_error_code = 'WORKER_LEASE_EXPIRED',

            last_error_message =
                'Download worker lease expired.',

            worker_id = NULL,
            claim_token = NULL,
            claimed_at = NULL,
            heartbeat_at = NULL,
            lease_expires_at = NULL,

            updated_at = clock_timestamp()

        WHERE id = ANY($1::BIGINT[])

          AND status = 'downloading'

          AND lease_expires_at
              <= clock_timestamp()

        RETURNING *
        `,
        [jobIds]
    );

    if (recovered.rowCount === 0) {
        return [];
    }

    const recoveredIds = recovered.rows.map(
        job => job.id
    );

    await db.query(
        `
        UPDATE download_files

        SET
            status = 'interrupted',

            last_error_code = 'WORKER_LEASE_EXPIRED',

            last_error_message =
                'Download interrupted by worker lease expiration.',

            updated_at = clock_timestamp()

        WHERE job_id = ANY($1::BIGINT[])

          AND status = 'downloading'
        `,
        [recoveredIds]
    );

    await db.query(
        `
        UPDATE download_attempts

        SET
            status = 'interrupted',

            error_code = 'WORKER_LEASE_EXPIRED',

            error_message =
                'Worker stopped renewing its lease.',

            retryable = TRUE,

            finished_at = clock_timestamp()

        WHERE job_id = ANY($1::BIGINT[])

          AND status = 'running'
        `,
        [recoveredIds]
    );

    return recovered.rows;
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