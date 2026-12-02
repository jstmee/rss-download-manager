
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const os = require("node:os");

const {
    renameWithRetry
} = require("../src/storage.js");


// =====================================
// TEST HELPERS
// =====================================

function createError(code) {
    const error = new Error(
        `Simulated ${code} error`
    );

    error.code = code;

    return error;
}


function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            os.tmpdir(),
            "rss-storage-retry-"
        )
    );

    t.after(() => {
        fs.rmSync(tempDir, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 100
        });
    });

    const originalFile = path.join(
        tempDir,
        "posts.json"
    );

    const temporaryFile = path.join(
        tempDir,
        "posts.json.tmp"
    );

    fs.writeFileSync(
        originalFile,
        "original data"
    );

    fs.writeFileSync(
        temporaryFile,
        "updated data"
    );

    return {
        originalFile,
        temporaryFile
    };
}


// =====================================
// SUCCESSFUL RENAME
// =====================================

test("Rename succeeds on first attempt", t => {
    const env = createTestEnvironment(t);

    const originalRename = fs.renameSync;

    const mock = t.mock.method(
        fs,
        "renameSync",
        (source, destination) => {
            return originalRename(
                source,
                destination
            );
        }
    );

    renameWithRetry(
        env.temporaryFile,
        env.originalFile
    );

    assert.equal(
        mock.mock.callCount(),
        1
    );

    assert.equal(
        fs.readFileSync(
            env.originalFile,
            "utf8"
        ),
        "updated data"
    );

    assert.equal(
        fs.existsSync(env.temporaryFile),
        false
    );
});


// =====================================
// TEMPORARY ERRORS
// =====================================

for (const code of [
    "EPERM",
    "EBUSY",
    "EACCES"
]) {
    test(
        `Retry succeeds after temporary ${code}`,
        t => {
            const env =
                createTestEnvironment(t);

            const originalRename =
                fs.renameSync;

            let attempts = 0;

            t.mock.method(
                fs,
                "renameSync",
                (source, destination) => {
                    attempts++;

                    if (attempts === 1) {
                        throw createError(code);
                    }

                    return originalRename(
                        source,
                        destination
                    );
                }
            );

            renameWithRetry(
                env.temporaryFile,
                env.originalFile
            );

            assert.equal(attempts, 2);

            assert.equal(
                fs.readFileSync(
                    env.originalFile,
                    "utf8"
                ),
                "updated data"
            );
        }
    );
}


test("Retry succeeds after multiple temporary failures", t => {
    const env = createTestEnvironment(t);

    const originalRename = fs.renameSync;

    let attempts = 0;

    t.mock.method(
        fs,
        "renameSync",
        (source, destination) => {
            attempts++;

            if (attempts <= 3) {
                throw createError("EPERM");
            }

            return originalRename(
                source,
                destination
            );
        }
    );

    renameWithRetry(
        env.temporaryFile,
        env.originalFile
    );

    assert.equal(attempts, 4);

    assert.equal(
        fs.readFileSync(
            env.originalFile,
            "utf8"
        ),
        "updated data"
    );
});


test("Rename can succeed on final allowed attempt", t => {
    const env = createTestEnvironment(t);

    const originalRename = fs.renameSync;

    let attempts = 0;

    t.mock.method(
        fs,
        "renameSync",
        (source, destination) => {
            attempts++;

            if (attempts < 6) {
                throw createError("EBUSY");
            }

            return originalRename(
                source,
                destination
            );
        }
    );

    renameWithRetry(
        env.temporaryFile,
        env.originalFile
    );

    assert.equal(attempts, 6);

    assert.equal(
        fs.readFileSync(
            env.originalFile,
            "utf8"
        ),
        "updated data"
    );
});


// =====================================
// PERMANENT ERRORS
// =====================================

test("Stop retrying after maximum attempts", t => {
    const env = createTestEnvironment(t);

    let attempts = 0;

    t.mock.method(
        fs,
        "renameSync",
        () => {
            attempts++;

            throw createError("EPERM");
        }
    );

    assert.throws(
        () => renameWithRetry(
            env.temporaryFile,
            env.originalFile
        ),
        { code: "EPERM" }
    );

    assert.equal(attempts, 6);
});


for (const code of [
    "ENOENT",
    "ENOSPC",
    "EINVAL"
]) {
    test(
        `Do not retry non-retryable ${code}`,
        t => {
            const env =
                createTestEnvironment(t);

            let attempts = 0;

            t.mock.method(
                fs,
                "renameSync",
                () => {
                    attempts++;

                    throw createError(code);
                }
            );

            assert.throws(
                () => renameWithRetry(
                    env.temporaryFile,
                    env.originalFile
                ),
                { code }
            );

            assert.equal(attempts, 1);
        }
    );
}


// =====================================
// DATA SAFETY
// =====================================

test("Permanent failure preserves original storage", t => {
    const env = createTestEnvironment(t);

    t.mock.method(
        fs,
        "renameSync",
        () => {
            throw createError("EPERM");
        }
    );

    assert.throws(
        () => renameWithRetry(
            env.temporaryFile,
            env.originalFile
        )
    );

    assert.equal(
        fs.readFileSync(
            env.originalFile,
            "utf8"
        ),
        "original data"
    );

    assert.equal(
        fs.readFileSync(
            env.temporaryFile,
            "utf8"
        ),
        "updated data"
    );
});


test("Original storage remains intact during retries", t => {
    const env = createTestEnvironment(t);

    const originalRename = fs.renameSync;

    let attempts = 0;

    t.mock.method(
        fs,
        "renameSync",
        (source, destination) => {
            attempts++;

            assert.equal(
                fs.readFileSync(
                    env.originalFile,
                    "utf8"
                ),
                "original data"
            );

            if (attempts <= 2) {
                throw createError("EPERM");
            }

            return originalRename(
                source,
                destination
            );
        }
    );

    renameWithRetry(
        env.temporaryFile,
        env.originalFile
    );

    assert.equal(attempts, 3);

    assert.equal(
        fs.readFileSync(
            env.originalFile,
            "utf8"
        ),
        "updated data"
    );

    assert.equal(
        fs.existsSync(env.temporaryFile),
        false
    );
});
