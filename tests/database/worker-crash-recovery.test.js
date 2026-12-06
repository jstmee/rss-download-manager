const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recoverBeforeWork } = require('../../src/worker/recoveryCycle');
const options = () => ({ signal: new AbortController().signal, config: {}, locations: [
    {id:'1',purpose:'staging',enabled:true,availability_status:'online'},
    {id:'2',purpose:'downloads',enabled:true,availability_status:'online'}] });
test('Recovery runs before promotion lookup', async () => {
    const calls=[];
    const result=await recoverBeforeWork(options(), {recover:async()=>calls.push('recover'),find:async(a,b)=>{assert.equal(a,'1');assert.equal(b,'2');calls.push('find');return {id:'3'};},promote:async id=>{assert.equal(id,'3');calls.push('promote');return {status:'completed'};}});
    assert.deepEqual(calls,['recover','find','promote']);assert.deepEqual(result,{status:'completed',jobId:'3'});
});
test('Recovery leaves ordinary job selection available when no promotion hold exists', async()=>{
    assert.equal(await recoverBeforeWork(options(),{recover:async()=>{},find:async()=>null,promote:async()=>assert.fail()}),null);
});
test('Recovery does not promote with offline storage', async()=>{
    const opts=options();opts.locations[0].availability_status='offline';
    assert.equal(await recoverBeforeWork(opts,{recover:async()=>{},find:async()=>assert.fail()}),null);
});
test('Recovery respects shutdown before promotion', async()=>{
    const controller=new AbortController();
    await assert.rejects(recoverBeforeWork({...options(),signal:controller.signal},{recover:async()=>{},find:async()=>{controller.abort();return {id:'3'};},promote:async()=>assert.fail()}),{name:'AbortError'});
});
