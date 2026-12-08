const pool = require("../pool");

async function upsertHost(
    {
        code,
        name,
        enabled = true,
        automaticDownloadEnabled = false,
        priority = 100
    },
    db = pool
) {
    const result = await db.query(
        `
        INSERT INTO hosts (
            code,
            name,
            enabled,
            automatic_download_enabled,
            priority
        )
        VALUES ($1, $2, $3, $4, $5)

        ON CONFLICT (code)
        DO UPDATE SET
            name = EXCLUDED.name,
            enabled = EXCLUDED.enabled,
            automatic_download_enabled =
                EXCLUDED.automatic_download_enabled,
            priority = EXCLUDED.priority,
            updated_at = NOW()

        RETURNING *
        `,
        [
            code,
            name,
            enabled,
            automaticDownloadEnabled,
            priority
        ]
    );

    return result.rows[0];
}

async function getHostByCode(
    code,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM hosts
        WHERE code = $1
        `,
        [code]
    );

    return result.rows[0] || null;
}

async function getHostById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM hosts
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function addHostDomain(
    hostId,
    domain,
    db = pool
) {
    const normalizedDomain =
        normalizeDomain(domain);

    const result = await db.query(
        `
        INSERT INTO host_domains (
            host_id,
            domain
        )
        VALUES ($1, $2)

        ON CONFLICT (domain)
        DO UPDATE SET
            domain = EXCLUDED.domain
        WHERE host_domains.host_id =
            EXCLUDED.host_id

        RETURNING *
        `,
        [hostId, normalizedDomain]
    );

    if (result.rows.length === 0) {
        throw new Error(
            `Domain already belongs to another host: ` +
            normalizedDomain
        );
    }

    return result.rows[0];
}

function normalizeDomain(domain) {
    if (typeof domain !== "string") {
        throw new TypeError(
            "Domain must be a string."
        );
    }

    const normalized = domain
        .trim()
        .toLowerCase()
        .replace(/\.$/, "");

    const labels = normalized.split(".");

    const valid = (
        normalized.length <= 253 &&
        labels.length >= 2 &&
        labels.every(
            label =>
                /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
                    .test(label)
        )
    );

    if (!valid) {
        throw new Error(
            "Invalid host domain."
        );
    }

    return normalized;
}

async function getHostByDomain(
    domain,
    db = pool
) {
    const normalizedDomain =
        normalizeDomain(domain);

    const result = await db.query(
        `
        SELECT h.*
        FROM host_domains AS hd
        JOIN hosts AS h
            ON h.id = hd.host_id
        WHERE hd.domain = $1
        `,
        [normalizedDomain]
    );

    return result.rows[0] || null;
}

async function listHosts(db = pool) {
    const result = await db.query(
        `
        SELECT
            h.*,
            ARRAY(
                SELECT hd.domain
                FROM host_domains AS hd
                WHERE hd.host_id = h.id
                ORDER BY hd.domain
            ) AS domains
        FROM hosts AS h
        ORDER BY h.priority, h.code
        `
    );

    return result.rows;
}

async function listAutomaticHosts(db = pool) {
    const result = await db.query(
        `
        SELECT *
        FROM hosts
        WHERE enabled = TRUE
          AND automatic_download_enabled = TRUE
        ORDER BY priority, code
        `
    );

    return result.rows;
}

async function setHostEnabled(
    id,
    enabled,
    db = pool
) {
    if (typeof enabled !== "boolean") {
        throw new TypeError(
            "Host enabled must be a boolean."
        );
    }

    const result = await db.query(
        `
        UPDATE hosts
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

async function setAutomaticDownloadEnabled(
    id,
    enabled,
    db = pool
) {
    if (typeof enabled !== "boolean") {
        throw new TypeError(
            "Automatic download enabled must be a boolean."
        );
    }

    const result = await db.query(
        `
        UPDATE hosts
        SET
            automatic_download_enabled = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, enabled]
    );

    return result.rows[0] || null;
}

module.exports = {
    upsertHost,
    getHostByCode,
    getHostById,
    addHostDomain,
    normalizeDomain,
    getHostByDomain,
    listHosts,
    listAutomaticHosts,
    setHostEnabled,
    setAutomaticDownloadEnabled
};