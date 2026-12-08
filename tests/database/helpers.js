process.env.NODE_ENV = "test";

const assert = require("node:assert/strict");

const {
    randomUUID
} = require("node:crypto");

const pool = require("../../src/database/pool");

const {
    withTransaction
} = require("../../src/database/transaction");

const websites = require(
    "../../src/database/repositories/websites"
);

const feeds = require(
    "../../src/database/repositories/feeds"
);

const hosts = require(
    "../../src/database/repositories/hosts"
);

const posts = require(
    "../../src/database/repositories/posts"
);


async function verifyTestDatabase() {
    const result = await pool.query(
        `
        SELECT
            current_database() AS database,
            current_user AS username
        `
    );

    const connection = result.rows[0];

    assert.equal(
        connection.database,
        "rss_download_manager_test",
        "Unsafe database connection."
    );

    assert.equal(
        connection.username,
        "rss_test",
        "Unsafe database user."
    );
}


async function createFixture(db) {
    const suffix = randomUUID()
        .replace(/-/g, "")
        .slice(0, 12);

    const website = await websites.upsertWebsite(
        {
            code: `test-${suffix}`,
            name: "Test Website"
        },
        db
    );

    const feed = await feeds.upsertFeed(
        {
            websiteId: website.id,
            code: "main",
            url: `https://${suffix}.example/rss`,
            name: "Test Feed",
            checkIntervalSeconds: 60
        },
        db
    );

    const host = await hosts.upsertHost(
        {
            code: `host-${suffix}`,
            name: "Test Host",
            automaticDownloadEnabled: true,
            priority: 1
        },
        db
    );

    const domain = `files-${suffix}.example`;

    await hosts.addHostDomain(
        host.id,
        domain,
        db
    );

    const postData = {
        websiteId: website.id,
        feedId: feed.id,
        externalPostId: "12345",
        uniqueId: `${suffix}-12345`,
        title: "Synthetic Test Post",
        url: `https://${suffix}.example/topic/12345`,
        publishedAt: "2026-01-01T00:00:00Z"
    };

    const saved = await posts.upsertPost(
        postData,
        db
    );

    return {
        suffix,
        website,
        feed,
        host,
        domain,
        postData,
        post: saved.post
    };
}


async function isolatedTest(operation) {
    const rollbackMarker = new Error(
        "TEST_ROLLBACK"
    );

    try {
        await withTransaction(
            async client => {
                await operation(client);

                await client.query(
                    "SET CONSTRAINTS ALL IMMEDIATE"
                );

                throw rollbackMarker;
            }
        );
    } catch (error) {
        if (error !== rollbackMarker) {
            throw error;
        }
    }
}


module.exports = {
    pool,
    verifyTestDatabase,
    createFixture,
    isolatedTest
};