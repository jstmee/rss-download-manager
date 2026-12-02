
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const os = require("node:os");


// =====================================
// ISOLATED TEST ENVIRONMENT
// =====================================

function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            os.tmpdir(),
            "rss-folder-test-"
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

    const originalModule = path.join(
        __dirname,
        "..",
        "src",
        "folders.js"
    );

    const copiedModule = path.join(
        srcDir,
        "folders.js"
    );

    fs.copyFileSync(
        originalModule,
        copiedModule
    );

    const testConfig = {
        downloadDirectory: "./downloads"
    };

    fs.writeFileSync(
        path.join(tempDir, "config.json"),

        JSON.stringify(testConfig),

        "utf8"
    );

    const downloadDir = path.join(
        tempDir,
        "downloads"
    );

    fs.mkdirSync(downloadDir);

    const folders = require(copiedModule);

    return {
        tempDir,
        downloadDir,
        folders
    };
}


// =====================================
// SAMPLE POST GENERATOR
// =====================================

function createTestPost(overrides = {}) {
    return {
        uniqueId: "example.com_100",

        website: "example.com",

        postId: "100",

        slug: "sample-post",

        folderName: null,

        status: "pending",

        ...overrides
    };
}


// =====================================
// PREPARE DOWNLOAD FOLDER
// =====================================

function prepareTestFolder(t) {
    const environment = createTestEnvironment(t);

    const { folders } = environment;

    const post = createTestPost();

    post.folderName = folders.assignFolderName(
        post,
        []
    );

    const folderPath = folders.createDownloadFolder(
        post
    );

    return {
        ...environment,
        post,
        folderPath
    };
}


// =====================================
// FOLDER NAMING TESTS
// =====================================

test("Generate standard folder name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost();

    assert.equal(
        folders.generateFolderName(post),
        "example_100-sample-post"
    );
});


test("Remove www prefix from website", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        website: "www.example.com"
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100-sample-post"
    );
});


test("Handle different website extensions", t => {
    const { folders } = createTestEnvironment(t);

    for (const extension of ["com", "net", "in", "org"]) {
        const post = createTestPost({
            website: `example.${extension}`
        });

        assert.equal(
            folders.generateFolderName(post),
            "example_100-sample-post"
        );
    }
});


test("Normalize uppercase website names", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        website: "EXAMPLE.COM"
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100-sample-post"
    );
});


test("Generate folder without slug", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: ""
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100"
    );
});


test("Handle missing slug", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: null
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100"
    );
});


test("Remove Windows-invalid characters", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: 'hello<>:"/\\|?*world'
    });

    const name = folders.generateFolderName(post);

    assert.equal(
        /[<>:"/\\|?*]/.test(name),
        false
    );

    assert.ok(
        name.startsWith("example_100-")
    );
});


test("Remove control characters from folder name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "hello\nworld\tfile"
    });

    const name = folders.generateFolderName(post);

    assert.equal(
        /[\x00-\x1F]/.test(name),
        false
    );
});


test("Remove trailing dots and spaces", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "sample-post...   "
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100-sample-post"
    );
});


test("Decode URL-encoded slug", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "hello%20world"
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100-hello world"
    );
});


test("Handle malformed URL encoding safely", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "hello%ZZworld"
    });

    assert.doesNotThrow(() => {
        folders.generateFolderName(post);
    });
});


test("Preserve Unicode folder names", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "हिन्दी-中文-日本語-😀"
    });

    assert.equal(
        folders.generateFolderName(post),
        "example_100-हिन्दी-中文-日本語-😀"
    );
});


test("Handle Windows reserved website name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        website: "con.com"
    });

    assert.equal(
        folders.generateFolderName(post),
        "_con_100-sample-post"
    );
});


test("Truncate very long folder names", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "a".repeat(500)
    });

    const name = folders.generateFolderName(post);

    assert.ok(name.length <= 150);

    assert.ok(
        name.startsWith("example_100-")
    );
});


test("Truncate long emoji names without splitting surrogate pairs", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "😀".repeat(200)
    });

    const name = folders.generateFolderName(post);

    assert.ok(name.length <= 150);

    assert.equal(
        name.isWellFormed(),
        true
    );
});


test("Preserve complete post ID during truncation", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        postId: "12345678901234567890",

        slug: "a".repeat(500)
    });

    const name = folders.generateFolderName(post);

    assert.ok(
        name.startsWith(
            "example_12345678901234567890-"
        )
    );

    assert.ok(name.length <= 150);
});



// =====================================
// FOLDER COLLISION TESTS
// =====================================

test("Assign unused folder name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost();

    assert.equal(
        folders.assignFolderName(post, []),
        "example_100-sample-post"
    );
});


test("Preserve previously assigned folder name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "existing-custom-folder"
    });

    assert.equal(
        folders.assignFolderName(post, []),
        "existing-custom-folder"
    );
});


test("Avoid folder name collision with another saved post", t => {
    const { folders } = createTestEnvironment(t);

    const existing = createTestPost({
        uniqueId: "example.net_100",

        website: "example.net",

        folderName: "example_100-sample-post"
    });

    const incoming = createTestPost();

    const name = folders.assignFolderName(
        incoming,
        [existing]
    );

    assert.notEqual(
        name,
        existing.folderName
    );

    assert.match(
        name,
        /-[a-f0-9]{8}$/
    );
});


test("Detect case-insensitive folder collisions", t => {
    const { folders } = createTestEnvironment(t);

    const existing = createTestPost({
        uniqueId: "example.net_100",

        folderName: "EXAMPLE_100-SAMPLE-POST"
    });

    const incoming = createTestPost();

    const name = folders.assignFolderName(
        incoming,
        [existing]
    );

    assert.notEqual(
        name.toLowerCase(),

        existing.folderName.toLowerCase()
    );
});


test("Avoid collision with existing physical directory", t => {
    const {
        folders,
        downloadDir
    } = createTestEnvironment(t);

    fs.mkdirSync(
        path.join(
            downloadDir,
            "example_100-sample-post"
        )
    );

    const post = createTestPost();

    const name = folders.assignFolderName(
        post,
        []
    );

    assert.notEqual(
        name,
        "example_100-sample-post"
    );
});


test("Collision suffix is deterministic", t => {
    const { folders } = createTestEnvironment(t);

    const existing = createTestPost({
        uniqueId: "example.net_100",

        folderName: "example_100-sample-post"
    });

    const incoming = createTestPost();

    const first = folders.assignFolderName(
        incoming,
        [existing]
    );

    const second = folders.assignFolderName(
        incoming,
        [existing]
    );

    assert.equal(first, second);
});


test("Handle multiple consecutive folder collisions", t => {
    const {
        folders,
        downloadDir
    } = createTestEnvironment(t);

    const post = createTestPost();

    const first = folders.assignFolderName(
        post,
        []
    );

    fs.mkdirSync(
        path.join(downloadDir, first)
    );

    const second = folders.assignFolderName(
        post,
        []
    );

    fs.mkdirSync(
        path.join(downloadDir, second)
    );

    const third = folders.assignFolderName(
        post,
        []
    );

    assert.equal(
        new Set([first, second, third]).size,
        3
    );
});


test("Collision suffix respects maximum folder length", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        slug: "a".repeat(500)
    });

    const originalName = folders.generateFolderName(
        post
    );

    const existing = createTestPost({
        uniqueId: "example.net_100",

        folderName: originalName
    });

    const name = folders.assignFolderName(
        post,
        [existing]
    );

    assert.ok(name.length <= 150);

    assert.notEqual(name, originalName);

    assert.match(
        name,
        /-[a-f0-9]{8}$/
    );
});



// =====================================
// PATH SAFETY TESTS
// =====================================

test("Generate correct absolute download path", t => {
    const {
        folders,
        downloadDir
    } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "example_100-sample-post"
    });

    assert.equal(
        folders.getDownloadFolder(post),

        path.join(
            downloadDir,
            post.folderName
        )
    );
});


test("Reject missing folder name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: null
    });

    assert.throws(() => {
        folders.getDownloadFolder(post);
    });
});


test("Reject parent directory traversal", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "../outside"
    });

    assert.throws(() => {
        folders.getDownloadFolder(post);
    });
});


test("Reject Windows directory traversal", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "..\\outside"
    });

    assert.throws(() => {
        folders.getDownloadFolder(post);
    });
});


test("Reject dot and parent directory names", t => {
    const { folders } = createTestEnvironment(t);

    for (const name of [".", ".."]) {
        const post = createTestPost({
            folderName: name
        });

        assert.throws(() => {
            folders.getDownloadFolder(post);
        });
    }
});


test("Reject absolute Windows folder path", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "C:\\Windows"
    });

    assert.throws(() => {
        folders.getDownloadFolder(post);
    });
});


test("Reject invalid characters in stored folder name", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "invalid:folder"
    });

    assert.throws(() => {
        folders.getDownloadFolder(post);
    });
});


// =====================================
// FOLDER CREATION TESTS
// =====================================

test("Create assigned download folder", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "example_100-sample-post"
    });

    const folderPath = folders.createDownloadFolder(
        post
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


test("Repeated folder creation does not delete existing files", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    const filePath = path.join(
        folderPath,
        "existing.zip"
    );

    fs.writeFileSync(
        filePath,
        "existing data"
    );

    folders.createDownloadFolder(post);

    assert.equal(
        fs.readFileSync(filePath, "utf8"),
        "existing data"
    );
});


// =====================================
// BASIC FILE INSPECTION TESTS
// =====================================

test("Inspect nonexistent download folder", t => {
    const { folders } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "missing-folder"
    });

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.exists, false);

    assert.equal(result.totalFiles, 0);

    assert.equal(result.ready, false);
});


test("Empty download folder is not ready", t => {
    const {
        folders,
        post
    } = prepareTestFolder(t);

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.exists, true);

    assert.equal(result.totalFiles, 0);

    assert.equal(result.ready, false);
});


test("Folder containing completed file is ready", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    fs.writeFileSync(
        path.join(folderPath, "video.mp4"),

        "sample data"
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalFiles, 1);

    assert.equal(result.completedFiles.length, 1);

    assert.equal(result.incompleteFiles.length, 0);

    assert.equal(result.ready, true);
});


test("Inspect multiple completed files", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    for (let i = 1; i <= 3; i++) {
        fs.writeFileSync(
            path.join(
                folderPath,
                `archive.part${i}.rar`
            ),

            "sample data"
        );
    }

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalFiles, 3);

    assert.equal(result.completedFiles.length, 3);

    assert.equal(result.ready, true);
});


test("Calculate correct total file size", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    fs.writeFileSync(
        path.join(folderPath, "file1.zip"),

        Buffer.alloc(100)
    );

    fs.writeFileSync(
        path.join(folderPath, "file2.zip"),

        Buffer.alloc(200)
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalBytes, 300);

    assert.equal(result.totalFiles, 2);
});


// =====================================
// INCOMPLETE DOWNLOAD TESTS
// =====================================

for (const extension of [
    "part",
    "crdownload",
    "tmp",
    "download",
    "aria2"
]) {
    test(`Detect incomplete .${extension} file`, t => {
        const {
            folders,
            post,
            folderPath
        } = prepareTestFolder(t);

        fs.writeFileSync(
            path.join(
                folderPath,
                `video.mp4.${extension}`
            ),

            "partial data"
        );

        const result = folders.inspectDownloadFolder(
            post
        );

        assert.equal(result.totalFiles, 1);

        assert.equal(
            result.incompleteFiles.length,
            1
        );

        assert.equal(result.ready, false);
    });
}


test("Detect uppercase incomplete extension", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    fs.writeFileSync(
        path.join(folderPath, "video.MP4.PART"),

        "partial data"
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.incompleteFiles.length, 1);

    assert.equal(result.ready, false);
});


test("Detect zero-byte completed-looking file", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    fs.writeFileSync(
        path.join(folderPath, "empty.zip"),

        ""
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.incompleteFiles.length, 1);

    assert.equal(result.totalBytes, 0);

    assert.equal(result.ready, false);
});


test("Completed and incomplete files together are not ready", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    fs.writeFileSync(
        path.join(folderPath, "completed.zip"),

        "complete data"
    );

    fs.writeFileSync(
        path.join(folderPath, "another.zip.part"),

        "partial data"
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalFiles, 2);

    assert.equal(result.completedFiles.length, 1);

    assert.equal(result.incompleteFiles.length, 1);

    assert.equal(result.ready, false);
});


test("Folder becomes ready after incomplete download finishes", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    const partialFile = path.join(
        folderPath,
        "video.mp4.part"
    );

    const completedFile = path.join(
        folderPath,
        "video.mp4"
    );

    fs.writeFileSync(
        partialFile,
        "sample data"
    );

    const before = folders.inspectDownloadFolder(
        post
    );

    assert.equal(before.ready, false);

    fs.renameSync(
        partialFile,
        completedFile
    );

    const after = folders.inspectDownloadFolder(
        post
    );

    assert.equal(after.ready, true);

    assert.equal(after.incompleteFiles.length, 0);
});


// =====================================
// RECURSIVE INSPECTION TESTS
// =====================================

test("Inspect files inside nested folders", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    const nestedFolder = path.join(
        folderPath,
        "nested"
    );

    fs.mkdirSync(nestedFolder);

    fs.writeFileSync(
        path.join(folderPath, "file1.zip"),

        "sample data"
    );

    fs.writeFileSync(
        path.join(nestedFolder, "file2.zip"),

        "sample data"
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalFiles, 2);

    assert.equal(result.completedFiles.length, 2);

    assert.equal(result.ready, true);
});


test("Detect incomplete file inside deeply nested folder", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    const nestedFolder = path.join(
        folderPath,
        "level1",
        "level2",
        "level3"
    );

    fs.mkdirSync(nestedFolder, {
        recursive: true
    });

    fs.writeFileSync(
        path.join(nestedFolder, "video.mp4.part"),

        "partial data"
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.incompleteFiles.length, 1);

    assert.equal(result.ready, false);
});


test("Return relative paths for nested files", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    const nestedFolder = path.join(
        folderPath,
        "videos"
    );

    fs.mkdirSync(nestedFolder);

    fs.writeFileSync(
        path.join(nestedFolder, "video.mp4"),

        "sample data"
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.ok(
        result.completedFiles.includes(
            path.join("videos", "video.mp4")
        )
    );
});


test("Empty nested directories do not count as files", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    fs.mkdirSync(
        path.join(
            folderPath,
            "level1",
            "level2"
        ),

        { recursive: true }
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalFiles, 0);

    assert.equal(result.ready, false);
});


test("Calculate total size across nested folders", t => {
    const {
        folders,
        post,
        folderPath
    } = prepareTestFolder(t);

    const nestedFolder = path.join(
        folderPath,
        "nested"
    );

    fs.mkdirSync(nestedFolder);

    fs.writeFileSync(
        path.join(folderPath, "file1.zip"),

        Buffer.alloc(100)
    );

    fs.writeFileSync(
        path.join(nestedFolder, "file2.zip"),

        Buffer.alloc(200)
    );

    fs.writeFileSync(
        path.join(nestedFolder, "file3.zip"),

        Buffer.alloc(300)
    );

    const result = folders.inspectDownloadFolder(
        post
    );

    assert.equal(result.totalBytes, 600);

    assert.equal(result.totalFiles, 3);

    assert.equal(result.ready, true);
});


test("Reject download path that is a file instead of directory", t => {
    const {
        folders,
        downloadDir
    } = createTestEnvironment(t);

    const post = createTestPost({
        folderName: "not-a-directory"
    });

    fs.writeFileSync(
        path.join(downloadDir, post.folderName),

        "sample data"
    );

    assert.throws(() => {
        folders.inspectDownloadFolder(post);
    });
});
