
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const PROJECT_DIR = path.join(__dirname, "..");


// =====================================
// ISOLATED TEST ENVIRONMENT
// =====================================

function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(PROJECT_DIR, ".management-test-")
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

        downloadDirectory: "./downloads"
    };

    fs.writeFileSync(
        path.join(tempDir, "config.json"),
        JSON.stringify(testConfig, null, 4),
        "utf8"
    );

    const storage = require(
        path.join(tempDir, "src", "storage.js")
    );

    const manager = require(
        path.join(tempDir, "src", "postManager.js")
    );

    const commands = require(
        path.join(tempDir, "src", "commands.js")
    );

    const queue = require(
        path.join(tempDir, "src", "queue.js")
    );

    storage.initializeStorage();

    return {
        tempDir,
        storage,
        manager,
        commands,
        queue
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

        url: `https://example.com/topic/${id}-sample-post/`,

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
// IDENTIFIER RESOLUTION TESTS
// =====================================

test("Resolve post ID from URL", t => {
    const { manager } = createTestEnvironment(t);

    assert.equal(
        manager.resolvePostId(
            "https://example.com/topic/100-sample-post/"
        ),
        "example.com_100"
    );
});


test("Resolve existing unique ID", t => {
    const { manager } = createTestEnvironment(t);

    assert.equal(
        manager.resolvePostId("example.com_100"),
        "example.com_100"
    );
});


test("Normalize uppercase unique ID", t => {
    const { manager } = createTestEnvironment(t);

    assert.equal(
        manager.resolvePostId("EXAMPLE.COM_100"),
        "example.com_100"
    );
});


test("Remove surrounding identifier whitespace", t => {
    const { manager } = createTestEnvironment(t);

    assert.equal(
        manager.resolvePostId("  example.com_100  "),
        "example.com_100"
    );
});


test("Resolve URL containing query parameters", t => {
    const { manager } = createTestEnvironment(t);

    assert.equal(
        manager.resolvePostId(
            "https://example.com/topic/100-test/?page=2"
        ),
        "example.com_100"
    );
});


test("Reject invalid post identifier", t => {
    const { manager } = createTestEnvironment(t);

    assert.throws(() => {
        manager.resolvePostId("invalid-identifier");
    });
});


test("Reject URL without valid topic ID", t => {
    const { manager } = createTestEnvironment(t);

    assert.throws(() => {
        manager.resolvePostId(
            "https://example.com/forum/100/"
        );
    });
});


// =====================================
// FIND AND COMPLETE TESTS
// =====================================

test("Find existing post by unique ID", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.deepEqual(
        manager.findPost(post.uniqueId),
        post
    );
});


test("Find existing post by URL", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.deepEqual(
        manager.findPost(post.url),
        post
    );
});


test("Return null for unknown post", t => {
    const { manager } = createTestEnvironment(t);

    assert.equal(
        manager.findPost("example.com_999"),
        null
    );
});


test("Mark existing pending post as completed", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const result = manager.completePost(
        post.uniqueId
    );

    assert.equal(result.action, "updated");

    assert.equal(result.post.status, "completed");

    assert.equal(
        result.post.completionMethod,
        "external"
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "completed"
    );
});


test("Record valid completion timestamp", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const before = Date.now();

    const result = manager.completePost(
        post.uniqueId
    );

    const after = Date.now();

    const timestamp = Date.parse(
        result.post.completedAt
    );

    assert.ok(Number.isFinite(timestamp));

    assert.ok(timestamp >= before);

    assert.ok(timestamp <= after);
});


test("Repeated completion preserves original completion date", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const first = manager.completePost(
        post.uniqueId
    );

    const second = manager.completePost(
        post.uniqueId
    );

    assert.equal(
        second.action,
        "already-completed"
    );

    assert.equal(
        first.post.completedAt,
        second.post.completedAt
    );

    assert.equal(storage.loadPosts().length, 1);
});


test("Register previously downloaded unknown post by URL", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const result = manager.completePost(
        "https://example.com/topic/999-old-post/"
    );

    assert.equal(result.action, "created");

    assert.equal(
        result.post.uniqueId,
        "example.com_999"
    );

    assert.equal(result.post.status, "completed");

    assert.equal(
        result.post.completionMethod,
        "external"
    );

    assert.equal(storage.loadPosts().length, 1);
});


test("Reject unknown unique ID without original URL", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    assert.throws(() => {
        manager.completePost("example.com_999");
    });

    assert.equal(storage.loadPosts().length, 0);
});


test("Completing ignored post clears ignore metadata", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "ignored",

        ignoredAt: "2026-12-01T10:00:00Z",

        ignoreReason: "dead-links"
    });

    storage.savePosts([post]);

    const result = manager.completePost(
        post.uniqueId
    );

    assert.equal(result.post.status, "completed");

    assert.equal(result.post.ignoredAt, null);

    assert.equal(result.post.ignoreReason, null);
});


test("Completing one post preserves other posts", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const first = createTestPost(100);

    const second = createTestPost(200);

    storage.savePosts([first, second]);

    manager.completePost(first.uniqueId);

    assert.deepEqual(
        storage.loadPosts()[1],
        second
    );
});


// =====================================
// RESTORE TESTS
// =====================================

test("Restore completed post to pending", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed",

        completedAt: "2026-12-01T10:00:00Z",

        completionMethod: "manual"
    });

    storage.savePosts([post]);

    assert.equal(
        manager.restorePost(post.uniqueId),
        true
    );

    const restored = storage.loadPosts()[0];

    assert.equal(restored.status, "pending");

    assert.equal(restored.completedAt, null);

    assert.equal(restored.completionMethod, null);
});


test("Restore ignored post to pending", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "ignored",

        ignoredAt: "2026-12-01T10:00:00Z",

        ignoreReason: "not-interested"
    });

    storage.savePosts([post]);

    assert.equal(
        manager.restorePost(post.uniqueId),
        true
    );

    const restored = storage.loadPosts()[0];

    assert.equal(restored.status, "pending");

    assert.equal(restored.ignoredAt, null);

    assert.equal(restored.ignoreReason, null);
});


test("Restoring pending post does not change storage", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.equal(
        manager.restorePost(post.uniqueId),
        false
    );

    assert.deepEqual(
        storage.loadPosts()[0],
        post
    );
});


test("Reject restoration of unknown post", t => {
    const { manager } = createTestEnvironment(t);

    assert.throws(() => {
        manager.restorePost("example.com_999");
    });
});


test("Restore preserves existing folder assignment", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed",

        folderName: "existing-folder"
    });

    storage.savePosts([post]);

    manager.restorePost(post.uniqueId);

    assert.equal(
        storage.loadPosts()[0].folderName,
        "existing-folder"
    );
});


test("Record valid restoration timestamp", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed"
    });

    storage.savePosts([post]);

    const before = Date.now();

    manager.restorePost(post.uniqueId);

    const after = Date.now();

    const restored = storage.loadPosts()[0];

    const timestamp = Date.parse(
        restored.restoredAt
    );

    assert.ok(Number.isFinite(timestamp));

    assert.ok(timestamp >= before);

    assert.ok(timestamp <= after);
});


// =====================================
// IGNORE MANAGEMENT TESTS
// =====================================

for (const reason of [
    "dead-links",
    "not-interested",
    "other"
]) {
    test(`Ignore pending post with reason ${reason}`, t => {
        const {
            manager,
            storage
        } = createTestEnvironment(t);

        const post = createTestPost(100);

        storage.savePosts([post]);

        assert.equal(
            manager.ignorePost(
                post.uniqueId,
                reason
            ),
            true
        );

        const saved = storage.loadPosts()[0];

        assert.equal(saved.status, "ignored");

        assert.equal(saved.ignoreReason, reason);

        assert.ok(
            Number.isFinite(
                Date.parse(saved.ignoredAt)
            )
        );
    });
}


test("Reject invalid ignore reason", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.throws(() => {
        manager.ignorePost(
            post.uniqueId,
            "invalid-reason"
        );
    });

    assert.equal(
        storage.loadPosts()[0].status,
        "pending"
    );
});


test("Do not ignore completed post directly", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed"
    });

    storage.savePosts([post]);

    assert.throws(() => {
        manager.ignorePost(
            post.uniqueId,
            "dead-links"
        );
    });

    assert.equal(
        storage.loadPosts()[0].status,
        "completed"
    );
});


test("Repeated ignore preserves original ignore reason", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    manager.ignorePost(
        post.uniqueId,
        "dead-links"
    );

    const first = storage.loadPosts()[0];

    const result = manager.ignorePost(
        post.uniqueId,
        "other"
    );

    const second = storage.loadPosts()[0];

    assert.equal(result, false);

    assert.deepEqual(first, second);
});


test("Reject ignoring unknown post", t => {
    const { manager } = createTestEnvironment(t);

    assert.throws(() => {
        manager.ignorePost(
            "example.com_999",
            "dead-links"
        );
    });
});


// =====================================
// SEARCH TESTS
// =====================================

test("Search posts by partial title", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100, {
            title: "Travel Collection"
        }),

        createTestPost(200, {
            title: "Music Collection"
        })
    ]);

    const result = manager.searchPosts("Travel");

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "100");
});


test("Search is case-insensitive", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100, {
            title: "Sample Collection"
        })
    ]);

    assert.equal(
        manager.searchPosts("COLLECTION").length,
        1
    );
});


test("Search by unique ID", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100),
        createTestPost(200)
    ]);

    const result = manager.searchPosts(
        "example.com_200"
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "200");
});


test("Search by website", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100),

        createTestPost(200, {
            website: "another.example",

            uniqueId: "another.example_200",

            url: "https://another.example/topic/200/"
        })
    ]);

    const result = manager.searchPosts(
        "another.example"
    );

    assert.equal(result.length, 1);

    assert.equal(result[0].postId, "200");
});


test("Search by slug", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100, {
            slug: "special-archive"
        })
    ]);

    assert.equal(
        manager.searchPosts("special-archive").length,
        1
    );
});


test("Return empty search result when nothing matches", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100)
    ]);

    assert.deepEqual(
        manager.searchPosts("nonexistent"),
        []
    );
});


test("Reject empty search query", t => {
    const { manager } = createTestEnvironment(t);

    assert.throws(() => {
        manager.searchPosts("   ");
    });
});


// =====================================
// LISTING TESTS
// =====================================

test("List all stored posts", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100),

        createTestPost(200, {
            status: "completed"
        }),

        createTestPost(300, {
            status: "ignored"
        })
    ]);

    assert.equal(
        manager.listPosts("all").length,
        3
    );
});


for (const status of [
    "pending",
    "completed",
    "ignored"
]) {
    test(`List only ${status} posts`, t => {
        const {
            manager,
            storage
        } = createTestEnvironment(t);

        storage.savePosts([
            createTestPost(100),

            createTestPost(200, {
                status: "completed"
            }),

            createTestPost(300, {
                status: "ignored"
            })
        ]);

        const result = manager.listPosts(status);

        assert.equal(result.length, 1);

        assert.equal(result[0].status, status);
    });
}


test("Reject invalid listing status", t => {
    const { manager } = createTestEnvironment(t);

    assert.throws(() => {
        manager.listPosts("invalid-status");
    });
});



// =====================================
// STATISTICS TESTS
// =====================================

test("Return zero statistics for empty storage", t => {
    const { manager } = createTestEnvironment(t);

    const stats = manager.getStats();

    assert.equal(stats.total, 0);

    assert.equal(stats.pending, 0);

    assert.equal(stats.completed, 0);

    assert.equal(stats.ignored, 0);

    assert.equal(stats.other, 0);
});


test("Calculate correct post status counts", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100),

        createTestPost(200),

        createTestPost(300, {
            status: "completed"
        }),

        createTestPost(400, {
            status: "ignored"
        })
    ]);

    const stats = manager.getStats();

    assert.equal(stats.total, 4);

    assert.equal(stats.pending, 2);

    assert.equal(stats.completed, 1);

    assert.equal(stats.ignored, 1);
});


test("Calculate completion method statistics", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100, {
            status: "completed",

            completionMethod: "manual"
        }),

        createTestPost(200, {
            status: "completed",

            completionMethod: "previous"
        }),

        createTestPost(300, {
            status: "completed",

            completionMethod: "external"
        }),

        createTestPost(400, {
            status: "completed",

            completionMethod: null
        })
    ]);

    const stats = manager.getStats();

    assert.equal(stats.completed, 4);

    assert.deepEqual(
        stats.completionMethods,
        {
            manual: 1,

            previous: 1,

            external: 1,

            other: 1
        }
    );
});


test("Calculate ignore reason statistics", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100, {
            status: "ignored",

            ignoreReason: "dead-links"
        }),

        createTestPost(200, {
            status: "ignored",

            ignoreReason: "not-interested"
        }),

        createTestPost(300, {
            status: "ignored",

            ignoreReason: "other"
        })
    ]);

    const stats = manager.getStats();

    assert.deepEqual(
        stats.ignoreReasons,
        {
            "dead-links": 1,

            "not-interested": 1,

            other: 1
        }
    );
});


test("Count unknown post statuses separately", t => {
    const {
        manager,
        storage
    } = createTestEnvironment(t);

    storage.savePosts([
        createTestPost(100, {
            status: "unknown"
        })
    ]);

    const stats = manager.getStats();

    assert.equal(stats.total, 1);

    assert.equal(stats.other, 1);
});


// =====================================
// MANUAL COMMAND TESTS
// =====================================

test("Mark post completed using manual method", t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.equal(
        commands.markPostCompleted(
            post.uniqueId,
            "manual"
        ),
        true
    );

    const saved = storage.loadPosts()[0];

    assert.equal(saved.status, "completed");

    assert.equal(saved.completionMethod, "manual");
});


test("Mark post as previously downloaded", t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    commands.markPostCompleted(
        post.uniqueId,
        "previous"
    );

    const saved = storage.loadPosts()[0];

    assert.equal(saved.status, "completed");

    assert.equal(
        saved.completionMethod,
        "previous"
    );
});


test("Do not complete same post twice", t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    commands.markPostCompleted(
        post.uniqueId,
        "manual"
    );

    const first = storage.loadPosts()[0];

    const result = commands.markPostCompleted(
        post.uniqueId,
        "previous"
    );

    assert.equal(result, false);

    assert.deepEqual(
        storage.loadPosts()[0],
        first
    );
});


test("Reject completion of nonexistent post", t => {
    const { commands } = createTestEnvironment(t);

    assert.throws(() => {
        commands.markPostCompleted(
            "example.com_999",
            "manual"
        );
    });
});


test("Mark pending post as ignored", t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.equal(
        commands.markPostIgnored(
            post.uniqueId,
            "dead-links"
        ),
        true
    );

    const saved = storage.loadPosts()[0];

    assert.equal(saved.status, "ignored");

    assert.equal(saved.ignoreReason, "dead-links");
});


test("Reject invalid manual ignore reason", t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    assert.throws(() => {
        commands.markPostIgnored(
            post.uniqueId,
            "invalid"
        );
    });

    assert.equal(
        storage.loadPosts()[0].status,
        "pending"
    );
});


test("Do not ignore completed post through manual command", t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed"
    });

    storage.savePosts([post]);

    assert.equal(
        commands.markPostIgnored(
            post.uniqueId,
            "dead-links"
        ),
        false
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "completed"
    );
});


test("Skip command adds post to session set", async t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100);

    storage.savePosts([post]);

    const skippedPosts = new Set();

    const result = await commands.handleCommand(
        null,
        "S",
        post,
        skippedPosts
    );

    assert.equal(result, "next");

    assert.equal(
        skippedPosts.has(post.uniqueId),
        true
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "pending"
    );
});


test("Quit command returns quit action", async t => {
    const { commands } = createTestEnvironment(t);

    const result = await commands.handleCommand(
        null,
        "Q",
        createTestPost(100),
        new Set()
    );

    assert.equal(result, "quit");
});


test("Unknown command keeps current post", async t => {
    const { commands } = createTestEnvironment(t);

    const result = await commands.handleCommand(
        null,
        "X",
        createTestPost(100),
        new Set()
    );

    assert.equal(result, "stay");
});


test("Show links command keeps current post", async t => {
    const {
        commands,
        storage
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        allLinks: [
            "https://unknown.example/file1"
        ]
    });

    storage.savePosts([post]);

    const result = await commands.handleCommand(
        null,
        "L",
        post,
        new Set()
    );

    assert.equal(result, "stay");

    assert.deepEqual(
        storage.loadPosts()[0],
        post
    );
});



// =====================================
// MANAGEMENT AND QUEUE INTEGRATION
// =====================================

test("Completed post disappears from pending queue", t => {
    const {
        manager,
        storage,
        queue
    } = createTestEnvironment(t);

    const first = createTestPost(100);

    const second = createTestPost(200);

    storage.savePosts([first, second]);

    manager.completePost(first.uniqueId);

    const next = queue.getNextPost(
        storage.loadPosts(),
        new Set()
    );

    assert.equal(next.postId, "200");
});


test("Ignored post disappears from pending queue", t => {
    const {
        manager,
        storage,
        queue
    } = createTestEnvironment(t);

    const first = createTestPost(100);

    const second = createTestPost(200);

    storage.savePosts([first, second]);

    manager.ignorePost(
        first.uniqueId,
        "not-interested"
    );

    const next = queue.getNextPost(
        storage.loadPosts(),
        new Set()
    );

    assert.equal(next.postId, "200");
});


test("Restored post becomes eligible in pending queue", t => {
    const {
        manager,
        storage,
        queue
    } = createTestEnvironment(t);

    const post = createTestPost(100, {
        status: "completed"
    });

    storage.savePosts([post]);

    const before = queue.getNextPost(
        storage.loadPosts(),
        new Set()
    );

    assert.equal(before, null);

    manager.restorePost(post.uniqueId);

    const after = queue.getNextPost(
        storage.loadPosts(),
        new Set()
    );

    assert.equal(after.postId, "100");
});


test("Externally registered completed post is not queued", t => {
    const {
        manager,
        storage,
        queue
    } = createTestEnvironment(t);

    manager.completePost(
        "https://example.com/topic/999-old-post/"
    );

    const next = queue.getNextPost(
        storage.loadPosts(),
        new Set()
    );

    assert.equal(next, null);

    assert.equal(storage.loadPosts().length, 1);
});


function createIgnoreRaceScenario(
    t,
    incomingLinks = []
) {
    const environment =
        createTestEnvironment(t);

    const displayedPost =
        createTestPost(100, {
            allLinks: [
                "https://cloudfam.io/old-file"
            ],

            links: {
                cloudfam: [
                    "https://cloudfam.io/old-file"
                ]
            },

            description: ""
        });

    const latestPost = {
        ...displayedPost,

        allLinks: [
            ...displayedPost.allLinks,
            ...incomingLinks
        ]
    };

    environment.storage.savePosts([
        latestPost
    ]);

    return {
        ...environment,
        displayedPost,
        latestPost
    };
}


test("Detect newly discovered supported link", t => {
    const {
        commands,
        displayedPost,
        latestPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const result =
        commands.getNewSupportedLinks(
            displayedPost,
            latestPost
        );

    assert.deepEqual(result, [
        "https://cloudfam.io/new-file"
    ]);
});


test("Detect multiple new supported links", t => {
    const {
        commands,
        displayedPost,
        latestPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file",
        "https://upfiles.com/new-file"
    ]);

    const result =
        commands.getNewSupportedLinks(
            displayedPost,
            latestPost
        );

    assert.deepEqual(
        result.sort(),
        [
            "https://cloudfam.io/new-file",
            "https://upfiles.com/new-file"
        ].sort()
    );
});


test("Do not detect existing links as new", t => {
    const {
        commands,
        displayedPost,
        latestPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/old-file"
    ]);

    assert.deepEqual(
        commands.getNewSupportedLinks(
            displayedPost,
            latestPost
        ),
        []
    );
});


test("Exclude newly discovered unsupported links", t => {
    const {
        commands,
        displayedPost,
        latestPost
    } = createIgnoreRaceScenario(t, [
        "https://unknown.example/image.jpg"
    ]);

    assert.deepEqual(
        commands.getNewSupportedLinks(
            displayedPost,
            latestPost
        ),
        []
    );
});


test("Remove duplicate newly discovered links", t => {
    const {
        commands,
        displayedPost,
        latestPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file",
        "https://cloudfam.io/new-file"
    ]);

    assert.deepEqual(
        commands.getNewSupportedLinks(
            displayedPost,
            latestPost
        ),
        [
            "https://cloudfam.io/new-file"
        ]
    );
});


test("Prevent dead-links ignore when new supported links exist", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        result.action,
        "new-links"
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "pending"
    );
});


test("Return newly discovered links when ignore is prevented", t => {
    const {
        commands,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.deepEqual(
        result.newLinks,
        [
            "https://cloudfam.io/new-file"
        ]
    );
});


test("Allow dead-links ignore when no new links exist", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        result.action,
        "ignored"
    );

    const saved = storage.loadPosts()[0];

    assert.equal(
        saved.status,
        "ignored"
    );

    assert.equal(
        saved.ignoreReason,
        "dead-links"
    );
});


test("Allow ignore when only unsupported links are new", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://unknown.example/image.jpg"
    ]);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        result.action,
        "ignored"
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "ignored"
    );
});


test("Allow not-interested ignore despite new links", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "not-interested"
        );

    assert.equal(
        result.action,
        "ignored"
    );

    assert.equal(
        storage.loadPosts()[0].ignoreReason,
        "not-interested"
    );
});


test("Allow other ignore reason despite new links", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "other"
        );

    assert.equal(
        result.action,
        "ignored"
    );

    assert.equal(
        storage.loadPosts()[0].ignoreReason,
        "other"
    );
});


test("Prevent ignore when post is already completed", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t);

    const posts = storage.loadPosts();

    posts[0].status = "completed";

    storage.savePosts(posts);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        result.action,
        "not-pending"
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "completed"
    );
});


test("Prevent repeated ignore operation", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t);

    const posts = storage.loadPosts();

    posts[0].status = "ignored";

    posts[0].ignoreReason = "not-interested";

    storage.savePosts(posts);

    const result =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        result.action,
        "not-pending"
    );

    assert.equal(
        storage.loadPosts()[0].ignoreReason,
        "not-interested"
    );
});


test("Reject invalid safe ignore reason", t => {
    const {
        commands,
        displayedPost
    } = createIgnoreRaceScenario(t);

    assert.throws(() => {
        commands.safelyIgnorePost(
            displayedPost,
            "invalid-reason"
        );
    }, /Invalid ignore reason/);
});


test("Reject safe ignore for missing post", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t);

    storage.savePosts([]);

    assert.throws(() => {
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );
    }, /Post not found/);
});


test("Cancelled ignore leaves storage unchanged", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const before = storage.loadPosts();

    commands.safelyIgnorePost(
        displayedPost,
        "dead-links"
    );

    assert.deepEqual(
        storage.loadPosts(),
        before
    );
});


test("Successful safe ignore records timestamp", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t);

    commands.safelyIgnorePost(
        displayedPost,
        "dead-links"
    );

    const saved = storage.loadPosts()[0];

    assert.ok(
        Number.isFinite(
            Date.parse(saved.ignoredAt)
        )
    );
});


test("Allow ignore after reviewing refreshed links", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file"
    ]);

    const first =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        first.action,
        "new-links"
    );

    const refreshedPost =
        storage.loadPosts()[0];

    const second =
        commands.safelyIgnorePost(
            refreshedPost,
            "dead-links"
        );

    assert.equal(
        second.action,
        "ignored"
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "ignored"
    );
});


test("Prevent ignore again when another new link arrives", t => {
    const {
        commands,
        storage,
        displayedPost
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file1"
    ]);

    const first =
        commands.safelyIgnorePost(
            displayedPost,
            "dead-links"
        );

    assert.equal(
        first.action,
        "new-links"
    );

    const refreshedPost =
        storage.loadPosts()[0];

    const posts = storage.loadPosts();

    posts[0].allLinks.push(
        "https://cloudfam.io/new-file2"
    );

    storage.savePosts(posts);

    const second =
        commands.safelyIgnorePost(
            refreshedPost,
            "dead-links"
        );

    assert.equal(
        second.action,
        "new-links"
    );

    assert.deepEqual(
        second.newLinks,
        [
            "https://cloudfam.io/new-file2"
        ]
    );

    assert.equal(
        storage.loadPosts()[0].status,
        "pending"
    );
});


test("Successful ignore preserves all discovered links", t => {
    const {
        commands,
        storage
    } = createIgnoreRaceScenario(t, [
        "https://cloudfam.io/new-file1",
        "https://cloudfam.io/new-file2"
    ]);

    const refreshedPost =
        storage.loadPosts()[0];

    commands.safelyIgnorePost(
        refreshedPost,
        "dead-links"
    );

    const saved = storage.loadPosts()[0];

    assert.equal(
        saved.status,
        "ignored"
    );

    assert.equal(
        saved.allLinks.length,
        3
    );
});


