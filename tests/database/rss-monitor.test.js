const {
    test,
    before,
    after
} = require("node:test");

const assert = require("node:assert/strict");

const {
    verifyTestDatabase,
    createFixture,
    isolatedTest
} = require("./helpers");

const pool = require(
    "../../src/database/pool"
);

const {
    ingestRssPost
} = require(
    "../../src/database/services/rssIngestion"
);

const {
    acquireMonitorLock
} = require(
    "../../src/rss-monitor/monitorLock"
);

const {
    loadMonitorConfig
} = require(
    "../../src/rss-monitor/config"
);

const {
    extractRssItems,
    normalizeRssPost,
    selectLatestItems,
    extractPostLinks
} = require(
    "../../src/rss-monitor/processor"
);

const {
    fetchRss
} = require(
    "../../src/rss-monitor/fetcher"
);


before(async () => {
    await verifyTestDatabase();
});


after(async () => {
    await pool.end();
});


// =====================================
// CONFIGURATION TESTS
// =====================================

test("RSS monitor loads default configuration", () => {
    const config = loadMonitorConfig({});

    assert.equal(
        config.pollIntervalMs,
        10000
    );

    assert.equal(
        config.maxConcurrentFeeds,
        3
    );

    assert.equal(
        config.maxPostsPerFeed,
        20
    );
});


test("RSS monitor rejects invalid configuration", () => {
    assert.throws(() => {
        loadMonitorConfig({
            RSS_MAX_CONCURRENT_FEEDS: "0"
        });
    });
});


test("RSS monitor accepts custom configuration", () => {
    const config = loadMonitorConfig({
        RSS_MAX_CONCURRENT_FEEDS: "5"
    });

    assert.equal(
        config.maxConcurrentFeeds,
        5
    );
});


// =====================================
// MONITOR LOCK TESTS
// =====================================

test("Only one RSS monitor can own the lock", async () => {
    const lock = await acquireMonitorLock();

    try {
        await assert.rejects(
            acquireMonitorLock(),
            {
                code:
                    "RSS_MONITOR_ALREADY_RUNNING"
            }
        );

    } finally {
        await lock.release();
    }
});


test("Monitor lock can be acquired after release", async () => {
    const first = await acquireMonitorLock();

    await first.release();

    const second = await acquireMonitorLock();

    await second.release();
});


test("Monitor lock release is idempotent", async () => {
    const lock = await acquireMonitorLock();

    await lock.release();

    await lock.release();
});


// =====================================
// RSS PARSING TESTS
// =====================================

const SAMPLE_XML = `
<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
    <channel>
        <title>Synthetic Feed</title>
        <item>
            <title>Sample Post</title>
            <link>https://example.com/topic/12345-sample/</link>
            <pubDate>Thu, 01 Jan 2026 10:00:00 GMT</pubDate>
            <description><![CDATA[
                <a href="https://files.example.com/sample.zip">
                    Download
                </a>
            ]]></description>
        </item>
    </channel>
</rss>
`.trim();


test("RSS parser extracts a single item", () => {
    const items = extractRssItems(
        SAMPLE_XML
    );

    assert.equal(
        items.length,
        1
    );
});


test("RSS processor normalizes post metadata", () => {
    const items = extractRssItems(
        SAMPLE_XML
    );

    const post = normalizeRssPost(
        items[0],
        {
            id: "2",
            website_id: "1"
        }
    );

    assert.equal(
        post.externalPostId,
        "12345"
    );

    assert.equal(
        post.uniqueId,
        "1_12345"
    );

    assert.equal(
        post.title,
        "Sample Post"
    );

    assert.equal(
        post.links.length,
        1
    );
});


test("RSS processor rejects DOCTYPE documents", () => {
    assert.throws(() => {
        extractRssItems(
            "<!DOCTYPE rss><rss></rss>"
        );
    });
});


test("RSS processor rejects unsupported post URLs", () => {
    assert.throws(() => {
        normalizeRssPost(
            {
                title: "Invalid post",

                link:
                    "https://example.com/invalid/"
            },
            {
                id: "2",
                website_id: "1"
            }
        );
    });
});


test("RSS processor removes duplicate links", () => {
    const links = extractPostLinks(`
        <a href="https://example.com/file.zip">
            First
        </a>

        <a href="https://example.com/file.zip">
            Second
        </a>
    `);

    assert.equal(
        links.length,
        1
    );
});


test("RSS processor ignores unsupported URL protocols", () => {
    const links = extractPostLinks(`
        <a href="javascript:void(0)">Invalid</a>

        <a href="mailto:test@example.com">Invalid</a>

        <a href="https://example.com/file.zip">
            Valid
        </a>
    `);

    assert.deepEqual(
        links,
        [
            "https://example.com/file.zip"
        ]
    );
});


test("RSS processor selects the latest twenty items", () => {
    const items = Array.from(
        {
            length: 30
        },
        (_, index) => ({
            id: index + 1,

            pubDate: new Date(
                Date.UTC(
                    2026,
                    0,
                    index + 1
                )
            ).toISOString()
        })
    );

    const selected = selectLatestItems(
        items,
        20
    );

    assert.equal(
        selected.length,
        20
    );

    assert.equal(
        selected[0].id,
        30
    );

    assert.equal(
        selected[19].id,
        11
    );
});


// =====================================
// FETCHER VALIDATION TESTS
// =====================================

test("RSS fetcher rejects malformed URLs", async () => {
    await assert.rejects(
        fetchRss("invalid-url"),
        {
            code: "RSS_INVALID_URL"
        }
    );
});


test("RSS fetcher rejects unsupported protocols", async () => {
    await assert.rejects(
        fetchRss("ftp://example.com/feed.xml"),
        {
            code: "RSS_INVALID_URL"
        }
    );
});


// =====================================
// DATABASE INTEGRATION HELPERS
// =====================================

async function createRssFixture(db) {
    const fixture = await createFixture(db);

    const postData = fixture.postData;

    const hostResult = await db.query(`
        SELECT
            h.id,
            hd.domain

        FROM hosts h

        JOIN host_domains hd
            ON hd.host_id = h.id

        WHERE h.automatic_download_enabled = TRUE

          AND h.enabled = TRUE

        ORDER BY h.id DESC

        LIMIT 1
    `);

    const host = hostResult.rows[0];

    return {
        postData: {
            ...postData,

            externalPostId: "987654",

            uniqueId:
                `${postData.uniqueId}-rss-monitor`,

            url:
                "https://example.com/topic/987654-test/"
        },

        host,

        supportedUrl:
            `https://${host.domain}/sample.zip`,

        secondSupportedUrl:
            `https://${host.domain}/second.zip`,

        unknownUrl:
            "https://unknown.example/file.zip"
    };
}


// =====================================
// DOWNLOAD JOB INTEGRATION TESTS
// =====================================

test("New supported RSS post creates queued job", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const result = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.supportedUrl
                ]
            },
            db
        );

        assert.equal(
            result.isNew,
            true
        );

        assert.equal(
            result.jobAction,
            "created"
        );

        assert.equal(
            result.downloadJob.status,
            "queued"
        );

        assert.equal(
            result.downloadJob.host_id,
            fixture.host.id
        );
    });
});


test("Unsupported RSS post creates no-host job", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const result = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.unknownUrl
                ]
            },
            db
        );

        assert.equal(
            result.downloadJob.status,
            "no_preferred_host"
        );

        assert.equal(
            result.downloadJob.host_id,
            null
        );
    });
});


test("Repeated RSS ingestion preserves the same job", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const data = {
            ...fixture.postData,

            links: [
                fixture.supportedUrl
            ]
        };

        const first = await ingestRssPost(
            data,
            db
        );

        const second = await ingestRssPost(
            data,
            db
        );

        assert.equal(
            second.isNew,
            false
        );

        assert.equal(
            second.newLinks.length,
            0
        );

        assert.equal(
            second.jobAction,
            "unchanged"
        );

        assert.equal(
            first.downloadJob.id,
            second.downloadJob.id
        );
    });
});


test("New automatic link assigns host to no-host job", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const first = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.unknownUrl
                ]
            },
            db
        );

        const second = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.unknownUrl,

                    fixture.supportedUrl
                ]
            },
            db
        );

        assert.equal(
            second.jobAction,
            "host_assigned"
        );

        assert.equal(
            second.downloadJob.status,
            "queued"
        );

        assert.equal(
            first.downloadJob.id,
            second.downloadJob.id
        );
    });
});


test("Unchanged RSS links preserve retry schedule", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const data = {
            ...fixture.postData,

            links: [
                fixture.supportedUrl
            ]
        };

        const first = await ingestRssPost(
            data,
            db
        );

        await db.query(
            `
            UPDATE download_jobs

            SET
                status = 'failed',

                retry_mode = 'automatic',

                next_retry_at =
                    NOW() + INTERVAL '5 minutes'

            WHERE id = $1
            `,
            [first.downloadJob.id]
        );

        const second = await ingestRssPost(
            data,
            db
        );

        assert.equal(
            second.jobAction,
            "unchanged"
        );

        assert.equal(
            second.downloadJob.status,
            "failed"
        );

        assert.equal(
            second.downloadJob.retry_mode,
            "automatic"
        );

        assert.ok(
            second.downloadJob.next_retry_at
        );
    });
});


test("New eligible link requeues failed job", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const first = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.supportedUrl
                ]
            },
            db
        );

        await db.query(
            `
            UPDATE download_jobs

            SET
                status = 'failed',

                retry_mode = 'manual'

            WHERE id = $1
            `,
            [first.downloadJob.id]
        );

        const second = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.supportedUrl,

                    fixture.secondSupportedUrl
                ]
            },
            db
        );

        assert.equal(
            second.jobAction,
            "requeued"
        );

        assert.equal(
            second.downloadJob.status,
            "queued"
        );

        assert.equal(
            second.downloadJob.retry_mode,
            null
        );
    });
});


// =====================================
// IGNORED POST INTEGRATION TESTS
// =====================================

test("Dead-link ignored post reactivates on new supported link", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const first = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.unknownUrl
                ]
            },
            db
        );

        await db.query(
            `
            UPDATE posts

            SET
                status = 'ignored',

                ignore_reason = 'dead-links',

                ignored_at = NOW()

            WHERE id = $1
            `,
            [first.post.id]
        );

        const second = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.supportedUrl
                ]
            },
            db
        );

        assert.equal(
            second.reactivated,
            true
        );

        assert.equal(
            second.post.status,
            "pending"
        );

        assert.equal(
            second.downloadJob.status,
            "queued"
        );

        const history = await db.query(
            `
            SELECT *

            FROM post_status_history

            WHERE post_id = $1

              AND reason_code =
                  'NEW_SUPPORTED_LINKS'
            `,
            [first.post.id]
        );

        assert.equal(
            history.rowCount,
            1
        );
    });
});


test("Not-interested post remains ignored", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const first = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.unknownUrl
                ]
            },
            db
        );

        await db.query(
            `
            UPDATE posts

            SET
                status = 'ignored',

                ignore_reason = 'not-interested',

                ignored_at = NOW()

            WHERE id = $1
            `,
            [first.post.id]
        );

        const second = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.supportedUrl
                ]
            },
            db
        );

        assert.equal(
            second.reactivated,
            false
        );

        assert.equal(
            second.post.status,
            "ignored"
        );

        assert.equal(
            second.jobAction,
            "skipped"
        );
    });
});


test("Unknown links do not reactivate dead-link posts", async () => {
    await isolatedTest(async db => {
        const fixture = await createRssFixture(db);

        const first = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    fixture.unknownUrl
                ]
            },
            db
        );

        await db.query(
            `
            UPDATE posts

            SET
                status = 'ignored',

                ignore_reason = 'dead-links',

                ignored_at = NOW()

            WHERE id = $1
            `,
            [first.post.id]
        );

        const second = await ingestRssPost(
            {
                ...fixture.postData,

                links: [
                    "https://unknown.example/new.zip"
                ]
            },
            db
        );

        assert.equal(
            second.reactivated,
            false
        );

        assert.equal(
            second.post.status,
            "ignored"
        );
    });
});