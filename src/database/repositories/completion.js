const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");

const {
    requireActiveClaim
} = require("./downloads");

const {
    normalizeRelativePath,
    addFileLocation
} = require("./storage");

const {
    recordPostStatusHistory
} = require("./history");


async function lockPost(postId, db) {
    const result = await db.query(
        `
        SELECT *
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


function validateFileSize(size) {
    if (
        !Number.isSafeInteger(size) ||
        size <= 0
    ) {
        throw new Error(
            "Invalid completed file size."
        );
    }
}


function validateFileName(fileName) {
    if (
        typeof fileName !== "string" ||
        fileName.trim() === "" ||
        /[<>:"/\\|?*\x00-\x1f]/.test(fileName) ||
        /[. ]$/.test(fileName) ||
        /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i
            .test(fileName)
    ) {
        throw new Error(
            "Invalid completed file name."
        );
    }
}


async function registerManualFile(
    {
        postId,
        fileName,
        size,
        storageLocationId,
        relativePath,
        sha256 = null
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => registerManualFile(
                {
                    postId,
                    fileName,
                    size,
                    storageLocationId,
                    relativePath,
                    sha256
                },
                client
            )
        );
    }

    validateFileSize(size);
    validateFileName(fileName);

    const normalized =
        normalizeRelativePath(relativePath);

    if (
        normalized.split("/").at(-1) !== fileName
    ) {
        throw new Error(
            "File name does not match storage path."
        );
    }

    const post = await lockPost(
        postId,
        db
    );

    if (post.status === "ignored") {
        throw new Error(
            "Restore the ignored post first."
        );
    }

    const jobs = await db.query(
        `
        SELECT id, status
        FROM download_jobs

        WHERE post_id = $1
          AND status NOT IN (
              'completed',
              'cancelled'
          )

        FOR UPDATE
        `,
        [postId]
    );

    if (
        jobs.rows.some(
            job => job.status === "downloading"
        )
    ) {
        throw new Error(
            "An automatic download is active."
        );
    }

    const existing = await db.query(
        `
        SELECT df.*

        FROM file_locations AS fl

        JOIN download_files AS df
            ON df.id = fl.download_file_id

        WHERE fl.storage_location_id = $1
          AND fl.relative_path = $2
        `,
        [
            storageLocationId,
            normalized
        ]
    );

    if (existing.rowCount === 1) {
        const file = existing.rows[0];

        if (
            String(file.post_id) !== String(postId) ||
            file.file_name !== fileName ||
            file.status !== "completed" ||
            String(file.downloaded_bytes) !== String(size) ||
            (
                sha256 !== null &&
                file.sha256 !== sha256
            )
        ) {
            throw new Error(
                "Storage path belongs to a different file."
            );
        }

        return {
            file,
            isNew: false
        };
    }

    const result = await db.query(
        `
        INSERT INTO download_files (
            post_id,
            file_name,
            acquisition_method,
            status,
            expected_bytes,
            downloaded_bytes,
            sha256,
            completed_at,
            last_verified_at
        )

        VALUES (
            $1,
            $2,
            'manual',
            'completed',
            $3,
            $3,
            $4,
            NOW(),
            NOW()
        )

        RETURNING *
        `,
        [
            postId,
            fileName,
            size,
            sha256
        ]
    );

    const file = result.rows[0];

    await addFileLocation(
        {
            fileId: file.id,
            storageLocationId,
            relativePath: normalized,
            isPrimary: true,
            status: "available"
        },
        db
    );

    return {
        file,
        isNew: true
    };
}


async function completeAutomaticFile(
    {
        jobId,
        claimToken,
        fileId,
        operationId,
        operationToken,
        fileName,
        size,
        sha256
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => completeAutomaticFile(
                {
                    jobId,
                    claimToken,
                    fileId,
                    operationId,
                    operationToken,
                    fileName,
                    size,
                    sha256
                },
                client
            )
        );
    }

    validateFileSize(size);
    validateFileName(fileName);

    if (
        typeof sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(sha256)
    ) {
        throw new Error(
            "Valid SHA256 hash is required."
        );
    }

    const job = await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const operationResult = await db.query(
        `
        SELECT *

        FROM storage_operations

        WHERE id = $1
          AND operation_token = $2
          AND download_file_id = $3
          AND post_id = $4
          AND operation_type = 'promote_file'
          AND status = 'filesystem_completed'
          AND expected_bytes = $5
          AND expected_sha256 = $6

        FOR UPDATE
        `,
        [
            operationId,
            operationToken,
            fileId,
            job.post_id,
            size,
            sha256
        ]
    );

    if (operationResult.rowCount !== 1) {
        throw new Error(
            "Verified promotion operation not found."
        );
    }

    const operation =
        operationResult.rows[0];

    const destination =
        normalizeRelativePath(
            operation.destination_relative_path
        );

    if (
        destination.split("/").at(-1) !== fileName
    ) {
        throw new Error(
            "Promotion destination name does not match."
        );
    }

    const fileResult = await db.query(
        `
        UPDATE download_files

        SET
            file_name = $3,
            expected_bytes = $4,
            downloaded_bytes = $4,
            sha256 = $5,

            status = 'completed',

            partial_storage_location_id = NULL,
            partial_relative_path = NULL,

            last_error_code = NULL,
            last_error_message = NULL,

            completed_at = NOW(),
            last_verified_at = NOW(),
            updated_at = NOW()

        WHERE id = $1
          AND job_id = $2

          AND status NOT IN (
              'completed',
              'cancelled'
          )

          AND expected_bytes = $4
          AND downloaded_bytes = $4

          AND (
              file_name IS NULL
              OR file_name = $3
          )

          AND (
              sha256 IS NULL
              OR sha256 = $5
          )

        RETURNING *
        `,
        [
            fileId,
            jobId,
            fileName,
            size,
            sha256
        ]
    );

    if (fileResult.rowCount !== 1) {
        throw new Error(
            "File is incomplete or its identity changed."
        );
    }

    await addFileLocation(
        {
            fileId,
            storageLocationId:
                operation.destination_storage_location_id,

            relativePath: destination,
            isPrimary: true,
            status: "available"
        },
        db
    );

    await db.query(
        `
        UPDATE storage_operations

        SET
            status = 'committed',
            completed_at = NOW(),
            updated_at = NOW()

        WHERE id = $1
        `,
        [operationId]
    );

    return fileResult.rows[0];
}


async function completeAutomaticJob(
    {
        jobId,
        claimToken
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => completeAutomaticJob(
                {
                    jobId,
                    claimToken
                },
                client
            )
        );
    }

    const jobLookup = await db.query(
        `
        SELECT post_id
        FROM download_jobs
        WHERE id = $1
        `,
        [jobId]
    );

    if (jobLookup.rowCount !== 1) {
        throw new Error(
            "Download job not found."
        );
    }

    const post = await lockPost(
        jobLookup.rows[0].post_id,
        db
    );

    if (post.status !== "pending") {
        throw new Error(
            "Post is not pending."
        );
    }

    const job = await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const required = await db.query(
        `
        SELECT
            pl.id,

            df.id AS file_id,
            df.status AS file_status,

            EXISTS (
                SELECT 1
                FROM file_locations AS fl

                WHERE fl.download_file_id = df.id
                  AND fl.is_primary = TRUE
                  AND fl.status = 'available'
            ) AS has_location

        FROM post_links AS pl

        LEFT JOIN download_files AS df
            ON df.post_link_id = pl.id
           AND df.job_id = $1

        WHERE pl.post_id = $2
          AND pl.host_id = $3
          AND pl.status <> 'disabled'
        `,
        [
            jobId,
            job.post_id,
            job.host_id
        ]
    );

    if (required.rowCount === 0) {
        throw new Error(
            "No required download links found."
        );
    }

    const incomplete = required.rows.some(
        file =>
            file.file_status !== "completed" ||
            !file.has_location
    );

    if (incomplete) {
        throw new Error(
            "Required files are still incomplete."
        );
    }

    const unfinished = await db.query(
        `
        SELECT id
        FROM download_files

        WHERE job_id = $1
          AND status NOT IN (
              'completed',
              'cancelled'
          )

        LIMIT 1
        `,
        [jobId]
    );

    if (unfinished.rowCount !== 0) {
        throw new Error(
            "Unfinished download files remain."
        );
    }

    const attempts = await db.query(
        `
        SELECT id
        FROM download_attempts

        WHERE job_id = $1
          AND status = 'running'

        LIMIT 1
        `,
        [jobId]
    );

    if (attempts.rowCount !== 0) {
        throw new Error(
            "Download attempts are still running."
        );
    }

    const operations = await db.query(
        `
        SELECT so.id

        FROM storage_operations AS so

        JOIN download_files AS df
            ON df.id = so.download_file_id

        WHERE df.job_id = $1

          AND so.status NOT IN (
              'committed',
              'cancelled'
          )

        LIMIT 1
        `,
        [jobId]
    );

    if (operations.rowCount !== 0) {
        throw new Error(
            "Unfinished storage operations remain."
        );
    }

    await db.query(
        `
        UPDATE download_jobs

        SET
            status = 'completed',
            completed_at = NOW(),

            retry_mode = NULL,
            next_retry_at = NULL,

            last_error_code = NULL,
            last_error_message = NULL,

            worker_id = NULL,
            claim_token = NULL,
            claimed_at = NULL,
            heartbeat_at = NULL,
            lease_expires_at = NULL,

            updated_at = NOW()

        WHERE id = $1
        `,
        [jobId]
    );

    const result = await db.query(
        `
        UPDATE posts

        SET
            status = 'completed',
            completion_method = 'automatic',
            completed_at = NOW(),
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [job.post_id]
    );

    await recordPostStatusHistory(
        {
            postId: job.post_id,
            previousStatus: "pending",
            newStatus: "completed",
            changeSource: "automatic",
            reasonCode: "DOWNLOAD_COMPLETED",
            details: {
                jobId: String(jobId),
                requiredFiles: required.rowCount
            }
        },
        db
    );

    return result.rows[0];
}


async function completeManualPost(
    postId,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => completeManualPost(
                postId,
                client
            )
        );
    }

    const post = await lockPost(
        postId,
        db
    );

    if (post.status === "completed") {
        return post;
    }

    if (post.status !== "pending") {
        throw new Error(
            "Only pending posts can be completed."
        );
    }

    const jobs = await db.query(
        `
        SELECT *
        FROM download_jobs

        WHERE post_id = $1
          AND status NOT IN (
              'completed',
              'cancelled'
          )

        FOR UPDATE
        `,
        [postId]
    );

    if (
        jobs.rows.some(
            job => job.status === "downloading"
        )
    ) {
        throw new Error(
            "Stop the automatic download first."
        );
    }

    const files = await db.query(
        `
        SELECT df.id

        FROM download_files AS df

        JOIN file_locations AS fl
            ON fl.download_file_id = df.id

        WHERE df.post_id = $1
          AND df.status = 'completed'
          AND fl.status = 'available'

        LIMIT 1
        `,
        [postId]
    );

    if (files.rowCount === 0) {
        throw new Error(
            "No completed files registered."
        );
    }

    const operations = await db.query(
        `
        SELECT id
        FROM storage_operations

        WHERE (
            post_id = $1

            OR download_file_id IN (
                SELECT id
                FROM download_files
                WHERE post_id = $1
            )
        )

        AND status NOT IN (
            'committed',
            'cancelled'
        )

        LIMIT 1
        `,
        [postId]
    );

    if (operations.rowCount !== 0) {
        throw new Error(
            "Unfinished storage operations remain."
        );
    }

    const jobIds = jobs.rows.map(
        job => job.id
    );

    await db.query(
        `
        UPDATE download_files

        SET
            status = 'cancelled',
            updated_at = NOW()

        WHERE job_id = ANY($1::BIGINT[])

          AND status NOT IN (
              'completed',
              'cancelled'
          )
        `,
        [jobIds]
    );

    await db.query(
        `
        UPDATE download_attempts

        SET
            status = 'cancelled',
            finished_at = NOW()

        WHERE job_id = ANY($1::BIGINT[])
          AND status = 'running'
        `,
        [jobIds]
    );

    await db.query(
        `
        UPDATE download_jobs

        SET
            status = 'cancelled',
            retry_mode = NULL,
            next_retry_at = NULL,
            updated_at = NOW()

        WHERE id = ANY($1::BIGINT[])
        `,
        [jobIds]
    );

    const result = await db.query(
        `
        UPDATE posts

        SET
            status = 'completed',
            completion_method = 'manual',
            completed_at = NOW(),
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [postId]
    );

    await recordPostStatusHistory(
        {
            postId,
            previousStatus: "pending",
            newStatus: "completed",
            changeSource: "manual",
            reasonCode: "MANUAL_COMPLETION"
        },
        db
    );

    return result.rows[0];
}


module.exports = {
    registerManualFile,
    completeAutomaticFile,
    completeAutomaticJob,
    completeManualPost
};