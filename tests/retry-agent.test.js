
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    MockAgent,
    RetryAgent,
    fetch
} = require("undici");

test("RetryAgent recovers from HTTP 503", async () => {
    const mockAgent = new MockAgent();

    mockAgent.disableNetConnect();

    const pool = mockAgent.get(
        "https://example.com"
    );

    pool.intercept({
        path: "/download",
        method: "GET"
    }).reply(503, "Service unavailable");

    pool.intercept({
        path: "/download",
        method: "GET"
    }).reply(200, "Download successful");

    const retryAgent = new RetryAgent(mockAgent, {
        maxRetries: 2,
        minTimeout: 10,
        maxTimeout: 100,
        timeoutFactor: 2,
        methods: ["GET"],
        statusCodes: [500, 502, 503, 504],
        throwOnError: false
    });

    try {
        const response = await fetch(
            "https://example.com/download",
            {
                dispatcher: retryAgent
            }
        );

        assert.equal(response.status, 200);

        assert.equal(
            await response.text(),
            "Download successful"
        );

        mockAgent.assertNoPendingInterceptors();
    } finally {
        await retryAgent.close();
    }
});
