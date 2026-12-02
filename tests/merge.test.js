const test = require("node:test");

const assert = require("node:assert/strict");

const {
    mergePosts
} = require("../src/merge.js");

const {
    classifyLinks
} = require("../src/links.js");


function createTestPost(id = 100, overrides = {}) {
    const post = {
        uniqueId: `example.com_${id}`,

        title: `Sample Post ${id}`,

        website: "example.com",

        postId: String(id),

        slug: `sample-post-${id}`,

        url: `https://example.com/topic/${id}-sample-post/`,

        publishedAt: "2026-11-30T10:00:00.000Z",

        discoveredAt: "2026-11-30T11:00:00.000Z",

        description: "",

        allLinks: [
            `https://cloudfam.io/file${id}`
        ],

        folderName: null,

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


test("Add new post to empty storage", () => {
    const incoming = createTestPost(100);

    const result = mergePosts(
        [],
        [incoming]
    );

    assert.equal(result.posts.length, 1);

    assert.equal(result.newCount, 1);

    assert.equal(result.existingCount, 0);

    assert.equal(
        result.posts[0].uniqueId,
        "example.com_100"
    );
});


test("Add multiple new posts", () => {
    const result = mergePosts([], [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ]);

    assert.equal(result.posts.length, 3);

    assert.equal(result.newCount, 3);
});


test("Prevent duplicate existing post", () => {
    const saved = createTestPost(100);

    const incoming = createTestPost(100);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(result.posts.length, 1);

    assert.equal(result.newCount, 0);

    assert.equal(result.existingCount, 1);
});


test("Prevent duplicates within incoming posts", () => {
    const result = mergePosts([], [
        createTestPost(100),
        createTestPost(100),
        createTestPost(100)
    ]);

    assert.equal(result.posts.length, 1);

    assert.equal(result.newCount, 1);

    assert.equal(result.existingCount, 2);
});


test("Remove duplicates already present in storage", () => {
    const result = mergePosts([
        createTestPost(100),
        createTestPost(100),
        createTestPost(200)
    ], []);

    assert.equal(result.posts.length, 2);

    assert.equal(result.duplicatesRemoved, 1);
});


test("Handle empty saved and incoming arrays", () => {
    const result = mergePosts([], []);

    assert.deepEqual(result.posts, []);

    assert.equal(result.newCount, 0);

    assert.equal(result.existingCount, 0);

    assert.equal(result.duplicatesRemoved, 0);
});




test("Prevent duplicate posts across different feeds", () => {
    const feedOne = [
        createTestPost(100),
        createTestPost(200)
    ];

    const feedTwo = [
        createTestPost(200),
        createTestPost(300)
    ];

    const firstResult = mergePosts(
        [],
        feedOne
    );

    const secondResult = mergePosts(
        firstResult.posts,
        feedTwo
    );

    assert.equal(
        secondResult.posts.length,
        3
    );

    assert.equal(secondResult.newCount, 1);

    assert.equal(secondResult.existingCount, 1);
});


test("Changed title and slug do not create duplicate", () => {
    const saved = createTestPost(100);

    const incoming = createTestPost(100, {
        title: "Updated Title",

        slug: "updated-title",

        url: "https://example.com/topic/100-updated-title/"
    });

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(result.posts.length, 1);

    assert.equal(result.newCount, 0);
});


test("Same numeric ID on different websites remains distinct", () => {
    const first = createTestPost(100);

    const second = createTestPost(100, {
        uniqueId: "another.example_100",

        website: "another.example",

        url: "https://another.example/topic/100/"
    });

    const result = mergePosts(
        [first],
        [second]
    );

    assert.equal(result.posts.length, 2);

    assert.equal(result.newCount, 1);
});


test("Repeated RSS checks do not increase post count", () => {
    const incoming = [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ];

    let savedPosts = [];

    for (let i = 0; i < 100; i++) {
        const result = mergePosts(
            savedPosts,
            incoming
        );

        savedPosts = result.posts;
    }

    assert.equal(savedPosts.length, 3);
});


test("Duplicate prevention survives JSON serialization", () => {
    const firstResult = mergePosts([], [
        createTestPost(100)
    ]);

    const json = JSON.stringify(
        firstResult.posts
    );

    const reloadedPosts = JSON.parse(json);

    const secondResult = mergePosts(
        reloadedPosts,
        [createTestPost(100)]
    );

    assert.equal(secondResult.posts.length, 1);

    assert.equal(secondResult.newCount, 0);
});



test("Completed post remains completed", () => {
    const saved = createTestPost(100, {
        status: "completed",

        completedAt: "2026-12-01T10:00:00.000Z",

        completionMethod: "manual"
    });

    const incoming = createTestPost(100);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "completed"
    );

    assert.equal(
        result.posts[0].completionMethod,
        "manual"
    );

    assert.equal(
        result.posts[0].completedAt,
        saved.completedAt
    );
});


test("Ignored post remains ignored without new links", () => {
    const saved = createTestPost(100, {
        status: "ignored",

        ignoreReason: "dead-links"
    });

    const result = mergePosts(
        [saved],
        [createTestPost(100)]
    );

    assert.equal(
        result.posts[0].status,
        "ignored"
    );

    assert.equal(result.reactivatedCount, 0);
});


test("Completed status wins when saved duplicates exist", () => {
    const pending = createTestPost(100);

    const completed = createTestPost(100, {
        status: "completed",

        completionMethod: "previous"
    });

    const result = mergePosts(
        [pending, completed],
        []
    );

    assert.equal(result.posts.length, 1);

    assert.equal(
        result.posts[0].status,
        "completed"
    );
});


test("Ignored status wins over pending duplicates", () => {
    const pending = createTestPost(100);

    const ignored = createTestPost(100, {
        status: "ignored",

        ignoreReason: "not-interested"
    });

    const result = mergePosts(
        [pending, ignored],
        []
    );

    assert.equal(result.posts.length, 1);

    assert.equal(
        result.posts[0].status,
        "ignored"
    );
});


test("Completed status wins over ignored duplicates", () => {
    const ignored = createTestPost(100, {
        status: "ignored",

        ignoreReason: "dead-links"
    });

    const completed = createTestPost(100, {
        status: "completed"
    });

    const result = mergePosts(
        [ignored, completed],
        []
    );

    assert.equal(
        result.posts[0].status,
        "completed"
    );
});


test("Preserve existing download folder assignment", () => {
    const saved = createTestPost(100, {
        folderName: "example_100-original-title"
    });

    const incoming = createTestPost(100, {
        slug: "new-title",

        allLinks: [
            "https://cloudfam.io/new-file"
        ]
    });

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].folderName,
        saved.folderName
    );
});


test("Retain posts that disappear from RSS", () => {
    const saved = [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ];

    const incoming = [
        createTestPost(300),
        createTestPost(400)
    ];

    const result = mergePosts(
        saved,
        incoming
    );

    assert.equal(result.posts.length, 4);

    assert.ok(
        result.posts.some(
            post => post.uniqueId === "example.com_100"
        )
    );

    assert.ok(
        result.posts.some(
            post => post.uniqueId === "example.com_200"
        )
    );
});



test("Merge newly discovered download links", () => {
    const saved = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/file1"
        ]
    });

    const incoming = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/file1",
            "https://cloudfam.io/file2"
        ]
    });

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.deepEqual(
        result.posts[0].allLinks,
        [
            "https://cloudfam.io/file1",
            "https://cloudfam.io/file2"
        ]
    );

    assert.equal(result.updatedCount, 1);

    assert.equal(result.newCount, 0);
});


test("Preserve old links missing from latest RSS", () => {
    const saved = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/old-file"
        ]
    });

    const incoming = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/new-file"
        ]
    });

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


test("Merge unknown links without discarding them", () => {
    const saved = createTestPost(100);

    const incoming = createTestPost(100, {
        allLinks: [
            "https://unknown.example/file1"
        ]
    });

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.ok(
        result.posts[0].allLinks.includes(
            "https://unknown.example/file1"
        )
    );

    assert.equal(
        Object.keys(result.posts[0].links).length,
        1
    );

    assert.equal(result.updatedCount, 1);
});


test("Merge links from duplicate saved records", () => {
    const first = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/file1"
        ]
    });

    const second = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/file2"
        ]
    });

    const result = mergePosts(
        [first, second],
        []
    );

    assert.equal(result.posts.length, 1);

    assert.deepEqual(
        result.posts[0].allLinks,
        [
            "https://cloudfam.io/file1",
            "https://cloudfam.io/file2"
        ]
    );
});


test("Unchanged links do not count as an update", () => {
    const saved = createTestPost(100);

    const incoming = createTestPost(100);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(result.updatedCount, 0);

    assert.equal(result.existingCount, 1);
});


test("Completed post stays completed after receiving new links", () => {
    const saved = createTestPost(100, {
        status: "completed",

        completionMethod: "external"
    });

    const incoming = createTestPost(100, {
        allLinks: [
            "https://cloudfam.io/new-file"
        ]
    });

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].status,
        "completed"
    );

    assert.equal(result.updatedCount, 1);

    assert.equal(result.reactivatedCount, 0);
});



test("Populate metadata for manually registered completed post", () => {
    const saved = createTestPost(100, {
        title: "",

        publishedAt: null,

        discoveredAt: null,

        description: "",

        allLinks: [],

        status: "completed",

        completionMethod: "external"
    });

    const incoming = createTestPost(100);

    const result = mergePosts(
        [saved],
        [incoming]
    );

    const post = result.posts[0];

    assert.equal(post.title, incoming.title);

    assert.equal(
        post.publishedAt,
        incoming.publishedAt
    );

    assert.equal(
        post.discoveredAt,
        incoming.discoveredAt
    );

    assert.deepEqual(
        post.allLinks,
        incoming.allLinks
    );

    assert.equal(post.status, "completed");

    assert.equal(
        post.completionMethod,
        "external"
    );

    assert.equal(result.newCount, 0);

    assert.equal(result.updatedCount, 1);
});


test("Populate missing metadata even without new links", () => {
    const saved = createTestPost(100, {
        title: "",

        publishedAt: null,

        discoveredAt: null,

        status: "completed",

        completionMethod: "external",

        allLinks: []
    });

    const incoming = createTestPost(100, {
        allLinks: []
    });

    const result = mergePosts(
        [saved],
        [incoming]
    );

    assert.equal(
        result.posts[0].title,
        incoming.title
    );

    assert.equal(
        result.posts[0].status,
        "completed"
    );

    assert.equal(result.updatedCount, 1);
});


test("Merge 10000 saved posts with overlapping incoming posts", () => {
    const saved = Array.from(
        { length: 10000 },
        (_, index) => createTestPost(index + 1)
    );

    const incoming = Array.from(
        { length: 2000 },
        (_, index) => createTestPost(index + 9001)
    );

    const result = mergePosts(
        saved,
        incoming
    );

    assert.equal(result.posts.length, 11000);

    assert.equal(result.newCount, 1000);

    assert.equal(result.existingCount, 1000);

    const uniqueIds = new Set(
        result.posts.map(post => post.uniqueId)
    );

    assert.equal(uniqueIds.size, 11000);
});