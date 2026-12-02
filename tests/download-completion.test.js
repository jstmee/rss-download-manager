
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");


const PROJECT_DIR = path.join(
    __dirname,
    ".."
);


// =====================================
// TEST ENVIRONMENT
// =====================================

function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            PROJECT_DIR,
            ".completion-test-"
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

        {
            recursive: true
        }
    );

    const config = JSON.parse(
        fs.readFileSync(
            path.join(
                PROJECT_DIR,
                "config.json"
            ),

            "utf8"
        )
    );

    config.rssFeeds = [];

    config.downloadDirectory =
        "./downloads";

    fs.writeFileSync(
        path.join(
            tempDir,
            "config.json"
        ),

        JSON.stringify(config, null, 4)
    );

    const storage = require(
        path.join(
            tempDir,
            "src",
            "storage.js"
        )
    );

    const commands = require(
        path.join(
            tempDir,
            "src",
            "commands.js"
        )
    );

    const folders = require(
        path.join(
            tempDir,
            "src",
            "folders.js"
        )
    );

    storage.initializeStorage();

    const post = {
        uniqueId: "example.com_100",

        website: "example.com",

        postId: "100",

        title: "Sample Post",

        slug: "sample-post",

        url: "https://example.com/topic/100/",

        publishedAt:
            "2026-12-01T10:00:00.000Z",

        discoveredAt:
            "2026-12-01T11:00:00.000Z",

        description: "",

        allLinks: [],

        links: {},

        folderName: "example_100-sample-post",

        status: "pending",

        completedAt: null,

        completionMethod: null,

        ignoredAt: null,

        ignoreReason: null
    };

    storage.savePosts([post]);

    folders.createDownloadFolder(post);

    const folder =
        folders.getDownloadFolder(post);

    function createFile(
        name,
        content = "sample file data"
    ) {
        const filePath = path.join(
            folder,
            name
        );

        fs.mkdirSync(
            path.dirname(filePath),
            { recursive: true }
        );

        fs.writeFileSync(
            filePath,
            content
        );

        return filePath;
    }

    function inspect() {
        return folders.inspectDownloadFolder(
            post
        );
    }

    function complete(initialInspection) {
        return commands.safelyCompleteDownload(
            post.uniqueId,
            initialInspection
        );
    }

    return {
        tempDir,
        storage,
        commands,
        folders,
        post,
        folder,
        createFile,
        inspect,
        complete
    };
}


// =====================================
// SUCCESSFUL COMPLETION TESTS
// =====================================

test("Complete download when files remain unchanged", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "completed"
    );

    assert.equal(
        env.storage.loadPosts()[0].status,
        "completed"
    );
});


test("Record manual completion method", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    env.complete(env.inspect());

    assert.equal(
        env.storage.loadPosts()[0]
            .completionMethod,

        "manual"
    );
});


test("Record valid completion timestamp", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    env.complete(env.inspect());

    const saved =
        env.storage.loadPosts()[0];

    assert.ok(
        Number.isFinite(
            Date.parse(saved.completedAt)
        )
    );
});


test("Allow additional completed files", t => {
    const env = createTestEnvironment(t);

    env.createFile("video1.mp4");

    const initial = env.inspect();

    env.createFile("video2.mp4");

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "completed"
    );
});


test("Complete download containing nested files", t => {
    const env = createTestEnvironment(t);

    env.createFile("part1/video1.mp4");

    env.createFile("part2/video2.mp4");

    const result =
        env.complete(env.inspect());

    assert.equal(
        result.action,
        "completed"
    );
});


// =====================================
// MISSING FILE AND FOLDER TESTS
// =====================================

test("Reject completion when folder is deleted", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    fs.rmSync(env.folder, {
        recursive: true,
        force: true
    });

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "folder-missing"
    );

    assert.equal(
        env.storage.loadPosts()[0].status,
        "pending"
    );
});


test("Reject completion when folder becomes empty", t => {
    const env = createTestEnvironment(t);

    const file =
        env.createFile("video.mp4");

    const initial = env.inspect();

    fs.unlinkSync(file);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "folder-not-ready"
    );
});


test("Reject completion when one of multiple files disappears", t => {
    const env = createTestEnvironment(t);

    env.createFile("video1.mp4");

    const file =
        env.createFile("video2.mp4");

    const initial = env.inspect();

    fs.unlinkSync(file);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "files-missing"
    );

    assert.equal(
        result.missingFiles.length,
        1
    );
});


test("Reject completion when a nested file disappears", t => {
    const env = createTestEnvironment(t);

    env.createFile("part1/video.mp4");

    const file = env.createFile(
        "part2/video.mp4"
    );

    const initial = env.inspect();

    fs.unlinkSync(file);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "files-missing"
    );
});


test("Reject completion when original file is renamed", t => {
    const env = createTestEnvironment(t);

    const file =
        env.createFile("original.mp4");

    const initial = env.inspect();

    fs.renameSync(
        file,

        path.join(
            env.folder,
            "renamed.mp4"
        )
    );

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "files-missing"
    );
});


// =====================================
// INCOMPLETE DOWNLOAD TESTS
// =====================================

for (const extension of [
    ".part",
    ".crdownload",
    ".tmp",
    ".download",
    ".aria2"
]) {
    test(
        `Reject completion when ${extension} file appears`,
        t => {
            const env =
                createTestEnvironment(t);

            env.createFile("video.mp4");

            const initial = env.inspect();

            env.createFile(
                "incomplete" + extension
            );

            const result =
                env.complete(initial);

            assert.equal(
                result.action,
                "folder-not-ready"
            );

            assert.equal(
                env.storage.loadPosts()[0].status,
                "pending"
            );
        }
    );
}


test("Reject completion when zero-byte file appears", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    env.createFile(
        "empty.mp4",
        ""
    );

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "folder-not-ready"
    );
});


test("Reject completion when existing file becomes zero bytes", t => {
    const env = createTestEnvironment(t);

    const file =
        env.createFile("video.mp4");

    const initial = env.inspect();

    fs.truncateSync(file, 0);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "folder-not-ready"
    );
});


// =====================================
// POST STATUS TESTS
// =====================================

test("Do not overwrite completed post", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const posts = env.storage.loadPosts();

    posts[0].status = "completed";

    posts[0].completionMethod = "previous";

    env.storage.savePosts(posts);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "not-pending"
    );

    assert.equal(
        env.storage.loadPosts()[0]
            .completionMethod,

        "previous"
    );
});


test("Do not overwrite ignored post", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const posts = env.storage.loadPosts();

    posts[0].status = "ignored";

    posts[0].ignoreReason = "not-interested";

    env.storage.savePosts(posts);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "not-pending"
    );

    assert.equal(
        env.storage.loadPosts()[0].status,
        "ignored"
    );
});


test("Reject completion for missing post", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    env.storage.savePosts([]);

    assert.throws(() => {
        env.complete(initial);

    }, /Post not found/);
});


test("Reject completion when folder is no longer assigned", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const posts = env.storage.loadPosts();

    posts[0].folderName = null;

    env.storage.savePosts(posts);

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "no-folder"
    );
});


// =====================================
// INITIAL INSPECTION TESTS
// =====================================

test("Reject missing initial inspection", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const result = env.complete(undefined);

    assert.equal(
        result.action,
        "invalid-initial-inspection"
    );
});


test("Reject unsuccessful initial inspection", t => {
    const env = createTestEnvironment(t);

    const initial = env.inspect();

    env.createFile("video.mp4");

    const result = env.complete(initial);

    assert.equal(
        result.action,
        "invalid-initial-inspection"
    );
});


// =====================================
// STORAGE INTEGRITY TESTS
// =====================================

test("Failed completion leaves storage unchanged", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const before = env.storage.loadPosts();

    env.createFile("incomplete.part");

    env.complete(initial);

    assert.deepEqual(
        env.storage.loadPosts(),
        before
    );
});


test("Preserve newly discovered links during completion", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const posts = env.storage.loadPosts();

    posts[0].allLinks.push(
        "https://cloudfam.io/new-file"
    );

    posts[0].links = {
        cloudfam: [
            "https://cloudfam.io/new-file"
        ]
    };

    env.storage.savePosts(posts);

    env.complete(initial);

    const saved = env.storage.loadPosts()[0];

    assert.equal(
        saved.status,
        "completed"
    );

    assert.deepEqual(
        saved.allLinks,

        [
            "https://cloudfam.io/new-file"
        ]
    );
});


test("Completion does not modify unrelated posts", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const otherPost = {
        ...env.post,

        uniqueId: "example.com_200",

        postId: "200",

        folderName: null
    };

    env.storage.savePosts([
        env.post,
        otherPost
    ]);

    env.complete(env.inspect());

    const saved = env.storage.loadPosts();

    assert.equal(
        saved[0].status,
        "completed"
    );

    assert.deepEqual(
        saved[1],
        otherPost
    );
});


test("Allow retry after incomplete file is removed", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const initial = env.inspect();

    const incomplete = env.createFile(
        "download.part"
    );

    const first = env.complete(initial);

    assert.equal(
        first.action,
        "folder-not-ready"
    );

    fs.unlinkSync(incomplete);

    const second = env.complete(
        env.inspect()
    );

    assert.equal(
        second.action,
        "completed"
    );
});


test("Clear old ignore metadata on successful completion", t => {
    const env = createTestEnvironment(t);

    env.createFile("video.mp4");

    const posts = env.storage.loadPosts();

    posts[0].ignoredAt =
        "2026-12-01T10:00:00.000Z";

    posts[0].ignoreReason = "dead-links";

    env.storage.savePosts(posts);

    env.complete(env.inspect());

    const saved = env.storage.loadPosts()[0];

    assert.equal(saved.ignoredAt, null);

    assert.equal(saved.ignoreReason, null);
});
