const fs = require("node:fs/promises");

const pool = require("../src/database/pool");

const {
    migrateWebsiteDomain
} = require(
    "../src/database/services/feedMigration"
);


async function main() {
    try {
        const file = process.argv[2];

        if (!file) {
            throw new Error(
                "Provide a domain migration JSON file."
            );
        }

        const content = await fs.readFile(
            file,
            "utf8"
        );

        const config = JSON.parse(content);

        const result = await migrateWebsiteDomain(
            config
        );

        console.log(
            "Domain migration successful."
        );

        console.log(
            "Website:",
            result.websiteCode
        );

        console.log(
            "Previous domain:",
            result.previousDomain
        );

        console.log(
            "Current domain:",
            result.currentDomain
        );

        console.table(result.feeds);

    } finally {
        await pool.end();
    }
}


main().catch(error => {
    console.error(
        "Domain migration failed:",
        error.message
    );

    process.exitCode = 1;
});