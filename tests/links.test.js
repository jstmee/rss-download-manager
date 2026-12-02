
const test = require("node:test");

const assert = require("node:assert/strict");

const {
    getURLHostname,
    getHostName,
    extractAllLinks,
    extractDownloadLinks,
    classifyLinks,
    groupLinksByHost,
    getPostAllLinks,
    getOrderedHosts
} = require("../src/links.js");

const config = require("../config.json");


test("Extract hostname from valid URL", () => {
    assert.equal(
        getURLHostname("https://cloudfam.io/file1"),
        "cloudfam.io"
    );
});


test("Reject invalid URLs", () => {
    assert.equal(
        getURLHostname("invalid-url"),
        null
    );
});


test("Reject non-HTTP protocols", () => {
    assert.equal(
        getURLHostname("ftp://example.com/file1"),
        null
    );
});


test("Recognize supported hosting services", () => {
    assert.equal(
        getHostName("https://cloudfam.io/file1"),
        "cloudfam"
    );

    assert.equal(
        getHostName("https://upfiles.com/file1"),
        "upfiles"
    );
});


test("Recognize valid subdomains", () => {
    assert.equal(
        getHostName("https://cdn.cloudfam.io/file1"),
        "cloudfam"
    );
});


test("Reject misleading hostnames", () => {
    assert.equal(
        getHostName(
            "https://cloudfam.io.example.com/file1"
        ),
        null
    );

    assert.equal(
        getHostName(
            "https://fakecloudfam.io/file1"
        ),
        null
    );
});


test("Unknown hosting service returns null", () => {
    assert.equal(
        getHostName("https://unknown.example/file1"),
        null
    );
});


test("Extract supported and unknown links", () => {
    const description = `
        <a href="https://cloudfam.io/file1">A</a>
        <a href="https://unknown.example/file2">B</a>
    `;

    const links = extractAllLinks(description);

    assert.deepEqual(links, [
        "https://cloudfam.io/file1",
        "https://unknown.example/file2"
    ]);
});


test("Remove duplicate links", () => {
    const description = `
        <a href="https://cloudfam.io/file1">A</a>
        <a href="https://cloudfam.io/file1">B</a>
        <a href="https://cloudfam.io/file2">C</a>
    `;

    const links = extractAllLinks(description);

    assert.deepEqual(links, [
        "https://cloudfam.io/file1",
        "https://cloudfam.io/file2"
    ]);
});


test("Ignore invalid and relative links", () => {
    const description = `
        <a href="/relative/path">A</a>
        <a href="javascript:void(0)">B</a>
        <a href="mailto:test@example.com">C</a>
        <a href="https://cloudfam.io/file1">D</a>
    `;

    const links = extractAllLinks(description);

    assert.deepEqual(links, [
        "https://cloudfam.io/file1"
    ]);
});


test("Handle empty descriptions", () => {
    assert.deepEqual(extractAllLinks(""), []);

    assert.deepEqual(extractAllLinks(null), []);

    assert.deepEqual(extractAllLinks(undefined), []);
});


test("Extract only supported download links", () => {
    const description = `
        <a href="https://cloudfam.io/file1">A</a>
        <a href="https://unknown.example/file2">B</a>
    `;

    const links = extractDownloadLinks(description);

    assert.deepEqual(links, [
        "https://cloudfam.io/file1"
    ]);
});


test("Classify supported and unknown links", () => {
    const result = classifyLinks([
        "https://cloudfam.io/file1",
        "https://cloudfam.io/file2",
        "https://upfiles.com/file1",
        "https://unknown.example/file1"
    ]);

    assert.deepEqual(
        result.supported.cloudfam,
        [
            "https://cloudfam.io/file1",
            "https://cloudfam.io/file2"
        ]
    );

    assert.deepEqual(
        result.supported.upfiles,
        [
            "https://upfiles.com/file1"
        ]
    );

    assert.deepEqual(
        result.unknown["unknown.example"],
        [
            "https://unknown.example/file1"
        ]
    );
});


test("Group multiple parts under the same host", () => {
    const grouped = groupLinksByHost([
        "https://cloudfam.io/part1",
        "https://cloudfam.io/part2",
        "https://cloudfam.io/part3"
    ]);

    assert.equal(
        grouped.cloudfam.length,
        3
    );

    assert.equal(
        Object.keys(grouped).length,
        1
    );
});


test("Recover links from older post records", () => {
    const post = {
        links: {
            cloudfam: [
                "https://cloudfam.io/file1"
            ]
        },

        description: `
            <a href="https://unknown.example/file2">
                Download
            </a>
        `
    };

    const links = getPostAllLinks(post);

    assert.deepEqual(links, [
        "https://cloudfam.io/file1",
        "https://unknown.example/file2"
    ]);
});


test("Combine all link sources without duplicates", () => {
    const post = {
        allLinks: [
            "https://cloudfam.io/file1"
        ],

        links: {
            cloudfam: [
                "https://cloudfam.io/file1",
                "https://cloudfam.io/file2"
            ]
        },

        description: `
            <a href="https://cloudfam.io/file2">A</a>
            <a href="https://unknown.example/file3">B</a>
        `
    };

    const links = getPostAllLinks(post);

    assert.deepEqual(links, [
        "https://cloudfam.io/file1",
        "https://cloudfam.io/file2",
        "https://unknown.example/file3"
    ]);
});


test("Preferred host appears first", () => {
    const preferred = config.preferredHost;

    const grouped = {
        "test-host": [],
        [preferred]: []
    };

    const ordered = getOrderedHosts(grouped);

    assert.equal(ordered[0], preferred);
});


test("Handle missing preferred host", () => {
    const grouped = {
        "test-host-one": [],
        "test-host-two": []
    };

    const ordered = getOrderedHosts(grouped);

    assert.deepEqual(ordered, [
        "test-host-one",
        "test-host-two"
    ]);
});
