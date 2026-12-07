
const { Agent, RetryAgent } = require("undici");

const { createPublicLookup } = require("./publicDownloadUrl");

function createHttpAgent({ publicOnly = false } = {}) {
    const agent = new Agent({
        connectTimeout: 30_000,
        ...(publicOnly ? { connect: { lookup: createPublicLookup(), family: 4, autoSelectFamily: false } } : {}),
        headersTimeout: 60_000,
        bodyTimeout: 60_000
    });

    return new RetryAgent(agent, {
        maxRetries: 2,
        minTimeout: 2_000,
        maxTimeout: 30_000,
        timeoutFactor: 2,
        methods: ["GET"],
        statusCodes: [500, 502, 503, 504],
        retryAfter: true,
        throwOnError: false
    });
}

module.exports = {
    createHttpAgent
};
