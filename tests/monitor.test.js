const test = require("node:test");

const assert = require("node:assert/strict");

const fs = require("node:fs");

const path = require("node:path");

const http = require("node:http");

const { setTimeout: sleep } = require("node:timers/promises");

const PROJECT_DIR = path.join(__dirname, "..");

function escapeXML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function createRSSPost(id, overrides = {}) {
  return {
    id,

    title: `Sample Post ${id}`,

    url: `https://example.com/topic/${id}-sample-post/`,

    pubDate: "Mon, 30 Nov 2026 10:00:00 GMT",

    links: [`https://cloudfam.io/file${id}`],

    ...overrides,
  };
}

function createRSSXML(posts = []) {
  const items = posts
    .map((post) => {
      const description = post.links
        .map((link) => {
          return `<a href="${escapeXML(link)}">${escapeXML(link)}</a>`;
        })
        .join("\n");

      return `
            <item>
                <title>${escapeXML(post.title)}</title>

                <link>${escapeXML(post.url)}</link>

                <pubDate>${escapeXML(post.pubDate)}</pubDate>

                <description>
                    <![CDATA[
                        ${description}
                    ]]>
                </description>
            </item>
        `;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0">
            <channel>
                <title>Local Test RSS Feed</title>

                <link>https://example.com/</link>

                <description>Test Feed</description>

                ${items}
            </channel>
        </rss>
    `;
}

async function createTestServer(t) {
  const routes = new Map();

  const requestCounts = new Map();

  const server = http.createServer((req, res) => {
    const route = req.url;

    requestCounts.set(
      route,

      (requestCounts.get(route) ?? 0) + 1,
    );

    const response = routes.get(route);

    if (!response) {
      res.writeHead(404);

      res.end("Not Found");

      return;
    }

    if (response.disconnect) {
      req.socket.destroy();

      return;
    }

    if (response.hang) {
      return;
    }

    res.writeHead(
      response.status ?? 200,

      {
        "Content-Type": "application/xml; charset=utf-8",
      }
    );

    res.end(response.body ?? "");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);

    server.listen(0, "127.0.0.1", resolve);
  });

  t.after(async () => {
    await new Promise((resolve) => {
      server.close(resolve);

      server.closeAllConnections();
    });
  });

  const port = server.address().port;

  const baseURL = `http://127.0.0.1:${port}`;

  function setFeed(route, posts) {
    routes.set(route, {
      status: 200,

      body: createRSSXML(posts),
    });
  }

  function setResponse(route, response) {
    routes.set(route, response);
  }

  function getRequestCount(route) {
    return requestCounts.get(route) ?? 0;
  }

  return {
    baseURL,

    setFeed,

    setResponse,

    getRequestCount,
  };
}

async function createTestEnvironment(t, feedRoutes = ["/feed1.xml"]) {
  const server = await createTestServer(t);

  const tempDir = fs.mkdtempSync(path.join(PROJECT_DIR, ".monitor-test-"));

  t.after(() => {
    fs.rmSync(tempDir, {
      recursive: true,

      force: true,
    });
  });

  fs.cpSync(
    path.join(PROJECT_DIR, "src"),

    path.join(tempDir, "src"),

    { recursive: true },
  );

  const originalConfig = JSON.parse(
    fs.readFileSync(
      path.join(PROJECT_DIR, "config.json"),

      "utf8",
    ),
  );

  const testConfig = {
    ...originalConfig,

    rssFeeds: feedRoutes.map((route) => server.baseURL + route),

    checkIntervalMinutes: 0.002,

    downloadDirectory: "./downloads",
  };

  fs.writeFileSync(
    path.join(tempDir, "config.json"),

    JSON.stringify(testConfig, null, 4),

    "utf8",
  );

  const storage = require(path.join(tempDir, "src", "storage.js"));

  const logger = require(path.join(tempDir, "src", "logger.js"));

  const processor = require(path.join(tempDir, "src", "feedProcessor.js"));

  const monitor = require(path.join(tempDir, "src", "monitor.js"));

  storage.initializeStorage();

  logger.initializeLogger();

  return {
    tempDir,

    server,

    storage,

    processor,

    monitor,

    config: testConfig,
  };
}

async function waitUntil(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await condition()) {
      return;
    }

    await sleep(20);
  }

  throw new Error("Timed out waiting for condition");
}

test("Process single RSS feed successfully", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const result = await processor.processFeed(server.baseURL + "/feed1.xml");

  assert.equal(result.fetchedCount, 1);

  assert.equal(result.processedCount, 1);

  assert.equal(result.newCount, 1);

  assert.equal(result.totalSaved, 1);

  assert.equal(storage.loadPosts().length, 1);
});

test("Process multiple posts from single feed", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [
    createRSSPost(100),
    createRSSPost(200),
    createRSSPost(300),
  ]);

  const result = await processor.processAllFeeds();

  assert.equal(result.newCount, 3);

  assert.equal(result.successfulFeeds, 1);

  assert.equal(storage.loadPosts().length, 3);
});

test("Extract and persist download links from RSS", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [
    createRSSPost(100, {
      links: [
        "https://cloudfam.io/file1",
        "https://cloudfam.io/file2",
        "https://upfiles.com/file1",
      ],
    }),
  ]);

  await processor.processAllFeeds();

  const post = storage.loadPosts()[0];

  assert.equal(post.allLinks.length, 3);

  assert.equal(post.links.cloudfam.length, 2);

  assert.equal(post.links.upfiles.length, 1);
});

test("Process empty RSS feed successfully", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", []);

  const result = await processor.processAllFeeds();

  assert.equal(result.successfulFeeds, 1);

  assert.equal(result.newCount, 0);

  assert.equal(storage.loadPosts().length, 0);
});

test("Repeated feed processing does not create duplicates", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100), createRSSPost(200)]);

  const first = await processor.processAllFeeds();

  const second = await processor.processAllFeeds();

  assert.equal(first.newCount, 2);

  assert.equal(second.newCount, 0);

  assert.equal(second.existingCount, 2);

  assert.equal(storage.loadPosts().length, 2);
});

test("Process multiple configured RSS feeds", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setFeed("/feed1.xml", [createRSSPost(100), createRSSPost(200)]);

  server.setFeed("/feed2.xml", [createRSSPost(300), createRSSPost(400)]);

  const result = await processor.processAllFeeds();

  assert.equal(result.successfulFeeds, 2);

  assert.equal(result.failedFeeds, 0);

  assert.equal(result.newCount, 4);

  assert.equal(storage.loadPosts().length, 4);
});

test("Prevent duplicate posts across RSS feeds", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setFeed("/feed1.xml", [createRSSPost(100), createRSSPost(200)]);

  server.setFeed("/feed2.xml", [createRSSPost(200), createRSSPost(300)]);

  const result = await processor.processAllFeeds();

  assert.equal(result.fetchedCount, 4);

  assert.equal(result.newCount, 3);

  assert.equal(result.existingCount, 1);

  assert.equal(storage.loadPosts().length, 3);
});

test("Merge additional links from overlapping feeds", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setFeed("/feed1.xml", [
    createRSSPost(100, {
      links: ["https://cloudfam.io/file1"],
    }),
  ]);

  server.setFeed("/feed2.xml", [
    createRSSPost(100, {
      links: ["https://upfiles.com/file1"],
    }),
  ]);

  await processor.processAllFeeds();

  const posts = storage.loadPosts();

  assert.equal(posts.length, 1);

  assert.equal(posts[0].allLinks.length, 2);
});

test("Keep same numeric post ID from different websites", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  server.setFeed("/feed2.xml", [
    createRSSPost(100, {
      url: "https://another.example/topic/100-test/",
    }),
  ]);

  const result = await processor.processAllFeeds();

  assert.equal(result.newCount, 2);

  assert.equal(storage.loadPosts().length, 2);
});

test("Handle configuration containing no RSS feeds", async (t) => {
  const { processor, storage } = await createTestEnvironment(t, []);

  const result = await processor.processAllFeeds();

  assert.equal(result.successfulFeeds, 0);

  assert.equal(result.failedFeeds, 0);

  assert.equal(result.totalSaved, 0);

  assert.equal(storage.loadPosts().length, 0);
});

test("Capture all 20 posts during initial RSS scan", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  const posts = Array.from(
    { length: 20 },

    (_, index) => createRSSPost(index + 1),
  );

  server.setFeed("/feed1.xml", posts);

  const result = await processor.processAllFeeds();

  assert.equal(result.newCount, 20);

  assert.equal(storage.loadPosts().length, 20);
});

test("Preserve old posts when RSS window moves forward", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed(
    "/feed1.xml",

    Array.from(
      { length: 20 },

      (_, index) => createRSSPost(index + 1),
    ),
  );

  await processor.processAllFeeds();

  server.setFeed(
    "/feed1.xml",

    Array.from(
      { length: 20 },

      (_, index) => createRSSPost(index + 6),
    ),
  );

  const result = await processor.processAllFeeds();

  assert.equal(result.newCount, 5);

  assert.equal(result.existingCount, 15);

  assert.equal(storage.loadPosts().length, 25);
});

test("Retain posts across 10 moving RSS snapshots", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  for (let check = 0; check < 10; check++) {
    const posts = Array.from(
      { length: 20 },

      (_, index) => createRSSPost(check * 5 + index + 1),
    );

    server.setFeed("/feed1.xml", posts);

    await processor.processAllFeeds();
  }

  const posts = storage.loadPosts();

  assert.equal(posts.length, 65);

  assert.equal(
    new Set(posts.map((post) => post.uniqueId)).size,

    65,
  );
});

test("Preserve completed posts after disappearing from RSS", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  await processor.processAllFeeds();

  const posts = storage.loadPosts();

  posts[0].status = "completed";

  storage.savePosts(posts);

  server.setFeed("/feed1.xml", [createRSSPost(200)]);

  await processor.processAllFeeds();

  const saved = storage.loadPosts();

  const completed = saved.find((post) => post.postId === "100");

  assert.equal(saved.length, 2);

  assert.equal(completed.status, "completed");
});

test("Handle HTTP 404 response", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 404,

    body: "Not Found",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);

  assert.equal(result.successfulFeeds, 0);

  assert.equal(storage.loadPosts().length, 0);
});

test("Handle HTTP 500 response", async (t) => {
  const { server, processor } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 500,

    body: "Internal Server Error",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);
});

test("Handle unexpected network disconnection", async (t) => {
  const { server, processor } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    disconnect: true,
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);
});

test("Reject HTML instead of RSS XML", async (t) => {
  const { server, processor } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "<html><body>Login required</body></html>",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);
});

test("Reject empty HTTP response", async (t) => {
  const { server, processor } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);
});

test("Continue processing other feeds when one fails", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setResponse("/feed1.xml", {
    status: 500,

    body: "Server Error",
  });

  server.setFeed("/feed2.xml", [createRSSPost(100), createRSSPost(200)]);

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);

  assert.equal(result.successfulFeeds, 1);

  assert.equal(result.newCount, 2);

  assert.equal(storage.loadPosts().length, 2);
});

test("Preserve saved posts during RSS failure", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  await processor.processAllFeeds();

  const before = storage.loadPosts();

  server.setResponse("/feed1.xml", {
    status: 503,

    body: "Service Unavailable",
  });

  await processor.processAllFeeds();

  assert.deepEqual(
    storage.loadPosts(),

    before,
  );
});

test("Recover after failed RSS feed becomes available", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 500,
  });

  const first = await processor.processAllFeeds();

  assert.equal(first.failedFeeds, 1);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const second = await processor.processAllFeeds();

  assert.equal(second.successfulFeeds, 1);

  assert.equal(second.newCount, 1);

  assert.equal(storage.loadPosts().length, 1);
});

test("Skip invalid post while preserving valid posts", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [
    createRSSPost(100),

    createRSSPost(200, {
      url: "invalid-url",
    }),

    createRSSPost(300),
  ]);

  const result = await processor.processAllFeeds();

  assert.equal(result.fetchedCount, 3);

  assert.equal(result.processedCount, 2);

  assert.equal(result.failedItems, 1);

  assert.equal(storage.loadPosts().length, 2);
});

test("Reactivate ignored post through new RSS links", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  await processor.processAllFeeds();

  const posts = storage.loadPosts();

  posts[0].status = "ignored";

  posts[0].ignoreReason = "dead-links";

  posts[0].ignoredAt = new Date().toISOString();

  storage.savePosts(posts);

  server.setFeed("/feed1.xml", [
    createRSSPost(100, {
      links: ["https://cloudfam.io/replacement"],
    }),
  ]);

  const result = await processor.processAllFeeds();

  assert.equal(result.reactivatedCount, 1);

  const saved = storage.loadPosts()[0];

  assert.equal(saved.status, "pending");

  assert.equal(saved.ignoreReason, null);

  assert.equal(saved.allLinks.length, 2);
});

test("Completed post stays completed after RSS link update", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  await processor.processAllFeeds();

  const posts = storage.loadPosts();

  posts[0].status = "completed";

  storage.savePosts(posts);

  server.setFeed("/feed1.xml", [
    createRSSPost(100, {
      links: ["https://cloudfam.io/replacement"],
    }),
  ]);

  const result = await processor.processAllFeeds();

  assert.equal(result.reactivatedCount, 0);

  assert.equal(
    storage.loadPosts()[0].status,

    "completed",
  );
});

test("Monitor automatically performs repeated RSS checks", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const task = monitor.startMonitoring();

  try {
    await waitUntil(() => {
      return server.getRequestCount("/feed1.xml") >= 3;
    });
  } finally {
    monitor.stopMonitoring();

    await task;
  }

  assert.ok(server.getRequestCount("/feed1.xml") >= 3);

  assert.equal(storage.loadPosts().length, 1);
});

test("Monitor automatically discovers newly published posts", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const task = monitor.startMonitoring();

  try {
    await waitUntil(() => {
      return storage.loadPosts().length === 1;
    });

    server.setFeed("/feed1.xml", [createRSSPost(100), createRSSPost(200)]);

    await waitUntil(() => {
      return storage.loadPosts().length === 2;
    });
  } finally {
    monitor.stopMonitoring();

    await task;
  }

  assert.equal(storage.loadPosts().length, 2);
});

test("Monitor continues after temporary RSS failure", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 503,
  });

  const task = monitor.startMonitoring();

  try {
    await waitUntil(() => {
      return server.getRequestCount("/feed1.xml") >= 2;
    });

    server.setFeed("/feed1.xml", [createRSSPost(100)]);

    await waitUntil(() => {
      return storage.loadPosts().length === 1;
    });
  } finally {
    monitor.stopMonitoring();

    await task;
  }

  assert.equal(storage.loadPosts().length, 1);
});

test("Stopping monitor prevents further RSS requests", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const task = monitor.startMonitoring();

  try {
    await waitUntil(() => {
      return storage.loadPosts().length === 1;
    });
  } finally {
    monitor.stopMonitoring();

    await task;
  }

  const before = server.getRequestCount("/feed1.xml");

  await sleep(350);

  const after = server.getRequestCount("/feed1.xml");

  assert.equal(before, after);
});

test("Monitor can restart after being stopped", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const firstTask = monitor.startMonitoring();

  try {
    await waitUntil(() => {
      return storage.loadPosts().length === 1;
    });
  } finally {
    monitor.stopMonitoring();

    await firstTask;
  }

  server.setFeed("/feed1.xml", [createRSSPost(100), createRSSPost(200)]);

  const secondTask = monitor.startMonitoring();

  try {
    await waitUntil(() => {
      return storage.loadPosts().length === 2;
    });
  } finally {
    monitor.stopMonitoring();

    await secondTask;
  }

  assert.equal(storage.loadPosts().length, 2);
});

test("Initial scan callback runs after all feeds are processed", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  server.setFeed("/feed2.xml", [createRSSPost(200)]);

  let callbackCount = 0;

  let savedCountAtCallback = 0;

  const task = monitor.startMonitoring(() => {
    callbackCount++;

    savedCountAtCallback = storage.loadPosts().length;
  });

  try {
    await waitUntil(() => {
      return callbackCount === 1;
    });

    assert.equal(savedCountAtCallback, 2);

    assert.equal(server.getRequestCount("/feed1.xml"), 1);

    assert.equal(server.getRequestCount("/feed2.xml"), 1);
  } finally {
    monitor.stopMonitoring();

    await task;
  }
});

test("Initial scan callback executes only once per monitoring session", async (t) => {
  const { server, monitor } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  let callbackCount = 0;

  const task = monitor.startMonitoring(() => {
    callbackCount++;
  });

  try {
    await waitUntil(() => {
      return server.getRequestCount("/feed1.xml") >= 3;
    });
  } finally {
    monitor.stopMonitoring();

    await task;
  }

  assert.equal(callbackCount, 1);
});

test("Initial scan callback executes when one feed fails", async (t) => {
  const { server, monitor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setResponse("/feed1.xml", {
    status: 500,
  });

  server.setFeed("/feed2.xml", [createRSSPost(200)]);

  let initialScanCompleted = false;

  const task = monitor.startMonitoring(() => {
    initialScanCompleted = true;
  });

  try {
    await waitUntil(() => {
      return initialScanCompleted;
    });

    const posts = storage.loadPosts();

    assert.equal(posts.length, 1);

    assert.equal(posts[0].postId, "200");
  } finally {
    monitor.stopMonitoring();

    await task;
  }
});

test("Reject malformed RSS without modifying storage", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  await processor.processAllFeeds();

  const before = storage.loadPosts();

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "<rss><channel><item></rss>",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);

  assert.equal(result.successfulFeeds, 0);

  assert.deepEqual(storage.loadPosts(), before);
});

test("Continue processing valid feed after malformed XML", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t, [
    "/feed1.xml",
    "/feed2.xml",
  ]);

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "<rss><channel>",
  });

  server.setFeed("/feed2.xml", [createRSSPost(200)]);

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);

  assert.equal(result.successfulFeeds, 1);

  assert.equal(storage.loadPosts().length, 1);

  assert.equal(storage.loadPosts()[0].postId, "200");
});

test("Recover when malformed RSS becomes valid", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "<rss><channel>",
  });

  const first = await processor.processAllFeeds();

  assert.equal(first.failedFeeds, 1);

  server.setFeed("/feed1.xml", [createRSSPost(100)]);

  const second = await processor.processAllFeeds();

  assert.equal(second.successfulFeeds, 1);

  assert.equal(second.newCount, 1);

  assert.equal(storage.loadPosts().length, 1);
});

test("Reject RSS channel containing only text", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "<rss><channel>Invalid channel</channel></rss>",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);

  assert.equal(storage.loadPosts().length, 0);
});

test("Reject valid XML without RSS channel", async (t) => {
  const { server, processor, storage } = await createTestEnvironment(t);

  server.setResponse("/feed1.xml", {
    status: 200,

    body: "<root><message>Hello</message></root>",
  });

  const result = await processor.processAllFeeds();

  assert.equal(result.failedFeeds, 1);

  assert.equal(storage.loadPosts().length, 0);
});


test("Cancel active RSS HTTP request", async t => {
    const {
        server,
        processor,
        storage
    } = await createTestEnvironment(t);

    server.setResponse("/feed1.xml", {
        hang: true
    });

    const controller =
        new AbortController();

    const task = processor.processFeed(
        server.baseURL + "/feed1.xml",
        controller.signal
    );

    const rejected = assert.rejects(
        task,
        { name: "AbortError" }
    );

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed1.xml"
            ) >= 1;
        });

    } finally {
        controller.abort();

        await rejected;
    }

    assert.equal(
        storage.loadPosts().length,
        0
    );
});


test("Do not fetch RSS when signal is already aborted", async t => {
    const {
        server,
        processor
    } = await createTestEnvironment(t);

    server.setFeed("/feed1.xml", [
        createRSSPost(100)
    ]);

    const controller =
        new AbortController();

    controller.abort();

    await assert.rejects(
        processor.processFeed(
            server.baseURL + "/feed1.xml",
            controller.signal
        ),
        { name: "AbortError" }
    );

    assert.equal(
        server.getRequestCount("/feed1.xml"),
        0
    );
});


test("Stop monitor during active HTTP request", {
    timeout: 10000
}, async t => {
    const {
        server,
        monitor
    } = await createTestEnvironment(t);

    server.setResponse("/feed1.xml", {
        hang: true
    });

    const task = monitor.startMonitoring();

    let elapsed;

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed1.xml"
            ) >= 1;
        });

    } finally {
        const startedAt = performance.now();

        monitor.stopMonitoring();

        await task;

        elapsed =
            performance.now() - startedAt;
    }

    console.log(
        "Monitor shutdown time:",
        elapsed.toFixed(2),
        "ms"
    );

    assert.ok(
        elapsed < 2000,
        "Monitor shutdown took too long"
    );
});


test("Cancellation prevents processing remaining RSS feeds", async t => {
    const {
        server,
        monitor,
        storage
    } = await createTestEnvironment(t, [
        "/feed1.xml",
        "/feed2.xml",
        "/feed3.xml"
    ]);

    server.setResponse("/feed1.xml", {
        hang: true
    });

    server.setFeed("/feed2.xml", [
        createRSSPost(200)
    ]);

    server.setFeed("/feed3.xml", [
        createRSSPost(300)
    ]);

    const task = monitor.startMonitoring();

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed1.xml"
            ) >= 1;
        });

    } finally {
        monitor.stopMonitoring();

        await task;
    }

    assert.equal(
        server.getRequestCount("/feed2.xml"),
        0
    );

    assert.equal(
        server.getRequestCount("/feed3.xml"),
        0
    );

    assert.equal(
        storage.loadPosts().length,
        0
    );
});


test("Preserve successfully saved posts during cancellation", async t => {
    const {
        server,
        monitor,
        storage
    } = await createTestEnvironment(t, [
        "/feed1.xml",
        "/feed2.xml"
    ]);

    server.setFeed("/feed1.xml", [
        createRSSPost(100),
        createRSSPost(200)
    ]);

    server.setResponse("/feed2.xml", {
        hang: true
    });

    const task = monitor.startMonitoring();

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed2.xml"
            ) >= 1;
        });

    } finally {
        monitor.stopMonitoring();

        await task;
    }

    const posts = storage.loadPosts();

    assert.equal(posts.length, 2);

    assert.deepEqual(
        posts.map(post => post.postId).sort(),
        ["100", "200"]
    );
});


test("Cancelled initial scan does not execute completion callback", async t => {
    const {
        server,
        monitor
    } = await createTestEnvironment(t);

    server.setResponse("/feed1.xml", {
        hang: true
    });

    let callbackCount = 0;

    const task = monitor.startMonitoring(() => {
        callbackCount++;
    });

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed1.xml"
            ) >= 1;
        });

    } finally {
        monitor.stopMonitoring();

        await task;
    }

    assert.equal(callbackCount, 0);
});


test("Restart monitoring after cancelling HTTP request", async t => {
    const {
        server,
        monitor,
        storage
    } = await createTestEnvironment(t);

    server.setResponse("/feed1.xml", {
        hang: true
    });

    const firstTask =
        monitor.startMonitoring();

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed1.xml"
            ) >= 1;
        });

    } finally {
        monitor.stopMonitoring();

        await firstTask;
    }

    server.setFeed("/feed1.xml", [
        createRSSPost(100)
    ]);

    const secondTask =
        monitor.startMonitoring();

    try {
        await waitUntil(() => {
            return storage.loadPosts().length === 1;
        });

    } finally {
        monitor.stopMonitoring();

        await secondTask;
    }

    assert.equal(
        storage.loadPosts().length,
        1
    );
});


test("Repeated monitor stop requests are safe", async t => {
    const {
        server,
        monitor
    } = await createTestEnvironment(t);

    server.setResponse("/feed1.xml", {
        hang: true
    });

    const task = monitor.startMonitoring();

    try {
        await waitUntil(() => {
            return server.getRequestCount(
                "/feed1.xml"
            ) >= 1;
        });

        monitor.stopMonitoring();

        monitor.stopMonitoring();

        monitor.stopMonitoring();

    } finally {
        monitor.stopMonitoring();

        await task;
    }

    assert.doesNotThrow(() => {
        monitor.stopMonitoring();
    });
});
