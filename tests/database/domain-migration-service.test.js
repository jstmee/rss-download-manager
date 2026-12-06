const { test, before, after, afterEach } = require("node:test");

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

process.env.NODE_ENV = "test";

const pool = require("../../src/database/pool");

const { verifyTestDatabase, createFixture } = require("./helpers");

const { withTransaction } = require("../../src/database/transaction");

const {
  setPrimaryDomain,
} = require("../../src/database/repositories/websiteDomains");

const {
  migrateWebsiteDomain,
} = require("../../src/database/services/feedMigration");

const { ingestRssPost } = require("../../src/database/services/rssIngestion");

const { upsertFeed } = require("../../src/database/repositories/feeds");

const fixtureIds = new Set();

before(async () => {
  await verifyTestDatabase();
});

afterEach(async () => {
  await withTransaction(async (db) => {
    for (const websiteId of fixtureIds) {
      const params = [websiteId];

      const postIds = `
                SELECT id FROM posts
                WHERE website_id = $1
            `;

      const jobIds = `
                SELECT id FROM download_jobs
                WHERE post_id IN (${postIds})
            `;

      const fileIds = `
                SELECT id FROM download_files
                WHERE post_id IN (${postIds})
            `;

      await db.query(
        `
                DELETE FROM storage_operations
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      await db.query(
        `
    DELETE FROM file_locations
    WHERE download_file_id IN (${fileIds})
`,
        params,
      );

      await db.query(
        `
                DELETE FROM download_attempts
                WHERE job_id IN (${jobIds})
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM download_files
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM download_jobs
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      for (const table of [
        "collection_suggestions",
        "collection_posts",
        "post_status_history",
        "post_url_history",
        "post_links",
      ]) {
        await db.query(
          `
                    DELETE FROM ${table}
                    WHERE post_id IN (${postIds})
                `,
          params,
        );
      }

      await db.query(`
                SET CONSTRAINTS
                posts_canonical_membership_fkey
                DEFERRED
            `);

      await db.query(
        `
                DELETE FROM post_feeds
                WHERE post_id IN (${postIds})
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM posts
                WHERE website_id = $1
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM feed_url_history
                WHERE feed_id IN (
                    SELECT id FROM feeds
                    WHERE website_id = $1
                )
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM feeds
                WHERE website_id = $1
            `,
        params,
      );

      await db.query(
        `
                UPDATE websites
                SET primary_domain = NULL
                WHERE id = $1
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM website_domains
                WHERE website_id = $1
            `,
        params,
      );

      await db.query(
        `
                DELETE FROM websites
                WHERE id = $1
            `,
        params,
      );
    }
  });

  fixtureIds.clear();
});

after(async () => {
  await pool.end();
});

function newDomain() {
  return `migration-${randomUUID()}.example.com`;
}

async function createMigrationFixture() {
  const result = await withTransaction(async (db) => {
    const fixture = await createFixture(db);

    const websiteId = fixture.postData.websiteId;

    const websiteResult = await db.query(
      "SELECT * FROM websites WHERE id = $1",
      [websiteId],
    );

    const website = websiteResult.rows[0];

    const oldDomain = newDomain();
    const targetDomain = newDomain();

    await setPrimaryDomain(websiteId, oldDomain, db);

    await db.query(
      `
            UPDATE feeds
            SET url = $2
            WHERE id = $1
        `,
      [fixture.postData.feedId, `https://${oldDomain}/first.xml`],
    );

    await upsertFeed(
      {
        websiteId,
        code: "second",
        name: "Second Test Feed",
        url: `https://${oldDomain}/second.xml`,
        checkIntervalSeconds: 60,
      },
      db,
    );

    const feedsResult = await db.query(
      `
            SELECT *
            FROM feeds
            WHERE website_id = $1
            ORDER BY id
        `,
      [websiteId],
    );

    const feeds = feedsResult.rows;

    const mappings = feeds.map((feed) => ({
      code: feed.code,
      url: `https://${targetDomain}/${feed.code}.xml`,
    }));

    return {
      fixture,
      websiteId,
      websiteCode: website.code,
      oldDomain,
      targetDomain,
      feeds,
      mappings,
    };
  });

  fixtureIds.add(result.websiteId);

  return result;
}

async function migrate(fixture, overrides = {}) {
  return migrateWebsiteDomain({
    websiteCode: fixture.websiteCode,
    newDomain: fixture.targetDomain,
    feeds: fixture.mappings,
    ...overrides,
  });
}

async function getSnapshot(websiteId) {
  const website = await pool.query(
    `
        SELECT *
        FROM websites
        WHERE id = $1
    `,
    [websiteId],
  );

  const feeds = await pool.query(
    `
        SELECT *
        FROM feeds
        WHERE website_id = $1
        ORDER BY id
    `,
    [websiteId],
  );

  const domains = await pool.query(
    `
        SELECT *
        FROM website_domains
        WHERE website_id = $1
        ORDER BY id
    `,
    [websiteId],
  );

  const history = await pool.query(
    `
        SELECT h.*
        FROM feed_url_history h
        JOIN feeds f ON f.id = h.feed_id
        WHERE f.website_id = $1
        ORDER BY h.id
    `,
    [websiteId],
  );

  return {
    website: website.rows[0],
    feeds: feeds.rows,
    domains: domains.rows,
    history: history.rows,
  };
}

test("Complete migration preserves website and feed IDs", async () => {
  const fixture = await createMigrationFixture();

  await migrate(fixture);

  const snapshot = await getSnapshot(fixture.websiteId);

  assert.equal(snapshot.website.id, fixture.websiteId);

  assert.equal(snapshot.website.primary_domain, fixture.targetDomain);

  assert.deepEqual(
    snapshot.feeds.map((feed) => feed.id),
    fixture.feeds.map((feed) => feed.id),
  );

  for (const feed of snapshot.feeds) {
    const mapping = fixture.mappings.find((item) => item.code === feed.code);

    assert.equal(feed.url, mapping.url);
  }
});

test("Complete migration preserves old domains and feed URLs", async () => {
  const fixture = await createMigrationFixture();

  await migrate(fixture);

  const snapshot = await getSnapshot(fixture.websiteId);

  assert.ok(snapshot.domains.some((item) => item.domain === fixture.oldDomain));

  assert.ok(
    snapshot.domains.some((item) => item.domain === fixture.targetDomain),
  );

  for (const feed of fixture.feeds) {
    assert.ok(
      snapshot.history.some(
        (item) => item.feed_id === feed.id && item.url === feed.url,
      ),
    );
  }

  for (const mapping of fixture.mappings) {
    assert.ok(snapshot.history.some((item) => item.url === mapping.url));
  }
});

test("Migration rejects incomplete feed mappings", async () => {
  const fixture = await createMigrationFixture();

  const before = await getSnapshot(fixture.websiteId);

  await assert.rejects(() =>
    migrate(fixture, {
      feeds: [fixture.mappings[0]],
    }),
  );

  const after = await getSnapshot(fixture.websiteId);

  assert.deepEqual(after, before);
});

test("Migration rejects duplicate feed mappings", async () => {
  const fixture = await createMigrationFixture();

  const before = await getSnapshot(fixture.websiteId);

  await assert.rejects(() =>
    migrate(fixture, {
      feeds: [fixture.mappings[0], fixture.mappings[0], fixture.mappings[1]],
    }),
  );

  assert.deepEqual(await getSnapshot(fixture.websiteId), before);
});

test("Migration rejects URLs belonging to another domain", async () => {
  const fixture = await createMigrationFixture();

  const before = await getSnapshot(fixture.websiteId);

  const mappings = fixture.mappings.map((item) => ({ ...item }));

  mappings[0].url = "https://unrelated.example.com/rss.xml";

  await assert.rejects(() =>
    migrate(fixture, {
      feeds: mappings,
    }),
  );

  assert.deepEqual(await getSnapshot(fixture.websiteId), before);
});

test("Migration rejects a domain owned by another website", async () => {
  const first = await createMigrationFixture();
  const second = await createMigrationFixture();

  const before = await getSnapshot(first.websiteId);

  await assert.rejects(() =>
    migrate(first, {
      newDomain: second.oldDomain,
      feeds: first.feeds.map((feed) => ({
        code: feed.code,
        url: `https://${second.oldDomain}/${feed.code}.xml`,
      })),
    }),
  );

  assert.deepEqual(await getSnapshot(first.websiteId), before);
});

test("Failed feed update rolls back the complete migration", async () => {
  const fixture = await createMigrationFixture();

  const before = await getSnapshot(fixture.websiteId);

  const duplicateUrl = `https://${fixture.targetDomain}/duplicate.xml`;

  await assert.rejects(() =>
    migrate(fixture, {
      feeds: fixture.feeds.map((feed) => ({
        code: feed.code,
        url: duplicateUrl,
      })),
    }),
  );

  assert.deepEqual(await getSnapshot(fixture.websiteId), before);
});

test("RSS ingestion after migration preserves the original post", async () => {
  const fixture = await createMigrationFixture();

  const postResult = await pool.query(
    `
        SELECT *
        FROM posts
        WHERE website_id = $1
          AND external_post_id = $2
    `,
    [fixture.websiteId, fixture.fixture.postData.externalPostId],
  );

  const originalPost = postResult.rows[0];

  await migrate(fixture);

  const url = new URL(originalPost.original_url);

  url.hostname = fixture.targetDomain;

  await ingestRssPost({
    ...fixture.fixture.postData,
    url: url.href,
    links: [],
  });

  const result = await pool.query(
    `
        SELECT *
        FROM posts
        WHERE website_id = $1
          AND external_post_id = $2
    `,
    [fixture.websiteId, originalPost.external_post_id],
  );

  assert.equal(result.rows.length, 1);

  const post = result.rows[0];

  assert.equal(post.id, originalPost.id);

  assert.equal(post.original_url, originalPost.original_url);

  assert.equal(post.current_url, url.href);

  assert.equal(post.canonical_feed_id, originalPost.canonical_feed_id);
});
