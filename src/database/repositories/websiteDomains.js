const pool = require("../pool");

const {
    withTransaction
} = require("../transaction");


function normalizeDomain(value) {
    if (typeof value !== "string") {
        throw new Error("Domain must be a string.");
    }

    const domain = value
        .trim()
        .toLowerCase();

    if (
        domain.length > 253 ||
        !domain.includes(".") ||
        !domain.split(".").every(label =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
                .test(label)
        )
    ) {
        throw new Error("Invalid website domain.");
    }

    return domain;
}


async function addWebsiteDomain(
    websiteId,
    value,
    db = pool
) {
    const domain = normalizeDomain(value);

    const result = await db.query(
        `
        INSERT INTO website_domains (
            website_id,
            domain
        )
        VALUES ($1, $2)

        ON CONFLICT (domain)
        DO UPDATE SET
            last_seen_at = NOW()

        WHERE website_domains.website_id =
            EXCLUDED.website_id

        RETURNING *
        `,
        [websiteId, domain]
    );

    if (result.rowCount === 0) {
        throw new Error(
            "Domain belongs to another website."
        );
    }

    return result.rows[0];
}


async function listWebsiteDomains(
    websiteId,
    db = pool
) {
    const result = await db.query(
        `
        SELECT
            d.*,
            COALESCE(
                d.domain = w.primary_domain,
                FALSE
            ) AS is_primary

        FROM website_domains d

        JOIN websites w
            ON w.id = d.website_id

        WHERE d.website_id = $1

        ORDER BY is_primary DESC, d.domain
        `,
        [websiteId]
    );

    return result.rows;
}


async function getWebsiteByDomain(
    value,
    db = pool
) {
    const domain = normalizeDomain(value);

    const result = await db.query(
        `
        SELECT w.*

        FROM websites w

        JOIN website_domains d
            ON d.website_id = w.id

        WHERE d.domain = $1
        `,
        [domain]
    );

    return result.rows[0] || null;
}


async function setPrimaryDomain(
    websiteId,
    value,
    db = null
) {
    if (!db) {
        return withTransaction(client =>
            setPrimaryDomain(
                websiteId,
                value,
                client
            )
        );
    }

    const domain = normalizeDomain(value);

    const website = await db.query(
        `
        SELECT id
        FROM websites
        WHERE id = $1
        FOR UPDATE
        `,
        [websiteId]
    );

    if (website.rowCount === 0) {
        throw new Error("Website not found.");
    }

    await addWebsiteDomain(
        websiteId,
        domain,
        db
    );

    const result = await db.query(
        `
        UPDATE websites

        SET primary_domain = $2,
            updated_at = NOW()

        WHERE id = $1

        RETURNING *
        `,
        [websiteId, domain]
    );

    return result.rows[0];
}


module.exports = {
    normalizeDomain,
    addWebsiteDomain,
    listWebsiteDomains,
    getWebsiteByDomain,
    setPrimaryDomain
};