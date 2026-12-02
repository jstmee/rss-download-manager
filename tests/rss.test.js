
const test = require("node:test");

const assert = require("node:assert/strict");

const { parseRSS } = require("../src/rss.js");


test("Parse RSS containing multiple posts", () => {
    const xml = `
        <rss version="2.0">
            <channel>
                <title>Test Feed</title>

                <item>
                    <title>First Post</title>
                    <link>https://example.com/topic/100/</link>
                </item>

                <item>
                    <title>Second Post</title>
                    <link>https://example.com/topic/200/</link>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    const items = result.rss.channel.item;

    assert.equal(items.length, 2);

    assert.equal(items[0].title, "First Post");

    assert.equal(items[1].title, "Second Post");
});


test("Single RSS post is returned as an array", () => {
    const xml = `
        <rss version="2.0">
            <channel>
                <item>
                    <title>Single Post</title>
                    <link>https://example.com/topic/100/</link>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    const items = result.rss.channel.item;

    assert.equal(Array.isArray(items), true);

    assert.equal(items.length, 1);
});


test("RSS feed containing no posts", () => {
    const xml = `
        <rss version="2.0">
            <channel>
                <title>Empty Feed</title>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    const items = result.rss.channel.item ?? [];

    assert.equal(items.length, 0);
});


test("CDATA HTML description is preserved", () => {
    const xml = `
        <rss version="2.0">
            <channel>
                <item>
                    <title>Test Post</title>
                    <description><![CDATA[
                        <a href="https://example.com/file1">
                            Download
                        </a>
                    ]]></description>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    const description =
        result.rss.channel.item[0].description;

    assert.ok(
        description.includes(
            "https://example.com/file1"
        )
    );

    assert.ok(description.includes("<a"));
});


test("Numeric RSS values remain strings", () => {
    const xml = `
        <rss version="2.0">
            <channel>
                <item>
                    <title>123456</title>
                </item>
            </channel>
        </rss>
    `;

    const result = parseRSS(xml);

    const title = result.rss.channel.item[0].title;

    assert.equal(typeof title, "string");

    assert.equal(title, "123456");
});
