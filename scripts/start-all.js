const { fork } = require('node:child_process');
const path = require('node:path');

function supervise(services, { signal, spawn = fork } = {}) {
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
        for (const [file, args] of services) {
            if (stopping) break;
            try {
                const child = spawn(file, args, { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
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
    try {
        const root = path.resolve(__dirname, '..');
        process.exitCode = await supervise([
            [path.join(root, 'src/rss-monitor/index.js'), []],
            [path.join(root, 'src/worker/index.js'), ['--unified-loop']]
        ], { signal: controller.signal });
    } finally {
        process.removeListener('SIGINT', stop);
        process.removeListener('SIGTERM', stop);
    }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { supervise };
