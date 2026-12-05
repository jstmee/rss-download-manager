const pool = require("./pool");

async function withTransaction(operation) {
    if (typeof operation !== "function") {
        throw new TypeError(
            "Transaction operation must be a function."
        );
    }

    const client = await pool.connect();

    let discardClient = false;

    try {
        await client.query("BEGIN");

        const result = await operation(client);

        await client.query("COMMIT");

        return result;
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackError) {
            discardClient = true;

            console.error(
                "Database rollback failed:",
                rollbackError.code || "UNKNOWN_ERROR"
            );
        }

        throw error;
    } finally {
        client.release(discardClient);
    }
}

module.exports = {
    withTransaction
};