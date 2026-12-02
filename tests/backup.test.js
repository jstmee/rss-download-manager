
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const PROJECT_DIR = path.join(
    __dirname,
    ".."
);


function createEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            PROJECT_DIR,
            ".backup-test-"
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

    fs.cpSync(
        path.join(PROJECT_DIR, "src"),
        path.join(tempDir, "src"),
        {
            recursive: true
        }
    );

    const config = {
        rssFeeds: [],
        preferredHost: "cloudfam",
        supportedHosts: {
            cloudfam: ["cloudfam.io"]
        },
        checkIntervalMinutes: 5,
        downloadDirectory: "./downloads",
        processingOrder: "oldest",
        emptyQueueBehavior: "wait",
        skippedPostsBehavior: "skip-session"
    };

    const posts = [
        {
            uniqueId: "example.com_100",
            status: "completed"
        }
    ];

    const postsPath = path.join(
        tempDir,
        "posts.json"
    );

    const configPath = path.join(
        tempDir,
        "config.json"
    );

    fs.writeFileSync(
        postsPath,
        JSON.stringify(posts)
    );

    fs.writeFileSync(
        configPath,
        JSON.stringify(config)
    );

    const manager = require(
        path.join(
            tempDir,
            "src",
            "backupManager.js"
        )
    );

    return {
        tempDir,
        manager,
        posts,
        postsPath,
        configPath
    };
}


// =====================================
// BACKUP CREATION
// =====================================

test("Create backup containing all required files", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    for (const filename of [
        "posts.json",
        "config.json",
        "manifest.json"
    ]) {
        assert.ok(
            fs.existsSync(
                path.join(
                    result.backupPath,
                    filename
                )
            )
        );
    }
});


test("Backup preserves exact original file bytes", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    assert.deepEqual(
        fs.readFileSync(
            path.join(
                result.backupPath,
                "posts.json"
            )
        ),
        fs.readFileSync(env.postsPath)
    );
});


test("Multiple backups receive unique names", t => {
    const env = createEnvironment(t);

    const first =
        env.manager.createBackup();

    const second =
        env.manager.createBackup();

    assert.notEqual(
        first.name,
        second.name
    );

    assert.equal(
        env.manager.listBackups().length,
        2
    );
});


test("List returns empty array when no backups exist", t => {
    const env = createEnvironment(t);

    assert.deepEqual(
        env.manager.listBackups(),
        []
    );
});


test("Reject backup of malformed posts JSON", t => {
    const env = createEnvironment(t);

    fs.writeFileSync(
        env.postsPath,
        "{broken"
    );

    assert.throws(
        () => env.manager.createBackup()
    );

    assert.deepEqual(
        env.manager.listBackups(),
        []
    );
});


test("Reject backup of invalid configuration", t => {
    const env = createEnvironment(t);

    fs.writeFileSync(
        env.configPath,
        "{}"
    );

    assert.throws(
        () => env.manager.createBackup(),
        /Invalid application configuration/
    );
});


// =====================================
// BACKUP VERIFICATION
// =====================================

test("Verify an intact backup", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    assert.doesNotThrow(
        () => env.manager.verifyBackup(
            result.name
        )
    );
});


test("Detect corrupted backup file", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    fs.appendFileSync(
        path.join(
            result.backupPath,
            "posts.json"
        ),
        "corrupted"
    );

    assert.throws(
        () => env.manager.verifyBackup(
            result.name
        ),
        /File size mismatch/
    );
});


test("Detect modified file with unchanged size", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    const backupFile = path.join(
        result.backupPath,
        "posts.json"
    );

    const content = fs.readFileSync(
        backupFile,
        "utf8"
    );

    fs.writeFileSync(
        backupFile,
        content.replace("100", "200")
    );

    assert.throws(
        () => env.manager.verifyBackup(
            result.name
        ),
        /Checksum mismatch/
    );
});


test("Detect missing backup file", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    fs.unlinkSync(
        path.join(
            result.backupPath,
            "config.json"
        )
    );

    assert.throws(
        () => env.manager.verifyBackup(
            result.name
        )
    );
});


test("Reject backup path traversal", t => {
    const env = createEnvironment(t);

    assert.throws(
        () => env.manager.verifyBackup(
            "../../outside"
        ),
        /Invalid backup name/
    );
});


// =====================================
// RESTORATION
// =====================================

test("Restore original download history", t => {
    const env = createEnvironment(t);

    const result =
        env.manager.createBackup();

    fs.writeFileSync(
        env.postsPath,
        "[]"
    );

    env.manager.restoreBackup(
        result.name
    );

    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                env.postsPath,
                "utf8"
            )
        ),
        env.posts
    );
});


test("Restore preserves current history before replacement", t => {
    const env = createEnvironment(t);

    const backup =
        env.manager.createBackup();

    const newerPosts = [
        ...env.posts,
        {
            uniqueId: "example.com_200",
            status: "pending"
        }
    ];

    fs.writeFileSync(
        env.postsPath,
        JSON.stringify(newerPosts)
    );

    const result =
        env.manager.restoreBackup(
            backup.name
        );

    const preserved = JSON.parse(
        fs.readFileSync(
            path.join(
                result.recoveryPath,
                "posts.json"
            ),
            "utf8"
        )
    );

    assert.deepEqual(
        preserved,
        newerPosts
    );
});


test("Restore works when current storage is corrupted", t => {
    const env = createEnvironment(t);

    const backup =
        env.manager.createBackup();

    fs.writeFileSync(
        env.postsPath,
        "{broken"
    );

    const result =
        env.manager.restoreBackup(
            backup.name
        );

    assert.equal(
        fs.readFileSync(
            path.join(
                result.recoveryPath,
                "posts.json"
            ),
            "utf8"
        ),
        "{broken"
    );

    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                env.postsPath,
                "utf8"
            )
        ),
        env.posts
    );
});


test("Restore does not overwrite current configuration", t => {
    const env = createEnvironment(t);

    const backup =
        env.manager.createBackup();

    const config = JSON.parse(
        fs.readFileSync(
            env.configPath,
            "utf8"
        )
    );

    config.checkIntervalMinutes = 15;

    fs.writeFileSync(
        env.configPath,
        JSON.stringify(config)
    );

    env.manager.restoreBackup(
        backup.name
    );

    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                env.configPath,
                "utf8"
            )
        ),
        config
    );
});


test("Corrupted backup cannot overwrite current history", t => {
    const env = createEnvironment(t);

    const backup =
        env.manager.createBackup();

    const original = fs.readFileSync(
        env.postsPath
    );

    fs.appendFileSync(
        path.join(
            backup.backupPath,
            "posts.json"
        ),
        "corruption"
    );

    assert.throws(
        () => env.manager.restoreBackup(
            backup.name
        )
    );

    assert.deepEqual(
        fs.readFileSync(env.postsPath),
        original
    );
});


test("Successful restoration removes temporary file", t => {
    const env = createEnvironment(t);

    const backup =
        env.manager.createBackup();

    env.manager.restoreBackup(
        backup.name
    );

    assert.equal(
        fs.existsSync(
            env.postsPath + ".restore.tmp"
        ),
        false
    );
});
