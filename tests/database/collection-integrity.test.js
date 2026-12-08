const { pool, verifyTestDatabase, createFixture, isolatedTest } = require('./helpers');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const c = require('../../src/database/repositories/collections');
const { withTransaction } = require('../../src/database/transaction');
before(verifyTestDatabase);
after(() => pool.end());
const create = db => c.createCollection({name: `Synthetic ${randomUUID()}`}, db);

test('Invalid bulk membership rolls back the entire SQL statement', () => isolatedTest(async db => {
    const f = await createFixture(db);
    const a = await create(db);
    await db.query('SAVEPOINT bulk_assignment');
    await assert.rejects(c.assignPostsToCollection(a.id, [f.post.id, '-1'], db), {code:'23503'});
    await db.query('ROLLBACK TO SAVEPOINT bulk_assignment');
    assert.equal((await c.listCollectionPosts(a.id, {}, db)).length, 0);
}));

test('Overlapping merge preserves notes and rejects inactive or self merge', () => isolatedTest(async db => {
    const f = await createFixture(db);
    const a = await create(db), b = await create(db);
    await c.assignPostToCollection({collectionId:a.id,postId:f.post.id,notes:'Source note'},db);
    await c.assignPostToCollection({collectionId:b.id,postId:f.post.id,notes:'Target note'},db);
    await assert.rejects(c.mergeCollections(a.id,a.id,db), /itself/);
    await c.mergeCollections(a.id,b.id,db);
    const rows = await c.listCollectionPosts(b.id,{},db);
    assert.equal(rows.length,1);
    assert.match(rows[0].membership_notes,/Source note/);
    assert.match(rows[0].membership_notes,/Target note/);
    assert.equal((await c.listCollectionPosts(a.id,{},db)).length,0);
    await assert.rejects(c.assignPostsToCollection(a.id,[f.post.id],db),/Active collection not found/);
}));

test('Concurrent assignments from independent transactions create one membership', async () => {
    // Only committed synthetic records in the verified test database are visible to both clients.
    const {f,a} = await withTransaction(async db => ({f:await createFixture(db),a:await create(db)}));
    try {
        const results = await Promise.allSettled([
            c.assignPostsToCollection(a.id,[f.post.id]),
            c.assignPostsToCollection(a.id,[f.post.id])
        ]);
        assert.ok(results.every(r=>r.status==='fulfilled'), JSON.stringify(results));
        assert.equal(results.reduce((n,r)=>n+r.value.assignedCount,0),1);
        assert.equal((await c.listCollectionPosts(a.id)).length,1);
    } finally {
        await withTransaction(async db => {
            await db.query('DELETE FROM collection_posts WHERE collection_id=$1',[a.id]);
            await db.query('DELETE FROM collections WHERE id=$1',[a.id]);
            await db.query('DELETE FROM post_status_history WHERE post_id=$1',[f.post.id]);
            await db.query('DELETE FROM post_url_history WHERE post_id=$1',[f.post.id]);
            await db.query('DELETE FROM post_feeds WHERE post_id=$1',[f.post.id]);
            await db.query('DELETE FROM posts WHERE id=$1',[f.post.id]);
            await db.query('DELETE FROM feed_url_history WHERE feed_id=$1',[f.feed.id]);
            await db.query('DELETE FROM feeds WHERE id=$1',[f.feed.id]);
            await db.query('DELETE FROM website_domains WHERE website_id=$1',[f.website.id]);
            await db.query('DELETE FROM websites WHERE id=$1',[f.website.id]);
            await db.query('DELETE FROM host_domains WHERE host_id=$1',[f.host.id]);
            await db.query('DELETE FROM hosts WHERE id=$1',[f.host.id]);
        });
    }
});
