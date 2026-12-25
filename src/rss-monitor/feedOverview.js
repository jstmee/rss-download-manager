const { clean } = require('../ui/terminal');

function formatFeedOverview(feeds, { color = false } = {}) {
    const enabled = feeds.filter(feed => feed.enabled === true).length;
    const lines = [
        `Registered feeds       : ${feeds.length}`,
        `Enabled feeds          : ${enabled}`,
        `Disabled feeds         : ${feeds.length - enabled}`,
        '',
        'REGISTERED FEEDS',
        '----------------------------------'
    ];
    for (const feed of feeds) {
        const active = feed.enabled === true;
        const label = active ? 'Enabled' : 'Disabled';
        const status = color ? `\x1b[${active ? 32 : 33}m${label}\x1b[0m` : label;
        lines.push(`  ${clean(feed.website_code)}/${clean(feed.code)} | ${status} | Every ${clean(feed.check_interval_seconds)}s`);
    }
    if (!feeds.length) lines.push('  No feeds registered.');
    if (!enabled) lines.push('  No enabled feeds. Waiting for feeds to be enabled.');
    lines.push('----------------------------------');
    return lines.join('\n');
}

module.exports = { formatFeedOverview };
