const pool = require("../pool");

async function upsertWebsite(
    { code, name },
    db = pool
) {
    const result = await db.query(
        `
        INSERT INTO websites (
            code,
            name
        )
        VALUES ($1, $2)
        ON CONFLICT (code)
        DO UPDATE SET
            name = EXCLUDED.name,
            updated_at = NOW()
        RETURNING *
        `,
        [code, name]
    );

    return result.rows[0];
}

async function getWebsiteById(
    id,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM websites
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0] || null;
}

async function getWebsiteByCode(
    code,
    db = pool
) {
    const result = await db.query(
        `
        SELECT *
        FROM websites
        WHERE code = $1
        `,
        [code]
    );

    return result.rows[0] || null;
}

async function listWebsites(db = pool) {
    const result = await db.query(
        `
        SELECT *
        FROM websites
        ORDER BY code ASC
        `
    );

    return result.rows;
}

module.exports = {
    upsertWebsite,
    getWebsiteById,
    getWebsiteByCode,
    listWebsites
};