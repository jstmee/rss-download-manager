
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const os = require("node:os");


// =====================================
// TEST ENVIRONMENT
// =====================================

function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            os.tmpdir(),
            "rss-folder-safety-"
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

    fs.copyFileSync(
        path.join(
            __dirname,
            "..",
            "src",
            "folders.js"
        ),

        path.join(
            srcDir,
            "folders.js"
        )
    );

    fs.writeFileSync(
        path.join(
            tempDir,
            "config.json"
        ),

        JSON.stringify({
            downloadDirectory: "./downloads"
        })
    );

    const folders = require(
        path.join(
            srcDir,
            "folders.js"
        )
    );

    const downloadDir = path.join(
        tempDir,
        "downloads"
    );

    const outsideDir = path.join(
        tempDir,
        "outside"
    );

    fs.mkdirSync(outsideDir);

    const post = {
        uniqueId: "example.com_100",

        website: "example.com",

        postId: "100",

        slug: "sample-post",

        folderName: "example_100-sample-post"
    };

    return {
        tempDir,
        downloadDir,
        outsideDir,
        folders,
        post
    };
}


// =====================================
// DIRECTORY TRAVERSAL TESTS
// =====================================

for (const folderName of [
    "../private",
    "..\\private",
    "/private",
    "C:\\private",
    "C:private",
    "\\\\server\\share",
    "folder/subfolder",
    "folder\\subfolder",
    ".",
    ".."
]) {
    test(
        `Reject unsafe folder path: ${folderName}`,
        t => {
            const env =
                createTestEnvironment(t);

            assert.throws(() => {
                env.folders.getDownloadFolder({
                    ...env.post,
                    folderName
                });

            }, /unsafe|invalid/i);
        }
    );
}


// =====================================
// PATH CONTAINMENT TESTS
// =====================================

test("Accept direct child directory", t => {
    const env = createTestEnvironment(t);

    assert.equal(
        env.folders.isPathInsideDirectory(
            env.downloadDir,

            path.join(
                env.downloadDir,
                "post1"
            )
        ),

        true
    );
});


test("Accept nested child directory", t => {
    const env = createTestEnvironment(t);

    assert.equal(
        env.folders.isPathInsideDirectory(
            env.downloadDir,

            path.join(
                env.downloadDir,
                "post1",
                "nested"
            )
        ),

        true
    );
});


test("Reject parent directory itself", t => {
    const env = createTestEnvironment(t);

    assert.equal(
        env.folders.isPathInsideDirectory(
            env.downloadDir,
            env.downloadDir
        ),

        false
    );
});


test("Reject sibling with matching path prefix", t => {
    const env = createTestEnvironment(t);

    assert.equal(
        env.folders.isPathInsideDirectory(
            env.downloadDir,

            env.downloadDir + "_backup"
        ),

        false
    );
});


// =====================================
// DIRECTORY CREATION TESTS
// =====================================

test("Create missing download root safely", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    assert.ok(
        fs.statSync(folder).isDirectory()
    );
});


test("Reuse existing normal download folder", t => {
    const env = createTestEnvironment(t);

    const first =
        env.folders.createDownloadFolder(
            env.post
        );

    const second =
        env.folders.createDownloadFolder(
            env.post
        );

    assert.equal(first, second);
});


test("Reject regular file occupying download root", t => {
    const env = createTestEnvironment(t);

    fs.writeFileSync(
        env.downloadDir,
        "not a directory"
    );

    assert.throws(() => {
        env.folders.createDownloadFolder(
            env.post
        );

    }, /unsafe download root/i);
});


test("Reject regular file occupying post folder", t => {
    const env = createTestEnvironment(t);

    fs.mkdirSync(env.downloadDir);

    const folderPath =
        env.folders.getDownloadFolder(
            env.post
        );

    fs.writeFileSync(
        folderPath,
        "not a directory"
    );

    assert.throws(() => {
        env.folders.createDownloadFolder(
            env.post
        );

    }, /not a directory/i);
});


// =====================================
// JUNCTION TEST HELPERS
// =====================================

function createDirectoryLink(
    target,
    linkPath
) {
    fs.symlinkSync(
        target,
        linkPath,

        process.platform === "win32"
            ? "junction"
            : "dir"
    );
}


// =====================================
// SYMBOLIC LINK AND JUNCTION TESTS
// =====================================

test("Reject junction used as download root", t => {
    const env = createTestEnvironment(t);

    createDirectoryLink(
        env.outsideDir,
        env.downloadDir
    );

    assert.throws(() => {
        env.folders.createDownloadFolder(
            env.post
        );

    }, /unsafe download root/i);
});


test("Reject junction used as post folder", t => {
    const env = createTestEnvironment(t);

    fs.mkdirSync(env.downloadDir);

    const folder =
        env.folders.getDownloadFolder(
            env.post
        );

    createDirectoryLink(
        env.outsideDir,
        folder
    );

    assert.throws(() => {
        env.folders.createDownloadFolder(
            env.post
        );

    }, /symbolic link or junction/i);
});


test("Reject junction during folder inspection", t => {
    const env = createTestEnvironment(t);

    fs.mkdirSync(env.downloadDir);

    fs.writeFileSync(
        path.join(
            env.outsideDir,
            "unrelated.mp4"
        ),

        "sample"
    );

    const folder =
        env.folders.getDownloadFolder(
            env.post
        );

    createDirectoryLink(
        env.outsideDir,
        folder
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.ready, false);

    assert.equal(result.totalFiles, 0);

    assert.ok(result.errors.length > 0);
});


test("Reject nested directory junction", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    fs.writeFileSync(
        path.join(folder, "valid.mp4"),
        "sample"
    );

    createDirectoryLink(
        env.outsideDir,

        path.join(folder, "unsafe")
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.ready, false);

    assert.deepEqual(
        result.unsafeEntries,
        ["unsafe"]
    );
});


test("Do not count files outside download folder", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    fs.writeFileSync(
        path.join(
            env.outsideDir,
            "unrelated.mp4"
        ),

        "sample"
    );

    createDirectoryLink(
        env.outsideDir,

        path.join(folder, "external")
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.totalFiles, 0);

    assert.equal(result.ready, false);
});


test("Prevent circular directory junction recursion", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    createDirectoryLink(
        folder,

        path.join(folder, "loop")
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.ready, false);

    assert.deepEqual(
        result.unsafeEntries,
        ["loop"]
    );
});


// =====================================
// INSPECTION SAFETY TESTS
// =====================================

test("Missing folder produces unsuccessful inspection", t => {
    const env = createTestEnvironment(t);

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.exists, false);

    assert.equal(result.ready, false);
});


test("Unsafe folder name produces inspection error", t => {
    const env = createTestEnvironment(t);

    const result =
        env.folders.inspectDownloadFolder({
            ...env.post,

            folderName: "../outside"
        });

    assert.equal(result.ready, false);

    assert.ok(result.errors.length > 0);
});


test("Normal completed file passes safety inspection", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    fs.writeFileSync(
        path.join(folder, "video.mp4"),
        "sample"
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.ready, true);

    assert.deepEqual(
        result.unsafeEntries,
        []
    );

    assert.deepEqual(
        result.errors,
        []
    );
});


test("Normal nested directories remain supported", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    const nested = path.join(
        folder,
        "nested"
    );

    fs.mkdirSync(nested);

    fs.writeFileSync(
        path.join(nested, "video.mp4"),
        "sample"
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.ready, true);

    assert.equal(result.totalFiles, 1);
});


test("Incomplete uppercase extension prevents completion", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    fs.writeFileSync(
        path.join(folder, "video.mp4"),
        "sample"
    );

    fs.writeFileSync(
        path.join(folder, "video2.PART"),
        "sample"
    );

    const result =
        env.folders.inspectDownloadFolder(
            env.post
        );

    assert.equal(result.ready, false);

    assert.equal(
        result.incompleteFiles.length,
        1
    );
});


test("Unsafe entries do not modify external files", t => {
    const env = createTestEnvironment(t);

    const folder =
        env.folders.createDownloadFolder(
            env.post
        );

    const externalFile = path.join(
        env.outsideDir,
        "important.txt"
    );

    fs.writeFileSync(
        externalFile,
        "original content"
    );

    createDirectoryLink(
        env.outsideDir,

        path.join(folder, "external")
    );

    env.folders.inspectDownloadFolder(
        env.post
    );

    assert.equal(
        fs.readFileSync(
            externalFile,
            "utf8"
        ),

        "original content"
    );
});
