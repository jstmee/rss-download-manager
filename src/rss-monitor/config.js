const DEFAULTS = Object.freeze({
    pollIntervalMs: 10000,

    fetchTimeoutMs: 30000,

    maxConcurrentFeeds: 3,

    maxPostsPerFeed: 20,

    maxResponseBytes: 5 * 1024 * 1024
});


function readInteger(
    env,
    name,
    defaultValue,
    min,
    max
) {
    const raw = env[name];

    if (raw === undefined) {
        return defaultValue;
    }

    if (!/^\d+$/.test(raw)) {
        throw new Error(
            `${name} must be an integer.`
        );
    }

    const value = Number(raw);

    if (
        !Number.isSafeInteger(value) ||
        value < min ||
        value > max
    ) {
        throw new Error(
            `${name} must be between ${min} and ${max}.`
        );
    }

    return value;
}


function loadMonitorConfig(
    env = process.env
) {
    return Object.freeze({
        pollIntervalMs: readInteger(
            env,
            "RSS_POLL_INTERVAL_MS",
            DEFAULTS.pollIntervalMs,
            1000,
            60000
        ),

        fetchTimeoutMs: readInteger(
            env,
            "RSS_FETCH_TIMEOUT_MS",
            DEFAULTS.fetchTimeoutMs,
            1000,
            120000
        ),

        maxConcurrentFeeds: readInteger(
            env,
            "RSS_MAX_CONCURRENT_FEEDS",
            DEFAULTS.maxConcurrentFeeds,
            1,
            20
        ),

        maxPostsPerFeed: readInteger(
            env,
            "RSS_MAX_POSTS_PER_FEED",
            DEFAULTS.maxPostsPerFeed,
            1,
            1000
        ),

        maxResponseBytes: readInteger(
            env,
            "RSS_MAX_RESPONSE_BYTES",
            DEFAULTS.maxResponseBytes,
            1024,
            50 * 1024 * 1024
        )
    });
}


module.exports = {
    DEFAULTS,
    loadMonitorConfig
};