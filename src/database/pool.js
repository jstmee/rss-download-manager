const path = require("node:path");
const dotenv = require("dotenv");
const { Pool } = require("pg");

const isTest = process.env.NODE_ENV === "test";

const envFile = isTest ? ".env.test" : ".env";

const envPath = path.resolve(
    __dirname,
    "../../",
    envFile
);

const result = dotenv.config({
    path: envPath,
    quiet: true,
    override: isTest
});

if (result.error) {
    throw new Error(
        `Unable to load database configuration: ${envFile}`
    );
}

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

if (isTest) {
    if (
        process.env.PGDATABASE !==
        "rss_download_manager_test"
    ) {
        throw new Error(
            "Tests must use the dedicated test database."
        );
    }

    if (process.env.PGUSER !== "rss_test") {
        throw new Error(
            "Tests must use the dedicated test database user."
        );
    }
}

if (
    !isTest &&
    process.env.PGDATABASE ===
        "rss_download_manager_test"
) {
    throw new Error(
        "Normal application execution cannot use the test database."
    );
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