const {
    test,
    before,
    after
} = require("node:test");

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

process.env.NODE_ENV = "test";

const pool = require("../../src/database/pool");

const {
    verifyTestDatabase,
    isolatedTest,
    createFixture
} = require("./helpers");

const {
    addWebsiteDomain,
    setPrimaryDomain,
    listWebsiteDomains,
    getWebsiteByDomain
} = require(
    "../../src/database/repositories/websiteDomains"
);

const {
    listFeedUrlHistory,
    listPostUrlHistory
} = require(
    "../../src/database/repositories/urlHistory"
);

const {
    trackPostUrl
} = require(
    "../../src/database/services/postUrlTracking"
);

const {
    ingestRssPost
} = require(
    "../../src/database/services/rssIngestion"
);

before(async () => {
    await verifyTestDatabase();
});

after(async () => {
    await pool.end();
});

function createDomain() {
    return `test-${randomUUID()}.example.com`;
}

async function createDomainFixture(db) {
    const fixture = await createFixture(db);

    const websiteId = fixture.postData.websiteId;
    const feedId = fixture.postData.feedId;

    const result = await db.query(
        `
        SELECT *
        FROM posts
        WHERE website_id = $1
          AND external_post_id = $2
        `,
        [
            websiteId,
            fixture.postData.externalPostId
        ]
    );

    const post = result.rows[0];

    const oldDomain = new URL(
        post.original_url
    ).hostname;

    const newDomain = createDomain();

    await setPrimaryDomain(
        websiteId,
        oldDomain,
        db
    );

    await addWebsiteDomain(
        websiteId,
        newDomain,
        db
    );

    const newUrl = new URL(post.original_url);

    newUrl.hostname = newDomain;

    return {
        fixture,
        websiteId,
        feedId,
        post,
        oldDomain,
        newDomain,
        newUrl: newUrl.href
    };
}

test("Website domain can be registered", async () => {
    await isolatedTest(async (db) => {
        const fixture = await createFixture(db);

        const websiteId =
            fixture.postData.websiteId;

        const domain = createDomain();

        await addWebsiteDomain(
            websiteId,
            domain,
            db
        );

        const website =
            await getWebsiteByDomain(domain, db);

        assert.equal(
            String(website.id),
            String(websiteId)
        );
    });
});

test("Primary domain can be changed", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        const result = await db.query(
            `
            SELECT primary_domain
            FROM websites
            WHERE id = $1
            `,
            [fixture.websiteId]
        );

        assert.equal(
            result.rows[0].primary_domain,
            fixture.newDomain
        );
    });
});

test("Previous website domain is preserved", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        const domains = await listWebsiteDomains(
            fixture.websiteId,
            db
        );

        assert.ok(
            domains.some(
                item =>
                    item.domain === fixture.oldDomain
            )
        );

        assert.ok(
            domains.some(
                item =>
                    item.domain === fixture.newDomain
            )
        );
    });
});

test("One domain cannot belong to two websites", async () => {
    await isolatedTest(async (db) => {
        const first = await createFixture(db);
        const second = await createFixture(db);

        const domain = createDomain();

        await addWebsiteDomain(
            first.postData.websiteId,
            domain,
            db
        );

        await assert.rejects(
            () => addWebsiteDomain(
                second.postData.websiteId,
                domain,
                db
            )
        );
    });
});

test("New posts initialize their current URL", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        assert.equal(
            fixture.post.current_url,
            fixture.post.original_url
        );
    });
});

test("Original post URL is recorded in history", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        const history = await listPostUrlHistory(
            fixture.post.id,
            db
        );

        assert.ok(
            history.some(
                item =>
                    item.url ===
                    fixture.post.original_url
            )
        );
    });
});

test("New primary domain updates current post URL", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        await trackPostUrl(
            {
                postId: fixture.post.id,
                websiteId: fixture.websiteId,
                url: fixture.newUrl
            },
            db
        );

        const result = await db.query(
            `
            SELECT original_url, current_url
            FROM posts
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        assert.equal(
            result.rows[0].current_url,
            fixture.newUrl
        );

        assert.equal(
            result.rows[0].original_url,
            fixture.post.original_url
        );
    });
});

test("Old domain cannot overwrite current post URL", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        await trackPostUrl(
            {
                postId: fixture.post.id,
                websiteId: fixture.websiteId,
                url: fixture.newUrl
            },
            db
        );

        await trackPostUrl(
            {
                postId: fixture.post.id,
                websiteId: fixture.websiteId,
                url: fixture.post.original_url
            },
            db
        );

        const result = await db.query(
            `
            SELECT current_url
            FROM posts
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        assert.equal(
            result.rows[0].current_url,
            fixture.newUrl
        );
    });
});

test("Unknown domain cannot overwrite current URL", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        const unknownUrl = new URL(
            fixture.post.original_url
        );

        unknownUrl.hostname = createDomain();

        await trackPostUrl(
            {
                postId: fixture.post.id,
                websiteId: fixture.websiteId,
                url: unknownUrl.href
            },
            db
        );

        const result = await db.query(
            `
            SELECT current_url
            FROM posts
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        assert.equal(
            result.rows[0].current_url,
            fixture.post.original_url
        );
    });
});

test("Feed URL changes preserve previous URLs", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        const existing = await db.query(
            `
            SELECT url
            FROM feeds
            WHERE id = $1
            `,
            [fixture.feedId]
        );

        const oldUrl = existing.rows[0].url;

        const newUrl = new URL(oldUrl);

        newUrl.hostname = fixture.newDomain;

        await db.query(
            `
            UPDATE feeds
            SET url = $2
            WHERE id = $1
            `,
            [
                fixture.feedId,
                newUrl.href
            ]
        );

        const history = await listFeedUrlHistory(
            fixture.feedId,
            db
        );

        assert.ok(
            history.some(
                item => item.url === oldUrl
            )
        );

        assert.ok(
            history.some(
                item => item.url === newUrl.href
            )
        );
    });
});

test("Repeated URL tracking does not duplicate history", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        for (let i = 0; i < 3; i++) {
            await trackPostUrl(
                {
                    postId: fixture.post.id,
                    websiteId: fixture.websiteId,
                    url: fixture.newUrl
                },
                db
            );
        }

        const history = await listPostUrlHistory(
            fixture.post.id,
            db
        );

        const matches = history.filter(
            item => item.url === fixture.newUrl
        );

        assert.equal(matches.length, 1);
    });
});

test("Domain change does not create duplicate posts", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        await ingestRssPost(
            {
                ...fixture.fixture.postData,
                url: fixture.newUrl,
                links: []
            },
            db
        );

        const result = await db.query(
            `
            SELECT *
            FROM posts
            WHERE website_id = $1
              AND external_post_id = $2
            `,
            [
                fixture.websiteId,
                fixture.post.external_post_id
            ]
        );

        assert.equal(result.rows.length, 1);

        assert.equal(
            result.rows[0].id,
            fixture.post.id
        );

        assert.equal(
            result.rows[0].current_url,
            fixture.newUrl
        );

        assert.equal(
            result.rows[0].original_url,
            fixture.post.original_url
        );
    });
});

test("Domain change preserves completed post status", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await db.query(
            `
            UPDATE posts
            SET status = 'completed',
                completion_method = 'manual',
                completed_at = NOW()
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        await ingestRssPost(
            {
                ...fixture.fixture.postData,
                url: fixture.newUrl,
                links: []
            },
            db
        );

        const result = await db.query(
            `
            SELECT status,
                   completion_method,
                   current_url
            FROM posts
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        assert.equal(
            result.rows[0].status,
            "completed"
        );

        assert.equal(
            result.rows[0].completion_method,
            "manual"
        );

        assert.equal(
            result.rows[0].current_url,
            fixture.newUrl
        );
    });
});

test("Domain change preserves ignored post status", async () => {
    await isolatedTest(async (db) => {
        const fixture =
            await createDomainFixture(db);

        await db.query(
            `
            UPDATE posts
            SET status = 'ignored',
                ignore_reason = 'not-interested',
                ignored_at = NOW()
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        await setPrimaryDomain(
            fixture.websiteId,
            fixture.newDomain,
            db
        );

        await ingestRssPost(
            {
                ...fixture.fixture.postData,
                url: fixture.newUrl,
                links: []
            },
            db
        );

        const result = await db.query(
            `
            SELECT status,
                   ignore_reason,
                   current_url
            FROM posts
            WHERE id = $1
            `,
            [fixture.post.id]
        );

        assert.equal(
            result.rows[0].status,
            "ignored"
        );

        assert.equal(
            result.rows[0].ignore_reason,
            "not-interested"
        );

        assert.equal(
            result.rows[0].current_url,
            fixture.newUrl
        );
    });
});