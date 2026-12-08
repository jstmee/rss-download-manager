const pool = require("./pool");


const RETRYABLE_TRANSACTION_CODES = new Set([
    "40001",
    "40P01"
]);


function isRetryableTransactionError(error) {
    return RETRYABLE_TRANSACTION_CODES.has(
        error?.code
    );
}


async function withTransaction(
    operation,
    {
        lockTimeoutMs = 5000,
        statementTimeoutMs = 30000
    } = {}
) {
    if (typeof operation !== "function") {
        throw new TypeError(
            "Transaction operation must be a function."
        );
    }

    if (
        !Number.isSafeInteger(lockTimeoutMs) ||
        lockTimeoutMs < 1 ||
        lockTimeoutMs > 60000
    ) {
        throw new Error(
            "Invalid transaction lock timeout."
        );
    }

    if (
        !Number.isSafeInteger(statementTimeoutMs) ||
        statementTimeoutMs < lockTimeoutMs ||
        statementTimeoutMs > 300000
    ) {
        throw new Error(
            "Invalid transaction statement timeout."
        );
    }

    const client = await pool.connect();

    let discardClient = false;

    try {
        await client.query("BEGIN");

        await client.query(
            `
            SELECT
                set_config(
                    'lock_timeout',
                    $1,
                    TRUE
                ),

                set_config(
                    'statement_timeout',
                    $2,
                    TRUE
                )
            `,
            [
                `${lockTimeoutMs}ms`,
                `${statementTimeoutMs}ms`
            ]
        );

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
                rollbackError.code ||
                "UNKNOWN_ERROR"
            );
        }

        throw error;

    } finally {
        client.release(discardClient);
    }
}


async function withRetryableTransaction(
    operation,
    {
        retries = 3,
        lockTimeoutMs = 5000,
        statementTimeoutMs = 30000,
        signal
    } = {}
) {
    if (typeof operation !== "function") {
        throw new TypeError(
            "Transaction operation must be a function."
        );
    }

    if (
        !Number.isInteger(retries) ||
        retries < 0 ||
        retries > 10
    ) {
        throw new Error(
            "Invalid transaction retry count."
        );
    }

    const {
        default: pRetry
    } = await import("p-retry");

    return pRetry(
        () => withTransaction(
            operation,
            {
                lockTimeoutMs,
                statementTimeoutMs
            }
        ),
        {
            retries,
            minTimeout: 100,
            maxTimeout: 2000,
            factor: 2,
            randomize: true,
            signal,

            shouldRetry: ({ error }) =>
                isRetryableTransactionError(error)
        }
    );
}


module.exports = {
    withTransaction,
    withRetryableTransaction,
    isRetryableTransactionError
};