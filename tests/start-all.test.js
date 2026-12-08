const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { supervise } = require('../scripts/start-all');
function fixture() {
    const children = [];
    const spawn = () => {
        const child = new EventEmitter();
        child.connected = true;
        child.messages = [];
        child.send = (message, callback) => { child.messages.push(message); callback(null); };
        children.push(child);
        return child;
    };
    return { children, spawn };
}
const services = [['monitor', []], ['worker', []]];
test('shutdown requests both services and waits for close', async () => {
    const { children, spawn } = fixture();
    const controller = new AbortController();
    const result = supervise(services, { spawn, signal: controller.signal });
    controller.abort();
    assert.deepEqual(children.map(c => c.messages), [['shutdown'], ['shutdown']]);
    children[0].emit('close', 0, null);
    children[1].emit('close', 0, null);
    assert.equal(await result, 0);
});
test('unexpected exit stops sibling and reports failure', async () => {
    const { children, spawn } = fixture();
    const result = supervise(services, { spawn });
    children[0].emit('close', 1, null);
    assert.deepEqual(children[1].messages, ['shutdown']);
    children[1].emit('close', 0, null);
    assert.equal(await result, 1);
});
test('already aborted starts nothing', async () => {
    const { children, spawn } = fixture();
    assert.equal(await supervise(services, { spawn, signal: AbortSignal.abort() }), 0);
    assert.equal(children.length, 0);
});

test('monitor has no terminal input and logs to file; worker retains terminal', async () => {
    const { children, spawn } = fixture();
    const options = [];
    const controller = new AbortController();
    const result = supervise(services, { signal: controller.signal, monitorFd: 42, spawn: (...args) => { options.push(args[2]); return spawn(); } });
    assert.deepEqual(options[0].stdio, ['ignore', 42, 42, 'ipc']);
    assert.deepEqual(options[1].stdio, ['inherit', 'inherit', 'inherit', 'ipc']);
    controller.abort();
    for (const child of children) child.emit('close', 0, null);
    assert.equal(await result, 0);
});
