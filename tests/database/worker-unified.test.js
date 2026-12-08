const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool, verifyTestDatabase } = require('./helpers');
const { runWorkerCycle, runWorkerLoop } = require('../../src/worker/unifiedWorker');
before(verifyTestDatabase);
after(() => pool.end());
const options = () => ({ signal: new AbortController().signal, config: {}, locations: [] });
test('Unified worker promotes exactly the staged job', async () => {
    const opts = options();
    const result = await runWorkerCycle(opts, { stage: async () => ({status:'staged',jobId:'42'}), promote: async (id, args) => {
        assert.equal(id,'42'); assert.equal(args.signal,opts.signal); return {status:'completed'};
    }});
    assert.deepEqual(result,{status:'completed',jobId:'42'});
});
for (const status of ['idle','failed']) test(`Unified worker does not promote ${status} result`, async () => {
    assert.equal((await runWorkerCycle(options(), {stage:async()=>({status}),promote:async()=>assert.fail('unexpected promotion')})).status,status);
});
test('Unified worker preserves staged result on shutdown', async () => {
    const controller = new AbortController();
    const result = await runWorkerCycle({...options(),signal:controller.signal},{stage:async()=>{controller.abort();return {status:'staged',jobId:'42'};},promote:async()=>assert.fail('unexpected promotion')});
    assert.equal(result.status,'staged');
});
test('Unified loop does not claim jobs with offline storage', async () => {
    const controller = new AbortController();
    await runWorkerLoop({...options(),signal:controller.signal},{refresh:async()=>[{enabled:true,availability_status:'offline'},{enabled:true,availability_status:'online'}],cycle:async()=>assert.fail('unexpected claim'),wait:async()=>controller.abort()});
});
