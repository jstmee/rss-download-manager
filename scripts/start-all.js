const { fork } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { openMonitorLog } = require('./terminal-logs');

function supervise(services, { signal, spawn = fork, monitorFd } = {}) {
    return new Promise(resolve => {
        const children = new Set();
        let stopping = false;
        let failed = false;
        let launching = true;
        const finish = () => {
            if (launching || children.size) return;
            signal?.removeEventListener('abort', stop);
            resolve(failed ? 1 : 0);
        };
        function stop() {
            if (stopping) return;
            stopping = true;
            for (const child of children) {
                if (child.connected) child.send('shutdown', error => {
                    if (error && child.connected) child.disconnect();
                });
            }
        }
        signal?.addEventListener('abort', stop, { once: true });
        if (signal?.aborted) stop();
        for (const [index, [file, args]] of services.entries()) {
            if (stopping) break;
            try {
                const stdio = index === 0
                    ? ['ignore', monitorFd ?? 'inherit', monitorFd ?? 'inherit', 'ipc']
                    : ['inherit', 'inherit', 'inherit', 'ipc'];
                const child = spawn(file, args, { stdio });
                children.add(child);
                child.on('error', () => { failed = true; stop(); });
                child.once('close', (code, terminationSignal) => {
                    children.delete(child);
                    if (!stopping || (code !== 0 && !(stopping && terminationSignal === 'SIGINT'))) failed = true;
                    stop();
                    finish();
                });
            } catch {
                failed = true;
                stop();
            }
        }
        launching = false;
        finish();
    });
}

async function main() {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    let log;
    try {
        const root = path.resolve(__dirname, '..');
        const config = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
        const profile = process.env.RSS_PROFILE || config.RSS_PROFILE || 'main';
        log = openMonitorLog(root, profile);
        console.log(`Profile: ${profile}`);
        console.log(`RSS monitor output: ${log.file}`);
        console.log('Only the download worker uses this terminal.');
        process.exitCode = await supervise([
            [path.join(root, 'src/rss-monitor/index.js'), []],
            [path.join(root, 'src/worker/index.js'), ['--unified-loop']]
        ], { signal: controller.signal, monitorFd: log.fd });
    } finally {
        if (log) fs.closeSync(log.fd);
        process.removeListener('SIGINT', stop);
        process.removeListener('SIGTERM', stop);
    }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { supervise };
