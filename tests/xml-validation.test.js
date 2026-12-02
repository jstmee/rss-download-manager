
const test = require("node:test");

const assert = require("node:assert/strict");

const {
    validateXML,
    parseRSS
} = require("../src/rss.js");


// =====================================
// VALID XML TESTS
// =====================================

test("Accept valid XML", () => {
    const xml = "<root>Hello</root>";

    assert.equal(
        validateXML(xml),
        true
    );
});


test("Accept valid RSS XML", () => {
    const xml = `
        <rss version="2.0">
            <channel>
                <title>Test Feed</title>
                <item>
                    <title>Sample Post</title>
                </item>
            </channel>
        </rss>
    `;

    assert.equal(
        validateXML(xml),
        true
    );
});


test("Accept XML declaration", () => {
    const xml =
        '<?xml version="1.0" encoding="UTF-8"?>' +
        "<root>Hello</root>";

    assert.equal(
        validateXML(xml),
        true
    );
});


test("Accept Unicode XML content", () => {
    const xml =
        "<root>हिन्दी 中文 日本語 😀</root>";

    assert.equal(
        validateXML(xml),
        true
    );
});


test("Accept HTML inside CDATA", () => {
    const xml = `
        <description>
            <![CDATA[
                <p>Hello & World</p>
                <a href="https://example.com/file">
                    Download
                </a>
            ]]>
        </description>
    `;

    assert.equal(
        validateXML(xml),
        true
    );
});


test("Accept correctly escaped XML entities", () => {
    const xml = `
        <root>
            Hello &amp; World
            &lt;example&gt;
        </root>
    `;

    assert.equal(
        validateXML(xml),
        true
    );
});


// =====================================
// INVALID INPUT TESTS
// =====================================

for (const value of [
    null,
    undefined,
    123,
    {},
    []
]) {
    test(
        `Reject non-string input: ${String(value)}`,
        () => {
            assert.throws(
                () => validateXML(value),

                /XML response must be a string/
            );
        }
    );
}


test("Reject empty XML string", () => {
    assert.throws(
        () => validateXML(""),

        /Empty XML response/
    );
});


test("Reject whitespace-only XML string", () => {
    assert.throws(
        () => validateXML("   \n\t   "),

        /Empty XML response/
    );
});


// =====================================
// MALFORMED XML TESTS
// =====================================

test("Reject XML with missing closing tag", () => {
    const xml = "<root>Hello";

    assert.throws(
        () => validateXML(xml),

        /Invalid XML/
    );
});


test("Reject mismatched XML tags", () => {
    const xml = "<root>Hello</wrong>";

    assert.throws(
        () => validateXML(xml),

        /Invalid XML/
    );
});


test("Reject incorrectly nested XML tags", () => {
    const xml = "<a><b></a></b>";

    assert.throws(
        () => validateXML(xml),

        /Invalid XML/
    );
});


test("Reject truncated RSS document", () => {
    const xml = `
        <rss>
            <channel>
                <item>
                    <title>Sample Post</title>
    `;

    assert.throws(
        () => validateXML(xml),

        /Invalid XML/
    );
});


test("Reject malformed XML attributes", () => {
    const xml = '<root name="example></root>';

    assert.throws(
        () => validateXML(xml),

        /Invalid XML/
    );
});


test("Reject unclosed CDATA section", () => {
    const xml =
        "<root><![CDATA[Hello</root>";

    assert.throws(
        () => validateXML(xml),

        /Invalid XML/
    );
});


test("Reject plain text response", () => {
    assert.throws(
        () => validateXML("Service unavailable"),

        /Invalid XML/
    );
});


test("Reject JSON response", () => {
    const json = JSON.stringify({
        error: "Access denied"
    });

    assert.throws(
        () => validateXML(json),

        /Invalid XML/
    );
});


// =====================================
// PARSER INTEGRATION TESTS
// =====================================

test("Parser rejects malformed XML before parsing", () => {
    const xml = "<rss><channel></rss>";

    assert.throws(
        () => parseRSS(xml),

        /Invalid XML/
    );
});


test("Parser preserves single RSS item as array", () => {
    const xml = `
        <rss>
            <channel>
                <item>
                    <title>Sample Post</title>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    assert.equal(
        Array.isArray(result.rss.channel.item),
        true
    );

    assert.equal(
        result.rss.channel.item.length,
        1
    );
});


test("Parser preserves numeric text as string", () => {
    const xml = `
        <rss>
            <channel>
                <item>
                    <title>12345</title>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    assert.equal(
        result.rss.channel.item[0].title,
        "12345"
    );
});


test("Parser preserves multiple RSS items", () => {
    const xml = `
        <rss>
            <channel>
                <item>
                    <title>First</title>
                </item>

                <item>
                    <title>Second</title>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    assert.equal(
        result.rss.channel.item.length,
        2
    );
});


test("Parser preserves valid RSS feed without posts", () => {
    const xml = `
        <rss>
            <channel>
                <title>Empty Feed</title>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    assert.deepEqual(
        result.rss.channel.item ?? [],
        []
    );
});
