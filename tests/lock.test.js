
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const os = require("node:os");

const {
    spawnSync
} = require("node:child_process");


// =====================================
// TEST ENVIRONMENT
// =====================================

function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            os.tmpdir(),
            "rss-lock-test-"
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

    const modulePath = path.join(
        srcDir,
        "lock.js"
    );

    fs.copyFileSync(
        path.join(
            __dirname,
            "..",
            "src",
            "lock.js"
        ),

        modulePath
    );

    const lock = require(modulePath);

    const lockFile = path.join(
        tempDir,
        "app.lock"
    );

    return {
        tempDir,
        modulePath,
        lockFile,
        lock
    };
}


// =====================================
// LOCK CREATION TESTS
// =====================================

test("Acquire application lock", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    lock.acquireLock();

    assert.equal(
        fs.existsSync(lockFile),
        true
    );
});


test("Store correct process ID", t => {
    const { lock } =
        createTestEnvironment(t);

    const info = lock.acquireLock();

    assert.equal(
        info.pid,
        process.pid
    );
});


test("Store application name", t => {
    const { lock } =
        createTestEnvironment(t);

    lock.acquireLock("post-management");

    assert.equal(
        lock.readLock().application,
        "post-management"
    );
});


test("Store valid start timestamp", t => {
    const { lock } =
        createTestEnvironment(t);

    const info = lock.acquireLock();

    assert.ok(
        Number.isFinite(
            Date.parse(info.startedAt)
        )
    );
});


test("Generate valid ownership token", t => {
    const { lock } =
        createTestEnvironment(t);

    const info = lock.acquireLock();

    assert.match(
        info.token,
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
    );
});


test("Reject repeated acquisition in same process", t => {
    const { lock } =
        createTestEnvironment(t);

    lock.acquireLock();

    assert.throws(() => {
        lock.acquireLock();
    }, /already owns/);
});


test("Reject acquisition when lock already exists", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    fs.writeFileSync(
        lockFile,
        JSON.stringify({
            pid: 12345,
            token: "existing-token"
        })
    );

    assert.throws(() => {
        lock.acquireLock();
    }, /Application is locked/);
});


test("Existing lock is not overwritten", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    const original = JSON.stringify({
        pid: 12345,
        token: "original-token"
    });

    fs.writeFileSync(
        lockFile,
        original
    );

    assert.throws(() => {
        lock.acquireLock();
    });

    assert.equal(
        fs.readFileSync(lockFile, "utf8"),
        original
    );
});


// =====================================
// LOCK READING TESTS
// =====================================

test("Return null when lock does not exist", t => {
    const { lock } =
        createTestEnvironment(t);

    assert.equal(
        lock.readLock(),
        null
    );
});


test("Read existing lock information", t => {
    const { lock } =
        createTestEnvironment(t);

    const info = lock.acquireLock();

    assert.deepEqual(
        lock.readLock(),
        info
    );
});


test("Reject corrupted lock information", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    fs.writeFileSync(
        lockFile,
        "invalid-json"
    );

    assert.throws(() => {
        lock.readLock();
    });
});


test("Corrupted lock still prevents acquisition", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    fs.writeFileSync(
        lockFile,
        "invalid-json"
    );

    assert.throws(() => {
        lock.acquireLock();
    }, /Application is locked/);
});


// =====================================
// LOCK RELEASE TESTS
// =====================================

test("Release owned lock", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    lock.acquireLock();

    assert.equal(
        lock.releaseLock(),
        true
    );

    assert.equal(
        fs.existsSync(lockFile),
        false
    );
});


test("Release without ownership returns false", t => {
    const { lock } =
        createTestEnvironment(t);

    assert.equal(
        lock.releaseLock(),
        false
    );
});


test("Repeated release is safe", t => {
    const { lock } =
        createTestEnvironment(t);

    lock.acquireLock();

    assert.equal(
        lock.releaseLock(),
        true
    );

    assert.equal(
        lock.releaseLock(),
        false
    );
});


test("Acquire lock again after release", t => {
    const { lock } =
        createTestEnvironment(t);

    const first = lock.acquireLock();

    lock.releaseLock();

    const second = lock.acquireLock();

    assert.notEqual(
        first.token,
        second.token
    );
});


test("Do not release lock belonging to another owner", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    lock.acquireLock();

    const replacement = {
        pid: process.pid,
        token: "different-token"
    };

    fs.writeFileSync(
        lockFile,
        JSON.stringify(replacement)
    );

    assert.throws(() => {
        lock.releaseLock();
    }, /ownership has changed/);

    assert.deepEqual(
        lock.readLock(),
        replacement
    );
});


test("Handle lock removed externally", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    lock.acquireLock();

    fs.unlinkSync(lockFile);

    assert.equal(
        lock.releaseLock(),
        false
    );
});


test("Release lock when application throws error", t => {
    const { lock, lockFile } =
        createTestEnvironment(t);

    assert.throws(() => {
        lock.acquireLock();

        try {
            throw new Error("Test failure");

        } finally {
            lock.releaseLock();
        }
    }, /Test failure/);

    assert.equal(
        fs.existsSync(lockFile),
        false
    );
});


// =====================================
// PROCESS DETECTION TESTS
// =====================================

test("Detect current running process", t => {
    const { lock } =
        createTestEnvironment(t);

    assert.equal(
        lock.isProcessRunning(process.pid),
        true
    );
});


for (const pid of [
    null,
    undefined,
    0,
    -1,
    1.5,
    "123"
]) {
    test(
        `Reject invalid process ID: ${String(pid)}`,
        t => {
            const { lock } =
                createTestEnvironment(t);

            assert.equal(
                lock.isProcessRunning(pid),
                false
            );
        }
    );
}


// =====================================
// INDEPENDENT PROCESS TESTS
// =====================================

function runChildProcess(modulePath) {
    const script = `
        const lock = require(
            process.argv[1]
        );

        try {
            lock.acquireLock("child-process");

            console.log("LOCK_ACQUIRED");

            lock.releaseLock();

        } catch (error) {
            console.error(error.message);

            process.exitCode = 1;
        }
    `;

    return spawnSync(
        process.execPath,

        [
            "-e",
            script,
            modulePath
        ],

        {
            encoding: "utf8",

            timeout: 10000
        }
    );
}


test("Prevent another Node.js process from acquiring lock", t => {
    const { lock, modulePath } =
        createTestEnvironment(t);

    lock.acquireLock("main-process");

    const result = runChildProcess(
        modulePath
    );

    assert.ifError(result.error);

    assert.equal(result.status, 1);

    assert.match(
        result.stderr,
        /Application is locked/
    );

    assert.equal(
        lock.readLock().application,
        "main-process"
    );
});


test("Allow another process after lock is released", t => {
    const { lock, modulePath } =
        createTestEnvironment(t);

    lock.acquireLock();

    lock.releaseLock();

    const result = runChildProcess(
        modulePath
    );

    assert.ifError(result.error);

    assert.equal(result.status, 0);

    assert.match(
        result.stdout,
        /LOCK_ACQUIRED/
    );
});


test("Child process releases its own lock", t => {
    const { modulePath, lockFile } =
        createTestEnvironment(t);

    const result = runChildProcess(
        modulePath
    );

    assert.ifError(result.error);

    assert.equal(result.status, 0);

    assert.equal(
        fs.existsSync(lockFile),
        false
    );
});
