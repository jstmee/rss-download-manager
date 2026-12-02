
const test = require("node:test");

const assert = require("node:assert/strict");

const {
    mergePosts
} = require("../src/merge.js");

const {
    classifyLinks
} = require("../src/links.js");


function createTestPost(overrides = {}) {
    const post = {
        uniqueId: "example.com_100",

        title: "Sample Post",

        website: "example.com",

        postId: "100",

        slug: "sample-post",

        url: "https://example.com/topic/100-sample-post/",

        publishedAt: "2026-11-30T10:00:00.000Z",

        discoveredAt: "2026-11-30T11:00:00.000Z",

        description: "",

        allLinks: [
            "https://cloudfam.io/old-file"
        ],

        folderName: "example_100-sample-post",

        status: "pending",

        completedAt: null,

        completionMethod: null,

        ignoredAt: null,

        ignoreReason: null,

        ...overrides
    };

    post.links = classifyLinks(
        post.allLinks
    ).supported;

    return post;
}


function createIgnoredPost(
    reason = "dead-links",
    overrides = {}
) {
    return createTestPost({
        status: "ignored",

        ignoredAt: "2026-12-01T10:00:00.000Z",

        ignoreReason: reason,

        ...overrides
    });
}


function createIncomingPost(links) {
    return createTestPost({
        allLinks: links,

        folderName: null
    });
}



test("Reactivate dead-links post when new supported link appears", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "pending"
    );

    assert.equal(result.reactivatedCount, 1);

    assert.equal(result.updatedCount, 1);

    assert.equal(result.newCount, 0);
});


test("Do not reactivate when links are unchanged", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/old-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Do not reactivate when incoming links are empty", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Do not reactivate when post disappears from RSS", () => {
    const saved = createIgnoredPost();

    const result = mergePosts(
        [saved],
        []
    );

    assert.equal(result.posts.length, 1);

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Reactivate when a different supported host appears", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://upfiles.com/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "pending"
    );

    assert.equal(result.reactivatedCount, 1);
});


test("Reactivate when old and new supported links coexist", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/old-file",

        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "pending"
    );

    assert.equal(result.reactivatedCount, 1);
});



test("Unknown links do not reactivate ignored posts", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://unknown.example/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);

    assert.equal(result.updatedCount, 1);

    assert.ok(
        result.posts[0].allLinks.includes(
            "https://unknown.example/new-file"
        )
    );
});


test("Old supported link and new unknown link do not reactivate", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/old-file",

        "https://unknown.example/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("New supported and unknown links together reactivate post", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file",

        "https://unknown.example/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "pending"
    );

    assert.equal(result.reactivatedCount, 1);
});


test("Misleading hostname does not reactivate post", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://fakecloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});



test("Not-interested post remains permanently ignored", () => {
    const saved = createIgnoredPost(
        "not-interested"
    );

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(
        result.posts[0].ignoreReason,
        "not-interested"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Other ignore reason does not automatically reactivate", () => {
    const saved = createIgnoredPost("other");

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(
        result.posts[0].ignoreReason,
        "other"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Ignored post without reason does not reactivate", () => {
    const saved = createIgnoredPost(null);

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Completed post never automatically reactivates", () => {
    const saved = createTestPost({
        status: "completed",

        completionMethod: "manual",

        completedAt: "2026-12-01T10:00:00.000Z"
    });

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "completed"
    );

    assert.equal(result.reactivatedCount, 0);

    assert.equal(
        result.posts[0].completedAt,
        saved.completedAt
    );
});


test("Clear ignore reason and timestamp after reactivation", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    const post = result.posts[0];

    assert.equal(post.status, "pending");

    assert.equal(post.ignoreReason, null);

    assert.equal(post.ignoredAt, null);
});


test("Record valid reactivation timestamp", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const before = Date.now();

    const result = mergePosts(
        [saved],
        [incoming]
    );

    const after = Date.now();

    const timestamp = Date.parse(
        result.posts[0].reactivatedAt
    );

    assert.ok(Number.isFinite(timestamp));

    assert.ok(timestamp >= before);

    assert.ok(timestamp <= after);
});


test("Preserve existing folder after reactivation", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].folderName,
        saved.folderName
    );
});


test("Preserve discovery date after reactivation", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    incoming.discoveredAt =
        "2026-12-01T12:00:00.000Z";

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].discoveredAt,
        saved.discoveredAt
    );
});


test("Preserve old and new links after reactivation", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.deepEqual(
        result.posts[0].allLinks,
        [
            "https://cloudfam.io/old-file",

            "https://cloudfam.io/new-file"
        ]
    );
});


test("Reactivation does not mutate original saved record", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(saved.status, "ignored");

    assert.equal(
        saved.ignoreReason,
        "dead-links"
    );

    assert.deepEqual(
        saved.allLinks,
        ["https://cloudfam.io/old-file"]
    );
});



test("Same replacement link does not repeatedly reactivate post", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const first = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(first.reactivatedCount, 1);

    const second = mergePosts(
        first.posts,
        [incoming]
    );

    assert.equal(second.reactivatedCount, 0);

    assert.equal(second.updatedCount, 0);

    assert.equal(second.posts.length, 1);
});


test("Previously seen replacement link cannot reactivate ignored post again", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file"
    ]);

    const first = mergePosts(
        [saved],
        [incoming]
    );

    const ignoredAgain = {
        ...first.posts[0],

        status: "ignored",

        ignoreReason: "dead-links",

        ignoredAt: new Date().toISOString()
    };

    const second = mergePosts(
        [ignoredAgain],
        [incoming]
    );

    assert.equal(
        second.posts[0].status,
        "ignored"
    );

    assert.equal(second.reactivatedCount, 0);
});



test("Another genuinely new link can reactivate post again", () => {
    const saved = createIgnoredPost("dead-links", {
        allLinks: [
            "https://cloudfam.io/old-file",

            "https://cloudfam.io/replacement-one"
        ]
    });

    const incoming = createIncomingPost([
        "https://cloudfam.io/replacement-two"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "pending"
    );

    assert.equal(result.reactivatedCount, 1);

    assert.equal(
        result.posts[0].allLinks.length,
        3
    );
});



test("Multiple new links reactivate a post only once", () => {
    const saved = createIgnoredPost();

    const incoming = createIncomingPost([
        "https://cloudfam.io/new-file1",

        "https://cloudfam.io/new-file2",

        "https://upfiles.com/new-file3"
    ]);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(result.reactivatedCount, 1);

    assert.equal(result.updatedCount, 1);

    assert.equal(result.posts.length, 1);

    assert.equal(
        result.posts[0].allLinks.length,
        4
    );
});


test("Ignore history survives JSON serialization", () => {
    const saved = createIgnoredPost();

    const reloaded = JSON.parse(
        JSON.stringify([saved])
    );

    const incoming = createIncomingPost([
        "https://cloudfam.io/old-file"
    ]);

    const result = mergePosts(
        reloaded,
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(
        result.posts[0].ignoreReason,
        "dead-links"
    );

    assert.equal(result.reactivatedCount, 0);
});

