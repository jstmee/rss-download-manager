
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const os = require("node:os");


// =====================================
// TEST ENVIRONMENT
// =====================================

function createTestStorage(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            os.tmpdir(),
            "rss-storage-test-"
        )
    );

    t.after(() => {
        fs.rmSync(tempDir, {
            recursive: true,
            force: true
        });
    });

    const srcDir = path.join(
        tempDir,
        "src"
    );

    fs.mkdirSync(srcDir);

    const originalStorageFile = path.join(
        __dirname,
        "..",
        "src",
        "storage.js"
    );

    const copiedStorageFile = path.join(
        srcDir,
        "storage.js"
    );

    fs.copyFileSync(
        originalStorageFile,
        copiedStorageFile
    );

    const storage = require(copiedStorageFile);

    const postsFile = path.join(
        tempDir,
        "posts.json"
    );

    return {
        tempDir,
        postsFile,
        storage
    };
}


// =====================================
// SAMPLE POST GENERATOR
// =====================================

function createTestPost(id = 100) {
    return {
        uniqueId: `example.com_${id}`,

        title: `Sample Post ${id}`,

        website: "example.com",

        postId: String(id),

        url: `https://example.com/topic/${id}/`,

        status: "pending",

        allLinks: [],

        links: {},

        folderName: null,

        completedAt: null,

        ignoredAt: null
    };
}


// =====================================
// INITIALIZATION TESTS
// =====================================

test("Create missing storage file", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    assert.equal(
        fs.existsSync(postsFile),
        false
    );

    storage.initializeStorage();

    assert.equal(
        fs.existsSync(postsFile),
        true
    );

    assert.deepEqual(
        storage.loadPosts(),
        []
    );
});


test("Initialize empty storage file", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    fs.writeFileSync(
        postsFile,
        "",
        "utf8"
    );

    storage.initializeStorage();

    assert.deepEqual(
        storage.loadPosts(),
        []
    );
});


test("Initialize whitespace-only storage", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    fs.writeFileSync(
        postsFile,
        "   \n\t  ",
        "utf8"
    );

    storage.initializeStorage();

    assert.deepEqual(
        storage.loadPosts(),
        []
    );
});


test("Preserve existing storage during initialization", t => {
    const {
        storage
    } = createTestStorage(t);

    const posts = [
        createTestPost(100),
        createTestPost(200)
    ];

    storage.initializeStorage();

    storage.savePosts(posts);

    storage.initializeStorage();

    assert.deepEqual(
        storage.loadPosts(),
        posts
    );
});


// =====================================
// READ AND WRITE TESTS
// =====================================

test("Save and load a single post", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    const posts = [
        createTestPost(100)
    ];

    storage.savePosts(posts);

    assert.deepEqual(
        storage.loadPosts(),
        posts
    );
});


test("Save and load multiple posts", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    const posts = [
        createTestPost(100),
        createTestPost(200),
        createTestPost(300)
    ];

    storage.savePosts(posts);

    assert.deepEqual(
        storage.loadPosts(),
        posts
    );
});


test("Persist updated post status", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    storage.savePosts([
        createTestPost(100)
    ]);

    const posts = storage.loadPosts();

    posts[0].status = "completed";

    posts[0].completionMethod = "manual";

    posts[0].completedAt =
        "2026-12-01T10:00:00.000Z";

    storage.savePosts(posts);

    const savedPosts = storage.loadPosts();

    assert.equal(
        savedPosts[0].status,
        "completed"
    );

    assert.equal(
        savedPosts[0].completionMethod,
        "manual"
    );

    assert.equal(
        savedPosts[0].completedAt,
        "2026-12-01T10:00:00.000Z"
    );
});


test("Preserve Unicode characters", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    const post = createTestPost();

    post.title = "हिन्दी 中文 日本語 😀 🚀";

    storage.savePosts([post]);

    assert.equal(
        storage.loadPosts()[0].title,
        post.title
    );
});


test("Preserve supported and unknown links", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    const post = createTestPost();

    post.allLinks = [
        "https://cloudfam.io/file1",
        "https://unknown.example/file2"
    ];

    post.links = {
        cloudfam: [
            "https://cloudfam.io/file1"
        ]
    };

    storage.savePosts([post]);

    assert.deepEqual(
        storage.loadPosts(),
        [post]
    );
});


test("Save an empty post array", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    storage.savePosts([
        createTestPost()
    ]);

    storage.savePosts([]);

    assert.deepEqual(
        storage.loadPosts(),
        []
    );
});


// =====================================
// CORRUPTION TESTS
// =====================================

test("Reject corrupted JSON without deleting data", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    const corruptedData =
        '[{"title":"Incomplete post"';

    fs.writeFileSync(
        postsFile,
        corruptedData,
        "utf8"
    );

    storage.initializeStorage();

    assert.throws(() => {
        storage.loadPosts();
    }, SyntaxError);

    assert.equal(
        fs.readFileSync(postsFile, "utf8"),
        corruptedData
    );
});


test("Reject JSON object instead of array", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    fs.writeFileSync(
        postsFile,
        '{"title":"Invalid structure"}',
        "utf8"
    );

    assert.throws(() => {
        storage.loadPosts();
    }, /Invalid posts.json structure/);
});


test("Reject null JSON storage", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    fs.writeFileSync(
        postsFile,
        "null",
        "utf8"
    );

    assert.throws(() => {
        storage.loadPosts();
    }, /Invalid posts.json structure/);
});


// =====================================
// TEMPORARY FILE TESTS
// =====================================

test("Temporary file is removed after successful save", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    storage.initializeStorage();

    storage.savePosts([
        createTestPost()
    ]);

    assert.equal(
        fs.existsSync(postsFile + ".tmp"),
        false
    );
});


test("Failed write preserves existing storage", t => {
    const {
        storage,
        postsFile
    } = createTestStorage(t);

    storage.initializeStorage();

    const originalPosts = [
        createTestPost(100)
    ];

    storage.savePosts(originalPosts);

    // Prevent writing to the temporary file
    // by creating a directory at that path.

    fs.mkdirSync(postsFile + ".tmp");

    assert.throws(() => {
        storage.savePosts([
            createTestPost(200)
        ]);
    });

    assert.deepEqual(
        storage.loadPosts(),
        originalPosts
    );
});


test("Failed serialization preserves existing storage", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    const originalPosts = [
        createTestPost(100)
    ];

    storage.savePosts(originalPosts);

    const circularPost = createTestPost(200);

    circularPost.self = circularPost;

    assert.throws(() => {
        storage.savePosts([circularPost]);
    }, TypeError);

    assert.deepEqual(
        storage.loadPosts(),
        originalPosts
    );
});


// =====================================
// LARGE STORAGE TESTS
// =====================================

test("Save and load 10000 posts without data loss", t => {
    const {
        storage
    } = createTestStorage(t);

    storage.initializeStorage();

    const posts = Array.from(
        { length: 10000 },
        (_, index) => createTestPost(index + 1)
    );

    storage.savePosts(posts);

    const loadedPosts = storage.loadPosts();

    assert.equal(
        loadedPosts.length,
        10000
    );

    assert.deepEqual(
        loadedPosts,
        posts
    );
});
