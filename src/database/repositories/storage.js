const { validJobFolder } = require('../../worker/stagingPaths');
const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");

const path = require("node:path");


function normalizeRelativePath(value) {
    if (
        typeof value !== "string" ||
        value.trim() === ""
    ) {
        throw new Error(
            "Relative path is required."
        );
    }

    const normalized = value.replace(/\\/g, "/");

    if (
        path.posix.isAbsolute(normalized) ||
        path.win32.isAbsolute(value) ||
        /[\x00-\x1f:]/.test(normalized)
    ) {
        throw new Error(
            "Invalid relative storage path."
        );
    }

    const segments = normalized.split("/");

    if (
        segments.some(segment =>
            segment === "" ||
            segment === "." ||
            segment === ".."
        )
    ) {
        throw new Error(
            "Unsafe relative storage path."
        );
    }

    return normalized;
}


async function registerStorageLocation(
    {
        code,
        name,
        machineId,
        rootPath,
        storageType = "local",
        purpose = "downloads",
        volumeIdentifier = null
    },
    db = pool
) {
    const result = await db.query(
        `
        INSERT INTO storage_locations (
            code,
            name,
            machine_id,
            root_path,
            storage_type,
            purpose,
            volume_identifier
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)

        ON CONFLICT (code)
        DO UPDATE SET
            name = EXCLUDED.name,
            updated_at = NOW()

        WHERE storage_locations.machine_id =
            EXCLUDED.machine_id

          AND storage_locations.root_path =
            EXCLUDED.root_path

          AND storage_locations.storage_type =
            EXCLUDED.storage_type

          AND storage_locations.purpose =
            EXCLUDED.purpose

          AND storage_locations.volume_identifier
            IS NOT DISTINCT FROM
            EXCLUDED.volume_identifier

        RETURNING *
        `,
        [
            code,
            name,
            machineId,
            rootPath,
            storageType,
            purpose,
            volumeIdentifier
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Storage location identity has changed."
        );
    }

    return result.rows[0];
}


async function getStorageLocationById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM storage_locations
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}


async function getStorageLocationByCode(
    code,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM storage_locations
        WHERE code = $1
        `,
        [code]
    );

    return result.rows[0] || null;
}


async function listStorageLocations(
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM storage_locations
        ORDER BY machine_id, code
        `
    );

    return result.rows;
}


async function updateStorageAvailability(
    id,
    {
        status,
        totalBytes = null,
        availableBytes = null,
        errorMessage = null
    },
    db = pool
) {
    const result = await db.query(
        `
        UPDATE storage_locations

        SET
            availability_status = $2,
            total_bytes = $3,
            available_bytes = $4,
            last_error = $5,
            last_checked_at = NOW(),
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [
            id,
            status,
            totalBytes,
            availableBytes,
            errorMessage
        ]
    );

    return result.rows[0] || null;
}


async function setStorageEnabled(
    id,
    enabled,
    db = pool
) {
    if (typeof enabled !== "boolean") {
        throw new TypeError(
            "Enabled must be a boolean."
        );
    }

    const result = await db.query(
        `
        UPDATE storage_locations

        SET
            enabled = $2,
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [id, enabled]
    );

    return result.rows[0] || null;
}


async function assignPostFolder(
    {
        postId,
        storageLocationId,
        relativePath
    },
    db = pool
) {
    const normalized =
        normalizeRelativePath(relativePath);

    const result = await db.query(
        `
        UPDATE posts

        SET
            storage_location_id = $2,
            folder_relative_path = $3,
            updated_at = NOW()

        WHERE id = $1

          AND (
              storage_location_id IS NULL

              OR (
                  storage_location_id = $2
                  AND folder_relative_path = $3
              )
          )

        RETURNING *
        `,
        [
            postId,
            storageLocationId,
            normalized
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Post not found or folder already assigned."
        );
    }

    return result.rows[0];
}


async function getPostFolder(
    postId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            p.id AS post_id,
            p.folder_relative_path,
            sl.id AS storage_location_id,
            sl.code AS storage_code,
            sl.machine_id,
            sl.root_path,
            sl.availability_status

        FROM posts AS p

        JOIN storage_locations AS sl
            ON sl.id = p.storage_location_id

        WHERE p.id = $1
        `,
        [postId]
    );

    return result.rows[0] || null;
}


async function addFileLocation(
    {
        fileId,
        storageLocationId,
        relativePath,
        isPrimary = false,
        status = "unknown"
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => addFileLocation(
                {
                    fileId,
                    storageLocationId,
                    relativePath,
                    isPrimary,
                    status
                },
                client
            )
        );
    }

    if (typeof isPrimary !== "boolean") {
        throw new TypeError(
            "Primary must be a boolean."
        );
    }

    const normalized =
        normalizeRelativePath(relativePath);

    const fileResult = await db.query(
        `
        SELECT id
        FROM download_files
        WHERE id = $1
        FOR UPDATE
        `,
        [fileId]
    );

    if (fileResult.rowCount !== 1) {
        throw new Error(
            "Download file not found."
        );
    }

    const result = await db.query(
        `
        INSERT INTO file_locations (
            download_file_id,
            storage_location_id,
            relative_path,
            status
        )
        VALUES ($1, $2, $3, $4)

        ON CONFLICT (
            storage_location_id,
            relative_path
        )

        DO UPDATE SET
            updated_at = NOW()

        WHERE file_locations.download_file_id =
            EXCLUDED.download_file_id

        RETURNING *
        `,
        [
            fileId,
            storageLocationId,
            normalized,
            status
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Storage path belongs to another file."
        );
    }

    const location = result.rows[0];

    if (isPrimary) {
        return setPrimaryFileLocation(
            fileId,
            location.id,
            db
        );
    }

    return location;
}


async function setPrimaryFileLocation(
    fileId,
    locationId,
    db = null
) {
    if (!db) {
        return withTransaction(
            client => setPrimaryFileLocation(
                fileId,
                locationId,
                client
            )
        );
    }

    await db.query(
        `
        SELECT id
        FROM download_files
        WHERE id = $1
        FOR UPDATE
        `,
        [fileId]
    );

    const locationResult = await db.query(
        `
        SELECT id
        FROM file_locations
        WHERE id = $1
          AND download_file_id = $2
        FOR UPDATE
        `,
        [locationId, fileId]
    );

    if (locationResult.rowCount !== 1) {
        throw new Error(
            "File location not found."
        );
    }

    await db.query(
        `
        UPDATE file_locations

        SET
            is_primary = FALSE,
            updated_at = NOW()

        WHERE download_file_id = $1
          AND is_primary = TRUE
          AND id <> $2
        `,
        [fileId, locationId]
    );

    const result = await db.query(
        `
        UPDATE file_locations

        SET
            is_primary = TRUE,
            updated_at = NOW()

        WHERE id = $1
          AND download_file_id = $2

        RETURNING *
        `,
        [locationId, fileId]
    );

    return result.rows[0];
}


async function listFileLocations(
    fileId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            fl.*,
            sl.code AS storage_code,
            sl.machine_id,
            sl.root_path,
            sl.enabled AS storage_enabled,
            sl.availability_status

        FROM file_locations AS fl

        JOIN storage_locations AS sl
            ON sl.id = fl.storage_location_id

        WHERE fl.download_file_id = $1

        ORDER BY
            fl.is_primary DESC,
            fl.id
        `,
        [fileId]
    );

    return result.rows;
}


async function updateFileLocationStatus(
    locationId,
    {
        status,
        errorMessage = null,
        verified = false
    },
    db = pool
) {
    if (typeof verified !== "boolean") {
        throw new TypeError(
            "Verified must be a boolean."
        );
    }

    if (verified && status !== "available") {
        throw new Error(
            "Only available files can be verified."
        );
    }

    const result = await db.query(
        `
        UPDATE file_locations

        SET
            status = $2,
            last_error = $3,

            last_verified_at = CASE
                WHEN $4::BOOLEAN
                    THEN NOW()
                ELSE last_verified_at
            END,

            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [
            locationId,
            status,
            errorMessage,
            verified
        ]
    );

    return result.rows[0] || null;
}


async function setPartialFileLocation(
    {
        jobId,
        claimToken,
        fileId,
        storageLocationId,
        relativePath,
        previousRelativePath = null
    },
    db = null
) {
    if (!db) {
        return withTransaction(
            client => setPartialFileLocation(
                {
                    jobId,
                    claimToken,
                    fileId,
                    storageLocationId,
                    relativePath,
                    previousRelativePath
                },
                client
            )
        );
    }

    const {
        requireActiveClaim
    } = require("./downloads");

    await requireActiveClaim(
        jobId,
        claimToken,
        db
    );

    const normalized =
        normalizeRelativePath(relativePath);

    const previous = previousRelativePath === null
        ? null : normalizeRelativePath(previousRelativePath);
    if (previous !== null) {
        const oldParts = previous.split('/');
        const newParts = normalized.split('/');
        if (oldParts.length !== 4 || newParts.length !== 4 ||
            !validJobFolder(oldParts[0], jobId) || !validJobFolder(newParts[0], jobId) ||
            !/^[0-9a-f-]{36}$/i.test(oldParts[1]) ||
            newParts[1] !== String(claimToken) ||
            oldParts[2] !== `file-${fileId}` || newParts[2] !== oldParts[2] ||
            newParts[3] !== oldParts[3]) {
            throw new Error('Invalid partial relocation path.');
        }
    }

    const result = await db.query(
        `
        UPDATE download_files

        SET
            partial_storage_location_id = $3,
            partial_relative_path = $4,
            updated_at = NOW()

        WHERE id = $1
          AND job_id = $2

          AND status NOT IN (
              'completed',
              'cancelled'
          )

          AND (
              ($5::text IS NULL AND partial_storage_location_id IS NULL)

              OR (
                  partial_storage_location_id = $3
                  AND (partial_relative_path = $4 AND $5::text IS NULL
                       OR partial_relative_path = $5::text)
              )
          )

        RETURNING *
        `,
        [
            fileId,
            jobId,
            storageLocationId,
            normalized,
            previous
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Invalid file or changed partial file location."
        );
    }

    return result.rows[0];
}


async function listPostFiles(
    postId,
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

        WHERE df.post_id = $1

        ORDER BY df.id
        `,
        [postId]
    );

    return result.rows;
}


async function createStorageOperation(
    {
        postId = null,
        fileId = null,
        operationType,
        sourceStorageLocationId,
        sourceRelativePath,
        destinationStorageLocationId,
        destinationRelativePath,
        expectedBytes = null,
        expectedSha256 = null,
        details = {}
    },
    db = pool
) {
    const source =
        normalizeRelativePath(
            sourceRelativePath
        );

    const destination =
        normalizeRelativePath(
            destinationRelativePath
        );

    const result = await db.query(
        `
        INSERT INTO storage_operations (
            post_id,
            download_file_id,
            operation_type,
            source_storage_location_id,
            source_relative_path,
            destination_storage_location_id,
            destination_relative_path,
            expected_bytes,
            expected_sha256,
            operation_details
        )

        VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10::JSONB
        )

        RETURNING *
        `,
        [
            postId,
            fileId,
            operationType,
            sourceStorageLocationId,
            source,
            destinationStorageLocationId,
            destination,
            expectedBytes,
            expectedSha256,
            JSON.stringify(details)
        ]
    );

    return result.rows[0];
}


async function getStorageOperation(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM storage_operations
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}


async function listUnfinishedStorageOperations(
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM storage_operations

        WHERE status IN (
            'prepared',
            'in_progress',
            'filesystem_completed',
            'failed'
        )

        ORDER BY created_at, id
        `
    );

    return result.rows;
}


async function transitionStorageOperation(
    {
        operationId,
        operationToken,
        expectedStatus,
        nextStatus,
        errorCode = null,
        errorMessage = null
    },
    db = pool
) {
    const transitions = {
        prepared: [
            "in_progress",
            "cancelled",
            "failed"
        ],

        in_progress: [
            "filesystem_completed",
            "failed"
        ]
    };

    if (
        !Object.hasOwn(
            transitions,
            expectedStatus
        ) ||
        !transitions[expectedStatus]
            .includes(nextStatus)
    ) {
        throw new Error(
            "Invalid storage operation transition."
        );
    }

    const result = await db.query(
        `
        UPDATE storage_operations

        SET
            status = $4,

            started_at = CASE
                WHEN $4 = 'in_progress'
                    THEN COALESCE(
                        started_at,
                        NOW()
                    )
                ELSE started_at
            END,

            last_error_code = $5,
            last_error_message = $6,
            updated_at = NOW()

        WHERE id = $1
          AND operation_token = $2
          AND status = $3

        RETURNING *
        `,
        [
            operationId,
            operationToken,
            expectedStatus,
            nextStatus,
            errorCode,
            errorMessage
        ]
    );

    if (result.rowCount !== 1) {
        throw new Error(
            "Storage operation state has changed."
        );
    }

    return result.rows[0];
}


module.exports = {
    normalizeRelativePath,
    registerStorageLocation,
    getStorageLocationById,
    getStorageLocationByCode,
    listStorageLocations,
    updateStorageAvailability,
    setStorageEnabled,
    assignPostFolder,
    getPostFolder,
    addFileLocation,
    setPrimaryFileLocation,
    listFileLocations,
    updateFileLocationStatus,
    setPartialFileLocation,
    listPostFiles,
    createStorageOperation,
    getStorageOperation,
    listUnfinishedStorageOperations,
    transitionStorageOperation
};