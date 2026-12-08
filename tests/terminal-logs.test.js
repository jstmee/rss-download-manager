const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openMonitorLog } = require('../scripts/terminal-logs');
test('profile logs append and rotate independently between runs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-logs-'));
    try {
        const a = openMonitorLog(root, 'main', 3);
        fs.writeSync(a.fd, 'old'); fs.closeSync(a.fd);
        const b = openMonitorLog(root, 'testing', 3);
        fs.writeSync(b.fd, 'test'); fs.closeSync(b.fd);
        const c = openMonitorLog(root, 'main', 3);
        fs.writeSync(c.fd, 'new'); fs.closeSync(c.fd);
        assert.equal(fs.readFileSync(c.file, 'utf8'), 'new');
        assert.equal(fs.readFileSync(c.file + '.1', 'utf8'), 'old');
        assert.equal(fs.readFileSync(b.file, 'utf8'), 'test');
        assert.throws(() => openMonitorLog(root, '../escape'));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
