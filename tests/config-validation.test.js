
const test = require("node:test");

const assert = require("node:assert/strict");

const {
    validateConfig,
    assertValidConfig
} = require("../src/configValidator.js");


// =====================================
// TEST CONFIGURATION
// =====================================

function createConfig(overrides = {}) {
    return {
        rssFeeds: [
            "https://example.com/feed.xml"
        ],

        preferredHost: "cloudfam",

        supportedHosts: {
            cloudfam: ["cloudfam.io"],
            upfiles: ["upfiles.com"]
        },

        checkIntervalMinutes: 5,

        downloadDirectory: "./downloads",

        processingOrder: "oldest",

        emptyQueueBehavior: "wait",

        skippedPostsBehavior: "skip-session",

        ...overrides
    };
}


function assertInvalid(overrides, pattern) {
    const errors = validateConfig(
        createConfig(overrides)
    );

    assert.ok(
        errors.length > 0
    );

    assert.match(
        errors.join("\n"),
        pattern
    );
}


// =====================================
// VALID CONFIGURATIONS
// =====================================

test("Accept valid configuration", () => {
    assert.deepEqual(
        validateConfig(createConfig()),
        []
    );
});


test("Accept multiple RSS feeds", () => {
    assert.deepEqual(
        validateConfig(
            createConfig({
                rssFeeds: [
                    "https://example.com/feed1.xml",
                    "https://example.com/feed2.xml"
                ]
            })
        ),
        []
    );
});


test("Accept empty RSS feed array", () => {
    assert.deepEqual(
        validateConfig(
            createConfig({
                rssFeeds: []
            })
        ),
        []
    );
});


test("Accept local HTTP RSS server", () => {
    assert.deepEqual(
        validateConfig(
            createConfig({
                rssFeeds: [
                    "http://127.0.0.1:3000/rss"
                ]
            })
        ),
        []
    );
});


test("Accept fractional polling interval", () => {
    assert.deepEqual(
        validateConfig(
            createConfig({
                checkIntervalMinutes: 0.01
            })
        ),
        []
    );
});


test("Accept absolute Windows download path", () => {
    assert.deepEqual(
        validateConfig(
            createConfig({
                downloadDirectory:
                    "F:\\RSS Downloads"
            })
        ),
        []
    );
});


test("Accept multiple domains for same host", () => {
    assert.deepEqual(
        validateConfig(
            createConfig({
                supportedHosts: {
                    cloudfam: [
                        "cloudfam.io",
                        "cloudfam.com"
                    ]
                }
            })
        ),
        []
    );
});


// =====================================
// INVALID CONFIGURATION OBJECTS
// =====================================

for (const value of [
    null,
    undefined,
    [],
    "config",
    123
]) {
    test(
        `Reject invalid configuration object: ${String(value)}`,
        () => {
            assert.ok(
                validateConfig(value).length > 0
            );
        }
    );
}


// =====================================
// RSS FEED VALIDATION
// =====================================

test("Reject RSS feeds that are not an array", () => {
    assertInvalid(
        {
            rssFeeds:
                "https://example.com/feed.xml"
        },
        /rssFeeds/
    );
});


for (const value of [
    "",
    "invalid-url",
    "ftp://example.com/feed.xml",
    "example.com/feed.xml",
    123,
    null
]) {
    test(
        `Reject invalid RSS URL: ${String(value)}`,
        () => {
            assertInvalid(
                { rssFeeds: [value] },
                /rssFeeds/
            );
        }
    );
}


test("Reject duplicate RSS URLs", () => {
    assertInvalid(
        {
            rssFeeds: [
                "https://example.com/feed.xml",
                "https://example.com/feed.xml"
            ]
        },
        /duplicate RSS URL/
    );
});


test("Reject normalized duplicate RSS URLs", () => {
    assertInvalid(
        {
            rssFeeds: [
                "https://example.com",
                "https://example.com/"
            ]
        },
        /duplicate RSS URL/
    );
});


// =====================================
// SUPPORTED HOST VALIDATION
// =====================================

test("Reject empty supported hosts", () => {
    assertInvalid(
        { supportedHosts: {} },
        /supportedHosts/
    );
});


test("Reject supported hosts array", () => {
    assertInvalid(
        { supportedHosts: [] },
        /supportedHosts/
    );
});


test("Reject invalid host alias", () => {
    assertInvalid(
        {
            supportedHosts: {
                cloudfam: ["cloudfam.io"],
                "invalid host": ["example.com"]
            }
        },
        /Invalid supported host name/
    );
});


test("Reject empty domain array", () => {
    assertInvalid(
        {
            supportedHosts: {
                cloudfam: []
            }
        },
        /domain array/
    );
});


test("Reject domain string instead of array", () => {
    assertInvalid(
        {
            supportedHosts: {
                cloudfam: "cloudfam.io"
            }
        },
        /domain array/
    );
});


for (const domain of [
    "",
    "https://cloudfam.io",
    "cloudfam.io/download",
    "*.cloudfam.io",
    "cloudfam.io:8080",
    "-cloudfam.io"
]) {
    test(
        `Reject invalid supported domain: ${domain}`,
        () => {
            assertInvalid(
                {
                    supportedHosts: {
                        cloudfam: [domain]
                    }
                },
                /Invalid domain/
            );
        }
    );
}


test("Reject duplicate domains across hosts", () => {
    assertInvalid(
        {
            supportedHosts: {
                cloudfam: ["cloudfam.io"],
                another: ["cloudfam.io"]
            }
        },
        /Duplicate supported domain/
    );
});


test("Reject case-insensitive duplicate domains", () => {
    assertInvalid(
        {
            supportedHosts: {
                cloudfam: [
                    "cloudfam.io",
                    "CLOUDFAM.IO"
                ]
            }
        },
        /Duplicate supported domain/
    );
});


test("Reject overlapping domains across different hosts", () => {
    assertInvalid(
        {
            supportedHosts: {
                cloudfam: ["cloudfam.io"],
                another: ["files.cloudfam.io"]
            }
        },
        /Overlapping domains/
    );
});


// =====================================
// PREFERRED HOST VALIDATION
// =====================================

test("Reject missing preferred host", () => {
    assertInvalid(
        { preferredHost: undefined },
        /preferredHost/
    );
});


test("Reject empty preferred host", () => {
    assertInvalid(
        { preferredHost: "" },
        /preferredHost/
    );
});


test("Reject unregistered preferred host", () => {
    assertInvalid(
        { preferredHost: "unknown" },
        /preferredHost/
    );
});


// =====================================
// POLLING INTERVAL VALIDATION
// =====================================

for (const interval of [
    0,
    -5,
    "5",
    null,
    undefined,
    Infinity,
    NaN,
    100000,
    0.00000001
]) {
    test(
        `Reject invalid checking interval: ${String(interval)}`,
        () => {
            assertInvalid(
                {
                    checkIntervalMinutes:
                        interval
                },
                /checkIntervalMinutes/
            );
        }
    );
}


// =====================================
// DOWNLOAD DIRECTORY VALIDATION
// =====================================

for (const directory of [
    "",
    "   ",
    null,
    123,
    "invalid\0path"
]) {
    test(
        `Reject invalid download directory: ${String(directory)}`,
        () => {
            assertInvalid(
                {
                    downloadDirectory:
                        directory
                },
                /downloadDirectory/
            );
        }
    );
}


// =====================================
// QUEUE CONFIGURATION
// =====================================

test("Reject unsupported processing order", () => {
    assertInvalid(
        { processingOrder: "newest" },
        /processingOrder/
    );
});


test("Reject unsupported empty queue behavior", () => {
    assertInvalid(
        { emptyQueueBehavior: "exit" },
        /emptyQueueBehavior/
    );
});


test("Reject unsupported skipped posts behavior", () => {
    assertInvalid(
        { skippedPostsBehavior: "permanent" },
        /skippedPostsBehavior/
    );
});


// =====================================
// ERROR HANDLING
// =====================================

test("Report multiple configuration errors together", () => {
    const config = createConfig({
        rssFeeds: null,
        preferredHost: "unknown",
        checkIntervalMinutes: -5,
        downloadDirectory: "",
        processingOrder: "newest"
    });

    const errors = validateConfig(config);

    assert.equal(
        errors.length,
        5
    );
});


test("Assertion accepts valid configuration", () => {
    assert.doesNotThrow(
        () => assertValidConfig(
            createConfig()
        )
    );
});


test("Assertion throws descriptive configuration error", () => {
    assert.throws(
        () => assertValidConfig(
            createConfig({
                checkIntervalMinutes: 0
            })
        ),
        /Invalid application configuration/
    );
});


test("Validation does not modify configuration", () => {
    const config = createConfig();

    const original =
        JSON.stringify(config);

    validateConfig(config);

    assert.equal(
        JSON.stringify(config),
        original
    );
});
