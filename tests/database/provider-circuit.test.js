const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {decide,reserveTrial,reportOutcome,setPaused}=require('../../src/database/repositories/providerHealth');
before(verifyTestDatabase); after(()=>pool.end());
const initial={circuit_failures:0,circuit_cooldown:300};
test('Three temporary failures open circuit; trial backs off to cap',()=>{
 let h=initial;
 for(let i=1;i<=3;i++){const n=decide(h,{errorCode:'NETWORK_ERROR'},false);assert.equal(n.state,i===3?'open':'closed');h={circuit_failures:n.failures,circuit_cooldown:n.cooldown};}
 assert.equal(decide(h,{errorCode:'NETWORK_ERROR'},true).cooldown,600);
 assert.equal(decide({...h,circuit_cooldown:1800},{errorCode:'NETWORK_ERROR'},true).cooldown,1800);
});
test('Rate limit, security failure and local failure policies',()=>{
 assert.equal(decide(initial,{errorCode:'RATE_LIMITED',retryAfterMs:2000000},false).delay,2000000);
 assert.equal(decide(initial,{errorCode:'UNSAFE_DOWNLOAD_DESTINATION'},false).state,'paused');
 for(const code of ['DISK_FULL','FILE_NOT_FOUND','DOWNLOAD_CANCELLED']) assert.equal(decide(initial,{errorCode:code},false),null);
});
test('Provider pause persists and resume reserves a trial',()=>isolatedTest(async db=>{
 const {host}=await createFixture(db);const token=randomUUID();
 await setPaused(db,host.code,true);assert.equal(await reserveTrial(db,host.id,token),false);
 await setPaused(db,host.code,false);assert.equal(await reserveTrial(db,host.id,token),true);
 const row=(await db.query('SELECT * FROM hosts WHERE id=$1',[host.id])).rows[0];assert.equal(row.circuit_state,'half_open');assert.equal(row.circuit_trial,token);
 await reportOutcome(db,{host_id:host.id,claim_token:randomUUID()},null);
 assert.equal((await db.query('SELECT circuit_state FROM hosts WHERE id=$1',[host.id])).rows[0].circuit_state,'half_open');
 await reportOutcome(db,{host_id:host.id,claim_token:token},null);
 assert.equal((await db.query('SELECT circuit_state FROM hosts WHERE id=$1',[host.id])).rows[0].circuit_state,'closed');
}));
test('Provider cooldown blocks claims without affecting another provider',()=>isolatedTest(async db=>{
 const a=await createFixture(db),b=await createFixture(db);
 for(let i=0;i<3;i++) await reportOutcome(db,{host_id:a.host.id,claim_token:randomUUID()},{errorCode:'NETWORK_ERROR'});
 assert.equal(await reserveTrial(db,a.host.id,randomUUID()),false);
 assert.equal(await reserveTrial(db,b.host.id,randomUUID()),true);
}));
