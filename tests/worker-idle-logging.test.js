const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkerLoop } = require('../src/worker/unifiedWorker');
test('idle polling logs once per idle period without changing polling', async () => {
    const controller = new AbortController();
    const locations = Array.from({length: 2}, () => ({enabled:true, availability_status:'online', available_bytes:'100'}));
    const statuses = ['idle','idle','completed','idle','idle'];
    const logs = [];
    let polls = 0;
    await runWorkerLoop({locations, signal:controller.signal, config:{pollIntervalMs:5000}}, {
        refresh: async l => l,
        cycle: async opts => { assert.equal(opts.quietIdle,true); return {status:statuses[polls++]}; },
        wait: async ms => { assert.equal(ms,5000); if (polls === statuses.length) controller.abort(); },
        log: message => logs.push(message)
    });
    assert.equal(polls,5);
    assert.deepEqual(logs, Array(2).fill('No eligible download jobs. Waiting for new jobs...'));
});
