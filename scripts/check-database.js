const pool = require("../src/database/pool");

async function checkDatabase() {
    try {
        const result = await pool.query(`
            SELECT
                current_database() AS database,
                current_user AS username,
                current_setting('server_version') AS version,
                current_setting('server_encoding') AS encoding
        `);

        const database = result.rows[0];

        console.log("Database connection successful.");
        console.log("");
        console.log("Database:", database.database);
        console.log("User:", database.username);
        console.log("PostgreSQL:", database.version);
        console.log("Encoding:", database.encoding);

    } catch (error) {
        console.error("Database connection failed.");
        console.error("Error:", error.message);

        process.exitCode = 1;

    } finally {
        await pool.end();
    }
}

checkDatabase();