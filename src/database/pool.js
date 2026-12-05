const path = require("node:path");
const dotenv = require("dotenv");
const { Pool } = require("pg");

dotenv.config({
    path: path.resolve(__dirname, "../../.env"),
    quiet: true
});

const requiredVariables = [
    "PGHOST",
    "PGPORT",
    "PGDATABASE",
    "PGUSER",
    "PGPASSWORD"
];

for (const variable of requiredVariables) {
    if (!process.env[variable]) {
        throw new Error(
            `Missing database environment variable: ${variable}`
        );
    }
}

const pool = new Pool({
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000
});

pool.on("error", (error) => {
    console.error(
        "Unexpected database connection error:",
        error.code || "UNKNOWN_ERROR"
    );
});

module.exports = pool;