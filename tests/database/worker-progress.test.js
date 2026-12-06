const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createProgressCheckpoint } = require('../../src/downloader/progressCheckpoint');
test('Progress checkpoints are throttled and final checkpoint is forced', async () => {
    let time = 0; const seen = [];
    const checkpoint = createProgressCheckpoint(async s => seen.push(s), { now: () => time });
    await checkpoint(0, true); time = 100; await checkpoint(10);
    time = 2000; await checkpoint(20); await checkpoint(30, true);
    assert.deepEqual(seen, [0, 20, 30]);
});
test('Checkpoint errors propagate to the caller', async () => {
    const checkpoint = createProgressCheckpoint(async () => { throw new Error('claim lost'); });
    await assert.rejects(checkpoint(10), /claim lost/);
});
test('Progress reporting remains optional', async () => {
    await createProgressCheckpoint()(10, true);
});
