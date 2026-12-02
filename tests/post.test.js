
const test = require("node:test");

const assert = require("node:assert/strict");

const {
    extractURLInfo,
    generateUniqueId,
    extractAllPosts
} = require("../src/post.js");

const {
    initializeLogger
} = require("../src/logger.js");


// Initialize logger for invalid post tests
initializeLogger();


function createTestItem(overrides = {}) {
    return {
        title: "Sample Post",

        link: "https://example.com/topic/398721-sample-post/",

        pubDate: "Mon, 30 Nov 2026 10:00:00 GMT",

        description: `
            <a href="https://cloudfam.io/file1">
                Download
            </a>

            <a href="https://unknown.example/file2">
                Other Link
            </a>
        `,

        ...overrides
    };
}


// =====================================
// URL EXTRACTION TESTS
// =====================================

test("Extract website, post ID and slug", () => {
    const result = extractURLInfo(
        "https://example.com/topic/398721-sample-post/"
    );

    assert.deepEqual(result, {
        website: "example.com",
        postId: "398721",
        slug: "sample-post"
    });
});


test("Extract post ID without slug", () => {
    const result = extractURLInfo(
        "https://example.com/topic/398721/"
    );

    assert.equal(result.postId, "398721");

    assert.equal(result.slug, "");
});


test("Handle URL without trailing slash", () => {
    const result = extractURLInfo(
        "https://example.com/topic/398721-sample-post"
    );

    assert.equal(result.postId, "398721");

    assert.equal(result.slug, "sample-post");
});


test("Ignore URL query parameters", () => {
    const result = extractURLInfo(
        "https://example.com/topic/398721-sample-post/?page=2"
    );

    assert.equal(result.postId, "398721");

    assert.equal(result.slug, "sample-post");
});


test("Ignore URL fragment", () => {
    const result = extractURLInfo(
        "https://example.com/topic/398721-sample-post/#comments"
    );

    assert.equal(result.postId, "398721");
});


test("Reject malformed URL", () => {
    assert.throws(() => {
        extractURLInfo("invalid-url");
    });
});


test("Non-topic URL has no post ID", () => {
    const result = extractURLInfo(
        "https://example.com/forum/20/"
    );

    assert.equal(result.postId, null);
});


// =====================================
// UNIQUE ID TESTS
// =====================================

test("Generate correct unique ID", () => {
    const uniqueId = generateUniqueId(
        "example.com",
        "398721"
    );

    assert.equal(
        uniqueId,
        "example.com_398721"
    );
});


test("Normalize hostname to lowercase", () => {
    const uniqueId = generateUniqueId(
        "EXAMPLE.COM",
        "398721"
    );

    assert.equal(
        uniqueId,
        "example.com_398721"
    );
});


test("Different slugs produce the same unique ID", () => {
    const first = extractURLInfo(
        "https://example.com/topic/398721-old-title/"
    );

    const second = extractURLInfo(
        "https://example.com/topic/398721-new-title/"
    );

    const firstId = generateUniqueId(
        first.website,
        first.postId
    );

    const secondId = generateUniqueId(
        second.website,
        second.postId
    );

    assert.equal(firstId, secondId);
});


test("Different websites produce different unique IDs", () => {
    const firstId = generateUniqueId(
        "example.com",
        "398721"
    );

    const secondId = generateUniqueId(
        "another.example",
        "398721"
    );

    assert.notEqual(firstId, secondId);
});


test("Different domains remain distinct", () => {
    const firstId = generateUniqueId(
        "example.com",
        "398721"
    );

    const secondId = generateUniqueId(
        "example.net",
        "398721"
    );

    assert.notEqual(firstId, secondId);
});


test("Missing post ID is rejected", () => {
    assert.throws(() => {
        generateUniqueId(
            "example.com",
            null
        );
    });
});


test("Missing website is rejected", () => {
    assert.throws(() => {
        generateUniqueId(
            null,
            "398721"
        );
    });
});


// =====================================
// POST METADATA TESTS
// =====================================

test("Extract complete post metadata", () => {
    const item = createTestItem();

    const posts = extractAllPosts([item]);

    assert.equal(posts.length, 1);

    const post = posts[0];

    assert.equal(post.title, "Sample Post");

    assert.equal(post.website, "example.com");

    assert.equal(post.postId, "398721");

    assert.equal(post.slug, "sample-post");

    assert.equal(
        post.uniqueId,
        "example.com_398721"
    );

    assert.equal(post.url, item.link);

    assert.equal(
        post.description,
        item.description
    );
});


test("Normalize publication date", () => {
    const item = createTestItem();

    const [post] = extractAllPosts([item]);

    assert.equal(
        post.publishedAt,
        "2026-11-30T10:00:00.000Z"
    );
});


test("Invalid publication date becomes null", () => {
    const item = createTestItem({
        pubDate: "invalid-date"
    });

    const [post] = extractAllPosts([item]);

    assert.equal(post.publishedAt, null);
});


test("Missing publication date becomes null", () => {
    const item = createTestItem({
        pubDate: undefined
    });

    const [post] = extractAllPosts([item]);

    assert.equal(post.publishedAt, null);
});


test("Generate valid discovery timestamp", () => {
    const before = Date.now();

    const [post] = extractAllPosts([
        createTestItem()
    ]);

    const after = Date.now();

    const timestamp = Date.parse(
        post.discoveredAt
    );

    assert.ok(Number.isFinite(timestamp));

    assert.ok(timestamp >= before);

    assert.ok(timestamp <= after);
});


test("Missing title becomes empty string", () => {
    const item = createTestItem({
        title: undefined
    });

    const [post] = extractAllPosts([item]);

    assert.equal(post.title, "");
});


test("Missing description is handled safely", () => {
    const item = createTestItem({
        description: undefined
    });

    const [post] = extractAllPosts([item]);

    assert.equal(post.description, "");

    assert.deepEqual(post.allLinks, []);

    assert.equal(
        Object.keys(post.links).length,
        0
    );
});


test("Preserve supported and unknown links", () => {
    const [post] = extractAllPosts([
        createTestItem()
    ]);

    assert.deepEqual(post.allLinks, [
        "https://cloudfam.io/file1",
        "https://unknown.example/file2"
    ]);

    assert.deepEqual(post.links.cloudfam, [
        "https://cloudfam.io/file1"
    ]);

    assert.equal(
        Object.keys(post.links).length,
        1
    );
});


test("New post has correct initial status", () => {
    const [post] = extractAllPosts([
        createTestItem()
    ]);

    assert.equal(post.status, "pending");

    assert.equal(post.folderName, null);

    assert.equal(post.completedAt, null);

    assert.equal(post.completionMethod, null);

    assert.equal(post.ignoredAt, null);

    assert.equal(post.ignoreReason, null);
});


// =====================================
// MULTIPLE POST TESTS
// =====================================

test("Extract multiple valid posts", () => {
    const first = createTestItem();

    const second = createTestItem({
        title: "Second Post",

        link: "https://example.com/topic/398722-second-post/"
    });

    const posts = extractAllPosts([
        first,
        second
    ]);

    assert.equal(posts.length, 2);

    assert.equal(posts[0].postId, "398721");

    assert.equal(posts[1].postId, "398722");
});


test("Skip invalid post without stopping processing", () => {
    const first = createTestItem();

    const invalid = createTestItem({
        link: "invalid-url"
    });

    const second = createTestItem({
        link: "https://example.com/topic/398722/"
    });

    const posts = extractAllPosts([
        first,
        invalid,
        second
    ]);

    assert.equal(posts.length, 2);

    assert.equal(posts[0].postId, "398721");

    assert.equal(posts[1].postId, "398722");
});


test("Handle empty post array", () => {
    const posts = extractAllPosts([]);

    assert.deepEqual(posts, []);
});
