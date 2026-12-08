const { createInterface } = require('node:readline');
const { setTimeout: sleep } = require('node:timers/promises');

function createVerification({ env = process.env, input = process.stdin, output = process.stdout, stop, wait = sleep } = {}) {
    let mode = env.WORKER_DOWNLOAD_MODE ?? 'manual';
    const seconds = Number(env.WORKER_DOWNLOAD_DELAY_SECONDS ?? 60);
    if (!['manual', 'delayed', 'automatic'].includes(mode)) throw new Error('Invalid WORKER_DOWNLOAD_MODE');
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error('Invalid WORKER_DOWNLOAD_DELAY_SECONDS');
    async function pause(label, signal) {
        signal.throwIfAborted();
        if (mode === 'automatic') return;
        if (mode === 'delayed') {
            output.write(`${label}: waiting ${seconds} seconds...\n`);
            await wait(seconds * 1000, undefined, { signal });
            return;
        }
        const rl = createInterface({ input, output, terminal: Boolean(input.isTTY && output.isTTY) });
        try {
            await new Promise((resolve, reject) => {
                const abort = () => reject(signal.reason);
                const closed = () => { stop(); reject(signal.reason || new Error('Verification input closed')); };
                const prompt = () => rl.question(`${label} [Enter] Continue [A] Automatic [Q] Stop: `, answer => {
                    const choice = answer.trim().toLowerCase();
                    if (choice === '') resolve();
                    else if (choice === 'a') { mode = 'automatic'; output.write('Automatic mode enabled for this session.\n'); resolve(); }
                    else if (choice === 'q') { stop(); abort(); }
                    else prompt();
                });
                rl.once('close', closed);
                signal.addEventListener('abort', abort, { once: true });
                if (signal.aborted) abort(); else prompt();
                // Remove listeners on either successful or aborted completion.
                cleanup = () => { signal.removeEventListener('abort', abort); rl.removeListener('close', closed); };
            });
        } finally { cleanup(); rl.close(); input.pause(); }
        signal.throwIfAborted();
    }
    let cleanup = () => {};
    return { pause, get mode() { return mode; } };
}
module.exports = { createVerification };
