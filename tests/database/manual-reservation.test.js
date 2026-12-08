const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {setManualReservation}=require('../../src/database/repositories/manualReservation');
const {createDownloadJob,claimNextDownloadJob}=require('../../src/database/repositories/downloads');
const {completeManualPost}=require('../../src/database/repositories/completion');
before(verifyTestDatabase);after(()=>pool.end());
test('reservation blocks claim, release restores eligibility, active claim blocks reservation',()=>isolatedTest(async db=>{
 const f=await createFixture(db);const {job}=await createDownloadJob({postId:f.post.id,hostId:f.host.id},db);
 assert.ok((await setManualReservation(f.post.id,true,db)).manual_reserved_at);
 assert.equal(await claimNextDownloadJob('reservation-test',{},db),null);
 await setManualReservation(f.post.id,false,db);
 assert.equal((await claimNextDownloadJob('reservation-test',{},db)).id,job.id);
 await assert.rejects(setManualReservation(f.post.id,true,db),/Automatic download active/);
}));
test('manual completion clears reservation',()=>isolatedTest(async db=>{
 const f=await createFixture(db);await setManualReservation(f.post.id,true,db);
 await completeManualPost(f.post.id,db);
 const p=(await db.query('SELECT status,manual_reserved_at FROM posts WHERE id=$1',[f.post.id])).rows[0];assert.equal(p.status,'completed');assert.equal(p.manual_reserved_at,null);
}));
