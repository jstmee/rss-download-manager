const test = require('node:test');
const assert = require('node:assert/strict');
const { formatFeedOverview } = require('../src/rss-monitor/feedOverview');
const feeds = [
    { website_code: 'example', code: 'first', enabled: true, check_interval_seconds: 60 },
    { website_code: 'example', code: 'second', enabled: false, check_interval_seconds: 120 }
];
test('lists enabled and disabled feeds with counts and intervals', () => {
    const output = formatFeedOverview(feeds);
    assert.match(output, /Registered feeds\s+: 2/);
    assert.match(output, /Enabled feeds\s+: 1/);
    assert.match(output, /Disabled feeds\s+: 1/);
    assert.match(output, /example\/first \| Enabled \| Every 60s/);
    assert.match(output, /example\/second \| Disabled \| Every 120s/);
    assert.ok(!output.includes('\x1b'));
});
test('empty and all-disabled catalogs explain idle monitoring', () => {
    assert.match(formatFeedOverview([]), /No feeds registered/);
    assert.match(formatFeedOverview([feeds[1]]), /No enabled feeds/);
});
test('color is optional and feed text is sanitized', () => {
    const output = formatFeedOverview([{...feeds[0], code: 'test\n\x1b[2J'}]);
    assert.ok(!output.includes('\x1b'));
    assert.match(formatFeedOverview(feeds, {color:true}), /\x1b\[32mEnabled\x1b\[0m/);
});
