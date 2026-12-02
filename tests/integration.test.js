
const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const http = require("node:http");

const { spawn } = require("node:child_process");

const { setTimeout: sleep } =
    require("node:timers/promises");

const PROJECT_DIR = path.join(
    __dirname,
    ".."
);

const TEST_TIMEOUT = 30000;


function createPost(id, overrides = {}) {
    return {
        id,

        title: `Integration Post ${id}`,

        url: `https://example.com/topic/${id}-sample-post/`,

        pubDate: new Date(
            Date.UTC(2026, 0, 1) +
            id * 60000
        ).toUTCString(),

        links: [
            `https://cloudfam.io/file${id}`
        ],

        ...overrides
    };
}


function escapeXML(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");
}


function createRSS(posts = []) {
    const items = posts.map(post => {
        const description = post.links
            .map(link => {
                return `<a href="${escapeXML(link)}">
                    Download
                </a>`;
            })
            .join("");

        return `
            <item>
                <title>${escapeXML(post.title)}</title>
                <link>${escapeXML(post.url)}</link>
                <pubDate>${post.pubDate}</pubDate>

                <description>
                    <![CDATA[${description}]]>
                </description>
            </item>
        `;
    }).join("");

    return `
        <rss version="2.0">
            <channel>
                <title>Integration Test Feed</title>
                <link>https://example.com/</link>
                <description>Test feed</description>

                ${items}
            </channel>
        </rss>
    `;
}


async function createTestServer() {
    const feeds = new Map();

    const server = http.createServer(
        (request, response) => {
            const posts = feeds.get(
                request.url
            );

            if (!posts) {
                response.writeHead(404);
                response.end("Not found");
                return;
            }

            response.writeHead(200, {
                "Content-Type":
                    "application/rss+xml"
            });

            response.end(
                createRSS(posts)
            );
        }
    );

    await new Promise((resolve, reject) => {
        server.once("error", reject);

        server.listen(
            0,
            "127.0.0.1",
            resolve
        );
    });

    const port = server.address().port;

    return {
        baseURL: `http://127.0.0.1:${port}`,

        setFeed(route, posts) {
            feeds.set(route, posts);
        },

        async close() {
            await new Promise(resolve => {
                server.close(resolve);
                server.closeAllConnections();
            });
        }
    };
}


async function waitUntil(
    condition,
    description = "Condition",
    timeout = 15000
) {
    const startedAt = Date.now();

    while (
        Date.now() - startedAt < timeout
    ) {
        const result = condition();

        if (result) {
            return result;
        }

        await sleep(50);
    }

    throw new Error(
        `Timed out waiting for: ${description}`
    );
}


async function createTestEnvironment(t) {
    const tempDir = fs.mkdtempSync(
        path.join(
            PROJECT_DIR,
            ".integration-test-"
        )
    );

    const processes = new Set();

    let server;

    t.after(async () => {
        for (const app of processes) {
            await app.stop();
        }

        if (server) {
            await server.close();
        }

        fs.rmSync(tempDir, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 100
        });
    });

    server = await createTestServer();

    fs.cpSync(
        path.join(PROJECT_DIR, "src"),
        path.join(tempDir, "src"),
        { recursive: true }
    );

    fs.copyFileSync(
        path.join(PROJECT_DIR, "index.js"),
        path.join(tempDir, "index.js")
    );

    fs.copyFileSync(
        path.join(PROJECT_DIR, "manage.js"),
        path.join(tempDir, "manage.js")
    );

    fs.copyFileSync(
        path.join(PROJECT_DIR, "package.json"),
        path.join(tempDir, "package.json")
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

    const testConfig = {
        ...config,

        rssFeeds: [
            `${server.baseURL}/feed1.xml`,
            `${server.baseURL}/feed2.xml`
        ],

        preferredHost: "cloudfam",

        supportedHosts: {
            cloudfam: ["cloudfam.io"],
            upfiles: ["upfiles.com"]
        },

        checkIntervalMinutes: 0.01,

        downloadDirectory: "./downloads",

        processingOrder: "oldest",

        emptyQueueBehavior: "wait",

        skippedPostsBehavior: "skip-session"
    };

    fs.writeFileSync(
        path.join(tempDir, "config.json"),

        JSON.stringify(testConfig, null, 4),

        "utf8"
    );

    server.setFeed("/feed1.xml", []);
    server.setFeed("/feed2.xml", []);

    function readPosts() {
        const postsFile = path.join(
            tempDir,
            "posts.json"
        );

        if (!fs.existsSync(postsFile)) {
            return [];
        }

        return JSON.parse(
            fs.readFileSync(postsFile, "utf8")
        );
    }

    function findPost(id) {
        return readPosts().find(
            post =>
                post.uniqueId ===
                `example.com_${id}`
        );
    }

    function startApp() {
        const app = createApplicationProcess(
            tempDir
        );

        processes.add(app);

        return app;
    }

    return {
        tempDir,
        server,
        readPosts,
        findPost,
        startApp
    };
}


function createApplicationProcess(directory) {
    const child = spawn(
        process.execPath,

        ["index.js"],

        {
            cwd: directory,

            stdio: [
                "pipe",
                "pipe",
                "pipe"
            ],

            windowsHide: true
        }
    );

    let output = "";
    let closed = false;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", data => {
        output += data;
    });

    child.stderr.on("data", data => {
        output += data;
    });

    child.stdin.on("error", () => {});

    const exitPromise = new Promise(resolve => {
        child.once("close", (code, signal) => {
            closed = true;

            resolve({
                code,
                signal,
                output
            });
        });

        child.once("error", error => {
            output += error.message;
        });
    });

    return {
        getOutput() {
            return output;
        },

        send(command) {
            if (closed) {
                throw new Error(
                    "Application already closed"
                );
            }

            child.stdin.write(
                command + "\n"
            );
        },

        async waitForText(text, from = 0) {
            return waitUntil(() => {
                if (
                    output.indexOf(text, from) !== -1
                ) {
                    return true;
                }

                if (closed) {
                    throw new Error(
                        "Application closed unexpectedly:\n" +
                        output
                    );
                }

                return false;

            }, `Application output: ${text}`);
        },

        async waitForExit(timeout = 10000) {
            await waitUntil(
                () => closed,
                "Application exit",
                timeout
            );

            return exitPromise;
        },

        async stop() {
            if (!closed) {
                child.stdin.end();

                try {
                    await this.waitForExit(3000);

                } catch {
                    child.kill();

                    await this.waitForExit(5000);
                }
            }
        }
    };
}


test(
    "Application captures initial RSS posts",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",

            [
                createPost(100),
                createPost(200),
                createPost(300)
            ]
        );

        env.startApp();

        await waitUntil(
            () => env.readPosts().length === 3,

            "Initial RSS capture"
        );

        assert.equal(
            env.readPosts().length,
            3
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        assert.equal(
            env.findPost(200).status,
            "pending"
        );

        assert.equal(
            env.findPost(300).status,
            "pending"
        );
    }
);


test(
    "Application prevents duplicates across RSS feeds",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",

            [
                createPost(100),
                createPost(200)
            ]
        );

        env.server.setFeed(
            "/feed2.xml",

            [
                createPost(200),
                createPost(300)
            ]
        );

        env.startApp();

        await waitUntil(
            () => env.readPosts().length === 3,

            "Capture posts from both feeds"
        );

        const posts = env.readPosts();

        const uniqueIds = new Set(
            posts.map(post => post.uniqueId)
        );

        assert.equal(posts.length, 3);

        assert.equal(uniqueIds.size, 3);
    }
);


test(
    "Application prepares the oldest post first",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",

            [
                createPost(300),
                createPost(200),
                createPost(100)
            ]
        );

        env.startApp();

        await waitUntil(() => {
            const post = env.findPost(100);

            if (!post?.folderName) {
                return false;
            }

            return fs.existsSync(
                path.join(
                    env.tempDir,
                    "downloads",
                    post.folderName
                )
            );

        }, "Oldest post folder creation");

        assert.ok(
            env.findPost(100).folderName
        );

        assert.equal(
            env.findPost(200).folderName,
            null
        );

        assert.equal(
            env.findPost(300).folderName,
            null
        );

        const folderPath = path.join(
            env.tempDir,

            "downloads",

            env.findPost(100).folderName
        );

        assert.ok(
            fs.statSync(folderPath)
                .isDirectory()
        );
    }
);


test(
    "Application discovers new posts during background monitoring",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        env.startApp();

        await waitUntil(
            () => env.findPost(100),

            "Initial post discovery"
        );

        env.server.setFeed(
            "/feed1.xml",

            [
                createPost(100),
                createPost(200)
            ]
        );

        await waitUntil(
            () => env.findPost(200),

            "Background post discovery"
        );

        assert.equal(
            env.readPosts().length,
            2
        );

        assert.equal(
            env.findPost(200).status,
            "pending"
        );
    }
);


test(
    "Application preserves posts removed from RSS feed",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",

            [
                createPost(100),
                createPost(200)
            ]
        );

        env.startApp();

        await waitUntil(
            () => env.readPosts().length === 2,

            "Initial posts saved"
        );

        env.server.setFeed(
            "/feed1.xml",

            [
                createPost(200),
                createPost(300)
            ]
        );

        await waitUntil(
            () => env.findPost(300),

            "Updated RSS feed processed"
        );

        assert.ok(env.findPost(100));

        assert.ok(env.findPost(200));

        assert.ok(env.findPost(300));

        assert.equal(
            env.readPosts().length,
            3
        );
    }
);


test(
    "Application prevents simultaneous instances",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        const firstApp = env.startApp();

        const lockFile = path.join(
            env.tempDir,
            "app.lock"
        );

        await waitUntil(() => {
            if (!fs.existsSync(lockFile)) {
                return false;
            }

            try {
                const lock = JSON.parse(
                    fs.readFileSync(
                        lockFile,
                        "utf8"
                    )
                );

                return Boolean(lock.token);

            } catch {
                return false;
            }

        }, "Application lock creation");

        const secondApp = env.startApp();

        const result =
            await secondApp.waitForExit();

        assert.notEqual(
            result.code,
            0
        );

        assert.match(
            result.output,
            /locked/i
        );

        assert.ok(
            fs.existsSync(lockFile)
        );

        await firstApp.stop();
    }
);


const COMMAND_PROMPT = "Enter command: ";

const CONFIRMATION_PROMPT = "(Y/N): ";

const REASON_PROMPT = "Select reason: ";


async function startInteractiveApp(env) {
    const app = env.startApp();

    await app.waitForText(
        COMMAND_PROMPT
    );

    return app;
}


async function sendAndWait(
    app,
    command,
    expectedText
) {
    const outputPosition =
        app.getOutput().length;

    app.send(command);

    await app.waitForText(
        expectedText,
        outputPosition
    );
}


async function quitApplication(app) {
    app.send("Q");

    const result =
        await app.waitForExit();

    assert.equal(
        result.code,
        0,
        result.output
    );

    assert.equal(
        result.signal,
        null
    );

    return result;
}


function getPostFolder(env, id) {
    const post = env.findPost(id);

    assert.ok(post);

    assert.ok(post.folderName);

    return path.join(
        env.tempDir,
        "downloads",
        post.folderName
    );
}


function createDownloadedFile(
    env,
    id,
    filename,
    content = "Sample downloaded file"
) {
    const folder =
        getPostFolder(env, id);

    const filePath = path.join(
        folder,
        filename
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


test(
    "D command completes a downloaded post",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200)
            ]
        );

        const app =
            await startInteractiveApp(env);

        createDownloadedFile(
            env,
            100,
            "video.mp4"
        );

        await sendAndWait(
            app,
            "D",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "Y",
            COMMAND_PROMPT
        );

        const post = env.findPost(100);

        assert.equal(
            post.status,
            "completed"
        );

        assert.equal(
            post.completionMethod,
            "manual"
        );

        assert.ok(post.completedAt);

        assert.ok(
            env.findPost(200).folderName
        );

        await quitApplication(app);
    }
);


test(
    "D command rejects an empty download folder",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "D",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "D command rejects incomplete download files",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        createDownloadedFile(
            env,
            100,
            "video.mp4"
        );

        createDownloadedFile(
            env,
            100,
            "video2.mp4.part"
        );

        await sendAndWait(
            app,
            "D",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "D command preserves pending status when confirmation is cancelled",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        createDownloadedFile(
            env,
            100,
            "video.mp4"
        );

        await sendAndWait(
            app,
            "D",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "N",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "D command rechecks files after confirmation",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        const filePath =
            createDownloadedFile(
                env,
                100,
                "video.mp4"
            );

        await sendAndWait(
            app,
            "D",
            CONFIRMATION_PROMPT
        );

        fs.unlinkSync(filePath);

        await sendAndWait(
            app,
            "Y",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "A command completes a previously downloaded post",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200)
            ]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "A",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "Y",
            COMMAND_PROMPT
        );

        const post = env.findPost(100);

        assert.equal(
            post.status,
            "completed"
        );

        assert.equal(
            post.completionMethod,
            "previous"
        );

        assert.ok(post.completedAt);

        assert.ok(
            env.findPost(200).folderName
        );

        await quitApplication(app);
    }
);


test(
    "A command supports cancellation",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "A",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "N",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "S command skips a post without changing permanent status",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200),
                createPost(300)
            ]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "S",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        assert.ok(
            env.findPost(200).folderName
        );

        assert.equal(
            env.findPost(300).folderName,
            null
        );

        await sendAndWait(
            app,
            "S",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(200).status,
            "pending"
        );

        assert.ok(
            env.findPost(300).folderName
        );

        await quitApplication(app);
    }
);


test(
    "Session-skipped posts return after application restart",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200)
            ]
        );

        const firstApp =
            await startInteractiveApp(env);

        await sendAndWait(
            firstApp,
            "S",
            COMMAND_PROMPT
        );

        await quitApplication(firstApp);

        const secondApp =
            await startInteractiveApp(env);

        await sendAndWait(
            secondApp,
            "A",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            secondApp,
            "Y",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "completed"
        );

        assert.equal(
            env.findPost(200).status,
            "pending"
        );

        await quitApplication(secondApp);
    }
);


test(
    "I command permanently ignores a post",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200)
            ]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "I",
            REASON_PROMPT
        );

        await sendAndWait(
            app,
            "2",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "Y",
            COMMAND_PROMPT
        );

        const post = env.findPost(100);

        assert.equal(
            post.status,
            "ignored"
        );

        assert.equal(
            post.ignoreReason,
            "not-interested"
        );

        assert.ok(post.ignoredAt);

        assert.ok(
            env.findPost(200).folderName
        );

        await quitApplication(app);
    }
);


test(
    "I command supports cancellation",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "I",
            REASON_PROMPT
        );

        await sendAndWait(
            app,
            "4",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "Background monitoring reactivates ignored dead-link posts",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200)
            ]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "I",
            REASON_PROMPT
        );

        await sendAndWait(
            app,
            "1",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "Y",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "ignored"
        );

        assert.equal(
            env.findPost(100).ignoreReason,
            "dead-links"
        );

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100, {
                    links: [
                        "https://cloudfam.io/new-file100"
                    ]
                }),

                createPost(200)
            ]
        );

        await waitUntil(
            () =>
                env.findPost(100).status ===
                "pending",

            "Dead-link post reactivation"
        );

        const post = env.findPost(100);

        assert.equal(
            post.ignoreReason,
            null
        );

        assert.ok(
            post.links.cloudfam.includes(
                "https://cloudfam.io/new-file100"
            )
        );

        await quitApplication(app);
    }
);


test(
    "I command detects new links arriving during confirmation",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "I",
            REASON_PROMPT
        );

        await sendAndWait(
            app,
            "1",
            CONFIRMATION_PROMPT
        );

        const newLink =
            "https://cloudfam.io/replacement100";

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100, {
                    links: [newLink]
                })
            ]
        );

        await waitUntil(
            () =>
                env.findPost(100)
                    .allLinks.includes(newLink),

            "New link saved during confirmation"
        );

        await sendAndWait(
            app,
            "Y",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        assert.ok(
            env.findPost(100)
                .allLinks.includes(newLink)
        );

        await quitApplication(app);
    }
);


test(
    "L command displays unknown download links",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        const unknownLink =
            "https://unknown.example/file100";

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100, {
                    links: [
                        "https://cloudfam.io/file100",
                        unknownLink
                    ]
                })
            ]
        );

        const app =
            await startInteractiveApp(env);

        const outputPosition =
            app.getOutput().length;

        await sendAndWait(
            app,
            "L",
            COMMAND_PROMPT
        );

        const newOutput =
            app.getOutput().slice(
                outputPosition
            );

        assert.ok(
            newOutput.includes(unknownLink)
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "Completed posts remain excluded after application restart",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200),
                createPost(300)
            ]
        );

        const firstApp =
            await startInteractiveApp(env);

        await sendAndWait(
            firstApp,
            "A",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            firstApp,
            "Y",
            COMMAND_PROMPT
        );

        const originalCompletedAt =
            env.findPost(100).completedAt;

        await quitApplication(firstApp);

        const secondApp =
            await startInteractiveApp(env);

        await sendAndWait(
            secondApp,
            "A",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            secondApp,
            "Y",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "completed"
        );

        assert.equal(
            env.findPost(100).completedAt,
            originalCompletedAt
        );

        assert.equal(
            env.findPost(200).status,
            "completed"
        );

        assert.equal(
            env.findPost(300).status,
            "pending"
        );

        assert.equal(
            env.readPosts().length,
            3
        );

        await quitApplication(secondApp);
    }
);


test(
    "Permanently ignored posts remain excluded after restart",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200),
                createPost(300)
            ]
        );

        const firstApp =
            await startInteractiveApp(env);

        await sendAndWait(
            firstApp,
            "I",
            REASON_PROMPT
        );

        await sendAndWait(
            firstApp,
            "2",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            firstApp,
            "Y",
            COMMAND_PROMPT
        );

        await quitApplication(firstApp);

        const secondApp =
            await startInteractiveApp(env);

        await sendAndWait(
            secondApp,
            "A",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            secondApp,
            "Y",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "ignored"
        );

        assert.equal(
            env.findPost(200).status,
            "completed"
        );

        assert.equal(
            env.findPost(300).status,
            "pending"
        );

        await quitApplication(secondApp);
    }
);


test(
    "Q command shuts down cleanly and releases application lock",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        const lockFile = path.join(
            env.tempDir,
            "app.lock"
        );

        assert.ok(
            fs.existsSync(lockFile)
        );

        await quitApplication(app);

        assert.equal(
            fs.existsSync(lockFile),
            false
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        assert.equal(
            fs.existsSync(
                path.join(
                    env.tempDir,
                    "posts.json.tmp"
                )
            ),
            false
        );
    }
);


test(
    "Application restarts successfully after graceful shutdown",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const firstApp =
            await startInteractiveApp(env);

        await quitApplication(firstApp);

        const secondApp =
            await startInteractiveApp(env);

        assert.equal(
            env.readPosts().length,
            1
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(secondApp);

        assert.equal(
            fs.existsSync(
                path.join(
                    env.tempDir,
                    "app.lock"
                )
            ),
            false
        );
    }
);


test(
    "Application handles invalid commands safely",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [createPost(100)]
        );

        const app =
            await startInteractiveApp(env);

        const outputPosition =
            app.getOutput().length;

        await sendAndWait(
            app,
            "XYZ",
            COMMAND_PROMPT
        );

        const newOutput =
            app.getOutput().slice(
                outputPosition
            );

        assert.match(
            newOutput,
            /Invalid command/i
        );

        assert.equal(
            env.findPost(100).status,
            "pending"
        );

        await quitApplication(app);
    }
);


test(
    "Application accepts lowercase commands and surrounding whitespace",
    { timeout: TEST_TIMEOUT },

    async t => {
        const env =
            await createTestEnvironment(t);

        env.server.setFeed(
            "/feed1.xml",
            [
                createPost(100),
                createPost(200)
            ]
        );

        const app =
            await startInteractiveApp(env);

        await sendAndWait(
            app,
            "  a  ",
            CONFIRMATION_PROMPT
        );

        await sendAndWait(
            app,
            "  y  ",
            COMMAND_PROMPT
        );

        assert.equal(
            env.findPost(100).status,
            "completed"
        );

        await quitApplication(app);
    }
);


