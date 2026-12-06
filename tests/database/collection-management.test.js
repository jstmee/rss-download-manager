const {pool,verifyTestDatabase,createFixture,isolatedTest}=require('./helpers');
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {execute}=require('../../src/management/commands');
before(verifyTestDatabase); after(()=>pool.end());
const name=()=> 'Synthetic '+require('node:crypto').randomUUID();
test('Collection CLI creates, renames, searches and updates notes',()=>isolatedTest(async db=>{
 const c=await execute(['create-collection',name()],db); const title=name();
 await execute(['rename-collection',c.id,title],db);
 await execute(['collection-notes',c.id,'Synthetic notes'],db);
 assert.equal((await execute(['collection-info',c.id],db)).collection.notes,'Synthetic notes');
 assert.ok((await execute(['search-collections',title],db)).some(x=>x.id===c.id));
}));
test('Collection CLI supports multiple memberships and idempotent bulk assignment',()=>isolatedTest(async db=>{
 const f=await createFixture(db); const a=await execute(['create-collection',name()],db); const b=await execute(['create-collection',name()],db);
 assert.equal((await execute(['assign-collection',a.id,f.post.id,f.post.id],db)).assignedCount,1);
 assert.equal((await execute(['assign-collection',a.id,f.post.id],db)).assignedCount,0);
 await execute(['assign-collection',b.id,f.post.id],db);
 assert.equal((await execute(['post-collections',f.post.id],db)).length,2);
 await execute(['remove-collection-posts',a.id,f.post.id],db);
 assert.equal((await execute(['post-collections',f.post.id],db)).length,1);
}));
test('Collection CLI merge requires confirmation and preserves membership',()=>isolatedTest(async db=>{
 const f=await createFixture(db); const a=await execute(['create-collection',name()],db); const b=await execute(['create-collection',name()],db);
 await execute(['assign-collection',a.id,f.post.id],db);
 await assert.rejects(execute(['merge-collections',a.id,b.id],db));
 await execute(['merge-collections',a.id,b.id,'confirm'],db);
 assert.equal((await execute(['collection-info',a.id],db)).collection.merged_into_id,b.id);
 assert.ok((await execute(['collection-posts',b.id],db)).some(p=>p.id===f.post.id));
}));
test('Collection CLI custom titles preserve original RSS title',()=>isolatedTest(async db=>{
 const f=await createFixture(db); const changed=await execute(['set-title',f.post.id,'Synthetic custom title'],db);
 assert.equal(changed.custom_title,'Synthetic custom title'); assert.equal(changed.original_title,f.post.original_title);
 assert.equal((await execute(['reset-title',f.post.id],db)).custom_title,null);
}));
test('Collection CLI supports aliases and membership notes',()=>isolatedTest(async db=>{
 const f=await createFixture(db); const a=await execute(['create-collection',name()],db); const alias=name();
 await execute(['add-alias',a.id,alias],db);
 const rows=await execute(['aliases',a.id],db); assert.equal(rows[0].alias,alias);
 await execute(['assign-collection',a.id,f.post.id],db);
 await execute(['membership-notes',a.id,f.post.id,'Synthetic membership'],db);
 assert.equal((await execute(['post-collections',f.post.id],db))[0].membership_notes,'Synthetic membership');
 await execute(['remove-alias',a.id,rows[0].id],db); assert.deepEqual(await execute(['aliases',a.id],db),[]);
}));
