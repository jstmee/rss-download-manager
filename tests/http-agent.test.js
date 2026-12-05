
const test = require("node:test");
const assert = require("node:assert/strict");

const { RetryAgent } = require("undici");

const {
    createHttpAgent
} = require("../src/downloader/httpAgent");

test("Create a retry-enabled HTTP agent", async () => {
    const agent = createHttpAgent();

    try {
        assert.ok(agent instanceof RetryAgent);
    } finally {
        await agent.close();
    }
});

test("Create independent HTTP agents", async () => {
    const first = createHttpAgent();
    const second = createHttpAgent();

    try {
        assert.notEqual(first, second);
    } finally {
        await Promise.all([
            first.close(),
            second.close()
        ]);
    }
});
