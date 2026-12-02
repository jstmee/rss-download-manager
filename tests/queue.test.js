
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const PROJECT_DIR = path.join(
    __dirname,
    ".."
);


// =====================================
// ISOLATED TEST ENVIRONMENT
// =====================================

function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            PROJECT_DIR,
            ".queue-test-"
        )
    );

    t.after(() => {
        fs.rmSync(tempDir, {
            recursive: true,
            force: true
        });
    });

    fs.cpSync(
        path.join(PROJECT_DIR, "src"),

        path.join(tempDir, "src"),

        { recursive: true }
    );

    const originalConfig = JSON.parse(
        fs.readFileSync(
            path.join(PROJECT_DIR, "config.json"),

            "utf8"
        )
    );

    const testConfig = {
        ...originalConfig,

        rssFeeds: [],

        downloadDirectory: "./downloads",

        processingOrder: "oldest",

        emptyQueueBehavior: "wait",

        skippedPostsBehavior: "skip-session"
    };

    fs.writeFileSync(
        path.join(tempDir, "config.json"),

        JSON.stringify(testConfig, null, 4),

        "utf8"
    );

    const queue = require(
        path.join(tempDir, "src", "queue.js")
    );

    const storage = require(
        path.join(tempDir, "src", "storage.js")
    );

    const folders = require(
        path.join(tempDir, "src", "folders.js")
    );

    storage.initializeStorage();

    return {
        tempDir,

        queue,

        storage,

        folders
    };
}


// =====================================
// SAMPLE POST GENERATOR
// =====================================

function createTestPost(id = 100, overrides = {}) {
    return {
        uniqueId: `example.com_${id}`,

        website: "example.com",

        postId: String(id),

        title: `Sample Post ${id}`,

        slug: `sample-post-${id}`,

        url: `https://example.com/topic/${id}/`,

        publishedAt: "2026-11-30T10:00:00.000Z",

        discoveredAt: "2026-11-30T11:00:00.000Z",

        description: "",

        allLinks: [],

        links: {},

        folderName: null,

        status: "pending",

        completedAt: null,

        completionMethod: null,

        ignoredAt: null,

        ignoreReason: null,

        ...overrides
    };
}


// =====================================
// QUEUE FILTERING TESTS
// =====================================

test("Include pending posts in queue", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result.length, 2);
});


test("Exclude completed posts from queue", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            status: "completed"
        }),

        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "200");
});


test("Exclude ignored posts from queue", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            status: "ignored",

            ignoreReason: "dead-links"
        }),

        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "200");
});


test("Exclude posts with unknown status", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            status: "unknown"
        }),

        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "200");
});


test("Handle empty posts array", t => {
    const { queue } = createTestEnvironment(t);

    const result = queue.getPendingPosts(
        [],
        new Set()
    );

    assert.deepEqual(result, []);
});


test("Return empty queue when all posts are completed or ignored", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            status: "completed"
        }),

        createTestPost(200, {
            status: "ignored"
        })
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.deepEqual(result, []);
});


// =====================================
// QUEUE ORDERING TESTS
// =====================================

test("Sort posts from oldest to newest", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(300, {
            publishedAt: "2026-11-30T10:00:00Z"
        }),

        createTestPost(100, {
            publishedAt: "2026-11-20T10:00:00Z"
        }),

        createTestPost(200, {
            publishedAt: "2026-11-25T10:00:00Z"
        })
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.deepEqual(
        result.map(post => post.postId),

        ["100", "200", "300"]
    );
});


test("Use publication date instead of discovery date", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            publishedAt: "2026-11-20T10:00:00Z",

            discoveredAt: "2026-12-01T10:00:00Z"
        }),

        createTestPost(200, {
            publishedAt: "2026-11-25T10:00:00Z",

            discoveredAt: "2026-11-26T10:00:00Z"
        })
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result[0].postId, "100");
});


test("Use discovery date when publication date is missing", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            publishedAt: null,

            discoveredAt: "2026-11-20T10:00:00Z"
        }),

        createTestPost(200, {
            publishedAt: "2026-11-25T10:00:00Z"
        })
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result[0].postId, "100");
});


test("Use discovery date when publication date is invalid", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            publishedAt: "invalid-date",

            discoveredAt: "2026-11-20T10:00:00Z"
        }),

        createTestPost(200, {
            publishedAt: "2026-11-25T10:00:00Z"
        })
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result[0].postId, "100");
});


test("Place posts without valid dates at end of queue", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            publishedAt: null,

            discoveredAt: null
        }),

        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.deepEqual(
        result.map(post => post.postId),

        ["200", "100"]
    );
});


test("Handle invalid publication and discovery dates", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            publishedAt: "invalid",

            discoveredAt: "also-invalid"
        }),

        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.equal(result[0].postId, "200");

    assert.equal(result[1].postId, "100");
});


test("Use unique ID to break identical date ties", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(300),
        createTestPost(100),
        createTestPost(200)
    ];

    const result = queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.deepEqual(
        result.map(post => post.postId),

        ["100", "200", "300"]
    );
});


test("Queue sorting does not modify original array order", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(300),
        createTestPost(100),
        createTestPost(200)
    ];

    queue.getPendingPosts(
        posts,
        new Set()
    );

    assert.deepEqual(
        posts.map(post => post.postId),

        ["300", "100", "200"]
    );
});


// =====================================
// SESSION SKIPPING TESTS
// =====================================

test("Exclude session-skipped post", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    const skippedPosts = new Set([
        "example.com_100"
    ]);

    const result = queue.getPendingPosts(
        posts,
        skippedPosts
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "200");
});


test("Exclude multiple session-skipped posts", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ];

    const skippedPosts = new Set([
        "example.com_100",
        "example.com_200"
    ]);

    const result = queue.getPendingPosts(
        posts,
        skippedPosts
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "300");
});


test("Return empty queue when all pending posts are skipped", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    const skippedPosts = new Set([
        "example.com_100",
        "example.com_200"
    ]);

    const result = queue.getPendingPosts(
        posts,
        skippedPosts
    );

    assert.deepEqual(result, []);
});


test("Skipping does not change permanent post status", t => {
    const { queue } = createTestEnvironment(t);

    const post = createTestPost(100);

    const skippedPosts = new Set([
        post.uniqueId
    ]);

    queue.getPendingPosts(
        [post],
        skippedPosts
    );

    assert.equal(post.status, "pending");
});


test("Skipped posts become eligible in new session", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    const firstSession = new Set([
        "example.com_100"
    ]);

    const firstResult = queue.getPendingPosts(
        posts,
        firstSession
    );

    assert.equal(firstResult.length, 1);

    const secondSession = new Set();

    const secondResult = queue.getPendingPosts(
        posts,
        secondSession
    );

    assert.equal(secondResult.length, 2);
});


test("Newly discovered posts remain eligible after skipping older posts", t => {
    const { queue } = createTestEnvironment(t);

    const skippedPosts = new Set([
        "example.com_100",
        "example.com_200"
    ]);

    const posts = [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ];

    const result = queue.getPendingPosts(
        posts,
        skippedPosts
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "300");
});


// =====================================
// NEXT POST SELECTION TESTS
// =====================================

test("Select oldest eligible post", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(300),
        createTestPost(100),
        createTestPost(200)
    ];

    const next = queue.getNextPost(
        posts,
        new Set()
    );

    assert.equal(next.postId, "100");
});


test("Return null when storage is empty", t => {
    const { queue } = createTestEnvironment(t);

    const next = queue.getNextPost(
        [],
        new Set()
    );

    assert.equal(next, null);
});


test("Return null when no eligible posts exist", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100, {
            status: "completed"
        }),

        createTestPost(200, {
            status: "ignored"
        }),

        createTestPost(300)
    ];

    const skippedPosts = new Set([
        "example.com_300"
    ]);

    const next = queue.getNextPost(
        posts,
        skippedPosts
    );

    assert.equal(next, null);
});


test("Select next post after current post is completed", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ];

    const first = queue.getNextPost(
        posts,
        new Set()
    );

    assert.equal(first.postId, "100");

    posts[0].status = "completed";

    const second = queue.getNextPost(
        posts,
        new Set()
    );

    assert.equal(second.postId, "200");
});


test("Select next post after current post is ignored", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    posts[0].status = "ignored";

    const next = queue.getNextPost(
        posts,
        new Set()
    );

    assert.equal(next.postId, "200");
});


test("Select next post after current post is skipped", t => {
    const { queue } = createTestEnvironment(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    const skippedPosts = new Set([
        "example.com_100"
    ]);

    const next = queue.getNextPost(
        posts,
        skippedPosts
    );

    assert.equal(next.postId, "200");
});


test("Reactivated pending post becomes eligible again", t => {
    const { queue } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "ignored",

        ignoreReason: "dead-links"
    });

    const before = queue.getNextPost(
        [post],
        new Set()
    );

    assert.equal(before, null);

    post.status = "pending";

    post.ignoreReason = null;

    const after = queue.getNextPost(
        [post],
        new Set()
    );

    assert.equal(after.postId, "100");
});


// =====================================
// POST PREPARATION TESTS
// =====================================

test("Prepare pending post and assign folder name", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const prepared = queue.preparePost(
        post.uniqueId
    );

    assert.equal(
        prepared.folderName,

        "example_100-sample-post-100"
    );

    assert.equal(prepared.status, "pending");
});


test("Preparing post creates physical download folder", t => {
    const {
        queue,
        storage,
        folders
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const prepared = queue.preparePost(
        post.uniqueId
    );

    const folderPath = folders.getDownloadFolder(
        prepared
    );

    assert.equal(
        fs.existsSync(folderPath),
        true
    );

    assert.equal(
        fs.statSync(folderPath).isDirectory(),
        true
    );
});


test("Persist assigned folder name in storage", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const prepared = queue.preparePost(
        post.uniqueId
    );

    const savedPosts = storage.loadPosts();

    assert.equal(
        savedPosts[0].folderName,

        prepared.folderName
    );
});


test("Preserve existing folder assignment during preparation", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        folderName: "existing-folder"
    });

    storage.savePosts([post]);

    const prepared = queue.preparePost(
        post.uniqueId
    );

    assert.equal(
        prepared.folderName,

        "existing-folder"
    );
});


test("Repeated preparation preserves downloaded files", t => {
    const {
        queue,
        storage,
        folders
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const first = queue.preparePost(
        post.uniqueId
    );

    const folderPath = folders.getDownloadFolder(
        first
    );

    const filePath = path.join(
        folderPath,
        "existing.zip"
    );

    fs.writeFileSync(
        filePath,
        "existing data"
    );

    const second = queue.preparePost(
        post.uniqueId
    );

    assert.equal(
        first.folderName,
        second.folderName
    );

    assert.equal(
        fs.readFileSync(filePath, "utf8"),

        "existing data"
    );
});


test("Do not prepare completed post", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed"
    });

    storage.savePosts([post]);

    const result = queue.preparePost(
        post.uniqueId
    );

    assert.equal(result, null);

    assert.equal(
        storage.loadPosts()[0].folderName,
        null
    );
});


test("Do not prepare ignored post", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "ignored"
    });

    storage.savePosts([post]);

    const result = queue.preparePost(
        post.uniqueId
    );

    assert.equal(result, null);
});


test("Reject nonexistent post during preparation", t => {
    const { queue } = createTestEnvironment(t);

    assert.throws(() => {
        queue.preparePost(
            "example.com_999"
        );
    }, /Post not found/);
});


test("Avoid folder collisions during post preparation", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const existing = createTestPost(100, {
        uniqueId: "example.net_100",

        website: "example.net",

        folderName: "example_100-sample-post-100"
    });

    const incoming = createTestPost(100);

    storage.savePosts([
        existing,
        incoming
    ]);

    const prepared = queue.preparePost(
        incoming.uniqueId
    );

    assert.notEqual(
        prepared.folderName,

        existing.folderName
    );

    assert.match(
        prepared.folderName,

        /-[a-f0-9]{8}$/
    );
});


test("Preparing one post does not modify other posts", t => {
    const {
        queue,
        storage
    } = createTestEnvironment(t);

    const first = createTestPost(100);

    const second = createTestPost(200);

    storage.savePosts([
        first,
        second
    ]);

    queue.preparePost(first.uniqueId);

    const savedPosts = storage.loadPosts();

    assert.deepEqual(
        savedPosts[1],
        second
    );
});


test("Process queue containing 10000 stored posts", t => {
    const { queue } = createTestEnvironment(t);

    const posts = Array.from(
        { length: 10000 },

        (_, index) => createTestPost(index + 1, {
            status: index % 2 === 0
                ? "completed"
                : "pending"
        })
    );

    const skippedPosts = new Set();

    for (let i = 2; i <= 2000; i += 2) {
        skippedPosts.add(
            `example.com_${i}`
        );
    }

    const result = queue.getPendingPosts(
        posts,
        skippedPosts
    );

    assert.equal(result.length, 4000);

    assert.ok(
        result.every(
            post => post.status === "pending"
        )
    );

    assert.ok(
        result.every(
            post => !skippedPosts.has(post.uniqueId)
        )
    );
});