const fs = require('node:fs');
const path = require('node:path');

// Rotate between runs, not while a child owns the open file descriptor.
function openMonitorLog(root, profile, maxBytes = 5 * 1024 * 1024) {
    if (!/^[a-z][a-z0-9-]{0,29}$/.test(profile)) throw Error('Invalid log profile');
    const directory = path.join(root, 'logs', profile);
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, 'rss-monitor.log');
    if (fs.existsSync(file) && fs.statSync(file).size >= maxBytes) {
        fs.rmSync(file + '.1', { force: true });
        fs.renameSync(file, file + '.1');
    }
    const fd = fs.openSync(file, 'a', 0o600);
    return { fd, file };
}
module.exports = { openMonitorLog };
