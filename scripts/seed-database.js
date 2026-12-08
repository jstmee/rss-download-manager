const fs = require("node:fs/promises");
const path = require("node:path");

const pool = require("../src/database/pool");

const { withTransaction } = require("../src/database/transaction");

const { upsertWebsite } = require("../src/database/repositories/websites");

const { upsertFeed } = require("../src/database/repositories/feeds");

const {
  upsertHost,
  addHostDomain,
} = require("../src/database/repositories/hosts");

const {
  addWebsiteDomain,
  setPrimaryDomain,
} = require("../src/database/repositories/websiteDomains");

const SEED_FILE = path.resolve(__dirname, "../database-seed.json");

async function main() {
  try {
    const content = await fs.readFile(SEED_FILE, "utf8");

    const config = JSON.parse(content);

    if (!Array.isArray(config.websites) || !Array.isArray(config.hosts)) {
      throw new Error("Invalid database seed configuration.");
    }

    const summary = await withTransaction(async (db) => {
      const counts = {
        websites: 0,
        feeds: 0,
        hosts: 0,
        domains: 0,
      };

      for (const hostConfig of config.hosts) {
        const { domains, ...hostData } = hostConfig;

        if (!Array.isArray(domains)) {
          throw new Error("Host domains must be an array.");
        }

        const host = await upsertHost(hostData, db);

        counts.hosts++;

        for (const domain of domains) {
          await addHostDomain(host.id, domain, db);

          counts.domains++;
        }
      }

      for (const websiteConfig of config.websites) {
        const {
          feeds,
          domains = [],
          primaryDomain = null,
          ...websiteData
        } = websiteConfig;

        if (!Array.isArray(feeds)) {
          throw new Error("Website feeds must be an array.");
        }

        const website = await upsertWebsite(websiteData, db);

        counts.websites++;

        for (const domain of domains) {
          await addWebsiteDomain(website.id, domain, db);
        }

        if (primaryDomain) {
          if (
            website.primary_domain &&
            website.primary_domain !== primaryDomain
          ) {
            throw new Error(
              "Use the domain migration command " +
                "to change an existing primary domain.",
            );
          }

          await setPrimaryDomain(website.id, primaryDomain, db);
        }

        for (const feed of feeds) {
          const existing = await db.query(
            `
    SELECT id, url
    FROM feeds
    WHERE website_id = $1
    AND code = $2
    `,
            [website.id, feed.code],
          );

          if (existing.rowCount > 0 && existing.rows[0].url !== feed.url) {
            throw new Error(
              "Feed URL has changed. " + "Use the domain migration command.",
            );
          }
          await upsertFeed(
            {
              ...feed,

              websiteId: website.id,
            },
            db,
          );

          counts.feeds++;
        }
      }

      return counts;
    });

    console.log("\nDatabase initialization successful.");

    console.table(summary);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Database initialization failed:", error.message);

  process.exitCode = 1;
});
