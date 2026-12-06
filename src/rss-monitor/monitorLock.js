const pool = require("../database/pool");

const LOCK_NAMESPACE = 73001;

const RSS_MONITOR_LOCK = 1;


async function acquireMonitorLock({
    onLost
} = {}) {
    const client = await pool.connect();

    let released = false;

    let connectionLost = false;

    function handleConnectionError(error) {
        connectionLost = true;

        onLost?.(error);
    }

    client.on(
        "error",
        handleConnectionError
    );

    try {
        const result = await client.query(
            `
            SELECT pg_try_advisory_lock(
                $1::integer,
                $2::integer
            ) AS acquired
            `,
            [
                LOCK_NAMESPACE,
                RSS_MONITOR_LOCK
            ]
        );

        if (!result.rows[0].acquired) {
            const error = new Error(
                "Another RSS monitor is already running."
            );

            error.code =
                "RSS_MONITOR_ALREADY_RUNNING";

            throw error;
        }

        async function release() {
            if (released) {
                return;
            }

            released = true;

            let discardClient = connectionLost;

            try {
                if (!connectionLost) {
                    await client.query(
                        `
                        SELECT pg_advisory_unlock(
                            $1::integer,
                            $2::integer
                        )
                        `,
                        [
                            LOCK_NAMESPACE,
                            RSS_MONITOR_LOCK
                        ]
                    );
                }

            } catch {
                discardClient = true;

            } finally {
                client.removeListener(
                    "error",
                    handleConnectionError
                );

                client.release(
                    discardClient || connectionLost
                );
            }
        }

        return {
            release
        };

    } catch (error) {
        client.removeListener(
            "error",
            handleConnectionError
        );

        client.release(true);

        throw error;
    }
}


module.exports = {
    acquireMonitorLock
};